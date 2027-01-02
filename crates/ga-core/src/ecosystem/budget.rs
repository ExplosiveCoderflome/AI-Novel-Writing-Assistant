//! Per-repo 4-week rolling SRE Error Budget circuit breaker (`sre_google DR-SRW-02`, zero I/O).
//!
//! Freezes autonomous mutations for a repository when ANY holds inside the rolling 28-day window:
//! 1. Zero-budget judge repository (`budget_limit <= 0.0`) incurs any non-success failure event.
//! 2. Rolling error budget is exhausted (`budget_consumed >= budget_limit`).
//! 3. A single incident consumes `> 20%` of the 4-week budget (`DR-SRW-02`).
//! 4. `BrierBrake` trips on repeated high-confidence failures.

use crate::rsi::BrierBrake;
use serde::{Deserialize, Serialize};

pub const ROLLING_WINDOW_SECS: i64 = 28 * 86_400;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BudgetEventKind {
    Success,
    MinorRegression,
    MajorRegression,
    HumanRevert,
    HandoffFailure,
    SecurityVeto,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RepoBudgetEvent {
    pub ts_unix: i64,
    pub repo_id: String,
    pub kind: BudgetEventKind,
    pub cost_fraction: f64,
    #[serde(default)]
    pub brier_prior: Option<f64>,
    pub succeeded: bool,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RepoBudgetStatus {
    pub repo_id: String,
    pub window_days: u32,
    pub budget_limit: f64,
    pub budget_consumed: f64,
    pub remaining_fraction: f64,
    pub single_incident_breach: bool,
    pub brier_tripped: bool,
    pub frozen: bool,
    #[serde(default)]
    pub freeze_reason: Option<String>,
    pub events_in_window: usize,
}

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

pub fn evaluate_repo_error_budget(
    repo_id: &str,
    budget_limit: f64,
    events: &[RepoBudgetEvent],
    now_unix: i64,
) -> RepoBudgetStatus {
    let window_start = now_unix.saturating_sub(ROLLING_WINDOW_SECS);
    let mut consumed = 0.0f64;
    let mut single_breach = false;
    let mut brier_pairs: Vec<(f64, bool)> = Vec::new();
    let mut count = 0usize;

    for ev in events {
        if !ev.repo_id.eq_ignore_ascii_case(repo_id) {
            continue;
        }
        if ev.ts_unix < window_start || ev.ts_unix > now_unix {
            continue;
        }
        count += 1;
        if ev.kind != BudgetEventKind::Success {
            let cost = ev.cost_fraction.max(0.0);
            consumed += cost;
            if budget_limit > 0.0 && cost > 0.20 * budget_limit {
                single_breach = true;
            }
        }
        if let Some(p) = ev.brier_prior {
            brier_pairs.push((p, ev.succeeded));
        }
    }

    let brier_verdict = BrierBrake::evaluate(&brier_pairs);
    let brier_tripped = brier_verdict.is_tripped();
    let budget_consumed = round4(consumed);
    let remaining_fraction = round4((budget_limit - consumed).max(0.0));

    let mut reasons = Vec::new();
    if budget_limit <= 0.0 && consumed > 0.0 {
        reasons.push(format!(
            "zero-budget judge repo incurred {budget_consumed:.4} error cost"
        ));
    } else if budget_limit > 0.0 && consumed >= budget_limit {
        reasons.push(format!(
            "4-week error budget exhausted ({budget_consumed:.4} >= {budget_limit:.4})"
        ));
    }
    if single_breach {
        reasons.push("single incident consumed >20% of 4-week budget (SRE DR-SRW-02)".into());
    }
    if brier_tripped {
        reasons.push("BrierBrake tripped on repeated high-confidence failures".into());
    }

    let frozen = !reasons.is_empty();
    let freeze_reason = if frozen {
        Some(reasons.join("; "))
    } else {
        None
    };

    RepoBudgetStatus {
        repo_id: repo_id.to_string(),
        window_days: 28,
        budget_limit: round4(budget_limit),
        budget_consumed,
        remaining_fraction,
        single_incident_breach: single_breach,
        brier_tripped,
        frozen,
        freeze_reason,
        events_in_window: count,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(ts: i64, kind: BudgetEventKind, cost: f64, prior: Option<f64>, ok: bool) -> RepoBudgetEvent {
        RepoBudgetEvent {
            ts_unix: ts,
            repo_id: "ca-ts".into(),
            kind,
            cost_fraction: cost,
            brier_prior: prior,
            succeeded: ok,
            detail: "test".into(),
        }
    }

    #[test]
    fn healthy_window_and_expiry() {
        let now = 30 * 86_400;
        let events = vec![
            ev(100, BudgetEventKind::MajorRegression, 0.05, None, false), // expired (>28d)
            ev(now - 3600, BudgetEventKind::MinorRegression, 0.005, Some(0.6), false),
            ev(now - 60, BudgetEventKind::Success, 0.0, Some(0.8), true),
        ];
        let st = evaluate_repo_error_budget("ca-ts", 0.05, &events, now);
        assert!(!st.frozen);
        assert_eq!(st.events_in_window, 2);
        assert!((st.budget_consumed - 0.005).abs() < 1e-6);
    }

    #[test]
    fn freezes_on_single_20pct_incident_exhaustion_brier_and_zero_budget() {
        let now = 30 * 86_400;
        // >20% of 0.05 is >0.01
        let s1 = evaluate_repo_error_budget("ca-ts", 0.05, &[ev(now - 10, BudgetEventKind::HumanRevert, 0.015, None, false)], now);
        assert!(s1.frozen && s1.single_incident_breach);

        // Full exhaustion via small hits
        let smalls: Vec<_> = (0..5).map(|i| ev(now - 100 - i, BudgetEventKind::MinorRegression, 0.01, None, false)).collect();
        let s2 = evaluate_repo_error_budget("ca-ts", 0.05, &smalls, now);
        assert!(s2.frozen && !s2.single_incident_breach);

        // BrierBrake trip (2 high-conf failures)
        let brier = vec![
            ev(now - 20, BudgetEventKind::MinorRegression, 0.001, Some(0.85), false),
            ev(now - 10, BudgetEventKind::MinorRegression, 0.001, Some(0.90), false),
        ];
        let s3 = evaluate_repo_error_budget("ca-ts", 0.05, &brier, now);
        assert!(s3.frozen && s3.brier_tripped);

        // Zero-budget judge repo freezes on any non-success cost
        let s4 = evaluate_repo_error_budget("qa", 0.0, &[RepoBudgetEvent {
            ts_unix: now - 10,
            repo_id: "qa".into(),
            kind: BudgetEventKind::HandoffFailure,
            cost_fraction: 0.001,
            brier_prior: None,
            succeeded: false,
            detail: "broken".into(),
        }], now);
        assert!(s4.frozen);
    }
}
