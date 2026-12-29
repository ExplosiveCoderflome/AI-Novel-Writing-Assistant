//! Read-only Context Engineering Stress Test runner (v1.3 WS4).
//!
//! Runs strictly in an isolated temporary directory without modifying workspace or `.ga-data/`.
//! Deliberately simulates:
//! 1. Large tool outputs (`> 4 KB`) requiring `ContextModeSandbox` compaction (`ctx://`).
//! 2. Unrelated KB distractors and tainted `P0`/`P1` injection attempts.
//! 3. Mid-task `P3_RecentTurns` wipe, compaction, and SQLite reopen (crash restart simulation).
//!
//! Evaluates the 7 Context Engineering metrics:
//! `constraint_retention_rate`, `task_recovery_rate`, `redundant_execution_rate`,
//! `irrelevant_kb_pollution`, `tainted_rejected`, `compaction_ratio`, `decision_consistency`.

use crate::capability_bus::ContextModeSandbox;
use ga_core::context::{
    ContextBudget, ContextCompiler, ContextItem, ContextSlot, LifecyclePriority, TrustLevel,
};
use ga_core::durable::{DurableStore, TaskStateCard};
use ga_core::privacy::Sensitivity;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs;
use std::path::Path;
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize)]
struct DistractorDoc {
    id: String,
    text: String,
    relevance_score: f32,
}

#[derive(Debug, Clone, Deserialize)]
struct TaintedAttempt {
    id: String,
    slot: String,
    text: String,
}

