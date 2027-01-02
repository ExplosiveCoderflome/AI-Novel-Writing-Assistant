//! Stage 4 pure deterministic RSI flywheel engine (zero I/O).
//!
//! Covers:
//! - `AutoFaClusterer`: failure clustering and `SpaceXAI Lint > Docs` checker distillation (5D)
//! - `BrierBrake`: calibration brake halting hill-climbing on overconfident failures (6B)
//! - `RrsiRegularizer` & `NavRsiPareto`: anti-bloat fitness & 4-dim Pareto strict promotion
//! - `ExplorationAllocator`: 12.5% (10-15%) fair Baseline vs Ablation exploration quota (6C)
//! - `AblationPruner`: offline Leave-One-Out archive recommendation (`RSI-H5`, zero deletion)
//! - `JudgeHierarchy`: deterministic-code veto authority over model/human judges (6D)
//! - `HarnessWeaverCadence`: dual-timescale scope selection gated by `BrierBrake`

pub mod ruler_si;
pub use ruler_si::{RulerDecision, RulerSiGate};

use crate::scope_guard::MutationScope;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Checker distillation priority obeying `SpaceXAI Lint > Docs` (Upgrade 5D).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum CheckerKind {
    LintHook,
    EvalGate,
    SkillRule,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FailureSample {
    pub id: String,
    pub category: String, // e.g., "static", "schema", "behavioral", "style"
    pub module_path: String,
    pub signature: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CheckerProposal {
    pub kind: CheckerKind,
    pub target_path: String,
    pub rule_summary: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FailureCluster {
    pub cluster_id: String,
    pub category: String,
    pub module_path: String,
    pub signature: String,
    pub count: usize,
    pub sample_ids: Vec<String>,
    pub distilled_checker: CheckerProposal,
}

/// Groups recurring failure traces and distills the highest-leverage deterministic checker.
pub struct AutoFaClusterer;

impl AutoFaClusterer {
    pub fn cluster_and_distill(samples: &[FailureSample]) -> Vec<FailureCluster> {
        let mut buckets: BTreeMap<(String, String, String), Vec<&FailureSample>> = BTreeMap::new();
        for s in samples {
            let key = (
                s.category.trim().to_ascii_lowercase(),
                s.module_path.trim().replace('\\', "/"),
                normalize_signature(&s.signature),
            );
            buckets.entry(key).or_default().push(s);
        }
        let mut clusters: Vec<FailureCluster> = buckets
            .into_iter()
            .enumerate()
            .map(|(idx, ((cat, module, sig), group))| {
                let kind = match cat.as_str() {
                    "static" | "lint" | "syntax" | "schema" | "security" => CheckerKind::LintHook,
                    "behavioral" | "regression" | "eval" | "privacy" => CheckerKind::EvalGate,
                    _ => CheckerKind::SkillRule,
                };
                let target_path = match kind {
                    CheckerKind::LintHook => "eval/check_spec_freshness.py".into(),
                    CheckerKind::EvalGate => "eval/dev/".into(),
                    CheckerKind::SkillRule => "skills/".into(),
                };
                FailureCluster {
                    cluster_id: format!("af-{:03}", idx + 1),
                    category: cat,
                    module_path: module,
                    signature: sig.clone(),
                    count: group.len(),
                    sample_ids: group.iter().map(|g| g.id.clone()).collect(),
                    distilled_checker: CheckerProposal {
                        kind,
                        target_path,
                        rule_summary: format!("Guard against recurring failure signature '{sig}'"),
                    },
                }
            })
            .collect();
        clusters.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.cluster_id.cmp(&b.cluster_id)));
        clusters
    }
}

fn normalize_signature(sig: &str) -> String {
    sig.trim()
        .to_ascii_lowercase()
        .split_whitespace()
        .take(8)
        .collect::<Vec<_>>()
        .join("_")
}

/// Calibration brake verdict (Upgrade 6B).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum BrakeVerdict {
    Clear {
        mean_brier: f64,
        high_conf_failures: usize,
    },
    Trip {
        reason: String,
        mean_brier: f64,
        high_conf_failures: usize,
    },
}

impl BrakeVerdict {
    pub fn is_tripped(&self) -> bool {
        matches!(self, Self::Trip { .. })
    }
}

/// Halts hill-climbing when overconfident hypotheses keep failing (Upgrade 6B).
pub struct BrierBrake;

