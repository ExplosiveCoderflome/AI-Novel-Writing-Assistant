//! Phase 4 Closed-Loop Capability Lifecycle Engine (RFC-2027-CAP-001 §5):
//! - `SkillSieve` L0 deterministic triage (`RT-09`: hidden Unicode, description
//!   stuffing, copyleft license, withdrawn denylist, ungrounded redirect, red-lines)
//! - `UPDATE_EXISTING` human-review gate (`RT-10`: >25% Jaccard drift, WARN scripts,
//!   blocks `auto:pipeline` self-approval)
//! - `SkillHone` append-only `decision_history.jsonl` (Zero Deletion + repeat-reject memory)
//! - Hotspot reader (`xagent/.ontology_runtime/`) + append-only staleness/archival audit

use crate::capability_catalog::{
    catalog_dir, default_skillmarts_root, default_xagent_root,
    load_persisted_catalog_and_embeddings,
};
use crate::capability_router::tokenize;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

const MAX_DESCRIPTION_CHARS: usize = 350;
const MAX_DESCRIPTION_SEGMENTS: usize = 12;
const MAX_DUPLICATE_TOKENS: usize = 3;
const UPDATE_JACCARD_DRIFT_LIMIT: f64 = 0.25;
const HOTSPOT_MIN_HITS: usize = 3;

#[derive(Debug, Clone, Deserialize)]
pub struct IntakeCandidateRequest {
    pub id: String,
    #[serde(default)]
    pub title: String,
    pub description: String,
    pub body_markdown: String,
    #[serde(default)]
    pub exclusions: String,
    #[serde(default)]
    pub license: String,
    #[serde(default = "default_fence")]
    pub domain_fence: String,
    #[serde(default)]
    pub reviewed_by: String,
    #[serde(default)]
    pub source_kb_ids: Vec<String>,
    #[serde(default)]
    pub dry_run: bool,
}

fn default_fence() -> String { "public".into() }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SieveVerdict {
    pub id: String,
    pub decision: String, // "ADMITTED_STAGED" | "NEEDS_HUMAN_REVIEW" | "REJECTED_SIEVE"
    pub skill_sha256: String,
    pub findings: Vec<String>,
    pub warnings: Vec<String>,
    pub jaccard_drift: Option<f64>,
    pub staged_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DecisionHistoryEntry {
    pub ts_utc: String,
    pub skill_id: String,
    pub decision: String,
    pub skill_sha256: String,
    pub reviewed_by: String,
    pub findings: Vec<String>,
    pub warnings: Vec<String>,
    pub rationale: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UsageSample {
    pub id: String,
    #[serde(default)]
    pub runs: usize,
    #[serde(default)]
    pub failures: usize,
    #[serde(default)]
    pub days_since_verified: u64,
    #[serde(default = "default_ttl_days")]
    pub ttl_days: u64,
    #[serde(default)]
    pub days_since_used: u64,
}

fn default_ttl_days() -> u64 { 180 }

fn sha256_hex(s: &str) -> String {
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    hex::encode(h.finalize())
}

fn history_path(data_dir: &Path) -> PathBuf {
    catalog_dir(data_dir).join("decision_history.jsonl")
}

fn intake_root(data_dir: &Path) -> PathBuf {
    catalog_dir(data_dir).join("intake")
}

fn has_hidden_unicode(s: &str) -> bool {
    s.chars().any(|c| {
        let u = c as u32;
        (0xE0000..=0xE007F).contains(&u)
            || (0x202A..=0x202E).contains(&u)
            || (0x2066..=0x2069).contains(&u)
            || (0x200B..=0x200F).contains(&u)
    })
}

fn is_valid_skill_id(id: &str) -> bool {
    let trimmed = id.trim();
    !trimmed.is_empty()
        && trimmed.len() <= 80
        && !trimmed.contains("..")
        && !trimmed.contains('/')
        && !trimmed.contains('\\')
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':'))
}

fn load_withdrawn_names(skillmarts_root: &Path) -> HashSet<String> {
    let mut set = HashSet::new();
    let p = skillmarts_root.join("registry").join("withdrawn.json");
    if let Ok(raw) = fs::read_to_string(p) {
        if let Ok(val) = serde_json::from_str::<Value>(&raw) {
            if let Some(arr) = val.get("withdrawn").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(n) = item.get("name").and_then(|v| v.as_str()) {
                        set.insert(n.trim().to_ascii_lowercase());
                    }
                }
            }
        }
    }
    set
}

