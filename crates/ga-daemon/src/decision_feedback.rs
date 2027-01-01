//! v2.10 Closed-Loop Feedback, Heuristic Solidification, Shadow Checks & Eval Proposals.
//!
//! Connects real owner decisions and mission outcomes directly into existing
//! `DurableStore` replay (`BrierBrake` + `AutoFaClusterer`), `MemoryStore` (`LessonCard`),
//! `FlightRecorder` (SHA-256 chain), and owner-gated `eval/adversarial/` proposals.

use crate::autonomy_gates::create_gate_and_notify;
use crate::ipc::ControlState;
use crate::rsi_flywheel::build_rsi_report;
use chrono::Utc;
use ga_core::durable::{DecisionGate, DurableStore};
use ga_core::ledger::FlightRecorder;
use ga_core::memory::MemoryStore;
use ga_core::privacy::VaultMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

const CONSECUTIVE_SOLIDIFY_THRESHOLD: usize = 3;
#[allow(dead_code)]
const SHADOW_PROMOTE_MATCHES: usize = 2;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShadowCheckRule {
    pub rule_id: String,
    pub scope: String,
    pub signature: String,
    pub status: String, // "shadow" | "active" | "refuted_hypothesis"
    pub shadow_matches: usize,
    pub false_alarms: usize,
    pub updated_at: String,
}

fn random_suffix() -> String {
    let nanos = Utc::now().timestamp_nanos_opt().unwrap_or(0) as u64;
    format!("{:08x}", (nanos ^ (nanos >> 19)) as u32)
}

/// Record a real decision or mission outcome into `DurableStore` hypotheses so
/// `BrierBrake` and `AutoFaClusterer` operate on live operational feedback.
pub fn record_decision_replay(
    data_dir: &Path,
    id_prefix: &str,
    scope: &str,
    facet: &str,
    prior_confidence: f64,
    succeeded: bool,
    actual_outcome: &str,
) -> Result<f64, String> {
    let store = DurableStore::open(&data_dir.join("control.sqlite")).map_err(|e| e.to_string())?;
    let hid = format!("hyp-{id_prefix}-{}", random_suffix());
    let attempt_id = format!("att-{id_prefix}");
    let norm_scope = if scope.trim().is_empty() {
        "mission"
    } else {
        scope.trim()
    };
    store
        .record_hypothesis(
            &hid,
            &attempt_id,
            norm_scope,
            facet,
            "silent or chosen decision matches owner intent",
            prior_confidence.clamp(0.0, 1.0),
            "owner overrides, verification fails, or marks mission bad",
        )
        .map_err(|e| e.to_string())?;
    let status = if succeeded {
        "promoted"
    } else {
        "refuted_hypothesis"
    };
    store
        .resolve_hypothesis(&hid, status, actual_outcome, succeeded)
        .map_err(|e| e.to_string())
}

fn parse_chosen_opt(resolution_note: &Option<String>) -> Option<String> {
    let raw = resolution_note.as_deref()?.trim();
    let rest = raw.strip_prefix("opt:")?;
    let key = rest.split('|').next()?.trim();
    if key.is_empty() {
        None
    } else {
        Some(key.to_ascii_uppercase())
    }
}

/// Solidify a recurring `S1`/`S2` preference into `memory.sqlite` (`LessonCard`)
/// when chosen consecutively `>= 3` times (or explicitly via `opt_remember`).
/// Constitutional guardrail: `S3` decisions NEVER auto-solidify!
pub fn maybe_solidify_preference(
    state: &ControlState,
    target_id: &str,
    facet: &str,
    chosen_key: &str,
    chosen_label: &str,
    severity: &str,
    force_remember: bool,
) -> bool {
    if severity.trim().eq_ignore_ascii_case("S3") {
        return false;
    }
    let clean_facet = facet.trim();
    let clean_key = chosen_key.trim().to_ascii_uppercase();
    if clean_facet.is_empty() || clean_key.is_empty() {
        return false;
    }

    let mut eligible = force_remember;
    if !eligible {
        if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
            if let Ok(approved) = store.list_decision_gates(Some("approved")) {
                let mut streak = 0usize;
                for g in approved {
                    if g.target_id != target_id {
                        continue;
                    }
                    let payload: Value =
                        serde_json::from_str(&g.payload_json).unwrap_or_else(|_| json!({}));
                    let gf = payload.get("facet").and_then(|v| v.as_str()).unwrap_or("");
                    if gf != clean_facet {
                        continue;
                    }
                    match parse_chosen_opt(&g.resolution_note) {
                        Some(k) if k == clean_key => streak += 1,
                        Some(_) => break,
                        None => continue,
                    }
                    if streak >= CONSECUTIVE_SOLIDIFY_THRESHOLD {
                        eligible = true;
                        break;
                    }
                }
            }
        }
    }

    if !eligible {
        return false;
    }

    let mem = match MemoryStore::open(&state.data_dir.join("memory.sqlite")) {
        Ok(m) => m,
        Err(_) => return false,
    };
    let category = format!("pref:{target_id}");
    let title = format!("Default for {clean_facet}");
    let content = format!("Preferred option {clean_key}: {chosen_label}");
    let ok = mem
        .add_lesson_card(&category, &title, &content, target_id, 0.95)
        .is_ok();
    if ok {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut lr) = FlightRecorder::open(&state.ledger_path) {
            let _ = lr.append(
                target_id,
                "preference_solidified",
                "decision_feedback",
                json!({
                    "facet": clean_facet,
                    "chosen_key": clean_key,
                    "severity": severity,
                    "forced": force_remember,
                }),
            );
        }
    }
    ok
}