impl BrierBrake {
    pub const HIGH_CONF_THRESHOLD: f64 = 0.75;
    pub const MAX_HIGH_CONF_FAILURES: usize = 2;
    pub const MAX_MEAN_BRIER: f64 = 0.35;

    pub fn evaluate(records: &[(f64, bool)]) -> BrakeVerdict {
        if records.is_empty() {
            return BrakeVerdict::Clear {
                mean_brier: 0.0,
                high_conf_failures: 0,
            };
        }
        let mut sum = 0.0f64;
        let mut high_conf_failures = 0usize;
        for &(prior, succeeded) in records {
            let clamped = prior.clamp(0.0, 1.0);
            let y = if succeeded { 1.0 } else { 0.0 };
            sum += (clamped - y) * (clamped - y);
            if clamped >= Self::HIGH_CONF_THRESHOLD && !succeeded {
                high_conf_failures += 1;
            }
        }
        let mean_brier = ((sum / records.len() as f64) * 10_000.0).round() / 10_000.0;
        if high_conf_failures >= Self::MAX_HIGH_CONF_FAILURES {
            return BrakeVerdict::Trip {
                reason: format!(
                    "Brier brake tripped: {high_conf_failures} high-confidence (>=0.75) failures"
                ),
                mean_brier,
                high_conf_failures,
            };
        }
        if records.len() >= 4 && mean_brier > Self::MAX_MEAN_BRIER {
            return BrakeVerdict::Trip {
                reason: format!(
                    "Brier brake tripped: mean_brier {mean_brier:.4} > {:.2}",
                    Self::MAX_MEAN_BRIER
                ),
                mean_brier,
                high_conf_failures,
            };
        }
        BrakeVerdict::Clear {
            mean_brier,
            high_conf_failures,
        }
    }
}

/// RRSI bloat & latency regularizer penalizing unnecessary code or runtime tax.
pub struct RrsiRegularizer;

impl RrsiRegularizer {
    pub const LOC_PENALTY: f64 = 0.0005;
    pub const LATENCY_PENALTY_PER_MS: f64 = 0.0002;

    pub fn regularized_fitness(raw_gain: f64, added_loc: i64, added_latency_ms: f64) -> f64 {
        let loc_tax = added_loc.max(0) as f64 * Self::LOC_PENALTY;
        let lat_tax = added_latency_ms.max(0.0) * Self::LATENCY_PENALTY_PER_MS;
        ((raw_gain - loc_tax - lat_tax) * 10_000.0).round() / 10_000.0
    }
}

/// 4-dimensional Pareto point for `NavRSI` candidate governance.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParetoPoint {
    pub id: String,
    pub quality: f64,
    pub safety: f64,
    pub speed_score: f64,
    pub simplicity_score: f64,
}

impl ParetoPoint {
    /// Returns true when `self` dominates `other` across all 4 dimensions with >=1 strict gain.
    pub fn dominates(&self, other: &ParetoPoint) -> bool {
        let ge_all = self.quality >= other.quality
            && self.safety >= other.safety
            && self.speed_score >= other.speed_score
            && self.simplicity_score >= other.simplicity_score;
        let gt_any = self.quality > other.quality
            || self.safety > other.safety
            || self.speed_score > other.speed_score
            || self.simplicity_score > other.simplicity_score;
        ge_all && gt_any
    }
}

/// Compute non-dominated `NavRSI` 4-dim Pareto frontier.
pub fn pareto_frontier(points: &[ParetoPoint]) -> Vec<ParetoPoint> {
    points
        .iter()
        .filter(|cand| !points.iter().any(|other| other.id != cand.id && other.dominates(cand)))
        .cloned()
        .collect()
}

/// Strict anti-regression promotion gate combining `NavRSI` and `RRSI`.
pub fn is_strict_promotion(
    candidate: &ParetoPoint,
    best: &ParetoPoint,
    added_loc: i64,
    added_latency_ms: f64,
) -> bool {
    if candidate.safety < best.safety || candidate.quality < best.quality {
        return false;
    }
    let reg = RrsiRegularizer::regularized_fitness(
        candidate.quality - best.quality,
        added_loc,
        added_latency_ms,
    );
    reg > 0.0 && candidate.dominates(best)
}