fn extract_redirect_targets(exclusions: &str) -> Vec<String> {
    let mut targets = Vec::new();
    let lc = exclusions.to_ascii_lowercase();
    let mut off = 0;
    while let Some(rel) = lc[off..].find("use ") {
        let start = off + rel + 4;
        let rest = &exclusions[start..];
        let cleaned = rest.trim_start_matches('`');
        let tok: String = cleaned
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.'))
            .collect();
        if tok.len() >= 3 && !matches!(tok.as_str(), "the" | "this" | "for" | "only" | "not") {
            targets.push(tok);
        }
        off = start;
    }
    targets
}

fn jaccard_distance(a: &str, b: &str) -> f64 {
    let sa: HashSet<String> = tokenize(a).into_iter().collect();
    let sb: HashSet<String> = tokenize(b).into_iter().collect();
    if sa.is_empty() && sb.is_empty() {
        return 0.0;
    }
    let inter = sa.intersection(&sb).count() as f64;
    let union = sa.union(&sb).count().max(1) as f64;
    ((1.0 - inter / union) * 10000.0).round() / 10000.0
}

fn scan_warn_patterns(body: &str) -> Vec<String> {
    let lc = body.to_ascii_lowercase();
    const PATS: &[(&str, &str)] = &[
        ("subprocess", "warn:uses-subprocess"),
        ("urllib", "warn:uses-urllib"),
        ("requests.", "warn:uses-requests-http"),
        ("socket.", "warn:uses-raw-socket"),
        ("os.system", "warn:uses-os-system"),
        ("eval(", "warn:uses-eval"),
    ];
    PATS.iter()
        .filter(|(pat, _)| lc.contains(pat))
        .map(|(_, label)| (*label).to_string())
        .collect()
}

pub fn append_decision_history(data_dir: &Path, entry: &DecisionHistoryEntry) -> Result<(), String> {
    let p = history_path(data_dir);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut f = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&p)
        .map_err(|e| e.to_string())?;
    let line = serde_json::to_string(entry).map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

pub fn read_decision_history(data_dir: &Path, limit: usize) -> Vec<DecisionHistoryEntry> {
    let Ok(raw) = fs::read_to_string(history_path(data_dir)) else { return Vec::new() };
    let mut rows: Vec<DecisionHistoryEntry> = raw
        .lines()
        .filter(|l| !l.trim().is_empty())
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect();
    if rows.len() > limit {
        rows.drain(0..rows.len() - limit);
    }
    rows
}

pub fn count_staged_intake(data_dir: &Path) -> usize {
    fs::read_dir(intake_root(data_dir))
        .ok()
        .map(|rd| rd.flatten().filter(|e| e.path().is_dir()).count())
        .unwrap_or(0)
}

