//! Ruler-SI noise-calibrated adaptive validation gate (`arXiv:2612.43788`, zero I/O).
//!
//! Fail-Closed on promotion: NEVER short-circuits acceptance without evaluating the full
//! held-out validation set. Only triggers `RejectEarly` when an initial probe subset shows
//! either a hard single-case regression (`gate_no_regression`) or a statistically significant
//! negative mean delta relative to observed evaluation noise.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum RulerDecision {
    RejectEarly {
        reason: String,
        z_score: f64,
        mean_diff: f64,
        std_err: f64,
    },
    ContinueEval {
        reason: String,
        z_score: f64,
        mean_diff: f64,
        std_err: f64,
    },
}

impl RulerDecision {
    pub fn should_reject_early(&self) -> bool {
        matches!(self, Self::RejectEarly { .. })
    }
}

pub struct RulerSiGate;

impl RulerSiGate {
    /// Evaluate paired candidate-minus-baseline validation score differences on a probe subset.
    pub fn evaluate(
        paired_diffs: &[f64],
        total_cases: usize,
        min_probe_cases: usize,
        z_threshold: f64,
        noise_floor: f64,
        max_single_case_drop: Option<f64>,
    ) -> RulerDecision {
        let n = paired_diffs.len();
        if n < min_probe_cases.max(1) || n >= total_cases {
            return RulerDecision::ContinueEval {
                reason: "probe_insufficient_or_full_set".into(),
                z_score: 0.0,
                mean_diff: 0.0,
                std_err: 0.0,
            };
        }

        let mean_diff = paired_diffs.iter().sum::<f64>() / n as f64;
        let var = if n > 1 {
            paired_diffs
                .iter()
                .map(|d| (d - mean_diff) * (d - mean_diff))
                .sum::<f64>()
                / (n - 1) as f64
        } else {
            0.0
        };
        let sqrt_n = (n as f64).sqrt();
        let raw_se = var.sqrt() / sqrt_n;
        let floor_se = noise_floor.max(1e-6) / sqrt_n;
        let std_err = raw_se.max(floor_se);
        let z_score = ((mean_diff / std_err) * 1000.0).round() / 1000.0;
        let mean_round = (mean_diff * 1000.0).round() / 1000.0;
        let se_round = (std_err * 1000.0).round() / 1000.0;

        if let Some(eps) = max_single_case_drop {
            if let Some(worst) = paired_diffs.iter().copied().find(|d| *d < -eps.abs()) {
                return RulerDecision::RejectEarly {
                    reason: format!(
                        "ruler_si_single_case_regression:{worst:.3}<-{:.3}",
                        eps.abs()
                    ),
                    z_score,
                    mean_diff: mean_round,
                    std_err: se_round,
                };
            }
        }

        if z_score <= -z_threshold.abs() {
            return RulerDecision::RejectEarly {
                reason: format!(
                    "ruler_si_noise_calibrated_reject:z={z_score:.3}<=-{:.3}(mean={mean_round:.3},se={se_round:.3})",
                    z_threshold.abs()
                ),
                z_score,
                mean_diff: mean_round,
                std_err: se_round,
            };
        }

        RulerDecision::ContinueEval {
            reason: "within_noise_or_promising".into(),
            z_score,
            mean_diff: mean_round,
            std_err: se_round,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn insufficient_probe_or_full_set_continues() {
        assert!(!RulerSiGate::evaluate(&[-5.0], 4, 2, 1.645, 0.5, Some(0.05)).should_reject_early());
        assert!(!RulerSiGate::evaluate(&[-5.0, -5.0], 2, 2, 1.645, 0.5, Some(0.05)).should_reject_early());
    }

    #[test]
    fn single_case_regression_triggers_early_reject() {
        let d = RulerSiGate::evaluate(&[1.0, -0.2], 5, 2, 1.645, 0.5, Some(0.05));
        assert!(d.should_reject_early());
        assert!(matches!(d, RulerDecision::RejectEarly { reason, .. } if reason.contains("single_case_regression")));
    }

    #[test]
    fn statistically_negative_candidate_rejects_early_while_noisy_or_positive_continue() {
        let bad = RulerSiGate::evaluate(&[-2.0, -2.1], 6, 2, 1.645, 0.5, None);
        assert!(bad.should_reject_early());

        let noisy = RulerSiGate::evaluate(&[-0.2, 0.3], 6, 2, 1.645, 0.5, None);
        assert!(!noisy.should_reject_early());

        let good = RulerSiGate::evaluate(&[1.5, 2.0], 6, 2, 1.645, 0.5, Some(0.05));
        assert!(!good.should_reject_early());
    }
}
