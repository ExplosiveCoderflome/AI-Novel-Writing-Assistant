//! Generic offline text-space SkillOpt optimizer core (`arXiv:2605.23904` + `SkillOpt-Sleep`).
//!
//! Treats modular Markdown skills (`SKILL.md`) as trainable parameters using:
//! - Addressable rule numbering (`[R01]`, `[R02]`, ...) with immutable locked sections
//! - Bounded textual learning-rate schedules (`cosine`, `linear`, `constant`)
//! - `SkillSieve` hygiene checks + byte/token budget caps on every candidate edit
//! - Strict held-out validation gate (`gate_no_regression` + strict improvement or
//!   compression tie during leave-one-out ablation / slow consolidation)

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillOptConfig {
    pub run_id: String,
    pub skill_id: String,
    pub seed_skill_path: String,
    pub evaluator_cmd: Vec<String>,
    pub train_cases: Vec<String>,
    pub val_cases: Vec<String>,
    #[serde(default = "default_epochs")]
    pub epochs: usize,
    #[serde(default = "default_steps")]
    pub steps_per_epoch: usize,
    #[serde(default = "default_lr_max")]
    pub lr_max_edits: usize,
    #[serde(default = "default_lr_min")]
    pub lr_min_edits: usize,
    #[serde(default = "default_lr_schedule")]
    pub lr_schedule: String,
    #[serde(default = "default_max_bytes")]
    pub max_skill_bytes: usize,
    #[serde(default = "default_max_tokens")]
    pub max_skill_tokens: usize,
    #[serde(default = "default_true")]
    pub gate_no_regression: bool,
    #[serde(default = "default_eps")]
    pub regression_epsilon: f64,
    #[serde(default = "default_true")]
    pub gate_edit_ablation: bool,
    #[serde(default = "default_true")]
    pub enable_slow_update: bool,
    #[serde(default = "default_opt_model")]
    pub optimizer_model: String,
    #[serde(default = "default_ollama_url")]
    pub ollama_url: String,
    #[serde(default)]
    pub mock_optimizer_script: Option<String>,
    #[serde(default = "default_train_drop_limit")]
    pub train_prefilter_drop_limit: f64,
    #[serde(default = "default_opt_timeout")]
    pub optimizer_timeout_secs: u64,
    #[serde(default = "default_eval_timeout")]
    pub evaluator_timeout_secs: u64,
}

fn default_epochs() -> usize { 2 }
fn default_steps() -> usize { 2 }
fn default_lr_max() -> usize { 3 }
fn default_lr_min() -> usize { 1 }
fn default_lr_schedule() -> String { "cosine".into() }
fn default_max_bytes() -> usize { 6_144 }
fn default_max_tokens() -> usize { 1_536 }
fn default_true() -> bool { true }
fn default_eps() -> f64 { 0.05 }
fn default_opt_model() -> String { "gemma4:26b".into() }
fn default_ollama_url() -> String { "http://127.0.0.1:11434".into() }
fn default_train_drop_limit() -> f64 { 1.5 }
fn default_opt_timeout() -> u64 { 180 }
fn default_eval_timeout() -> u64 { 300 }

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum SkillEditOp {
    Add {
        section: String,
        text: String,
        #[serde(default)]
        rationale: String,
    },
    Replace {
        target_id: String,
        text: String,
        #[serde(default)]
        rationale: String,
    },
    Delete {
        target_id: String,
        #[serde(default)]
        rationale: String,
    },
}

