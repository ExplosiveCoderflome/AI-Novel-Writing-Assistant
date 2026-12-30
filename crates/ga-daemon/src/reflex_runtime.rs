//! Runtime executor and 5-gate verifier for `ReflexPack v1` (`skills/compiled/<slug>/`).

use crate::ipc::ControlState;
use ga_core::durable::DurableStore;
use ga_core::reflex::{
    evaluate_global_routing, evaluate_promotion_gates, verify_reflex_code_safety, ReflexSpec,
    ReflexStatus, RoutingEvalCase,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone)]
pub struct LoadedReflexPack {
    pub spec: ReflexSpec,
    pub dir: PathBuf,
    pub code_path: PathBuf,
    pub invariants_path: PathBuf,
    pub tests_path: PathBuf,
    #[allow(dead_code)]
    pub error_book_path: PathBuf,
    pub code_bytes: usize,
    pub code_sha256: String,
}

#[derive(Debug, Clone)]
pub enum ReflexExecOutcome {
    Hit {
        output: Value,
        latency_ms: u64,
        spot_check_due: bool,
    },
    Abstain {
        reason: String,
        latency_ms: u64,
    },
    InvariantViolation {
        reason: String,
        latency_ms: u64,
    },
    Error {
        reason: String,
        latency_ms: u64,
    },
}

pub fn sha256_bytes(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    hex::encode(h.finalize())
}

pub fn compiled_root(repo_root: &Path) -> PathBuf {
    repo_root.join("skills").join("compiled")
}

pub fn load_reflex_pack_dir(pack_dir: &Path) -> Result<LoadedReflexPack, String> {
    let spec_path = pack_dir.join("spec_or_rules.json");
    let code_path = pack_dir.join("code.py");
    let invariants_path = pack_dir.join("invariants.py");
    let tests_path = pack_dir.join("regression_tests.jsonl");
    let error_book_path = pack_dir.join("error_book.jsonl");
    if !spec_path.is_file() || !code_path.is_file() || !invariants_path.is_file() {
        return Err(format!("incomplete ReflexPack at {}", pack_dir.display()));
    }
    let spec_raw = fs::read_to_string(&spec_path).map_err(|e| e.to_string())?;
    let spec: ReflexSpec = serde_json::from_str(&spec_raw).map_err(|e| format!("bad spec: {e}"))?;
    let code_raw = fs::read(&code_path).map_err(|e| e.to_string())?;
    Ok(LoadedReflexPack {
        spec,
        dir: pack_dir.to_path_buf(),
        code_path,
        invariants_path,
        tests_path,
        error_book_path,
        code_bytes: code_raw.len(),
        code_sha256: sha256_bytes(&code_raw),
    })
}

pub fn load_reflex_packs(repo_root: &Path) -> Vec<LoadedReflexPack> {
    let root = compiled_root(repo_root);
    let Ok(rd) = fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if let Ok(pack) = load_reflex_pack_dir(&p) {
                out.push(pack);
            }
        }
    }
    out.sort_by(|a, b| a.spec.slug.cmp(&b.spec.slug));
    out
}

fn scrubbed_python_env() -> Vec<(String, String)> {
    const KEEP: &[&str] = &[
        "PATH", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "TEMP", "TMP", "PROGRAMFILES",
    ];
    let mut vars: Vec<(String, String)> = KEEP
        .iter()
        .filter_map(|k| env::var(k).ok().map(|v| ((*k).to_string(), v)))
        .collect();
    vars.push(("PYTHONUTF8".into(), "1".into()));
    vars.push(("PYTHONIOENCODING".into(), "utf-8".into()));
    vars.push(("PYTHONDONTWRITEBYTECODE".into(), "1".into()));
    vars
}

fn resolve_python_bin() -> String {
    if let Ok(p) = env::var("GA_PYTHON_BIN") {
        if !p.trim().is_empty() {
            return p.trim().to_string();
        }
    }
    "python".into()
}