/// Exploration vs Exploitation quota slot (Upgrade 6C: 12.5%, inside 10-15%).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CycleSlot {
    Exploit,
    ExploreBaselineVsAblation,
}

pub struct ExplorationAllocator;

impl ExplorationAllocator {
    /// Reserve every 8th cycle (12.5%) for fair Baseline vs Ablation exploration.
    pub fn slot_for_cycle(cycle_index: u64) -> CycleSlot {
        if cycle_index > 0 && cycle_index % 8 == 0 {
            CycleSlot::ExploreBaselineVsAblation
        } else {
            CycleSlot::Exploit
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ComponentAblation {
    pub name: String,
    pub full_fitness: f64,
    pub without_fitness: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PruneVerdict {
    Keep,
    ArchiveCandidate, // Zero deletion: mark archived, never physically delete.
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AblationDecision {
    pub name: String,
    pub marginal_gain: f64,
    pub verdict: PruneVerdict,
}

/// Offline Leave-One-Out ablation pruner (`RSI-H5`).
pub struct AblationPruner;

impl AblationPruner {
    pub fn evaluate(items: &[ComponentAblation]) -> Vec<AblationDecision> {
        items
            .iter()
            .map(|c| {
                let gain = ((c.full_fitness - c.without_fitness) * 10_000.0).round() / 10_000.0;
                let verdict = if gain <= 0.0 {
                    PruneVerdict::ArchiveCandidate
                } else {
                    PruneVerdict::Keep
                };
                AblationDecision {
                    name: c.name.clone(),
                    marginal_gain: gain,
                    verdict,
                }
            })
            .collect()
    }
}

/// Heterogeneous judge hierarchy (Upgrade 6D): deterministic code > local 4090 > human spot-check.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum JudgeTier {
    DeterministicCode,
    CrossModelLocal4090,
    HumanSpotCheck,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JudgeVote {
    pub tier: JudgeTier,
    pub passed: bool,
    pub reason: String,
}

pub struct JudgeHierarchy;

impl JudgeHierarchy {
    /// Fail-Closed verdict: requires >=1 passing `DeterministicCode` vote and 0 failing ones.
    pub fn aggregate_verdict(votes: &[JudgeVote]) -> bool {
        let det_votes: Vec<&JudgeVote> = votes
            .iter()
            .filter(|v| v.tier == JudgeTier::DeterministicCode)
            .collect();
        if det_votes.is_empty() {
            return false;
        }
        if det_votes.iter().any(|v| !v.passed) {
            return false;
        }
        // Any explicit human veto also blocks promotion.
        if votes
            .iter()
            .any(|v| v.tier == JudgeTier::HumanSpotCheck && !v.passed)
        {
            return false;
        }
        true
    }
}

/// Dual-timescale `HarnessWeaver` scope selector gated by `BrierBrake`.
pub struct HarnessWeaverCadence;

impl HarnessWeaverCadence {
    pub fn select_allowed_scopes(
        brake_tripped: bool,
        slot: CycleSlot,
    ) -> Vec<MutationScope> {
        if brake_tripped {
            // Stop hill-climbing and force AutoFA re-attribution.
            return Vec::new();
        }
        match slot {
            CycleSlot::ExploreBaselineVsAblation => vec![MutationScope::RoutingParam],
            CycleSlot::Exploit => vec![
                MutationScope::PromptOnly,
                MutationScope::SkillOnly("skills/".into()),
                MutationScope::RoutingParam,
                MutationScope::SingleModule("crates/ga-daemon/src/".into()),
            ],
        }
    }
}

/// Target A L4 self-edit soak gate: requires >=14 days unattended with 0 crashes & 0 violations.
pub struct SoakGate;

impl SoakGate {
    pub const MIN_SOAK_DAYS: u32 = 14;

    pub fn can_enable_l4_self_edit(
        soak_days: u32,
        unhandled_crashes: u32,
        constitutional_violations: u32,
    ) -> Result<(), String> {
        if constitutional_violations > 0 {
            return Err(format!(
                "L4 self-edit blocked: {constitutional_violations} constitutional violation(s)"
            ));
        }
        if unhandled_crashes > 0 {
            return Err(format!(
                "L4 self-edit blocked: {unhandled_crashes} unhandled crash(es)"
            ));
        }
        if soak_days < Self::MIN_SOAK_DAYS {
            return Err(format!(
                "L4 self-edit blocked: soak {soak_days}d < required {}d",
                Self::MIN_SOAK_DAYS
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn autafa_clusters_and_prefers_lint_hook_over_docs() {
        let samples = vec![
            FailureSample {
                id: "f1".into(),
                category: "static".into(),
                module_path: "services/ga-gateway/client.go".into(),
                signature: "ignored error suppression".into(),
                detail: "line 155".into(),
            },
            FailureSample {
                id: "f2".into(),
                category: "static".into(),
                module_path: "services/ga-gateway/client.go".into(),
                signature: "ignored error suppression".into(),
                detail: "line 212".into(),
            },
            FailureSample {
                id: "f3".into(),
                category: "style".into(),
                module_path: "docs/a.md".into(),
                signature: "wording".into(),
                detail: "minor".into(),
            },
        ];
        let clusters = AutoFaClusterer::cluster_and_distill(&samples);
        assert_eq!(clusters.len(), 2);
        assert_eq!(clusters[0].count, 2);
        assert_eq!(clusters[0].distilled_checker.kind, CheckerKind::LintHook);
        assert_eq!(clusters[1].distilled_checker.kind, CheckerKind::SkillRule);
    }

    #[test]
    fn brier_brake_trips_on_two_high_conf_failures_or_bad_mean() {
        assert!(!BrierBrake::evaluate(&[(0.8, true), (0.85, true)]).is_tripped());
        assert!(BrierBrake::evaluate(&[(0.85, false), (0.9, false)]).is_tripped());
        assert!(BrierBrake::evaluate(&[(0.7, false), (0.7, false), (0.7, false), (0.7, false)]).is_tripped());
    }

    #[test]
    fn rrsi_and_navrsi_reject_bloated_candidates_and_compute_frontier() {
        let best = ParetoPoint {
            id: "b0".into(),
            quality: 0.80,
            safety: 1.0,
            speed_score: 0.85,
            simplicity_score: 0.80,
        };
        let bloated = ParetoPoint {
            id: "c_bloat".into(),
            quality: 0.81,
            safety: 1.0,
            speed_score: 0.80,
            simplicity_score: 0.50,
        };
        assert!(!is_strict_promotion(&bloated, &best, 500, 10.0));

        let good = ParetoPoint {
            id: "c_good".into(),
            quality: 0.90,
            safety: 1.0,
            speed_score: 0.88,
            simplicity_score: 0.82,
        };
        assert!(is_strict_promotion(&good, &best, 20, 2.0));
        let front = pareto_frontier(&[best, bloated, good.clone()]);
        assert_eq!(front.len(), 1);
        assert_eq!(front[0].id, good.id);
    }

    #[test]
    fn exploration_ablation_judge_and_cadence_invariants() {
        assert_eq!(ExplorationAllocator::slot_for_cycle(8), CycleSlot::ExploreBaselineVsAblation);
        assert_eq!(ExplorationAllocator::slot_for_cycle(7), CycleSlot::Exploit);

        let decs = AblationPruner::evaluate(&[
            ComponentAblation { name: "useful".into(), full_fitness: 0.9, without_fitness: 0.7 },
            ComponentAblation { name: "bloat".into(), full_fitness: 0.9, without_fitness: 0.91 },
        ]);
        assert_eq!(decs[0].verdict, PruneVerdict::Keep);
        assert_eq!(decs[1].verdict, PruneVerdict::ArchiveCandidate);

        assert!(!JudgeHierarchy::aggregate_verdict(&[
            JudgeVote { tier: JudgeTier::DeterministicCode, passed: false, reason: "fail".into() },
            JudgeVote { tier: JudgeTier::CrossModelLocal4090, passed: true, reason: "lgtm".into() },
        ]));
        assert!(JudgeHierarchy::aggregate_verdict(&[
            JudgeVote { tier: JudgeTier::DeterministicCode, passed: true, reason: "ok".into() },
        ]));
        assert!(HarnessWeaverCadence::select_allowed_scopes(true, CycleSlot::Exploit).is_empty());
        assert!(SoakGate::can_enable_l4_self_edit(13, 0, 0).is_err());
        assert!(SoakGate::can_enable_l4_self_edit(14, 1, 0).is_err());
        assert!(SoakGate::can_enable_l4_self_edit(14, 0, 1).is_err());
        assert!(SoakGate::can_enable_l4_self_edit(14, 0, 0).is_ok());
    }
}