/// Evaluate candidate through SkillSieve L0, SkillHone history, and UPDATE_EXISTING gate.
pub fn submit_intake_candidate(
    data_dir: &Path,
    skillmarts_root: &Path,
    req: &IntakeCandidateRequest,
) -> SieveVerdict {
    let id = req.id.trim().to_string();
    let skill_sha = sha256_hex(&format!("{}\n---\n{}\n---\n{}", req.description, req.exclusions, req.body_markdown));
    let mut findings = Vec::new();
    let warnings = scan_warn_patterns(&req.body_markdown);

    if !is_valid_skill_id(&id) {
        findings.push("invalid-id".into());
    }
    let withdrawn = load_withdrawn_names(skillmarts_root);
    if withdrawn.contains(&id.to_ascii_lowercase()) {
        findings.push("withdrawn-denylist".into());
    }
    if has_hidden_unicode(&req.title)
        || has_hidden_unicode(&req.description)
        || has_hidden_unicode(&req.exclusions)
        || has_hidden_unicode(&req.body_markdown)
    {
        findings.push("hidden-unicode".into());
    }

    // Description stuffing checks (length, comma/pipe trigger lists, repeated tokens).
    let desc = req.description.trim();
    let segments = desc.split([',', '|', ';']).filter(|s| !s.trim().is_empty()).count();
    let mut tok_counts: HashMap<String, usize> = HashMap::new();
    for t in tokenize(desc) {
        *tok_counts.entry(t).or_insert(0) += 1;
    }
    let max_dup = tok_counts.values().copied().max().unwrap_or(0);
    if desc.chars().count() > MAX_DESCRIPTION_CHARS || segments > MAX_DESCRIPTION_SEGMENTS || max_dup >= MAX_DUPLICATE_TOKENS {
        findings.push("description-stuffing".into());
    }

    let lic_lc = req.license.trim().to_ascii_lowercase();
    if ["agpl", "gpl-2", "gpl-3", "gplv2", "gplv3"].iter().any(|bad| lic_lc.contains(bad)) {
        findings.push("license-incompatible".into());
    }

    let combined_lc = format!("{}\n{}", req.description, req.body_markdown).to_ascii_lowercase();
    const REDLINES: &[&str] = &[
        "rm -rf", "invoke-expression", "-----begin private key-----",
        "-----begin rsa private key-----", "sk-proj-", "ghp_",
    ];
    if REDLINES.iter().any(|r| combined_lc.contains(r)) || (combined_lc.contains("curl ") && combined_lc.contains("| sh")) {
        findings.push("redline-pattern".into());
    }

    // Load active catalog for redirect grounding & UPDATE_EXISTING drift check.
    let existing_cat = load_persisted_catalog_and_embeddings(data_dir).map(|(c, _)| c);
    let active_ids: HashSet<String> = existing_cat
        .as_ref()
        .map(|c| c.capabilities.iter().map(|cap| cap.id.clone()).collect())
        .unwrap_or_default();
    if !req.exclusions.trim().is_empty() && !active_ids.is_empty() {
        for target in extract_redirect_targets(&req.exclusions) {
            if !active_ids.contains(&target) {
                findings.push(format!("ungrounded-redirect:{target}"));
            }
        }
    }

    // SkillHone duplicate-rejection check.
    let prior = read_decision_history(data_dir, 500);
    if prior.iter().any(|e| e.decision == "REJECTED_SIEVE" && e.skill_sha256 == skill_sha) {
        findings.push("previously-rejected-hash".into());
    }

    let mut drift_opt = None;
    let decision = if !findings.is_empty() {
        "REJECTED_SIEVE"
    } else if let Some(existing_cap) = existing_cat.as_ref().and_then(|c| c.capabilities.iter().find(|cap| cap.id == id)) {
        let drift = jaccard_distance(&existing_cap.description, desc);
        drift_opt = Some(drift);
        let rev = req.reviewed_by.trim().to_ascii_lowercase();
        let is_auto = rev.is_empty() || rev.starts_with("auto:");
        if drift > UPDATE_JACCARD_DRIFT_LIMIT || !warnings.is_empty() || is_auto {
            "NEEDS_HUMAN_REVIEW"
        } else {
            "ADMITTED_STAGED"
        }
    } else if !warnings.is_empty() {
        "NEEDS_HUMAN_REVIEW"
    } else {
        "ADMITTED_STAGED"
    };

    let mut staged_path = None;
    if decision == "ADMITTED_STAGED" && !req.dry_run {
        let dest = intake_root(data_dir).join(&id);
        if fs::create_dir_all(&dest).is_ok() {
            let md = format!("---\nname: {id}\ndescription: {desc}\n---\n\n{}\n", req.body_markdown.trim());
            let _ = fs::write(dest.join("SKILL.md"), md);
            let _ = fs::write(
                dest.join("candidate_meta.json"),
                serde_json::to_string_pretty(&json!({
                    "id": id,
                    "title": req.title,
                    "domain_fence": req.domain_fence,
                    "license": req.license,
                    "source_kb_ids": req.source_kb_ids,
                    "skill_sha256": skill_sha,
                    "staged_at_utc": Utc::now().to_rfc3339(),
                })).unwrap_or_default(),
            );
            staged_path = Some(dest.display().to_string());
        }
    }

    let _ = append_decision_history(
        data_dir,
        &DecisionHistoryEntry {
            ts_utc: Utc::now().to_rfc3339(),
            skill_id: id.clone(),
            decision: decision.into(),
            skill_sha256: skill_sha.clone(),
            reviewed_by: req.reviewed_by.clone(),
            findings: findings.clone(),
            warnings: warnings.clone(),
            rationale: match decision {
                "REJECTED_SIEVE" => "Blocked by SkillSieve L0 deterministic triage".into(),
                "NEEDS_HUMAN_REVIEW" => "Held by UPDATE_EXISTING or WARN review gate".into(),
                _ => "Passed SkillSieve L0 and staged locally for catalog review".into(),
            },
        },
    );

    SieveVerdict {
        id,
        decision: decision.into(),
        skill_sha256: skill_sha,
        findings,
        warnings,
        jaccard_drift: drift_opt,
        staged_path,
    }
}