/// Gate B: Execute a Python script in isolated mode (`-I -X utf8`) with scrubbed env & timeout.
pub fn run_python_sandboxed(
    script: &Path,
    input_json: &str,
    timeout_ms: u64,
) -> Result<(String, u64), String> {
    let t0 = Instant::now();
    let mut cmd = Command::new(resolve_python_bin());
    cmd.args(["-I", "-X", "utf8"])
        .arg(script)
        .env_clear()
        .envs(scrubbed_python_env())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd.spawn().map_err(|e| format!("spawn python failed: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(input_json.as_bytes());
    }

    let deadline = Duration::from_millis(timeout_ms.clamp(200, 10_000));
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut out = String::new();
                let mut err = String::new();
                if let Some(mut so) = child.stdout.take() {
                    let _ = so.read_to_string(&mut out);
                }
                if let Some(mut se) = child.stderr.take() {
                    let _ = se.read_to_string(&mut err);
                }
                let ms = t0.elapsed().as_millis() as u64;
                if status.success() {
                    return Ok((out, ms));
                }
                let msg = if !err.trim().is_empty() { err } else { out };
                return Err(format!("exit={:?}: {}", status.code(), msg.trim().chars().take(240).collect::<String>()));
            }
            Ok(None) => {
                if t0.elapsed() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("reflex timed out after {}ms", deadline.as_millis()));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("wait failed: {e}"));
            }
        }
    }
}

pub fn run_invariants_check(invariants_py: &Path, input: &Value, output: &Value) -> Result<(), String> {
    let envelope = json!({"input": input, "output": output}).to_string();
    let (stdout, _) = run_python_sandboxed(invariants_py, &envelope, 2_000)
        .map_err(|e| format!("InvariantViolation: {e}"))?;
    let parsed: Value = serde_json::from_str(stdout.trim())
        .map_err(|e| format!("InvariantViolation: bad JSON from invariants.py: {e}"))?;
    if parsed.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        Ok(())
    } else {
        let reason = parsed
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("post-condition failed");
        Err(format!("InvariantViolation: {reason}"))
    }
}

pub fn execute_pack_inner(
    pack: &LoadedReflexPack,
    input: &Value,
    require_active: bool,
) -> ReflexExecOutcome {
    if require_active && pack.spec.status != ReflexStatus::Active {
        return ReflexExecOutcome::Error {
            reason: format!("reflex '{}' status is {:?}, not active", pack.spec.slug, pack.spec.status),
            latency_ms: 0,
        };
    }
    let input_str = input.to_string();
    let (stdout, ms) = match run_python_sandboxed(&pack.code_path, &input_str, pack.spec.max_runtime_ms) {
        Ok(res) => res,
        Err(e) => return ReflexExecOutcome::Error { reason: e, latency_ms: 0 },
    };
    let output: Value = match serde_json::from_str(stdout.trim()) {
        Ok(v) => v,
        Err(e) => {
            return ReflexExecOutcome::Error {
                reason: format!("invalid JSON output: {e}"),
                latency_ms: ms,
            };
        }
    };
    if output.get("abstain").and_then(|v| v.as_bool()) == Some(true) {
        let reason = output
            .get("reason_zh")
            .or_else(|| output.get("reason"))
            .and_then(|v| v.as_str())
            .unwrap_or("abstained")
            .to_string();
        return ReflexExecOutcome::Abstain { reason, latency_ms: ms };
    }
    if let Err(msg) = run_invariants_check(&pack.invariants_path, input, &output) {
        return ReflexExecOutcome::InvariantViolation {
            reason: msg,
            latency_ms: ms,
        };
    }
    ReflexExecOutcome::Hit {
        output,
        latency_ms: ms,
        spot_check_due: false,
    }
}

