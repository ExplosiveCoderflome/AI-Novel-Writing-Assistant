use super::*;
use crate::capability_lifecycle::{read_skillhone_rejections, record_skillopt_decision};
use ga_core::rsi::{AblationPruner, ComponentAblation, PruneVerdict};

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
    let cand = mk_eval("val", vec![("c1", 92.0, true), ("c2", 75.0, true)]);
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

#[test]
fn check_rule_hygiene_strips_accidental_bullet_and_rule_id_prefixes() {
    assert_eq!(
        check_rule_hygiene("- [R04] Mandate declarative action titles for slides.").unwrap(),
        "Mandate declarative action titles for slides."
    );
    assert_eq!(
        check_rule_hygiene("* [R04b] Limit prose blocks strictly per slide.").unwrap(),
        "Limit prose blocks strictly per slide."
    );
    assert_eq!(
        check_rule_hygiene("[R12] Ground every pillar claim in evidence.").unwrap(),
        "Ground every pillar claim in evidence."
    );
}

#[test]
fn skillhone_reads_cross_run_rejections_from_history_and_skillopt_runs() {
    let tmp = std::env::temp_dir().join(format!("ga-sh-rej-{}", uuid::Uuid::new_v4()));
    let run_dir = tmp.join("skillopt").join("runs").join("prev-run");
    std::fs::create_dir_all(&run_dir).unwrap();
    std::fs::write(
        run_dir.join("config.json"),
        r#"{"run_id":"prev-run","skill_id":"my-skill","seed_skill_path":"x","evaluator_cmd":[],"train_cases":[],"val_cases":[]}"#,
    )
    .unwrap();
    std::fs::write(
        run_dir.join("rejected_edits.jsonl"),
        "{\"ts_utc\":\"2027-01-02T00:00:00Z\",\"epoch\":0,\"step\":1,\"edits\":[{\"op\":\"add\",\"section\":\"S\",\"text\":\"Overbroad prose cap rule\"}],\"reason\":\"case_regression:v1:87->85\",\"train_score\":88,\"val_score\":85,\"best_val_score\":87}\n",
    )
    .unwrap();
    record_skillopt_decision(
        &tmp,
        "my-skill",
        "SKILLOPT_REJECTED",
        "abc123",
        vec!["overfit_train".into()],
        "Held-out regression blocked promotion.",
    );
    let rows = read_skillhone_rejections(&tmp, "my-skill", 10);
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().any(|r| r.source == "decision_history"));
    assert!(rows.iter().any(|r| r.source == "skillopt_run"));
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn ablation_pruner_maps_zero_and_negative_gain_to_archive_candidate() {
    let out = AblationPruner::evaluate(&[
        ComponentAblation { name: "R01".into(), full_fitness: 82.0, without_fitness: 70.0 },
        ComponentAblation { name: "R02".into(), full_fitness: 82.0, without_fitness: 82.0 },
        ComponentAblation { name: "R03".into(), full_fitness: 82.0, without_fitness: 83.5 },
    ]);
    assert_eq!(out[0].verdict, PruneVerdict::Keep);
    assert_eq!(out[1].verdict, PruneVerdict::ArchiveCandidate);
    assert_eq!(out[2].verdict, PruneVerdict::ArchiveCandidate);
}