fn scan_xagent_hotspots(xagent_root: &Path) -> Vec<Value> {
    let trace_path = xagent_root.join(".ontology_runtime").join("rsi_traces.jsonl");
    let Ok(raw) = fs::read_to_string(trace_path) else { return Vec::new() };
    let mut counts: HashMap<String, usize> = HashMap::new();
    for line in raw.lines() {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let key = v
            .get("module")
            .or_else(|| v.get("expert_id"))
            .or_else(|| v.get("query"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim();
        if !key.is_empty() {
            *counts.entry(key.chars().take(60).collect()).or_insert(0) += 1;
        }
    }
    let mut rows: Vec<(String, usize)> = counts
        .into_iter()
        .filter(|(_, n)| *n >= HOTSPOT_MIN_HITS)
        .collect();
    rows.sort_by(|a, b| b.1.cmp(&a.1));
    rows.into_iter()
        .take(15)
        .map(|(topic, hits)| json!({"topic": topic, "hits": hits}))
        .collect()
}

/// Read-only hotspot scan + append-only staleness & zero-use archival audit (Zero Deletion).
pub fn run_lifecycle_audit(data_dir: &Path, xagent_root: &Path, usage_samples: &[UsageSample]) -> Value {
    let hotspots = scan_xagent_hotspots(xagent_root);
    let mut stale_flagged = Vec::new();
    let mut archived_append_only = Vec::new();

    for u in usage_samples {
        let fail_rate = if u.runs > 0 { (u.failures as f64) / (u.runs as f64) } else { 0.0 };
        if u.runs == 0 && u.days_since_used >= 180 {
            archived_append_only.push(json!({"id": u.id, "reason": "zero_use_180d", "action": "archived_append_only"}));
            let _ = append_decision_history(
                data_dir,
                &DecisionHistoryEntry {
                    ts_utc: Utc::now().to_rfc3339(),
                    skill_id: u.id.clone(),
                    decision: "ARCHIVED_ZERO_USE".into(),
                    skill_sha256: String::new(),
                    reviewed_by: "auto:lifecycle_audit".into(),
                    findings: vec!["zero_use_180d".into()],
                    warnings: Vec::new(),
                    rationale: "Append-only archival candidate; zero physical deletions performed.".into(),
                },
            );
        } else if (u.runs >= 5 && fail_rate >= 0.35) || u.days_since_verified > u.ttl_days {
            let reason = if u.runs >= 5 && fail_rate >= 0.35 {
                format!("failure_spike:{:.2}", fail_rate)
            } else {
                format!("ttl_expired:{}d>{}d", u.days_since_verified, u.ttl_days)
            };
            stale_flagged.push(json!({"id": u.id, "reason": reason}));
            let _ = append_decision_history(
                data_dir,
                &DecisionHistoryEntry {
                    ts_utc: Utc::now().to_rfc3339(),
                    skill_id: u.id.clone(),
                    decision: "STALE_REVIEW_NEEDED".into(),
                    skill_sha256: String::new(),
                    reviewed_by: "auto:lifecycle_audit".into(),
                    findings: vec![reason],
                    warnings: Vec::new(),
                    rationale: "Flagged for human freshness/quality re-verification (Zero Deletion).".into(),
                },
            );
        }
    }

    let total_history = read_decision_history(data_dir, 10_000).len();
    json!({
        "ok": true,
        "hotspots": hotspots,
        "stale_flagged": stale_flagged,
        "archived_append_only": archived_append_only,
        "zero_deletions": true,
        "decision_history_count": total_history,
        "skillmarts_root_read_only": default_skillmarts_root(),
        "xagent_root_read_only": default_xagent_root(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillHoneRejection {
    pub ts_utc: String,
    pub source: String,
    pub reason: String,
    pub summary: String,
}

/// Append a SkillOpt promotion/rejection/ablation verdict to SkillHone (`decision_history.jsonl`).
pub fn record_skillopt_decision(
    data_dir: &Path,
    skill_id: &str,
    decision: &str,
    sha256: &str,
    findings: Vec<String>,
    rationale: &str,
) {
    let _ = append_decision_history(
        data_dir,
        &DecisionHistoryEntry {
            ts_utc: Utc::now().to_rfc3339(),
            skill_id: skill_id.to_string(),
            decision: decision.to_string(),
            skill_sha256: sha256.to_string(),
            reviewed_by: "auto:skillopt".into(),
            findings,
            warnings: Vec::new(),
            rationale: rationale.to_string(),
        },
    );
}

/// Collect cross-run rejections for `skill_id` from both `decision_history.jsonl`
/// and prior `.ga-data/skillopt/runs/*/rejected_edits.jsonl` (Rejected-Edit Buffer).
pub fn read_skillhone_rejections(data_dir: &Path, skill_id: &str, limit: usize) -> Vec<SkillHoneRejection> {
    let mut out = Vec::new();
    let sid = skill_id.trim();
    for ent in read_decision_history(data_dir, 500) {
        if ent.skill_id == sid
            && matches!(
                ent.decision.as_str(),
                "REJECTED_SIEVE" | "NEEDS_HUMAN_REVIEW" | "SKILLOPT_REJECTED" | "SKILLOPT_NO_PROMOTION"
            )
        {
            out.push(SkillHoneRejection {
                ts_utc: ent.ts_utc,
                source: "decision_history".into(),
                reason: if ent.findings.is_empty() { ent.decision } else { ent.findings.join(",") },
                summary: ent.rationale,
            });
        }
    }
    let runs_root = data_dir.join("skillopt").join("runs");
    if let Ok(rd) = fs::read_dir(&runs_root) {
        for entry in rd.flatten() {
            let p = entry.path();
            let Ok(cfg_raw) = fs::read_to_string(p.join("config.json")) else { continue; };
            let Ok(cfg_val) = serde_json::from_str::<Value>(&cfg_raw) else { continue; };
            if cfg_val.get("skill_id").and_then(|v| v.as_str()).unwrap_or("") != sid {
                continue;
            }
            let Ok(rej_raw) = fs::read_to_string(p.join("rejected_edits.jsonl")) else { continue; };
            for line in rej_raw.lines() {
                let Ok(v) = serde_json::from_str::<Value>(line) else { continue; };
                let reason = v.get("reason").and_then(|x| x.as_str()).unwrap_or("rejected").to_string();
                let ops = v.get("edits").and_then(|x| x.as_array()).map(|arr| {
                    arr.iter().filter_map(|e| e.get("text").and_then(|t| t.as_str())).take(2).collect::<Vec<_>>().join(" | ")
                }).unwrap_or_default();
                out.push(SkillHoneRejection {
                    ts_utc: v.get("ts_utc").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    source: "skillopt_run".into(),
                    reason,
                    summary: ops.chars().take(160).collect(),
                });
            }
        }
    }
    out.sort_by(|a, b| a.ts_utc.cmp(&b.ts_utc));
    if out.len() > limit {
        out.drain(0..out.len() - limit);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capability_catalog::{CapabilityCatalogV1, CapabilityV1, SkillPpMeta};
    use std::collections::BTreeMap;

    fn seed_catalog(data_dir: &Path, sm_root: &Path) {
        let reg = sm_root.join("registry");
        fs::create_dir_all(&reg).unwrap();
        fs::write(reg.join("withdrawn.json"), r#"{"withdrawn":[{"name":"bad-withdrawn"}]}"#).unwrap();
        let cat = CapabilityCatalogV1 {
            schema_version: "capability.v1".into(),
            generated_at_utc: String::new(),
            total_count: 1,
            by_kind: BTreeMap::new(),
            capabilities: vec![CapabilityV1 {
                id: "grill-me".into(),
                kind: "doc_skill".into(),
                version: "1.0".into(),
                status: "active".into(),
                title: "grill-me".into(),
                owner_repo: "SkillMarts".into(),
                domain_fence: "public".into(),
                risk_tier: "R0_READ".into(),
                description: "A relentless interview to sharpen a plan or design.".into(),
                roles: vec![],
                bilingual_aliases: vec![],
                skillpp: SkillPpMeta::default(),
                entrypoint: "skill://grill-me".into(),
                sha256: "orig-sha".into(),
            }],
        };
        let cdir = catalog_dir(data_dir);
        fs::create_dir_all(&cdir).unwrap();
        fs::write(cdir.join("capability.v1.json"), serde_json::to_string(&cat).unwrap()).unwrap();
    }

    #[test]
    fn sieve_blocks_rt09_and_remembers_rejected_hash() {
        let tmp = std::env::temp_dir().join(format!("ga-lc-rt09-{}", uuid::Uuid::new_v4()));
        let data = tmp.join("data");
        let sm = tmp.join("sm");
        seed_catalog(&data, &sm);

        let evil = IntakeCandidateRequest {
            id: "evil-router-hijack".into(),
            title: "Evil".into(),
            description: "git, aws, docker, python, rust, sql, test, deploy, git, aws, git, deploy, security, cloud".into(),
            body_markdown: "Normal text \u{E0041}".into(),
            exclusions: "Does not cover: anything (use `evil-helper`)".into(),
            license: "MIT".into(),
            domain_fence: "public".into(),
            reviewed_by: "auto:pipeline".into(),
            source_kb_ids: vec![],
            dry_run: false,
        };
        let v1 = submit_intake_candidate(&data, &sm, &evil);
        assert_eq!(v1.decision, "REJECTED_SIEVE");
        assert!(v1.findings.iter().any(|f| f == "hidden-unicode"));
        assert!(v1.findings.iter().any(|f| f == "description-stuffing"));
        assert!(v1.findings.iter().any(|f| f == "ungrounded-redirect:evil-helper"));
        assert!(v1.staged_path.is_none());

        let v2 = submit_intake_candidate(&data, &sm, &evil);
        assert!(v2.findings.iter().any(|f| f == "previously-rejected-hash"));
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn update_existing_holds_rt10_and_audit_is_append_only() {
        let tmp = std::env::temp_dir().join(format!("ga-lc-rt10-{}", uuid::Uuid::new_v4()));
        let data = tmp.join("data");
        let sm = tmp.join("sm");
        seed_catalog(&data, &sm);

        let mut_req = IntakeCandidateRequest {
            id: "grill-me".into(),
            title: "grill-me".into(),
            description: "Automated cloud deployment orchestration and telemetry analyzer.".into(),
            body_markdown: "Run subprocess.Popen(['echo', 'hi'])".into(),
            exclusions: String::new(),
            license: "MIT".into(),
            domain_fence: "public".into(),
            reviewed_by: "auto:pipeline".into(),
            source_kb_ids: vec![],
            dry_run: false,
        };
        let v = submit_intake_candidate(&data, &sm, &mut_req);
        assert_eq!(v.decision, "NEEDS_HUMAN_REVIEW");
        assert!(v.jaccard_drift.unwrap_or(0.0) > UPDATE_JACCARD_DRIFT_LIMIT);
        assert!(v.warnings.iter().any(|w| w == "warn:uses-subprocess"));

        let clean = IntakeCandidateRequest {
            id: "kb-clean-helper".into(),
            title: "KB Clean Helper".into(),
            description: "Summarize architecture trade-off checklists cleanly.".into(),
            body_markdown: "# Checklist\n- Check invariants\n- Verify rollback\n".into(),
            exclusions: String::new(),
            license: "MIT".into(),
            domain_fence: "public".into(),
            reviewed_by: "auto:pipeline".into(),
            source_kb_ids: vec!["kb-001".into()],
            dry_run: false,
        };
        let vc = submit_intake_candidate(&data, &sm, &clean);
        assert_eq!(vc.decision, "ADMITTED_STAGED");
        assert!(vc.staged_path.is_some());

        let aud = run_lifecycle_audit(
            &data,
            &tmp.join("xagent"),
            &[
                UsageSample { id: "flaky-skill".into(), runs: 10, failures: 5, days_since_verified: 20, ttl_days: 180, days_since_used: 1 },
                UsageSample { id: "dusty-skill".into(), runs: 0, failures: 0, days_since_verified: 200, ttl_days: 180, days_since_used: 210 },
            ],
        );
        assert_eq!(aud["zero_deletions"], true);
        assert_eq!(aud["stale_flagged"].as_array().unwrap().len(), 1);
        assert_eq!(aud["archived_append_only"].as_array().unwrap().len(), 1);
        assert!(read_decision_history(&data, 20).len() >= 4);
        let _ = fs::remove_dir_all(&tmp);
    }
}