/// Execute an active reflex pack and persist telemetry into SQLite (`compiled_reflexes` + `reflex_traces`).
pub fn try_execute_active_reflex(
    state: &ControlState,
    slug: &str,
    input: &Value,
    mode: &str,
) -> ReflexExecOutcome {
    let pack_dir = compiled_root(&state.repo_root).join(slug);
    let pack = match load_reflex_pack_dir(&pack_dir) {
        Ok(p) => p,
        Err(e) => return ReflexExecOutcome::Error { reason: e, latency_ms: 0 },
    };
    let require_active = mode == "active";
    let mut outcome = execute_pack_inner(&pack, input, require_active);
    let in_sha = sha256_bytes(input.to_string().as_bytes());
    if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
        let _ = store.upsert_compiled_reflex(
            &pack.spec.slug,
            match pack.spec.kind {
                ga_core::reflex::ReflexKind::Action => "action",
                ga_core::reflex::ReflexKind::Cognitive => "cognitive",
            },
            pack.spec.version,
            status_str(pack.spec.status),
            &pack.code_sha256,
            pack.code_bytes as i64,
            &pack.spec.source_recipe_name,
        );
        match &mut outcome {
            ReflexExecOutcome::Hit { latency_ms, spot_check_due, .. } => {
                let _ = store.increment_reflex_stats(&pack.spec.slug, "hit", *latency_ms as i64, pack.spec.est_tokens_saved);
                let _ = store.record_reflex_trace(&pack.spec.slug, pack.spec.version, mode, &in_sha, "hit", *latency_ms as i64, false, "");
                if pack.spec.spot_check_every > 0 {
                    if let Ok(Some(rec)) = store.get_compiled_reflex(&pack.spec.slug) {
                        *spot_check_due = rec.hit_count > 0 && (rec.hit_count as u64 % pack.spec.spot_check_every == 0);
                        if *spot_check_due {
                            let _lg = state.ledger_lock.lock();
                            if let Ok(mut lr) = ga_core::ledger::FlightRecorder::open(&state.ledger_path) {
                                let _ = lr.append(&pack.spec.slug, "reflex_spot_check_due", "reflex_runtime", json!({"hit_count": rec.hit_count, "version": pack.spec.version}));
                            }
                        }
                    }
                }
            }
            ReflexExecOutcome::Abstain { reason, latency_ms } => {
                let _ = store.increment_reflex_stats(&pack.spec.slug, "abstain", *latency_ms as i64, 0);
                let _ = store.record_reflex_trace(&pack.spec.slug, pack.spec.version, mode, &in_sha, "abstain", *latency_ms as i64, true, reason);
            }
            ReflexExecOutcome::InvariantViolation { reason, latency_ms } => {
                let _ = store.increment_reflex_stats(&pack.spec.slug, "invariant_violation", *latency_ms as i64, 0);
                let _ = store.record_reflex_trace(&pack.spec.slug, pack.spec.version, mode, &in_sha, "invariant_violation", *latency_ms as i64, true, reason);
                let _lg = state.ledger_lock.lock();
                if let Ok(mut lr) = ga_core::ledger::FlightRecorder::open(&state.ledger_path) {
                    let _ = lr.append(&pack.spec.slug, "reflex_drift_detected", "reflex_runtime", json!({"kind": "invariant_violation", "reason": reason}));
                }
            }
            ReflexExecOutcome::Error { reason, latency_ms } => {
                let _ = store.increment_reflex_stats(&pack.spec.slug, "error", *latency_ms as i64, 0);
                let _ = store.record_reflex_trace(&pack.spec.slug, pack.spec.version, mode, &in_sha, "error", *latency_ms as i64, true, reason);
                let _lg = state.ledger_lock.lock();
                if let Ok(mut lr) = ga_core::ledger::FlightRecorder::open(&state.ledger_path) {
                    let _ = lr.append(&pack.spec.slug, "reflex_drift_detected", "reflex_runtime", json!({"kind": "error", "reason": reason}));
                }
            }
        }
    }
    outcome
}

pub fn status_str(st: ReflexStatus) -> &'static str {
    match st {
        ReflexStatus::Draft => "draft",
        ReflexStatus::Shadow => "shadow",
        ReflexStatus::Active => "active",
        ReflexStatus::Quarantined => "quarantined",
        ReflexStatus::Superseded => "superseded",
    }
}

fn check_expect_subset(actual: &Value, expect: &Value) -> bool {
    let Some(exp_obj) = expect.as_object() else {
        return true;
    };
    for (k, v) in exp_obj {
        if actual.get(k) != Some(v) {
            return false;
        }
    }
    true
}