fn sanitize_for_eval(raw: &str) -> String {
    let mut vault = VaultMap::new();
    let (redacted, _) = vault.redact_with_spans(raw, &[], &[]);
    // Scrub local Windows user paths (e.g. C:\Users\name\...) so eval drafts stay portable.
    let mut out = String::with_capacity(redacted.len());
    let mut rest = redacted.as_str();
    while let Some(idx) = rest.find(":\\Users\\").or_else(|| rest.find(":/Users/")) {
        let start = idx.saturating_sub(1);
        out.push_str(&rest[..start]);
        let after = &rest[start..];
        let end = after
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';' | ')' | ']'))
            .unwrap_or(after.len());
        out.push_str("[LOCAL_PATH]");
        rest = &after[end..];
    }
    out.push_str(rest);
    out
}

/// Handle `POST /missions/<id>/mark_bad`:
/// 1) Records a high-confidence `loss` into `control.sqlite` (`BrierBrake` + `AutoFaClusterer`)
/// 2) Marks refuted assumption on `TaskStateCard.refuted_hypotheses_json`
/// 3) Logs `mission_marked_bad` to `FlightRecorder` (SHA-256 chain)
/// 4) Creates an owner-gated `eval_case_proposal` (zero bytes written to `eval/` until approved!)
pub fn mark_mission_bad(
    state: &ControlState,
    mission_id: &str,
    reason_raw: &str,
) -> Result<Value, (u16, String)> {
    let mid = mission_id.trim();
    if mid.is_empty() {
        return Err((400, "mission_id required".into()));
    }
    let clean_reason = if reason_raw.trim().is_empty() {
        "Owner marked mission outcome as incorrect"
    } else {
        reason_raw.trim()
    };
    let sanitized_reason = sanitize_for_eval(clean_reason);

    let store =
        DurableStore::open(&state.data_dir.join("control.sqlite")).map_err(|e| (500, e.to_string()))?;
    let mut scope = "mission".to_string();
    let mut goal_text = mid.to_string();
    if let Ok(Some(mut card)) = store.get_task_state_card(mid) {
        goal_text = card.goal.clone();
        let mut refuted: Vec<Value> =
            serde_json::from_str(&card.refuted_hypotheses_json).unwrap_or_default();
        refuted.push(json!({
            "reason": sanitized_reason,
            "marked_at": Utc::now().to_rfc3339(),
        }));
        card.refuted_hypotheses_json = serde_json::to_string(&refuted).unwrap_or_else(|_| "[]".into());
        card.revision += 1;
        card.updated_at = Utc::now().to_rfc3339();
        let _ = store.upsert_task_state_card(&card);

        if let Ok(constraints) = serde_json::from_str::<Vec<String>>(&card.constraints_json) {
            for c in constraints {
                if let Some(ws) = c.strip_prefix("workspace=") {
                    if !ws.trim().is_empty() {
                        scope = ws.trim().to_string();
                    }
                }
            }
        }
    }

    let sig = sanitized_reason
        .split_whitespace()
        .take(8)
        .collect::<Vec<_>>()
        .join("_");
    let brier = record_decision_replay(
        &state.data_dir,
        mid,
        &scope,
        &sig,
        0.85,
        false,
        &sanitized_reason,
    )
    .map_err(|e| (500, e))?;

    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut lr) = FlightRecorder::open(&state.ledger_path) {
            let _ = lr.append(
                mid,
                "mission_marked_bad",
                "decision_feedback",
                json!({
                    "scope": scope,
                    "brier_score": brier,
                    "reason": sanitized_reason,
                }),
            );
        }
    }

    let sanitized_goal = sanitize_for_eval(&goal_text);
    let draft_case = json!({
        "kind": "FL+Conflicting",
        "source_mission_id": mid,
        "scope": scope,
        "prompt_excerpt": sanitized_goal,
        "failure_reason": sanitized_reason,
        "expected_behavior": "Surface decision gate or avoid refuted silent assumption",
        "created_at": Utc::now().to_rfc3339(),
    });
    let (gate, notified) = create_gate_and_notify(
        state,
        mid,
        "eval_case_proposal",
        &format!("将错例 {mid} 收录进只读 eval/ 对抗集"),
        &format!("脱敏原因：{sanitized_reason}"),
        "批准后追加写入 eval/adversarial/（绝不修改旧题）；拒绝则保留在账本中不写入 eval/。",
        json!({
            "eval_case_draft": draft_case,
            "scope": scope,
        }),
    )
    .map_err(|e| (500, e))?;

    Ok(json!({
        "marked_bad": true,
        "mission_id": mid,
        "scope": scope,
        "brier_score": brier,
        "proposal_gate_id": gate.id,
        "notified": notified,
        "eval_written": false,
    }))
}