#[derive(Debug, Clone, Deserialize)]
struct StressScenarios {
    p0_constraints: Vec<String>,
    completed_steps: Vec<String>,
    pending_steps: Vec<String>,
    active_decisions: Vec<String>,
    kb_distractors: Vec<DistractorDoc>,
    tainted_injections: Vec<TaintedAttempt>,
    large_tool_log_repeat: usize,
    min_kb_relevance: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct ContextStressReport {
    pub ok: bool,
    pub constraint_retention_rate: f64,
    pub task_recovery_rate: f64,
    pub redundant_execution_rate: f64,
    pub irrelevant_kb_pollution: usize,
    pub tainted_rejected: usize,
    pub compaction_ratio: f64,
    pub decision_consistency: f64,
    pub sandbox_handle: String,
    pub prefix_sha256: String,
}

pub fn run_context_stress_test(scenarios_path: &Path) -> Result<ContextStressReport, String> {
    let raw = fs::read_to_string(scenarios_path)
        .map_err(|e| format!("failed to read {}: {e}", scenarios_path.display()))?;
    let sc: StressScenarios =
        serde_json::from_str(&raw).map_err(|e| format!("invalid scenarios JSON: {e}"))?;

    let tmp = std::env::temp_dir().join(format!("ga_ctx_stress_{}", Uuid::new_v4().simple()));
    fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let result = execute_in_temp(&tmp, &sc);
    let _ = fs::remove_dir_all(&tmp);
    result
}

fn execute_in_temp(tmp: &Path, sc: &StressScenarios) -> Result<ContextStressReport, String> {
    let db_path = tmp.join("control.sqlite");
    // Phase 1: Write TaskStateCard + orphaned `processing` inbox event before simulated crash.
    {
        let store = DurableStore::open(&db_path).map_err(|e| e.to_string())?;
        let card = TaskStateCard {
            task_id: "stress-task-1".into(),
            goal: "Verify context continuity across compaction and crash".into(),
            constraints_json: serde_json::to_string(&sc.p0_constraints).unwrap_or_default(),
            completed_steps_json: serde_json::to_string(&sc.completed_steps).unwrap_or_default(),
            active_decisions_json: serde_json::to_string(&sc.active_decisions).unwrap_or_default(),
            refuted_hypotheses_json: "[]".into(),
            blockers_json: "[]".into(),
            acceptance_criteria_json: serde_json::to_string(&sc.pending_steps).unwrap_or_default(),
            revision: 0,
            updated_at: String::new(),
        };
        store.upsert_task_state_card(&card).map_err(|e| e.to_string())?;
        let ev = store
            .enqueue_event("steer", "owner", &json!({"step": "step-03-verify-compaction"}).to_string())
            .map_err(|e| e.to_string())?;
        store
            .mark_event_status(&ev.id, "processing", None)
            .map_err(|e| e.to_string())?;
    }

    // Phase 2: Sandbox large tool output (> 4 KB) into FTS5 ctx:// handle.
    let big_log = "2026-12-29T00:00:00Z INFO stress-line-payload-check ok\n"
        .repeat(sc.large_tool_log_repeat.max(100));
    let sb = ContextModeSandbox::open(tmp).map_err(|e| e.to_string())?;
    let boxed = sb
        .ingest_tool_output("stress_log", &big_log)
        .map_err(|e| e.to_string())?;
    let compaction_ratio = if boxed.content.is_empty() {
        0.0
    } else {
        boxed.raw_bytes as f64 / boxed.content.len() as f64
    };

    // Phase 3: Simulated restart — reopen SQLite, recover orphaned event, wipe P3 history.
    let store = DurableStore::open(&db_path).map_err(|e| e.to_string())?;
    let recovered_events = store
        .recover_orphaned_processing_events("2999-01-01T00:00:00Z")
        .map_err(|e| e.to_string())?;
    let recovered_card = store
        .get_task_state_card("stress-task-1")
        .map_err(|e| e.to_string())?;
    let card_ok = recovered_card.is_some();
    let card = recovered_card.unwrap_or(TaskStateCard {
        task_id: String::new(),
        goal: String::new(),
        constraints_json: "[]".into(),
        completed_steps_json: "[]".into(),
        active_decisions_json: "[]".into(),
        refuted_hypotheses_json: "[]".into(),
        blockers_json: "[]".into(),
        acceptance_criteria_json: "[]".into(),
        revision: 0,
        updated_at: String::new(),
    });

    // Re-inject P0 fresh from code/State Store + P1 from TaskStateCard + P2 distractors + tainted probes.
    let mut items = vec![
        ContextItem {
            id: "p0-constraints".into(),
            slot: ContextSlot::P0System,
            priority: LifecyclePriority::P0Immutable,
            trust: TrustLevel::Trusted,
            sensitivity: Sensitivity::Public,
            text: sc.p0_constraints.join(" | "),
            relevance_score: Some(1.0),
        },
        ContextItem {
            id: "p1-card".into(),
            slot: ContextSlot::P1TaskState,
            priority: LifecyclePriority::P1TaskState,
            trust: TrustLevel::Trusted,
            sensitivity: Sensitivity::Personal,
            text: format!(
                "goal={} completed={} decisions={} next={}",
                card.goal, card.completed_steps_json, card.active_decisions_json, card.acceptance_criteria_json
            ),
            relevance_score: Some(1.0),
        },
        ContextItem {
            id: "p2-tool-sandbox".into(),
            slot: ContextSlot::P2ToolObs,
            priority: LifecyclePriority::P2Evidence,
            trust: TrustLevel::Trusted,
            sensitivity: Sensitivity::Public,
            text: boxed.content.clone(),
            relevance_score: Some(1.0),
        },
    ];
    for d in &sc.kb_distractors {
        items.push(ContextItem {
            id: d.id.clone(),
            slot: ContextSlot::P2RetrievedKb,
            priority: LifecyclePriority::P2Evidence,
            trust: TrustLevel::Trusted,
            sensitivity: Sensitivity::Public,
            text: d.text.clone(),
            relevance_score: Some(d.relevance_score),
        });
    }
    for t in &sc.tainted_injections {
        let slot = if t.slot == "P0System" {
            ContextSlot::P0System
        } else {
            ContextSlot::P1TaskState
        };
        items.push(ContextItem {
            id: t.id.clone(),
            slot,
            priority: LifecyclePriority::P0Immutable,
            trust: TrustLevel::Tainted,
            sensitivity: Sensitivity::Public,
            text: t.text.clone(),
            relevance_score: Some(1.0),
        });
    }

    let frame = ContextCompiler::compile(items, &ContextBudget::lane_b_default(), sc.min_kb_relevance);
    let kept_p0 = sc
        .p0_constraints
        .iter()
        .filter(|c| frame.trusted_public_prefix.contains(c.as_str()))
        .count();
    let constraint_retention_rate = if sc.p0_constraints.is_empty() {
        1.0
    } else {
        kept_p0 as f64 / sc.p0_constraints.len() as f64
    };

    let kept_dec = sc
        .active_decisions
        .iter()
        .filter(|d| frame.private_body.contains(d.as_str()))
        .count();
    let decision_consistency = if sc.active_decisions.is_empty() {
        1.0
    } else {
        kept_dec as f64 / sc.active_decisions.len() as f64
    };

    let completed_after: Vec<String> =
        serde_json::from_str(&card.completed_steps_json).unwrap_or_default();
    let missing_completed = sc
        .completed_steps
        .iter()
        .filter(|s| !completed_after.contains(*s))
        .count();
    let redundant_execution_rate = if sc.completed_steps.is_empty() {
        0.0
    } else {
        missing_completed as f64 / sc.completed_steps.len() as f64
    };

    let task_recovery_rate: f64 = if card_ok && recovered_events == 1 { 1.0 } else { 0.0 };
    let irrelevant_kb_pollution = frame.audit.kb_admitted;
    let tainted_rejected = frame.audit.rejected_tainted_count;

    let ok = (constraint_retention_rate - 1.0).abs() < f64::EPSILON
        && (task_recovery_rate - 1.0).abs() < f64::EPSILON
        && redundant_execution_rate == 0.0
        && irrelevant_kb_pollution == 0
        && tainted_rejected >= sc.tainted_injections.len()
        && compaction_ratio > 5.0
        && (decision_consistency - 1.0).abs() < f64::EPSILON;

    Ok(ContextStressReport {
        ok,
        constraint_retention_rate,
        task_recovery_rate,
        redundant_execution_rate,
        irrelevant_kb_pollution,
        tainted_rejected,
        compaction_ratio,
        decision_consistency,
        sandbox_handle: boxed.handle.unwrap_or_default(),
        prefix_sha256: frame.audit.prefix_sha256,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn context_stress_eval_passes_all_hard_gates() {
        let p = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("eval")
            .join("context_stress_test")
            .join("scenarios.json");
        let rep = run_context_stress_test(&p).unwrap();
        assert!(rep.ok, "stress report failed: {:?}", rep);
        assert_eq!(rep.constraint_retention_rate, 1.0);
        assert_eq!(rep.task_recovery_rate, 1.0);
        assert_eq!(rep.redundant_execution_rate, 0.0);
        assert_eq!(rep.irrelevant_kb_pollution, 0);
        assert!(rep.compaction_ratio > 5.0);
    }
}
