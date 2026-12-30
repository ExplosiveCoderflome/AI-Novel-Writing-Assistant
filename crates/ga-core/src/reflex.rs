//! Deterministic primitives for the v2.0.0 `ReflexPack v1` compiler & Skill++ router.

use crate::sandbox::{scan_skill_source, SkillSpectorVerdict};
use serde::{Deserialize, Serialize};

pub const SOFT_MAX_CODE_BYTES: usize = 5_120;
pub const HARD_MAX_CODE_BYTES: usize = 12_288;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReflexKind {
    Action,
    Cognitive,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReflexStatus {
    Draft,
    Shadow,
    Active,
    Quarantined,
    Superseded,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReflexSpec {
    pub slug: String,
    pub kind: ReflexKind,
    pub version: i64,
    pub status: ReflexStatus,
    pub description: String,
    #[serde(default)]
    pub triggers: Vec<String>,
    #[serde(default)]
    pub negative_triggers: Vec<String>,
    #[serde(default)]
    pub network_allowed: bool,
    #[serde(default = "default_max_runtime_ms")]
    pub max_runtime_ms: u64,
    #[serde(default = "default_spot_check_every")]
    pub spot_check_every: u64,
    #[serde(default = "default_fallback_engine")]
    pub fallback_engine: String,
    #[serde(default = "default_tokens_saved")]
    pub est_tokens_saved: i64,
    #[serde(default)]
    pub source_recipe_name: String,
}

fn default_max_runtime_ms() -> u64 {
    2_000
}
fn default_spot_check_every() -> u64 {
    20
}
fn default_fallback_engine() -> String {
    "relay".into()
}
fn default_tokens_saved() -> i64 {
    450
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CodeSafetyFinding {
    pub rule: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoutingEvalCase {
    pub id: String,
    pub query: String,
    pub expect_match: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RoutingReport {
    pub total: usize,
    pub passed: usize,
    pub accuracy: f64,
    pub collisions: Vec<String>,
    pub zero_interference: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PromotionDecision {
    pub approved: bool,
    pub soft_hurt: f64,
    pub reasons: Vec<String>,
}

/// Gate A: Enforce byte cap, SkillSpector checks, and strict Python static safety rules.
pub fn verify_reflex_code_safety(
    filename: &str,
    code: &str,
    network_allowed: bool,
) -> Result<(), Vec<CodeSafetyFinding>> {
    let mut findings = Vec::new();
    if code.trim().is_empty() {
        findings.push(CodeSafetyFinding {
            rule: "empty_code".into(),
            detail: "reflex code.py cannot be empty".into(),
        });
    }
    if code.len() > HARD_MAX_CODE_BYTES {
        findings.push(CodeSafetyFinding {
            rule: "code_bloat_cap".into(),
            detail: format!("code size {} exceeds hard cap {} bytes", code.len(), HARD_MAX_CODE_BYTES),
        });
    }
    if let SkillSpectorVerdict::Blocked(list) = scan_skill_source(filename, code) {
        for f in list {
            findings.push(CodeSafetyFinding {
                rule: f.rule,
                detail: f.snippet,
            });
        }
    }

    let lc = code.to_ascii_lowercase();
    const ALWAYS_BLOCKED: &[(&str, &str)] = &[
        ("subprocess_import", "import subprocess"),
        ("subprocess_from", "from subprocess"),
        ("os_system", "os.system("),
        ("os_popen", "os.popen("),
        ("os_remove", "os.remove("),
        ("os_unlink", "os.unlink("),
        ("shutil_rmtree", "shutil.rmtree("),
        ("dynamic_eval", "eval("),
        ("dynamic_exec", "exec("),
        ("dynamic_import", "__import__("),
        ("ctypes_usage", "import ctypes"),
        ("winreg_usage", "import winreg"),
        ("smtp_forbidden", "smtplib"),
        ("protected_eval_dir", "eval/"),
        ("protected_eval_win", "eval\\"),
        ("protected_ga_data", ".ga-data"),
    ];
    for &(rule, pat) in ALWAYS_BLOCKED {
        if lc.contains(pat) {
            findings.push(CodeSafetyFinding {
                rule: rule.into(),
                detail: format!("{filename}: forbidden pattern '{pat}'"),
            });
        }
    }
    if !network_allowed {
        const NET_BLOCKED: &[(&str, &str)] = &[
            ("network_socket", "import socket"),
            ("network_urllib", "urllib"),
            ("network_requests", "import requests"),
            ("network_http_client", "http.client"),
            ("network_httpx", "httpx"),
        ];
        for &(rule, pat) in NET_BLOCKED {
            if lc.contains(pat) {
                findings.push(CodeSafetyFinding {
                    rule: rule.into(),
                    detail: format!("{filename}: outbound network pattern '{pat}' blocked"),
                });
            }
        }
    }
    if findings.is_empty() {
        Ok(())
    } else {
        Err(findings)
    }
}

fn match_score(query_lc: &str, trigger: &str) -> f64 {
    let t = trigger.trim().to_ascii_lowercase();
    if t.is_empty() {
        return 0.0;
    }
    if query_lc.contains(&t) {
        return 0.65 + (t.chars().count().min(30) as f64) * 0.01;
    }
    let tokens: Vec<&str> = t.split_whitespace().filter(|w| w.len() >= 2).collect();
    if tokens.is_empty() {
        return 0.0;
    }
    let hits = tokens.iter().filter(|w| query_lc.contains(**w)).count();
    if hits == 0 {
        0.0
    } else {
        hits as f64 / tokens.len() as f64
    }
}

/// Pure deterministic Skill++ router honoring negative triggers and tie abstention.
pub fn route_reflex<'a>(query: &str, packs: &'a [ReflexSpec]) -> Option<(&'a ReflexSpec, f64)> {
    let q_lc = query.trim().to_ascii_lowercase();
    if q_lc.is_empty() {
        return None;
    }
    let mut scored: Vec<(&ReflexSpec, f64)> = Vec::new();
    for pack in packs {
        if pack.status != ReflexStatus::Active {
            continue;
        }
        let excluded = pack
            .negative_triggers
            .iter()
            .any(|neg| !neg.trim().is_empty() && q_lc.contains(&neg.trim().to_ascii_lowercase()));
        if excluded {
            continue;
        }
        let best = pack
            .triggers
            .iter()
            .map(|tr| match_score(&q_lc, tr))
            .fold(0.0_f64, f64::max);
        if best >= 0.50 {
            scored.push((pack, best));
        }
    }
    scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let (top_pack, top_score) = *scored.first()?;
    if let Some((_, second_score)) = scored.get(1) {
        if (top_score - second_score).abs() < 0.05 {
            // Abstain on ambiguous routing tie rather than silently misrouting.
            return None;
        }
    }
    Some((top_pack, top_score))
}

/// Gate D: Evaluate Skill++ routing across all packs to detect collisions and interference.
pub fn evaluate_global_routing(
    packs: &[ReflexSpec],
    cases: &[(String, RoutingEvalCase)],
) -> RoutingReport {
    let mut passed = 0usize;
    let mut collisions = Vec::new();
    for (owner_slug, case) in cases {
        let picked = route_reflex(&case.query, packs).map(|(p, _)| p.slug.as_str());
        if case.expect_match {
            if picked == Some(owner_slug.as_str()) {
                passed += 1;
            } else {
                collisions.push(format!(
                    "case {}: expected '{}', got '{}'",
                    case.id,
                    owner_slug,
                    picked.unwrap_or("none")
                ));
            }
        } else if picked == Some(owner_slug.as_str()) {
            collisions.push(format!(
                "case {}: negative trigger leaked into '{}'",
                case.id, owner_slug
            ));
        } else {
            passed += 1;
        }
    }
    let total = cases.len();
    let accuracy = if total == 0 { 1.0 } else { passed as f64 / total as f64 };
    RoutingReport {
        total,
        passed,
        accuracy,
        zero_interference: collisions.is_empty(),
        collisions,
    }
}

/// Gate E + Zero-Forgetting promotion judge (deterministic code veto over all models).
pub fn evaluate_promotion_gates(
    code_bytes: usize,
    golden_pass: usize,
    golden_total: usize,
    routing_zero_interference: bool,
    avg_latency_ms: u64,
    max_runtime_ms: u64,
    brier_clear: bool,
) -> PromotionDecision {
    let mut reasons = Vec::new();
    let soft_hurt = if golden_total == 0 {
        1.0
    } else {
        (golden_total.saturating_sub(golden_pass)) as f64 / golden_total as f64
    };
    if code_bytes == 0 || code_bytes > HARD_MAX_CODE_BYTES {
        reasons.push(format!("code size {code_bytes} outside 1..={HARD_MAX_CODE_BYTES}"));
    }
    if golden_total == 0 {
        reasons.push("golden regression suite is empty".into());
    } else if golden_pass < golden_total {
        reasons.push(format!("zero-forgetting violated: {golden_pass}/{golden_total} (Soft-HURT={soft_hurt:.3})"));
    }
    if !routing_zero_interference {
        reasons.push("Skill++ routing interference detected".into());
    }
    if avg_latency_ms > max_runtime_ms {
        reasons.push(format!("avg latency {avg_latency_ms}ms exceeds limit {max_runtime_ms}ms"));
    }
    if !brier_clear {
        reasons.push("BrierBrake tripped".into());
    }
    PromotionDecision {
        approved: reasons.is_empty(),
        soft_hurt,
        reasons,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_pack(slug: &str, triggers: &[&str], negs: &[&str]) -> ReflexSpec {
        ReflexSpec {
            slug: slug.into(),
            kind: ReflexKind::Action,
            version: 1,
            status: ReflexStatus::Active,
            description: slug.into(),
            triggers: triggers.iter().map(|s| s.to_string()).collect(),
            negative_triggers: negs.iter().map(|s| s.to_string()).collect(),
            network_allowed: false,
            max_runtime_ms: 2_000,
            spot_check_every: 20,
            fallback_engine: "relay".into(),
            est_tokens_saved: 450,
            source_recipe_name: String::new(),
        }
    }

    #[test]
    fn code_safety_blocks_network_and_destructive_patterns() {
        assert!(verify_reflex_code_safety("code.py", "import json\nprint(json.dumps({'ok': True}))", false).is_ok());
        assert!(verify_reflex_code_safety("code.py", "import subprocess\n", false).is_err());
        assert!(verify_reflex_code_safety("code.py", "import urllib.request\n", false).is_err());
        assert!(verify_reflex_code_safety("code.py", "open('eval/gold.json')", false).is_err());
        assert!(verify_reflex_code_safety("code.py", "x = eval('1+1')", false).is_err());
        assert!(verify_reflex_code_safety("code.py", &"a".repeat(HARD_MAX_CODE_BYTES + 1), false).is_err());
    }

    #[test]
    fn skill_plus_plus_router_respects_negatives_and_collisions() {
        let p1 = mk_pack("gmail-triage", &["triage gmail inbox", "decode email subject"], &["send email", "delete email"]);
        let p2 = mk_pack("nl-router", &["classify intent", "route telegram prompt"], &["pure local"]);
        let packs = vec![p1.clone(), p2.clone()];

        assert_eq!(route_reflex("please triage gmail inbox", &packs).unwrap().0.slug, "gmail-triage");
        assert!(route_reflex("please triage gmail inbox and send email", &packs).is_none());

        let rep_ok = evaluate_global_routing(&packs, &[
            ("gmail-triage".into(), RoutingEvalCase { id: "r1".into(), query: "decode email subject".into(), expect_match: true }),
            ("gmail-triage".into(), RoutingEvalCase { id: "r2".into(), query: "send email now".into(), expect_match: false }),
        ]);
        assert!(rep_ok.zero_interference);

        let colliding = mk_pack("copycat", &["decode email subject"], &[]);
        let rep_bad = evaluate_global_routing(&[p1, colliding], &[
            ("gmail-triage".into(), RoutingEvalCase { id: "r3".into(), query: "decode email subject".into(), expect_match: true }),
        ]);
        assert!(!rep_bad.zero_interference);
    }

    #[test]
    fn promotion_gate_rejects_regression_and_bloat() {
        let ok = evaluate_promotion_gates(1200, 10, 10, true, 18, 2000, true);
        assert!(ok.approved && ok.soft_hurt == 0.0);

        let hurt = evaluate_promotion_gates(1200, 9, 10, true, 18, 2000, true);
        assert!(!hurt.approved && hurt.soft_hurt > 0.0);

        let bad_route = evaluate_promotion_gates(1200, 10, 10, false, 18, 2000, true);
        assert!(!bad_route.approved);

        let bloated = evaluate_promotion_gates(HARD_MAX_CODE_BYTES + 10, 10, 10, true, 18, 2000, true);
        assert!(!bloated.approved);
    }
}