/// Run all 5 deterministic Verifier Gates (A..E) on a single `ReflexPack v1` directory.
pub fn verify_reflex_pack_all_gates(
    repo_root: &Path,
    pack_dir: &Path,
    brier_clear: bool,
) -> Value {
    let pack = match load_reflex_pack_dir(pack_dir) {
        Ok(p) => p,
        Err(e) => return json!({"all_passed": false, "error": e}),
    };
    let code_src = fs::read_to_string(&pack.code_path).unwrap_or_default();
    let safety_res = verify_reflex_code_safety("code.py", &code_src, pack.spec.network_allowed);
    let gate_a_ok = safety_res.is_ok();
    let gate_a_findings = safety_res.err().unwrap_or_default();

    let mut golden_total = 0usize;
    let mut golden_pass = 0usize;
    let mut total_ms = 0u64;
    let mut failures = Vec::new();
    let mut routing_cases: Vec<(String, RoutingEvalCase)> = Vec::new();

    if let Ok(raw) = fs::read_to_string(&pack.tests_path) {
        for line in raw.lines().filter(|l| !l.trim().is_empty()) {
            let Ok(row) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            let kind = row.get("kind").and_then(|v| v.as_str()).unwrap_or("golden");
            let cid = row.get("id").and_then(|v| v.as_str()).unwrap_or("case").to_string();
            if kind == "routing_pos" || kind == "routing_neg" {
                let query = row.get("query").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let expect_match = row.get("expect_match").and_then(|v| v.as_bool()).unwrap_or(kind == "routing_pos");
                routing_cases.push((pack.spec.slug.clone(), RoutingEvalCase { id: cid, query, expect_match }));
                continue;
            }
            golden_total += 1;
            let input = row.get("input").cloned().unwrap_or_else(|| json!({}));
            let expect = row.get("expect").cloned().unwrap_or_else(|| json!({}));
            let exec = execute_pack_inner(&pack, &input, false);
            match exec {
                ReflexExecOutcome::Hit { output, latency_ms, .. } => {
                    total_ms += latency_ms;
                    if check_expect_subset(&output, &expect) {
                        golden_pass += 1;
                    } else {
                        failures.push(format!("{cid}: expectation mismatch got={output}"));
                    }
                }
                ReflexExecOutcome::Abstain { reason, latency_ms } => {
                    total_ms += latency_ms;
                    if expect.get("abstain").and_then(|v| v.as_bool()) == Some(true) {
                        golden_pass += 1;
                    } else {
                        failures.push(format!("{cid}: unexpected abstain ({reason})"));
                    }
                }
                ReflexExecOutcome::InvariantViolation { reason, latency_ms } => {
                    total_ms += latency_ms;
                    failures.push(format!("{cid}: {reason}"));
                }
                ReflexExecOutcome::Error { reason, latency_ms } => {
                    total_ms += latency_ms;
                    failures.push(format!("{cid}: {reason}"));
                }
            }
        }
    }

    let mut all_specs: Vec<ReflexSpec> = load_reflex_packs(repo_root)
        .into_iter()
        .map(|p| p.spec)
        .filter(|s| s.slug != pack.spec.slug)
        .collect();
    let mut cand_spec = pack.spec.clone();
    cand_spec.status = ReflexStatus::Active;
    all_specs.push(cand_spec);

    let routing = evaluate_global_routing(&all_specs, &routing_cases);
    let avg_ms = if golden_total > 0 { total_ms / golden_total as u64 } else { 0 };
    let decision = evaluate_promotion_gates(
        pack.code_bytes,
        golden_pass,
        golden_total,
        routing.zero_interference,
        avg_ms,
        pack.spec.max_runtime_ms,
        brier_clear,
    );
    let all_passed = gate_a_ok && decision.approved;
    json!({
        "slug": pack.spec.slug,
        "version": pack.spec.version,
        "all_passed": all_passed,
        "gate_a_safety": gate_a_ok,
        "gate_a_findings": gate_a_findings,
        "gate_b_sandbox": golden_total > 0 && failures.iter().all(|f| !f.contains("timed out")),
        "gate_c_golden": format!("{golden_pass}/{golden_total}"),
        "golden_pass": golden_pass,
        "golden_total": golden_total,
        "soft_hurt": decision.soft_hurt,
        "gate_d_routing": routing,
        "gate_e_navrsi": {
            "code_bytes": pack.code_bytes,
            "avg_latency_ms": avg_ms,
            "max_runtime_ms": pack.spec.max_runtime_ms,
            "brier_clear": brier_clear,
            "reasons": decision.reasons,
        },
        "failures": failures,
    })
}

pub fn list_reflexes_overview(state: &ControlState) -> Value {
    let packs = load_reflex_packs(&state.repo_root);
    let store = DurableStore::open(&state.data_dir.join("control.sqlite")).ok();
    let mut items = Vec::new();
    for p in packs {
        let rec = store.as_ref().and_then(|s| s.get_compiled_reflex(&p.spec.slug).ok().flatten());
        let (hits, abstains, fails, avg_ms, saved_tok) = rec
            .map(|r| (r.hit_count, r.abstain_count, r.fail_count, r.avg_latency_ms, r.tokens_saved_est))
            .unwrap_or((0, 0, 0, 0.0, 0));
        items.push(json!({
            "slug": p.spec.slug,
            "kind": p.spec.kind,
            "version": p.spec.version,
            "status": status_str(p.spec.status),
            "description": p.spec.description,
            "code_bytes": p.code_bytes,
            "code_sha256": &p.code_sha256[..p.code_sha256.len().min(12)],
            "fallback_engine": p.spec.fallback_engine,
            "hit_count": hits,
            "abstain_count": abstains,
            "fail_count": fails,
            "avg_latency_ms": avg_ms,
            "tokens_saved_est": saved_tok,
        }));
    }
    json!({"reflexes": items, "count": items.len()})
}

