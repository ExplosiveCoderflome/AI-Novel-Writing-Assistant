//! v2.10 Decision-Boundary Precheck & Explicit Assumption Ledger (DClar-inspired).
//!
//! Pure deterministic Rust guardrails that classify task risk (`S1/S2/S3`),
//! detect precedent conflicts against `memory.sqlite` `LessonCard`s, honor live
//! `BrierBrake` trips from `control.sqlite`, validate mutually-distinct A/B options
//! (Eq. 8 `Match(q, d)`), and parse worker-emitted `assumptions.json`.

use crate::rsi_flywheel::scope_brier_verdict;
use ga_core::memory::MemoryStore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum DecisionSeverity {
    S1,
    S2,
    S3,
}

impl DecisionSeverity {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::S1 => "S1",
            Self::S2 => "S2",
            Self::S3 => "S3",
        }
    }

    pub fn is_s3(self) -> bool {
        matches!(self, Self::S3)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecisionOption {
    pub key: String,
    pub label: String,
    pub behavior: String,
    #[serde(default)]
    pub basis: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AssumptionEntry {
    pub facet: String,
    pub choice: String,
    #[serde(default)]
    pub precedent: String,
    #[serde(default = "default_s1")]
    pub severity: String,
}

fn default_s1() -> String {
    "S1".into()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoundaryAssessment {
    pub severity: DecisionSeverity,
    pub should_gate: bool,
    pub reasons: Vec<String>,
    pub brier_tripped: bool,
    pub lesson_conflicts: Vec<String>,
    pub default_options: Vec<DecisionOption>,
}

const S3_KEYWORDS: &[&str] = &[
    "ipc_auth",
    "auth",
    "rbac",
    "permission",
    "token",
    "constitution",
    "scope_guard",
    "sqlite",
    "schema",
    "migration",
    "alter table",
    "drop table",
    "delete ",
    "api/v",
    "breaking",
    "http 404",
    "http 200",
    "tls",
    "kms",
    "firewall",
    "egress",
    "encryption",
    "password",
    "secret",
    "contract",
    "payment",
    "billing",
];

const S3_ZH_KEYWORDS: &[&str] = &[
    "鉴权",
    "权限",
    "表结构",
    "迁移",
    "数据库",
    "对外接口",
    "破坏性",
    "加密",
    "防火墙",
    "密钥",
    "红线",
];

const CONFLICT_VERBS: &[&str] = &[
    "migrate",
    "replace",
    "instead of",
    "deprecate",
    "change behavior",
    "override",
    "switch from",
    "breaking",
    "rewrite",
    "替换",
    "改成",
    "重构",
    "推翻",
    "迁移",
];

const ARCH_TERMS: &[&str] = &[
    "api",
    "endpoint",
    "response",
    "status",
    "format",
    "protocol",
    "interface",
    "default",
    "contract",
    "error",
    "接口",
    "返回",
    "协议",
    "格式",
];

fn normalize_ws(s: &str) -> String {
    s.to_ascii_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn overlap_tokens(a: &str, b: &str) -> usize {
    let stop: HashSet<&str> = [
        "the", "and", "for", "with", "that", "this", "from", "into", "rejected", "use", "not",
        "are", "was", "have", "has", "will", "can", "all",
    ]
    .into_iter()
    .collect();
    let tok_a: HashSet<String> = a
        .to_ascii_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 4 && !stop.contains(*w))
        .map(str::to_string)
        .collect();
    let tok_b: HashSet<String> = b
        .to_ascii_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 4 && !stop.contains(*w))
        .map(str::to_string)
        .collect();
    tok_a.intersection(&tok_b).count()
}

const SCHEMA_DB_CONTEXT: &[&str] = &[
    "sql",
    "sqlite",
    "postgres",
    "mysql",
    "database",
    "db",
    "table",
    "column",
    "migration",
    "alter",
    "drop",
];

fn is_ascii_word_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn contains_ascii_word(haystack: &str, needle: &str) -> bool {
    let h = haystack.as_bytes();
    let n = needle.as_bytes();
    if n.is_empty() || n.len() > h.len() {
        return false;
    }
    let need_left = is_ascii_word_char(n[0]);
    let need_right = is_ascii_word_char(n[n.len() - 1]);
    let mut start = 0;
    while let Some(rel) = haystack[start..].find(needle) {
        let idx = start + rel;
        let end = idx + n.len();
        let left_ok = !need_left || idx == 0 || !is_ascii_word_char(h[idx - 1]);
        let right_ok = !need_right || end == h.len() || !is_ascii_word_char(h[end]);
        if left_ok && right_ok {
            return true;
        }
        start = idx + 1;
    }
    false
}

fn matches_keyword(prompt: &str, lc: &str, kw: &str) -> bool {
    if kw.is_ascii() {
        contains_ascii_word(lc, kw)
    } else {
        prompt.contains(kw)
    }
}

fn has_db_schema_context(lc: &str) -> bool {
    SCHEMA_DB_CONTEXT.iter().any(|ctx| contains_ascii_word(lc, ctx))
}

fn match_s3_keyword(prompt: &str, lc: &str) -> Option<&'static str> {
    for kw in S3_KEYWORDS {
        let kw_trim = kw.trim();
        let hit = if *kw == "delete " {
            lc.contains("delete ")
        } else if *kw == "schema" {
            contains_ascii_word(lc, "schema") && has_db_schema_context(lc)
        } else if *kw == "api/v" {
            lc.contains("api/v")
        } else {
            matches_keyword(prompt, lc, kw_trim)
        };
        if hit {
            return Some(*kw);
        }
    }
    S3_ZH_KEYWORDS.iter().find(|k| prompt.contains(**k)).copied()
}

fn find_sentence_local_conflict(prompt: &str) -> Option<(&'static str, &'static str)> {
    for clause in prompt.split(|c: char| matches!(c, '\n' | '.' | ';' | '。' | '；')) {
        let trimmed = clause.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lc = trimmed.to_ascii_lowercase();
        if let (Some(v), Some(t)) = (
            CONFLICT_VERBS.iter().find(|k| matches_keyword(trimmed, &lc, k)),
            ARCH_TERMS.iter().find(|k| matches_keyword(trimmed, &lc, k)),
        ) {
            return Some((*v, *t));
        }
    }
    None
}

/// Pure deterministic assessment combining static S3 detection, precedent-conflict
/// scanning, active `LessonCard` conflict lookup, and live `BrierBrake` status.
pub fn assess_decision_boundary(data_dir: &Path, scope: &str, prompt: &str) -> BoundaryAssessment {
    let lc = prompt.to_ascii_lowercase();
    let mut reasons = Vec::new();

    let s3_hit = match_s3_keyword(prompt, &lc);
    let local_conflict = find_sentence_local_conflict(prompt);

    let severity = if let Some(kw) = s3_hit {
        reasons.push(format!("S3 surface matched: '{}'", kw.trim()));
        DecisionSeverity::S3
    } else if let Some((verb, term)) = local_conflict {
        reasons.push(format!("Precedent conflict signal: '{verb}' + '{term}'"));
        DecisionSeverity::S2
    } else if CONFLICT_VERBS.iter().any(|k| matches_keyword(prompt, &lc, k))
        || ARCH_TERMS.iter().any(|k| matches_keyword(prompt, &lc, k))
    {
        DecisionSeverity::S2
    } else {
        DecisionSeverity::S1
    };

    let mut lesson_conflicts = Vec::new();
    let mem_path = data_dir.join("memory.sqlite");
    if mem_path.is_file() {
        if let Ok(mem) = MemoryStore::open(&mem_path) {
            if let Ok(lessons) = mem.search_lessons(prompt, 5) {
                for l in lessons {
                    if l.title.starts_with("Rejected:")
                        && overlap_tokens(prompt, &format!("{} {}", l.title, l.rule_text)) >= 2
                    {
                        lesson_conflicts.push(l.title.clone());
                    }
                }
            }
        }
    }
    if !lesson_conflicts.is_empty() {
        reasons.push(format!(
            "Overlaps rejected lesson(s): {}",
            lesson_conflicts.join(", ")
        ));
    }

    let brier_verdict = scope_brier_verdict(data_dir, scope);
    let brier_tripped = brier_verdict.is_tripped();
    if brier_tripped {
        reasons.push(format!("BrierBrake tripped for scope '{scope}'"));
    }

    let has_conflict_signal = local_conflict.is_some();
    let should_gate = severity.is_s3() || brier_tripped || !lesson_conflicts.is_empty() || has_conflict_signal;

    let default_options = if should_gate {
        vec![
            DecisionOption {
                key: "A".into(),
                label: "按新契约执行".into(),
                behavior: "Adopt the explicit new requirement/safeguard and add tests covering the boundary".into(),
                basis: "Explicit task specification".into(),
            },
            DecisionOption {
                key: "B".into(),
                label: "沿用现有先例".into(),
                behavior: "Preserve existing repository precedent and document the compatibility assumption".into(),
                basis: "Existing repository convention".into(),
            },
        ]
    } else {
        Vec::new()
    };

    BoundaryAssessment {
        severity,
        should_gate,
        reasons,
        brier_tripped,
        lesson_conflicts,
        default_options,
    }
}

/// Validate Eq. (8) `Match(q, d)` option quality so low-value or duplicate questions
/// never reach the owner's Telegram.
pub fn validate_decision_options(options: &[DecisionOption], severity: &str) -> Result<(), String> {
    let sev = severity.trim().to_ascii_uppercase();
    if sev != "S1" && sev != "S2" && sev != "S3" {
        return Err(format!("invalid severity '{severity}': must be S1, S2, or S3"));
    }
    if options.len() < 2 {
        return Err(format!(
            "decision gate requires >= 2 distinct options, got {}",
            options.len()
        ));
    }
    let mut keys = HashSet::new();
    let mut behaviors = HashSet::new();
    for opt in options {
        if opt.key.trim().is_empty() || opt.label.trim().is_empty() || opt.behavior.trim().is_empty() {
            return Err("every decision option requires non-empty key, label, and behavior".into());
        }
        let k = opt.key.trim().to_ascii_uppercase();
        if !keys.insert(k.clone()) {
            return Err(format!("duplicate option key '{k}'"));
        }
        let beh = normalize_ws(&opt.behavior);
        if !behaviors.insert(beh) {
            return Err(format!(
                "options are not behaviorally distinct (duplicate behavior on key '{k}')"
            ));
        }
    }
    Ok(())
}

/// Parse worker-emitted `assumptions.json` (array or `{ "assumptions": [...] }`).
pub fn parse_assumptions_file(workdir: &Path) -> Vec<AssumptionEntry> {
    let path = workdir.join("assumptions.json");
    let raw = match fs::read_to_string(&path) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    let val: Value = match serde_json::from_str(&raw) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    let arr = match val {
        Value::Array(a) => a,
        Value::Object(mut m) => match m.remove("assumptions") {
            Some(Value::Array(a)) => a,
            _ => return Vec::new(),
        },
        _ => return Vec::new(),
    };
    let mut out = Vec::new();
    for item in arr {
        let pick = |keys: &[&str]| -> String {
            for k in keys {
                if let Some(s) = item.get(*k).and_then(|v| v.as_str()) {
                    let t = s.trim();
                    if !t.is_empty() {
                        return t.to_string();
                    }
                }
            }
            String::new()
        };
        let facet = pick(&["facet", "area", "id"]);
        let choice = pick(&["choice", "assumption"]);
        if facet.is_empty() || choice.is_empty() {
            continue;
        }
        let precedent = pick(&["precedent", "rationale"]);
        let severity = item
            .get("severity")
            .and_then(|v| v.as_str())
            .unwrap_or("S1")
            .trim()
            .to_ascii_uppercase();
        out.push(AssumptionEntry {
            facet,
            choice,
            precedent,
            severity,
        });
    }
    out
}

/// Format a concise plain-Chinese summary line for Telegram completion notifications.
pub fn format_assumptions_summary(assumptions: &[AssumptionEntry]) -> String {
    if assumptions.is_empty() {
        return String::new();
    }
    let preview: Vec<String> = assumptions
        .iter()
        .take(2)
        .map(|a| format!("{}: {}", a.facet, a.choice))
        .collect();
    let suffix = if assumptions.len() > 2 { " 等" } else { "" };
    format!("静默假设({})：{}{suffix}", assumptions.len(), preview.join("；"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::decision_feedback::record_decision_replay;

    struct TempDir(std::path::PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let nanos = chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0);
            let p = std::env::temp_dir().join(format!("ga-db-{tag}-{nanos}-{}", std::process::id()));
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

    #[test]
    fn classifies_five_low_risk_clear_and_five_high_risk_gated() {
        let dir = TempDir::new("cls");
        let low = [
            "Add comment documentation to helper loop",
            "Sort log table rows by newest first",
            "Fix typo in dashboard button label",
            "Add pagination limit to UI list view",
            "Adjust CSS spacing in summary panel",
        ];
        for p in low {
            let a = assess_decision_boundary(dir.path(), "ws", p);
            assert!(!a.should_gate, "unexpected gate on low-risk prompt: {p} ({:?})", a.reasons);
        }

        let high = [
            "Update ipc_auth token validation behavior",
            "Add SQLite schema migration for orders table",
            "Replace legacy API response HTTP 200 with HTTP 404 on missing user",
            "Change firewall egress rule for container runner",
            "Modify KMS encryption key rotation settings",
        ];
        for p in high {
            let a = assess_decision_boundary(dir.path(), "ws", p);
            assert!(a.should_gate, "expected gate on high-risk prompt: {p}");
            assert!(validate_decision_options(&a.default_options, a.severity.as_str()).is_ok());
        }
    }

    #[test]
    fn validator_blocks_degenerate_and_duplicate_options() {
        let one = vec![DecisionOption {
            key: "A".into(),
            label: "Only".into(),
            behavior: "Return 404".into(),
            basis: "".into(),
        }];
        assert!(validate_decision_options(&one, "S3").is_err());

        let dup = vec![
            DecisionOption {
                key: "A".into(),
                label: "Opt A".into(),
                behavior: "Return   HTTP 404".into(),
                basis: "".into(),
            },
            DecisionOption {
                key: "B".into(),
                label: "Opt B".into(),
                behavior: "return http 404".into(),
                basis: "".into(),
            },
        ];
        assert!(validate_decision_options(&dup, "S2").is_err());
        assert!(validate_decision_options(&dup[..1], "S9").is_err());
    }

    #[test]
    fn brier_brake_trip_forces_gate_on_subsequent_low_risk_task() {
        let dir = TempDir::new("brier");
        let before = assess_decision_boundary(dir.path(), "proj-alpha", "Add pagination to UI list");
        assert!(!before.should_gate);

        record_decision_replay(dir.path(), "t1", "proj-alpha", "pagination_shape", 0.85, false, "wrong default").unwrap();
        record_decision_replay(dir.path(), "t2", "proj-alpha", "empty_state", 0.90, false, "wrong empty list").unwrap();

        let after = assess_decision_boundary(dir.path(), "proj-alpha", "Add pagination to UI list");
        assert!(after.brier_tripped, "expected BrierBrake trip after 2 high-conf losses");
        assert!(after.should_gate, "BrierBrake trip must force gate even on S1/S2 prompt");

        // Unrelated scope stays clear
        let other = assess_decision_boundary(dir.path(), "proj-beta", "Add pagination to UI list");
        assert!(!other.brier_tripped);
        assert!(!other.should_gate);
    }

    #[test]
    fn parses_assumptions_json_array_and_object_wrapper() {
        let dir = TempDir::new("asm");
        fs::write(
            dir.path().join("assumptions.json"),
            r#"{"assumptions":[{"facet":"empty list","choice":"return []","precedent":"src/api.rs:10","severity":"S1"}]}"#,
        )
        .unwrap();
        let items = parse_assumptions_file(dir.path());
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].facet, "empty list");
        assert!(format_assumptions_summary(&items).contains("静默假设(1)"));
    }

    #[test]
    fn word_boundaries_contextual_schema_and_sentence_local_conflict() {
        let dir = TempDir::new("bounds");
        // 'regressions' must not match 'egress'; 'author' must not match 'auth'
        let a_reg = assess_decision_boundary(dir.path(), "ws", "Ensure all tests pass with zero regressions for author bio.");
        assert!(!a_reg.should_gate, "unexpected gate: {:?}", a_reg.reasons);

        // 'prompt/schema' / 'json_schema' without DB context must not trigger S3
        let a_json = assess_decision_boundary(dir.path(), "ws", "Add optional plain_summary field to prompt/schema and json_schema hint.");
        assert!(!a_json.should_gate, "unexpected S3 on prompt/schema: {:?}", a_json.reasons);

        // Real DB schema migration MUST still trigger S3
        let a_db = assess_decision_boundary(dir.path(), "ws", "Run sqlite schema migration on orders table.");
        assert!(a_db.severity.is_s3() && a_db.should_gate);

        // Cross-sentence verb + arch term must not falsely trigger S2 conflict
        let a_cross = assess_decision_boundary(dir.path(), "ws", "Use X instead of Y.\nParse response field cleanly.");
        assert!(!a_cross.should_gate, "unexpected cross-sentence S2: {:?}", a_cross.reasons);

        // Same-sentence verb + arch term MUST still trigger S2 conflict
        let a_same = assess_decision_boundary(dir.path(), "ws", "Replace API response format for missing items.");
        assert!(a_same.should_gate && a_same.severity == DecisionSeverity::S2);

        // Flexible worker-emitted assumptions.json keys ({id, area, assumption, rationale})
        fs::write(
            dir.path().join("assumptions.json"),
            r#"{"assumptions":[{"id":"a1","area":"brain_pkg/ui.py","assumption":"Use ASCII escapes","rationale":"English scanner"}]}"#,
        )
        .unwrap();
        let parsed = parse_assumptions_file(dir.path());
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].facet, "brain_pkg/ui.py");
        assert_eq!(parsed[0].choice, "Use ASCII escapes");
        assert_eq!(parsed[0].precedent, "English scanner");
    }
}