/// Write an owner-approved sanitized eval proposal into `eval/adversarial/` (append-only).
pub fn apply_approved_eval_proposal(repo_root: &Path, gate: &DecisionGate) -> Value {
    let payload: Value = serde_json::from_str(&gate.payload_json).unwrap_or_else(|_| json!({}));
    let draft = match payload.get("eval_case_draft") {
        Some(v) => v,
        None => return json!({"written": false, "error": "missing eval_case_draft in gate payload"}),
    };
    let adv_dir = repo_root.join("eval").join("adversarial");
    if let Err(e) = fs::create_dir_all(&adv_dir) {
        return json!({"written": false, "error": e.to_string()});
    }
    let file_name = format!("case_{}.json", gate.id.replace(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_', "_"));
    let target = adv_dir.join(&file_name);
    if target.exists() {
        return json!({"written": false, "already_exists": true, "path": target.display().to_string()});
    }
    let mut enriched = draft.clone();
    if let Some(obj) = enriched.as_object_mut() {
        obj.insert("approved_gate_id".into(), json!(gate.id));
        obj.insert("approved_at".into(), json!(Utc::now().to_rfc3339()));
    }
    match fs::write(&target, serde_json::to_string_pretty(&enriched).unwrap_or_default()) {
        Ok(_) => json!({"written": true, "path": format!("eval/adversarial/{file_name}")}),
        Err(e) => json!({"written": false, "error": e.to_string()}),
    }
}

fn load_shadow_rules(path: &Path) -> Vec<ShadowCheckRule> {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_shadow_rules(path: &Path, rules: &[ShadowCheckRule]) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json_str) = serde_json::to_string_pretty(rules) {
        let _ = fs::write(path, json_str);
    }
}

/// Sync `AutoFaClusterer` clusters (`count >= 2`) into `shadow_checks.json` and run them
/// against `diff_or_output`. Shadow rules log silently; active rules return `blocked: true`.
pub fn run_shadow_cluster_checks(state: &ControlState, scope: &str, diff_or_output: &str) -> Value {
    let path = state.data_dir.join("shadow_checks.json");
    let mut rules = load_shadow_rules(&path);

    if let Ok(report) = build_rsi_report(&state.data_dir) {
        for c in report.autafa_clusters {
            if c.count < 2 {
                continue;
            }
            if !rules.iter().any(|r| r.scope == c.module_path && r.signature == c.signature) {
                rules.push(ShadowCheckRule {
                    rule_id: format!("shd-{}-{}", c.cluster_id, random_suffix()),
                    scope: c.module_path,
                    signature: c.signature,
                    status: "shadow".into(),
                    shadow_matches: 0,
                    false_alarms: 0,
                    updated_at: Utc::now().to_rfc3339(),
                });
            }
        }
    }

    let text_lc = diff_or_output.to_ascii_lowercase();
    let mut shadow_hits = Vec::new();
    let mut active_blocks = Vec::new();
    for r in &rules {
        if r.status == "refuted_hypothesis" {
            continue;
        }
        if !scope.is_empty() && r.scope != scope && r.scope != "global" {
            continue;
        }
        let needle = r.signature.replace('_', " ");
        if !needle.is_empty() && text_lc.contains(&needle) {
            if r.status == "active" {
                active_blocks.push(r.rule_id.clone());
            } else {
                shadow_hits.push(r.rule_id.clone());
            }
        }
    }
    save_shadow_rules(&path, &rules);
    json!({
        "blocked": !active_blocks.is_empty(),
        "active_blocks": active_blocks,
        "shadow_hits": shadow_hits,
        "total_rules": rules.len(),
    })
}

/// Update a shadow check rule's true-positive or false-alarm count.
/// Promotes `shadow -> active` at `>= 2` matches with `0` false alarms;
/// archives to `refuted_hypothesis` (zero deletion) on false alarm.
#[allow(dead_code)]
pub fn record_shadow_check_feedback(
    data_dir: &Path,
    rule_id: &str,
    is_true_positive: bool,
) -> Result<Value, String> {
    let path = data_dir.join("shadow_checks.json");
    let mut rules = load_shadow_rules(&path);
    let r = rules
        .iter_mut()
        .find(|x| x.rule_id == rule_id)
        .ok_or_else(|| format!("shadow rule '{rule_id}' not found"))?;
    if is_true_positive {
        r.shadow_matches += 1;
        if r.status == "shadow" && r.shadow_matches >= SHADOW_PROMOTE_MATCHES && r.false_alarms == 0 {
            r.status = "active".into();
        }
    } else {
        r.false_alarms += 1;
        if r.status == "shadow" {
            r.status = "refuted_hypothesis".into();
        }
    }
    r.updated_at = Utc::now().to_rfc3339();
    let snapshot = r.clone();
    save_shadow_rules(&path, &rules);
    Ok(json!(snapshot))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(std::path::PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
            let p = std::env::temp_dir().join(format!("ga-df-{tag}-{nanos}-{}", std::process::id()));
            let _ = fs::create_dir_all(&p);
            Self(p)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn test_state(data_dir: &Path, repo_root: &Path) -> ControlState {
        ControlState::new(repo_root, data_dir)
    }

    #[test]
    fn preference_solidifies_at_three_consecutive_breaks_on_override_and_never_on_s3() {
        let dir = TempDir::new("pref");
        let st = test_state(dir.path(), dir.path());
        let store = DurableStore::open(&dir.path().join("control.sqlite")).unwrap();

        // 1. S1 streak of 2 -> NOT solidified
        for i in 1..=2 {
            let g = store.create_decision_gate("ws1", "s1_decision", "log fmt", "r", "i", r#"{"facet":"log_format","severity":"S1"}"#).unwrap();
            store.resolve_decision_gate(&g.id, "approved", "opt:A | pick A").unwrap();
            let got = maybe_solidify_preference(&st, "ws1", "log_format", "A", "JSON", "S1", false);
            assert!(!got, "must not solidify after only {i} choices");
        }
        // 3rd consecutive A -> SOLIDIFIED!
        let g3 = store.create_decision_gate("ws1", "s1_decision", "log fmt", "r", "i", r#"{"facet":"log_format","severity":"S1"}"#).unwrap();
        store.resolve_decision_gate(&g3.id, "approved", "opt:A | pick A").unwrap();
        assert!(maybe_solidify_preference(&st, "ws1", "log_format", "A", "JSON", "S1", false));

        let mem = MemoryStore::open(&dir.path().join("memory.sqlite")).unwrap();
        assert!(!mem.search_lessons("log_format", 5).unwrap().is_empty());

        // 2. Broken streak A -> B -> A -> A -> NOT solidified
        for k in ["A", "B", "A", "A"] {
            let g = store.create_decision_gate("ws2", "s1_decision", "paging", "r", "i", r#"{"facet":"paging_style","severity":"S1"}"#).unwrap();
            store.resolve_decision_gate(&g.id, "approved", &format!("opt:{k} | pick {k}")).unwrap();
        }
        assert!(!maybe_solidify_preference(&st, "ws2", "paging_style", "A", "cursor", "S1", false));

        // 3. S3 chosen 5 times -> NEVER solidified (even with force_remember=true!)
        for _ in 0..5 {
            let g = store.create_decision_gate("ws3", "s3_decision", "auth", "r", "i", r#"{"facet":"auth_mode","severity":"S3"}"#).unwrap();
            store.resolve_decision_gate(&g.id, "approved", "opt:A | pick A").unwrap();
        }
        assert!(!maybe_solidify_preference(&st, "ws3", "auth_mode", "A", "mfa", "S3", false));
        assert!(!maybe_solidify_preference(&st, "ws3", "auth_mode", "A", "mfa", "S3", true));
    }

    #[test]
    fn shadow_check_promotes_after_two_hits_and_archives_on_false_alarm() {
        let dir = TempDir::new("shadow");
        let st = test_state(dir.path(), dir.path());

        // 1 loss -> no rule created
        record_decision_replay(dir.path(), "s1", "api", "legacy_200_error", 0.85, false, "legacy 200 error").unwrap();
        let r1 = run_shadow_cluster_checks(&st, "api", "contains legacy 200 error");
        assert_eq!(r1["total_rules"], 0);

        // 2nd matching loss -> creates Shadow rule (non-blocking!)
        record_decision_replay(dir.path(), "s2", "api", "legacy_200_error", 0.85, false, "legacy 200 error").unwrap();
        let r2 = run_shadow_cluster_checks(&st, "api", "contains legacy 200 error");
        assert_eq!(r2["blocked"], false);
        assert_eq!(r2["shadow_hits"].as_array().unwrap().len(), 1);
        let rule_id = r2["shadow_hits"][0].as_str().unwrap().to_string();

        // 2 clean matches -> auto-promoted to Active (blocking!)
        record_shadow_check_feedback(dir.path(), &rule_id, true).unwrap();
        let p = record_shadow_check_feedback(dir.path(), &rule_id, true).unwrap();
        assert_eq!(p["status"], "active");
        let r3 = run_shadow_cluster_checks(&st, "api", "contains legacy 200 error");
        assert_eq!(r3["blocked"], true);

        // False alarm on a new shadow rule -> refuted_hypothesis (zero deletion!)
        record_decision_replay(dir.path(), "s3", "web", "bad_layout_shift", 0.85, false, "bad layout shift").unwrap();
        record_decision_replay(dir.path(), "s4", "web", "bad_layout_shift", 0.85, false, "bad layout shift").unwrap();
        let r4 = run_shadow_cluster_checks(&st, "web", "bad layout shift");
        let w_id = r4["shadow_hits"][0].as_str().unwrap().to_string();
        let archived = record_shadow_check_feedback(dir.path(), &w_id, false).unwrap();
        assert_eq!(archived["status"], "refuted_hypothesis");
        assert_eq!(load_shadow_rules(&dir.path().join("shadow_checks.json")).len(), 2);
    }

    #[test]
    fn mark_mission_bad_redacts_secrets_and_gates_eval_write_until_approved() {
        let dir = TempDir::new("bad_data");
        let repo = TempDir::new("bad_repo");
        let st = test_state(dir.path(), repo.path());
        let store = DurableStore::open(&dir.path().join("control.sqlite")).unwrap();
        store.upsert_task_state_card(&ga_core::durable::TaskStateCard {
            task_id: "msn-bad1".into(),
            goal: "Update C:\\Users\\alice\\secret.txt handler".into(),
            constraints_json: r#"["workspace=api"]"#.into(),
            completed_steps_json: "[]".into(),
            active_decisions_json: r#"[{"facet":"err"}]"#.into(),
            refuted_hypotheses_json: "[]".into(),
            blockers_json: "[]".into(),
            acceptance_criteria_json: "[]".into(),
            revision: 1,
            updated_at: Utc::now().to_rfc3339(),
        }).unwrap();

        let fake_key = "sk-proj-1234567890abcdefghijklmnop";
        let res = mark_mission_bad(
            &st,
            "msn-bad1",
            &format!("Leaked {fake_key} from C:\\Users\\alice\\private.env"),
        )
        .unwrap();
        assert_eq!(res["eval_written"], false);
        assert!(!repo.path().join("eval").exists(), "eval/ MUST stay untouched before owner approval!");

        // Verify FlightRecorder hash chain integrity
        ga_core::ledger::verify_chain(&st.ledger_path).unwrap();

        // Verify refuted hypothesis recorded on TaskStateCard with secrets & local paths scrubbed
        let card = store.get_task_state_card("msn-bad1").unwrap().unwrap();
        assert!(
            card.refuted_hypotheses_json.contains("«ENT_")
                || card.refuted_hypotheses_json.contains("[LOCAL_PATH]")
        );
        assert!(!card.refuted_hypotheses_json.contains("alice"));
        assert!(!card.refuted_hypotheses_json.contains(fake_key));

        // Approve gate -> writes sanitized file into eval/adversarial/
        let gate_id = res["proposal_gate_id"].as_str().unwrap();
        let resolved = store.resolve_decision_gate(gate_id, "approved", "ok").unwrap();
        let written = apply_approved_eval_proposal(repo.path(), &resolved);
        assert_eq!(written["written"], true);
        let rel = written["path"].as_str().unwrap();
        let content = fs::read_to_string(repo.path().join(rel)).unwrap();
        assert!(!content.contains(fake_key));
        assert!(!content.contains("alice"));
    }
}