pub fn try_classify_via_reflex(
    state: &ControlState,
    text: &str,
    aliases: &[crate::mission_workspace::WorkspaceAlias],
) -> Option<Value> {
    let alias_json: Vec<Value> = aliases.iter().map(|a| json!({"alias": a.alias, "mode": a.mode})).collect();
    let ReflexExecOutcome::Hit { output, latency_ms, .. } = try_execute_active_reflex(
        state,
        "nl-intent-router",
        &json!({"text": text, "aliases": alias_json}),
        "active",
    ) else {
        return None;
    };
    let obj = output.as_object()?;
    let is_m = obj.get("is_mission").and_then(|v| v.as_bool()).unwrap_or(false);
    let blocked = obj.get("blocked").and_then(|v| v.as_bool()).unwrap_or(false);
    let conf = obj.get("confidence").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let ws_mode = obj.get("workspace_mode").and_then(|v| v.as_str()).unwrap_or("isolated");
    let auto_exec = is_m && !blocked && conf >= 0.80 && ws_mode != "worktree";
    let needs_conf = is_m && !blocked && !auto_exec && conf >= 0.60;
    Some(json!({
        "is_mission": is_m, "blocked": blocked, "confidence": conf,
        "worker": obj.get("worker").and_then(|v| v.as_str()).unwrap_or("auto"),
        "workspace_alias": obj.get("workspace_alias").and_then(|v| v.as_str()).unwrap_or(""),
        "workspace_mode": ws_mode,
        "clean_prompt": obj.get("clean_prompt").and_then(|v| v.as_str()).unwrap_or(text),
        "reason_zh": obj.get("reason_zh").and_then(|v| v.as_str()).unwrap_or(""),
        "auto_execute": auto_exec, "needs_confirm": needs_conf,
        "classified_by": "reflex:nl-intent-router", "latency_ms": latency_ms,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo_root_for_tests() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..")
    }

    #[test]
    fn both_production_reflex_packs_pass_all_five_gates() {
        let root = repo_root_for_tests();
        for slug in ["nl-intent-router", "gmail-triage-digest"] {
            let res = verify_reflex_pack_all_gates(&root, &compiled_root(&root).join(slug), true);
            assert_eq!(res["all_passed"], true, "{slug} failed gates: {res}");
            assert_eq!(res["soft_hurt"], 0.0);
        }
    }

    #[test]
    fn invariants_catch_silent_drift_and_rfc2047_leak() {
        let root = repo_root_for_tests();
        let inv = compiled_root(&root).join("gmail-triage-digest").join("invariants.py");
        let input = json!({"items": [{"sender": "a@b.com", "subject": "=?UTF-8?q?ACE_Music?="}]});
        let silent_drop = json!({"items": []});
        assert!(run_invariants_check(&inv, &input, &silent_drop).unwrap_err().contains("silent item drop"));
        let leak = json!({"items": [{"sender": "a@b.com", "subject": "=?UTF-8?q?ACE_Music?=", "category": "newsletter", "urgent": false}]});
        assert!(run_invariants_check(&inv, &input, &leak).unwrap_err().contains("RFC 2047"));
    }

    #[test]
    fn quarantined_pack_is_refused_in_active_mode() {
        let tmp = std::env::temp_dir().join(format!("ga-rfx-q-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        fs::write(tmp.join("spec_or_rules.json"), json!({
            "slug": "q-test", "kind": "action", "version": 1, "status": "quarantined", "description": "test"
        }).to_string()).unwrap();
        fs::write(tmp.join("code.py"), "print('{}')").unwrap();
        fs::write(tmp.join("invariants.py"), "print('{\"ok\": true}')").unwrap();
        let pack = load_reflex_pack_dir(&tmp).unwrap();
        assert!(matches!(execute_pack_inner(&pack, &json!({}), true), ReflexExecOutcome::Error { .. }));
        let _ = fs::remove_dir_all(&tmp);
    }
}
