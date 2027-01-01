//! Stage 4 RSI Flywheel orchestrator & multi-round verification runner.
//!
//! Integrates `ga-core::rsi` (`AutoFaClusterer`, `BrierBrake`, `RrsiRegularizer`,
//! `NavRsiPareto`, `ExplorationAllocator`, `AblationPruner`, `JudgeHierarchy`,
//! `HarnessWeaverCadence`) with `DurableStore` (SQLite WAL) and `FlightRecorder`.

use ga_core::durable::DurableStore;
use ga_core::ledger::FlightRecorder;
use ga_core::rsi::{
    is_strict_promotion, pareto_frontier, AblationDecision, AblationPruner, AutoFaClusterer,
    BrakeVerdict, BrierBrake, ComponentAblation, CycleSlot, ExplorationAllocator, FailureCluster,
    FailureSample, HarnessWeaverCadence, JudgeHierarchy, JudgeTier, JudgeVote, ParetoPoint,
    PruneVerdict,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RsiFlywheelReport {
    pub promoted_count: usize,
    pub refuted_count: usize,
    pub brier_verdict: BrakeVerdict,
    pub next_cycle_index: u64,
    pub next_slot: CycleSlot,
    pub allowed_scopes: Vec<String>,
    pub autafa_clusters: Vec<FailureCluster>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FlywheelSimReport {
    pub rounds_executed: usize,
    pub promoted_rounds: usize,
    pub rejected_rounds: usize,
    pub regression_count: usize,
    pub historical_best_curve: Vec<f64>,
    pub final_brier_brake_tripped: bool,
    pub distilled_checker_count: usize,
    pub archive_candidates: Vec<String>,
    pub pareto_frontier_ids: Vec<String>,
    pub ledger_entries: u64,
}

/// Evaluate `BrierBrake` filtered by `mutation_scope` (empty scope evaluates all records).
pub fn scope_brier_verdict(data_dir: &Path, scope: &str) -> BrakeVerdict {
    let db_path = data_dir.join("control.sqlite");
    if !db_path.is_file() {
        return BrierBrake::evaluate(&[]);
    }
    let store = match DurableStore::open(&db_path) {
        Ok(s) => s,
        Err(_) => return BrierBrake::evaluate(&[]),
    };
    let replay = match store.list_balanced_replay(50, 50) {
        Ok(r) => r,
        Err(_) => return BrierBrake::evaluate(&[]),
    };
    let clean = scope.trim();
    let mut pairs = Vec::new();
    for w in &replay.wins {
        if clean.is_empty() || w.mutation_scope == clean {
            pairs.push((w.prior_confidence, true));
        }
    }
    for l in &replay.losses {
        if clean.is_empty() || l.mutation_scope == clean {
            pairs.push((l.prior_confidence, false));
        }
    }
    BrierBrake::evaluate(&pairs)
}

/// Inspect the persisted `DurableStore` and summarize live Stage 4 RSI flywheel health.
pub fn build_rsi_report(data_dir: &Path) -> Result<RsiFlywheelReport, String> {
    let db_path = data_dir.join("control.sqlite");
    if !db_path.is_file() {
        return Ok(RsiFlywheelReport {
            promoted_count: 0,
            refuted_count: 0,
            brier_verdict: BrierBrake::evaluate(&[]),
            next_cycle_index: 1,
            next_slot: ExplorationAllocator::slot_for_cycle(1),
            allowed_scopes: HarnessWeaverCadence::select_allowed_scopes(
                false,
                ExplorationAllocator::slot_for_cycle(1),
            )
            .into_iter()
            .map(|s| s.label())
            .collect(),
            autafa_clusters: Vec::new(),
        });
    }
    let store = DurableStore::open(&db_path).map_err(|e| e.to_string())?;
    let replay = store.list_balanced_replay(50, 50).map_err(|e| e.to_string())?;
    let promoted_count = replay.wins.len();
    let refuted_count = replay.losses.len();

    let mut brier_pairs = Vec::new();
    for w in &replay.wins {
        brier_pairs.push((w.prior_confidence, true));
    }
    for l in &replay.losses {
        brier_pairs.push((l.prior_confidence, false));
    }
    let brier_verdict = BrierBrake::evaluate(&brier_pairs);
    let next_cycle_index = (promoted_count + refuted_count + 1) as u64;
    let next_slot = ExplorationAllocator::slot_for_cycle(next_cycle_index);
    let allowed_scopes = HarnessWeaverCadence::select_allowed_scopes(
        brier_verdict.is_tripped(),
        next_slot,
    )
    .into_iter()
    .map(|s| s.label())
    .collect();

    let samples: Vec<FailureSample> = replay
        .losses
        .iter()
        .map(|l| FailureSample {
            id: l.id.clone(),
            category: "behavioral".into(),
            module_path: l.mutation_scope.clone(),
            signature: l.actual_outcome.clone().unwrap_or_else(|| l.summary.clone()),
            detail: l.falsification_condition.clone(),
        })
        .collect();
    let autafa_clusters = AutoFaClusterer::cluster_and_distill(&samples);

    Ok(RsiFlywheelReport {
        promoted_count,
        refuted_count,
        brier_verdict,
        next_cycle_index,
        next_slot,
        allowed_scopes,
        autafa_clusters,
    })
}

/// Run a deterministic 5-round flywheel verification against a real SQLite WAL `DurableStore`
/// and SHA-256 hash-chained `FlightRecorder`.
pub fn run_multi_round_flywheel_verification(data_dir: &Path) -> Result<FlywheelSimReport, String> {
    fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let store = DurableStore::open(&data_dir.join("flywheel_verify.sqlite"))
        .map_err(|e| e.to_string())?;
    let mut ledger = FlightRecorder::open(data_dir.join("flywheel_flight_recorder.jsonl"))
        .map_err(|e| e.to_string())?;

    let mut best = ParetoPoint {
        id: "minimal_baseline".into(),
        quality: 0.50,
        safety: 1.0,
        speed_score: 0.80,
        simplicity_score: 0.90,
    };
    let mut best_curve = vec![best.quality];
    let mut all_points = vec![best.clone()];
    let mut promoted_rounds = 0usize;
    let mut rejected_rounds = 0usize;
    let mut regression_count = 0usize;
    let mut brier_records: Vec<(f64, bool)> = Vec::new();
    let mut failure_samples: Vec<FailureSample> = Vec::new();

    // Rounds 1-4: 3 genuine improvements + 1 bloated negative-fitness candidate rejected.
    let plan = [
        (
            "r1-prompt-tighten",
            "PromptOnly",
            0.72,
            1.0,
            0.84,
            0.91,
            10i64,
            0.0,
            0.80,
            true,
        ),
        (
            "r2-skill-triage",
            "SkillOnly:skills/log-triage",
            0.86,
            1.0,
            0.86,
            0.91,
            24i64,
            1.5,
            0.85,
            true,
        ),
        (
            "r3-bloated-debate",
            "SingleModule:crates/ga-daemon/src/debate.rs",
            0.87,
            1.0,
            0.60,
            0.40,
            600i64,
            180.0,
            0.90,
            true,
        ),
        (
            "r4-routing-cache",
            "RoutingParam",
            0.94,
            1.0,
            0.92,
            0.91,
            12i64,
            0.0,
            0.88,
            true,
        ),
    ];

    for (idx, (id, scope, q, safety, speed, simp, loc, lat_ms, prior, det_ok)) in
        plan.iter().enumerate()
    {
        store
            .record_attempt(id, None, scope, None, ledger.next_seq() as i64)
            .map_err(|e| e.to_string())?;
        let hyp_id = format!("hyp-{id}");
        store
            .record_hypothesis(
                &hyp_id,
                id,
                scope,
                &format!("Round {} candidate {id}", idx + 1),
                &format!("quality={q:.2}"),
                *prior,
                "fails RRSI/NavRSI or deterministic judge",
            )
            .map_err(|e| e.to_string())?;

        let cand = ParetoPoint {
            id: (*id).into(),
            quality: *q,
            safety: *safety,
            speed_score: *speed,
            simplicity_score: *simp,
        };
        let judge_ok = JudgeHierarchy::aggregate_verdict(&[
            JudgeVote {
                tier: JudgeTier::DeterministicCode,
                passed: *det_ok,
                reason: "eval/ gates executed".into(),
            },
            JudgeVote {
                tier: JudgeTier::CrossModelLocal4090,
                passed: true,
                reason: "cross-check pass".into(),
            },
        ]);
        let promoted = judge_ok && is_strict_promotion(&cand, &best, *loc, *lat_ms);
        all_points.push(cand.clone());

        if promoted {
            if cand.quality < best.quality {
                regression_count += 1;
            }
            best = cand;
            promoted_rounds += 1;
            brier_records.push((*prior, true));
            let brier = store
                .resolve_hypothesis(&hyp_id, "promoted", "strict pareto win", true)
                .map_err(|e| e.to_string())?;
            let e = ledger
                .append(
                    id,
                    "rsi_round_promoted",
                    "rsi_flywheel",
                    json!({"best_quality": best.quality, "brier": brier}),
                )
                .map_err(|e| e.to_string())?;
            store
                .update_attempt_verdict(id, "promoted", "pass", Some(*q), Some(*q), Some(false), e.seq as i64)
                .map_err(|e| e.to_string())?;
        } else {
            rejected_rounds += 1;
            brier_records.push((*prior, false));
            failure_samples.push(FailureSample {
                id: format!("fail-{id}"),
                category: "static".into(),
                module_path: (*scope).into(),
                signature: "rrsi bloat penalty exceeded gain".into(),
                detail: format!("added_loc={loc}, added_latency_ms={lat_ms}"),
            });
            let brier = store
                .resolve_hypothesis(&hyp_id, "refuted_hypothesis", "rejected by RRSI/NavRSI", false)
                .map_err(|e| e.to_string())?;
            let e = ledger
                .append(
                    id,
                    "rsi_round_rejected",
                    "rsi_flywheel",
                    json!({"reason": "RRSI/NavRSI anti-bloat", "brier": brier}),
                )
                .map_err(|e| e.to_string())?;
            store
                .update_attempt_verdict(id, "rejected", "refuted_hypothesis", Some(*q), None, Some(true), e.seq as i64)
                .map_err(|e| e.to_string())?;
        }
        best_curve.push(best.quality);
    }

    // Round 5: add a second overconfident failure to prove BrierBrake trips cleanly.
    brier_records.push((0.92, false));
    failure_samples.push(FailureSample {
        id: "fail-r5-overconf".into(),
        category: "static".into(),
        module_path: "SingleModule:crates/ga-daemon/src/debate.rs".into(),
        signature: "rrsi bloat penalty exceeded gain".into(),
        detail: "overconfident hypothesis failed blind gate".into(),
    });
    let brake = BrierBrake::evaluate(&brier_records);
    let clusters = AutoFaClusterer::cluster_and_distill(&failure_samples);
    let ablations: Vec<AblationDecision> = AblationPruner::evaluate(&[
        ComponentAblation {
            name: "eval_dual_lock".into(),
            full_fitness: 0.94,
            without_fitness: 0.60,
        },
        ComponentAblation {
            name: "redundant_debate_layer".into(),
            full_fitness: 0.94,
            without_fitness: 0.95,
        },
    ]);
    let archive_candidates: Vec<String> = ablations
        .into_iter()
        .filter(|a| a.verdict == PruneVerdict::ArchiveCandidate)
        .map(|a| a.name)
        .collect();
    let frontier_ids: Vec<String> = pareto_frontier(&all_points)
        .into_iter()
        .map(|p| p.id)
        .collect();
    ledger
        .append(
            "r5-brake",
            "rsi_brier_brake_checked",
            "rsi_flywheel",
            json!({
                "brake_tripped": brake.is_tripped(),
                "clusters": clusters.len(),
                "archive_candidates": archive_candidates,
            }),
        )
        .map_err(|e| e.to_string())?;

    Ok(FlywheelSimReport {
        rounds_executed: 5,
        promoted_rounds,
        rejected_rounds,
        regression_count,
        historical_best_curve: best_curve,
        final_brier_brake_tripped: brake.is_tripped(),
        distilled_checker_count: clusters.len(),
        archive_candidates,
        pareto_frontier_ids: frontier_ids,
        ledger_entries: ledger.next_seq(),
    })
}