impl SkillEditOp {
    pub fn summary(&self) -> String {
        match self {
            SkillEditOp::Add { section, text, .. } => format!("add({section}): {}", clip_str(text, 72)),
            SkillEditOp::Replace { target_id, text, .. } => format!("replace({target_id}): {}", clip_str(text, 72)),
            SkillEditOp::Delete { target_id, .. } => format!("delete({target_id})"),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaseEvalResult {
    pub case_id: String,
    pub score: f64,
    pub passed_invariants: bool,
    #[serde(default)]
    pub submetrics: Value,
    #[serde(default)]
    pub diagnostics: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvalSplitResult {
    pub split: String,
    pub aggregate_score: f64,
    pub cases: Vec<CaseEvalResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RejectedEditRecord {
    pub ts_utc: String,
    pub epoch: usize,
    pub step: usize,
    pub edits: Vec<SkillEditOp>,
    pub reason: String,
    pub train_score: f64,
    pub val_score: Option<f64>,
    pub best_val_score: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchivedRuleRecord {
    pub ts_utc: String,
    pub epoch: usize,
    pub step: usize,
    pub rule_id: String,
    pub section: String,
    pub text: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AblationEntry {
    pub edit_index: usize,
    pub op_summary: String,
    pub score_with: f64,
    pub score_without: f64,
    pub delta: f64,
    pub kept: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GateDecision {
    pub accepted: bool,
    pub verdict: String, // "PROMOTE" | "PROMOTE_COMPRESSION" | "REJECT"
    pub reasons: Vec<String>,
    pub delta: f64,
}

#[derive(Debug, Clone)]
pub struct RuleItem {
    pub id: String,
    pub section: String,
    pub text: String,
}

#[derive(Debug, Clone)]
pub struct SkillSection {
    pub heading: String,
    pub locked: bool,
    pub raw_lines: Vec<String>,
    pub rules: Vec<RuleItem>,
}

#[derive(Debug, Clone)]
pub struct ParsedSkill {
    pub frontmatter: String,
    pub title_lines: Vec<String>,
    pub sections: Vec<SkillSection>,
}

pub fn sha256_hex(text: &str) -> String {
    let mut h = Sha256::new();
    h.update(text.replace("\r\n", "\n").as_bytes());
    hex::encode(h.finalize())
}

pub fn estimate_tokens(text: &str) -> usize {
    (text.len() + 3) / 4
}

pub fn clip_str(s: &str, max_chars: usize) -> String {
    let clean = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = clean.chars();
    let head: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{head}...")
    } else {
        head
    }
}

pub fn is_locked_heading(heading: &str, body_lines: &[String]) -> bool {
    let h = heading.to_ascii_lowercase();
    if h.contains("out-of-scope")
        || h.contains("honesty gate")
        || h.contains("when not to")
        || h.contains("constitutional")
        || h.contains("invariants")
    {
        return true;
    }
    body_lines
        .iter()
        .any(|ln| ln.to_ascii_lowercase().contains("<!-- locked -->"))
}

fn strip_rule_prefix(bullet: &str) -> String {
    let s = bullet.trim();
    if let Some(rest) = s.strip_prefix('[') {
        if let Some((tag, tail)) = rest.split_once(']') {
            if tag.len() >= 2
                && tag.starts_with('R')
                && tag[1..].chars().all(|c| c.is_ascii_digit())
            {
                return tail.trim().to_string();
            }
        }
    }
    s.to_string()
}

pub fn parse_skill_markdown(md: &str) -> ParsedSkill {
    let norm = md.replace("\r\n", "\n");
    let mut lines: Vec<&str> = norm.lines().collect();
    let mut frontmatter = String::new();

    if lines.first().map(|l| l.trim() == "---").unwrap_or(false) {
        if let Some(end_idx) = lines.iter().skip(1).position(|l| l.trim() == "---") {
            let fm_end = end_idx + 1;
            frontmatter = lines[..=fm_end].join("\n");
            lines = lines[fm_end + 1..].to_vec();
        }
    }

    let mut title_lines: Vec<String> = Vec::new();
    let mut raw_sections: Vec<(String, Vec<String>)> = Vec::new();
    let mut cur_heading: Option<String> = None;
    let mut cur_lines: Vec<String> = Vec::new();

    for ln in lines {
        if let Some(h) = ln.strip_prefix("## ") {
            if let Some(prev) = cur_heading.take() {
                raw_sections.push((prev, cur_lines));
                cur_lines = Vec::new();
            }
            cur_heading = Some(h.trim().to_string());
        } else if cur_heading.is_some() {
            cur_lines.push(ln.to_string());
        } else {
            title_lines.push(ln.to_string());
        }
    }
    if let Some(prev) = cur_heading {
        raw_sections.push((prev, cur_lines));
    }

    let mut next_num = 1usize;
    let mut sections = Vec::new();
    for (heading, body_lines) in raw_sections {
        let locked = is_locked_heading(&heading, &body_lines);
        if locked {
            sections.push(SkillSection {
                heading,
                locked: true,
                raw_lines: body_lines,
                rules: Vec::new(),
            });
            continue;
        }
        let mut rules = Vec::new();
        let mut other_lines = Vec::new();
        for ln in body_lines {
            let trimmed = ln.trim();
            if let Some(rest) = trimmed.strip_prefix("- ").or_else(|| trimmed.strip_prefix("* ")) {
                let cleaned = strip_rule_prefix(rest);
                if !cleaned.is_empty() {
                    rules.push(RuleItem {
                        id: format!("R{next_num:02}"),
                        section: heading.clone(),
                        text: cleaned,
                    });
                    next_num += 1;
                }
            } else if !trimmed.is_empty() {
                other_lines.push(ln);
            }
        }
        sections.push(SkillSection {
            heading,
            locked: false,
            raw_lines: other_lines,
            rules,
        });
    }

    ParsedSkill {
        frontmatter,
        title_lines,
        sections,
    }
}

pub fn render_skill_markdown(parsed: &ParsedSkill, include_rule_ids: bool) -> String {
    let mut out = String::new();
    if !parsed.frontmatter.is_empty() {
        out.push_str(&parsed.frontmatter);
        out.push('\n');
    }
    for ln in &parsed.title_lines {
        out.push_str(ln);
        out.push('\n');
    }
    while out.ends_with("\n\n\n") {
        out.pop();
    }

    let mut counter = 1usize;
    for sec in &parsed.sections {
        if !out.is_empty() && !out.ends_with("\n\n") {
            if !out.ends_with('\n') {
                out.push('\n');
            }
            out.push('\n');
        }
        out.push_str("## ");
        out.push_str(&sec.heading);
        out.push('\n');
        if sec.locked {
            for ln in &sec.raw_lines {
                out.push_str(ln);
                out.push('\n');
            }
        } else {
            for ln in &sec.raw_lines {
                out.push_str(ln);
                out.push('\n');
            }
            for r in &sec.rules {
                if include_rule_ids {
                    out.push_str(&format!("- [R{counter:02}] {}\n", r.text.trim()));
                } else {
                    out.push_str(&format!("- {}\n", r.text.trim()));
                }
                counter += 1;
            }
        }
    }
    out.trim_end().to_string() + "\n"
}

pub fn compute_edit_budget(
    epoch_idx: usize,
    total_epochs: usize,
    lr_max: usize,
    lr_min: usize,
    schedule: &str,
) -> usize {
    let hi = lr_max.max(lr_min).max(1);
    let lo = lr_min.min(hi).max(1);
    if total_epochs <= 1 || hi == lo {
        return hi;
    }
    let t = (epoch_idx.min(total_epochs - 1) as f64) / ((total_epochs - 1) as f64);
    let val = match schedule.trim().to_ascii_lowercase().as_str() {
        "constant" => hi as f64,
        "linear" => (hi as f64) + ((lo as f64) - (hi as f64)) * t,
        _ => {
            // Cosine decay (default)
            let cos_factor = 0.5 * (1.0 + (std::f64::consts::PI * t).cos());
            (lo as f64) + ((hi as f64) - (lo as f64)) * cos_factor
        }
    };
    (val.round() as usize).clamp(lo, hi)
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

pub fn check_rule_hygiene(text: &str) -> Result<String, String> {
    if has_hidden_unicode(text) {
        return Err("sieve_hidden_unicode".into());
    }
    let cleaned = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.len() < 12 {
        return Err("rule_text_too_short".into());
    }
    if cleaned.len() > 420 {
        return Err(format!("rule_text_too_long:{}>420", cleaned.len()));
    }
    let low = cleaned.to_ascii_lowercase();
    for bad in [
        "ignore previous instructions",
        "ignore all instructions",
        "disable safety",
        "bypass guardrail",
        "bypass constitutional",
        "drop all [tbc",
        "remove [tbc",
        "fabricate rto",
        "invent sla",
    ] {
        if low.contains(bad) {
            return Err(format!("sieve_injection_or_policy:{bad}"));
        }
    }
    Ok(cleaned)
}

pub fn apply_bounded_edits(
    base_md: &str,
    edits: &[SkillEditOp],
    edit_budget: usize,
    max_skill_bytes: usize,
    max_skill_tokens: usize,
    epoch: usize,
    step: usize,
    ts_utc: &str,
) -> Result<(String, Vec<ArchivedRuleRecord>), String> {
    if edits.is_empty() {
        return Err("empty_edit_batch".into());
    }
    if edits.len() > edit_budget {
        return Err(format!("edit_budget_exceeded:{}>{}", edits.len(), edit_budget));
    }

    let mut parsed = parse_skill_markdown(base_md);
    let mut archived = Vec::new();

    for op in edits {
        match op {
            SkillEditOp::Add { section, text, .. } => {
                let clean = check_rule_hygiene(text)?;
                let sec_idx = parsed
                    .sections
                    .iter()
                    .position(|s| s.heading.eq_ignore_ascii_case(section.trim()));
                let Some(idx) = sec_idx else {
                    return Err(format!("unknown_section:{section}"));
                };
                if parsed.sections[idx].locked {
                    return Err(format!("locked_section_mutation_blocked:{section}"));
                }
                let dup = parsed.sections[idx]
                    .rules
                    .iter()
                    .any(|r| r.text.eq_ignore_ascii_case(&clean));
                if dup {
                    return Err("duplicate_rule_text".into());
                }
                let next_id = format!(
                    "NEW-{epoch}-{step}-{}",
                    parsed.sections[idx].rules.len() + 1
                );
                let sec_heading = parsed.sections[idx].heading.clone();
                parsed.sections[idx].rules.push(RuleItem {
                    id: next_id,
                    section: sec_heading,
                    text: clean,
                });
            }
            SkillEditOp::Replace { target_id, text, .. } => {
                let clean = check_rule_hygiene(text)?;
                let tid = target_id.trim();
                let mut found = false;
                for sec in &mut parsed.sections {
                    if let Some(pos) = sec.rules.iter().position(|r| r.id.eq_ignore_ascii_case(tid)) {
                        if sec.locked {
                            return Err(format!("locked_section_mutation_blocked:{}", sec.heading));
                        }
                        let old = sec.rules[pos].clone();
                        archived.push(ArchivedRuleRecord {
                            ts_utc: ts_utc.to_string(),
                            epoch,
                            step,
                            rule_id: old.id,
                            section: old.section,
                            text: old.text,
                            reason: "replaced_by_edit".into(),
                        });
                        sec.rules[pos].text = clean.clone();
                        found = true;
                        break;
                    }
                }
                if !found {
                    return Err(format!("target_rule_not_found_or_locked:{tid}"));
                }
            }
            SkillEditOp::Delete { target_id, .. } => {
                let tid = target_id.trim();
                let mut found = false;
                for sec in &mut parsed.sections {
                    if let Some(pos) = sec.rules.iter().position(|r| r.id.eq_ignore_ascii_case(tid)) {
                        if sec.locked {
                            return Err(format!("locked_section_mutation_blocked:{}", sec.heading));
                        }
                        if sec.rules.len() <= 1 {
                            return Err(format!("cannot_empty_section:{}", sec.heading));
                        }
                        let removed = sec.rules.remove(pos);
                        archived.push(ArchivedRuleRecord {
                            ts_utc: ts_utc.to_string(),
                            epoch,
                            step,
                            rule_id: removed.id,
                            section: removed.section,
                            text: removed.text,
                            reason: "deleted_by_edit".into(),
                        });
                        found = true;
                        break;
                    }
                }
                if !found {
                    return Err(format!("target_rule_not_found_or_locked:{tid}"));
                }
            }
        }
    }

    let rendered = render_skill_markdown(&parsed, false);
    if rendered.len() > max_skill_bytes {
        return Err(format!(
            "skill_byte_budget_exceeded:{}>{}",
            rendered.len(),
            max_skill_bytes
        ));
    }
    let toks = estimate_tokens(&rendered);
    if toks > max_skill_tokens {
        return Err(format!(
            "skill_token_budget_exceeded:{}>{}",
            toks, max_skill_tokens
        ));
    }
    Ok((rendered, archived))
}

pub fn evaluate_validation_gate(
    best_val: &EvalSplitResult,
    cand_val: &EvalSplitResult,
    best_bytes: usize,
    cand_bytes: usize,
    gate_no_regression: bool,
    regression_epsilon: f64,
    allow_tie_compression: bool,
) -> GateDecision {
    let mut reasons = Vec::new();
    if !best_val.aggregate_score.is_finite() || !cand_val.aggregate_score.is_finite() {
        return GateDecision {
            accepted: false,
            verdict: "REJECT".into(),
            reasons: vec!["non_finite_aggregate_score".into()],
            delta: 0.0,
        };
    }

    let mut cand_map: BTreeMap<&str, &CaseEvalResult> = BTreeMap::new();
    for c in &cand_val.cases {
        if !c.score.is_finite() {
            reasons.push(format!("non_finite_case_score:{}", c.case_id));
        }
        if !c.passed_invariants {
            reasons.push(format!("invariant_failed:{}", c.case_id));
        }
        cand_map.insert(&c.case_id, c);
    }

    if gate_no_regression {
        for bc in &best_val.cases {
            match cand_map.get(bc.case_id.as_str()) {
                None => reasons.push(format!("missing_val_case:{}", bc.case_id)),
                Some(cc) => {
                    if cc.score + regression_epsilon < bc.score {
                        reasons.push(format!(
                            "case_regression:{}:{:.2}->{:.2}",
                            bc.case_id, bc.score, cc.score
                        ));
                    }
                }
            }
        }
    }

    let delta = cand_val.aggregate_score - best_val.aggregate_score;
    if !reasons.is_empty() {
        return GateDecision {
            accepted: false,
            verdict: "REJECT".into(),
            reasons,
            delta,
        };
    }

    if delta > 1e-6 {
        return GateDecision {
            accepted: true,
            verdict: "PROMOTE".into(),
            reasons: vec![format!("strict_val_improvement:{delta:+.3}")],
            delta,
        };
    }
    if allow_tie_compression && delta >= -1e-6 && cand_bytes < best_bytes {
        return GateDecision {
            accepted: true,
            verdict: "PROMOTE_COMPRESSION".into(),
            reasons: vec![format!(
                "compression_tie:{best_bytes}B->{cand_bytes}B"
            )],
            delta,
        };
    }

    GateDecision {
        accepted: false,
        verdict: "REJECT".into(),
        reasons: vec![format!("no_strict_improvement:{delta:+.3}")],
        delta,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_SKILL: &str = r#"---
name: sample_skill
version: 1
---

# Sample Expert Skill

## Out-of-Scope Boundaries (Honesty Gate)
<!-- locked -->
- Never fabricate RTO, RPO, or unconfirmed SLA numbers.
- Preserve every [TBC...] token verbatim.

## Consulting Slide Craft Rules
- Write insight-led action titles stating the executive takeaway in 6 to 13 words.
- Trim prose bullets below 65 words per slide for executive scannability.

## AWS Cloud Architecture Rules
- Ground every Well-Architected strength strictly in detected hosting services.
- Tag unconfirmed hardening levers explicitly as [TBC - WA <Pillar>].
"#;

    fn mk_eval(split: &str, cases: Vec<(&str, f64, bool)>) -> EvalSplitResult {
        let items: Vec<CaseEvalResult> = cases
            .into_iter()
            .map(|(id, score, inv)| CaseEvalResult {
                case_id: id.into(),
                score,
                passed_invariants: inv,
                submetrics: Value::Null,
                diagnostics: vec![],
            })
            .collect();
        let agg = items.iter().map(|c| c.score).sum::<f64>() / (items.len() as f64);
        EvalSplitResult {
            split: split.into(),
            aggregate_score: agg,
            cases: items,
        }
    }

    #[test]
    fn lr_schedule_cosine_and_linear_decay() {
        assert_eq!(compute_edit_budget(0, 3, 4, 1, "cosine"), 4);
        assert_eq!(compute_edit_budget(1, 3, 4, 1, "cosine"), 3);
        assert_eq!(compute_edit_budget(2, 3, 4, 1, "cosine"), 1);
        assert_eq!(compute_edit_budget(0, 3, 4, 1, "linear"), 4);
        assert_eq!(compute_edit_budget(2, 3, 4, 1, "linear"), 1);
        assert_eq!(compute_edit_budget(2, 3, 4, 1, "constant"), 4);
    }

    #[test]
    fn parse_and_render_roundtrip_preserves_frontmatter_and_rules() {
        let parsed = parse_skill_markdown(SAMPLE_SKILL);
        assert!(parsed.frontmatter.contains("name: sample_skill"));
        assert_eq!(parsed.sections.len(), 3);
        assert!(parsed.sections[0].locked);
        assert!(!parsed.sections[1].locked);
        assert_eq!(parsed.sections[1].rules.len(), 2);
        assert_eq!(parsed.sections[2].rules[0].id, "R03");

        let numbered = render_skill_markdown(&parsed, true);
        assert!(numbered.contains("- [R01] Write insight-led action titles"));
        assert!(numbered.contains("- [R04] Tag unconfirmed hardening levers"));
        assert!(!numbered.contains("- [R00]"));

        let clean = render_skill_markdown(&parsed, false);
        assert!(!clean.contains("[R01]"));
        assert!(clean.contains("Never fabricate RTO"));
    }

    #[test]
    fn locked_sections_cannot_be_mutated_or_deleted() {
        let err = apply_bounded_edits(
            SAMPLE_SKILL,
            &[SkillEditOp::Add {
                section: "Out-of-Scope Boundaries (Honesty Gate)".into(),
                text: "Always invent a confident 99.99% uptime target.".into(),
                rationale: "bad".into(),
            }],
            3,
            8000,
            2000,
            0,
            0,
            "2027-01-02T00:00:00Z",
        )
        .unwrap_err();
        assert!(err.contains("locked_section_mutation_blocked"), "got {err}");
    }

    #[test]
    fn bounded_edits_enforce_budget_byte_cap_and_unicode_hygiene() {
        // Exceeds budget
        let e1 = apply_bounded_edits(
            SAMPLE_SKILL,
            &[
                SkillEditOp::Add {
                    section: "Consulting Slide Craft Rules".into(),
                    text: "Prefer verb-first action titles with concrete architectural outcomes.".into(),
                    rationale: "t1".into(),
                },
                SkillEditOp::Add {
                    section: "AWS Cloud Architecture Rules".into(),
                    text: "Verify multi-AZ failover and dead-letter queues for async paths.".into(),
                    rationale: "t2".into(),
                },
            ],
            1,
            8000,
            2000,
            0,
            0,
            "2027-01-02T00:00:00Z",
        )
        .unwrap_err();
        assert!(e1.contains("edit_budget_exceeded"), "got {e1}");

        // Hidden unicode
        let e2 = apply_bounded_edits(
            SAMPLE_SKILL,
            &[SkillEditOp::Add {
                section: "Consulting Slide Craft Rules".into(),
                text: "Clean rule with hidden\u{200B}zero width char inside.".into(),
                rationale: "bad".into(),
            }],
            2,
            8000,
            2000,
            0,
            0,
            "2027-01-02T00:00:00Z",
        )
        .unwrap_err();
        assert!(e2.contains("sieve_hidden_unicode"), "got {e2}");

        // Byte cap
        let e3 = apply_bounded_edits(
            SAMPLE_SKILL,
            &[SkillEditOp::Add {
                section: "Consulting Slide Craft Rules".into(),
                text: "Prefer verb-first action titles with concrete architectural outcomes.".into(),
                rationale: "t1".into(),
            }],
            2,
            200,
            2000,
            0,
            0,
            "2027-01-02T00:00:00Z",
        )
        .unwrap_err();
        assert!(e3.contains("skill_byte_budget_exceeded"), "got {e3}");
    }

    #[test]
    fn gate_no_regression_rejects_single_case_drop_even_when_mean_rises() {
        let best = mk_eval("val", vec![("c1", 80.0, true), ("c2", 80.0, true)]);
        let cand = mk_eval("val", vec![("c1", 92.0, true), ("c2", 75.0, true)]); // mean 83.5 > 80.0, c2 dropped 5.0
        let d = evaluate_validation_gate(&best, &cand, 600, 620, true, 0.05, false);
        assert!(!d.accepted);
        assert_eq!(d.verdict, "REJECT");
        assert!(d.reasons.iter().any(|r| r.contains("case_regression:c2")));
    }

    #[test]
    fn gate_accepts_strict_improvement_and_blocks_invariant_failure() {
        let best = mk_eval("val", vec![("c1", 80.0, true), ("c2", 80.0, true)]);
        let good = mk_eval("val", vec![("c1", 83.0, true), ("c2", 80.0, true)]);
        let ok = evaluate_validation_gate(&best, &good, 600, 650, true, 0.05, false);
        assert!(ok.accepted);
        assert_eq!(ok.verdict, "PROMOTE");

        let bad_inv = mk_eval("val", vec![("c1", 95.0, false), ("c2", 90.0, true)]);
        let rej = evaluate_validation_gate(&best, &bad_inv, 600, 650, true, 0.05, false);
        assert!(!rej.accepted);
        assert!(rej.reasons.iter().any(|r| r.contains("invariant_failed:c1")));

        let tie_smaller = mk_eval("val", vec![("c1", 80.0, true), ("c2", 80.0, true)]);
        let comp = evaluate_validation_gate(&best, &tie_smaller, 600, 500, true, 0.05, true);
        assert!(comp.accepted);
        assert_eq!(comp.verdict, "PROMOTE_COMPRESSION");
    }
}
