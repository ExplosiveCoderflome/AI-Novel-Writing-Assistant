//! Structured mission recipes and Letta-style compact cross-engine trajectory
//! handoff helpers (v1.8.0).

use crate::ipc::ControlState;
use crate::mission_runner::start_mission;
use chrono::Utc;
use ga_core::durable::{DurableStore, MissionRecipeRecord, MissionRunRecord};
use ga_core::ledger::FlightRecorder;
use rand::RngCore;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;

fn new_recipe_id() -> String {
    let mut buf = [0u8; 4];
    rand::thread_rng().fill_bytes(&mut buf);
    format!("rcp-{}", hex::encode(buf))
}

/// Deterministic post-run contract verifier checking expected artifact filenames exist and are non-empty.
pub fn verify_expected_artifacts(workdir: &Path, expected_json: &str) -> (bool, Vec<String>) {
    let expected: Vec<String> = serde_json::from_str(expected_json).unwrap_or_default();
    if expected.is_empty() {
        return (true, Vec::new());
    }
    let mut missing = Vec::new();
    for rel in expected {
        let clean = rel.trim().replace('\\', "/");
        if clean.is_empty() || clean.contains("..") {
            missing.push(clean);
            continue;
        }
        let p = workdir.join(&clean);
        match std::fs::metadata(&p) {
            Ok(m) if m.is_file() && m.len() > 0 => {}
            _ => missing.push(clean),
        }
    }
    (missing.is_empty(), missing)
}

/// Build a compact Letta-style trajectory handoff prompt for `hermes <-> agy` escalation.
pub fn build_handoff_prompt(prev: &MissionRunRecord, next_worker: &str) -> String {
    let summary_clip: String = prev.output_summary.chars().take(600).collect();
    let err_clip: String = prev.error_message.chars().take(240).collect();
    let artifacts: Vec<Value> = serde_json::from_str(&prev.artifacts_json).unwrap_or_default();
    let art_names: Vec<String> = artifacts
        .iter()
        .filter_map(|a| a.get("path").and_then(|v| v.as_str()).map(ToString::to_string))
        .take(6)
        .collect();
    format!(
        "[Trajectory Handoff: {} -> {}]\n\
         Prior Mission: {} (status={})\n\
         Artifacts Created: {}\n\
         Prior Error: {}\n\
         Prior Summary: {}\n\
         [/Trajectory Handoff]\n\
         Complete the original task cleanly in the current workspace:\n{}",
        prev.worker,
        next_worker,
        prev.id,
        prev.status,
        if art_names.is_empty() { "none".into() } else { art_names.join(", ") },
        if err_clip.is_empty() { "none".into() } else { err_clip },
        if summary_clip.is_empty() { "none".into() } else { summary_clip },
        prev.prompt
    )
}

pub fn save_mission_as_recipe(state: &ControlState, payload: &Value) -> Result<Value, (u16, String)> {
    let mission_id = payload
        .get("mission_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if mission_id.is_empty() {
        return Err((400, "mission_id required".into()));
    }
    let store = DurableStore::open(&state.data_dir.join("control.sqlite"))
        .map_err(|e| (500, e.to_string()))?;
    let prev = store
        .get_mission_run(mission_id)
        .map_err(|e| (500, e.to_string()))?
        .ok_or_else(|| (404, format!("mission not found: {mission_id}")))?;
    let meta = store.get_mission_meta(mission_id).ok().flatten();
    let ws_alias = payload
        .get("workspace_alias")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .or_else(|| meta.as_ref().map(|m| m.0.clone()))
        .unwrap_or_default();

    let raw_name = payload
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let name = if raw_name.is_empty() {
        format!("recipe-{}", mission_id.trim_start_matches("msn-"))
    } else {
        raw_name.to_ascii_lowercase().replace(' ', "-")
    };
    let expected: Vec<String> = payload
        .get("expected_artifacts")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(ToString::to_string))
                .collect()
        })
        .unwrap_or_else(|| {
            let arts: Vec<Value> = serde_json::from_str(&prev.artifacts_json).unwrap_or_default();
            arts.iter()
                .filter_map(|a| a.get("path").and_then(|v| v.as_str()).map(ToString::to_string))
                .take(5)
                .collect()
        });

    let now = Utc::now().to_rfc3339();
    let rec = MissionRecipeRecord {
        id: new_recipe_id(),
        name: name.clone(),
        worker: prev.worker,
        workspace_alias: ws_alias,
        prompt_template: prev.prompt,
        max_turns: prev.max_turns,
        timeout_secs: prev.timeout_secs,
        expected_artifacts_json: serde_json::to_string(&expected).unwrap_or_else(|_| "[]".into()),
        source_mission_id: mission_id.to_string(),
        created_at: now.clone(),
        updated_at: now,
        run_count: 0,
        status: "active".into(),
    };
    store
        .upsert_mission_recipe(&rec)
        .map_err(|e| (500, e.to_string()))?;
    Ok(json!({"saved": true, "recipe": rec}))
}

pub fn list_recipes_json(state: &ControlState) -> Value {
    let items = DurableStore::open(&state.data_dir.join("control.sqlite"))
        .ok()
        .and_then(|s| s.list_mission_recipes(50).ok())
        .unwrap_or_default();
    json!({"recipes": items, "count": items.len()})
}

pub fn run_recipe(state: &Arc<ControlState>, payload: &Value) -> Result<Value, (u16, String)> {
    let name = payload
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if name.is_empty() {
        return Err((400, "recipe name required".into()));
    }
    let store = DurableStore::open(&state.data_dir.join("control.sqlite"))
        .map_err(|e| (500, e.to_string()))?;
    let rcp = store
        .get_mission_recipe_by_name(name)
        .map_err(|e| (500, e.to_string()))?
        .ok_or_else(|| (404, format!("recipe not found: {name}")))?;
    let expected: Value =
        serde_json::from_str(&rcp.expected_artifacts_json).unwrap_or_else(|_| json!([]));
    let source = payload.get("source").and_then(|v| v.as_str()).unwrap_or("recipe");
    let auto_deliver = payload.get("auto_deliver_artifacts").and_then(|v| v.as_bool()).unwrap_or(false);
    let req = json!({
        "prompt": rcp.prompt_template,
        "worker": rcp.worker,
        "workspace_alias": rcp.workspace_alias,
        "max_turns": rcp.max_turns,
        "timeout_secs": rcp.timeout_secs,
        "expected_artifacts": expected,
        "source": source,
        "auto_deliver_artifacts": auto_deliver,
    });
    let out = start_mission(state, &req)?;
    let _ = store.increment_recipe_run_count(name);
    Ok(out)
}

fn recipe_target_id(name: &str) -> String {
    let mut slug = String::new();
    for c in name.trim().to_ascii_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if (c == '-' || c == '_' || c == ' ') && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let slug = slug.trim_matches('-');
    if slug.is_empty() {
        "recipe-custom".into()
    } else {
        format!("recipe-{}", &slug[..slug.len().min(48)])
    }
}

/// Parse human cadence labels into clamped seconds (`[3600, 2592000]`).
pub fn parse_cadence_secs(raw: &str) -> Result<i64, String> {
    let s = raw.trim().to_ascii_lowercase();
    let raw_zh = raw.trim();
    match (s.as_str(), raw_zh) {
        ("hourly", _) | (_, "每小时") => Ok(3_600),
        ("6h", _) => Ok(21_600),
        ("12h", _) => Ok(43_200),
        ("daily", _) | (_, "每天") | (_, "每日") => Ok(86_400),
        ("weekly", _) | (_, "每周") => Ok(604_800),
        _ => {
            if let Ok(n) = s.parse::<i64>() {
                Ok(n.clamp(3_600, 2_592_000))
            } else {
                Err(format!("unsupported cadence '{raw}'; use hourly, 6h, 12h, daily, weekly, or seconds"))
            }
        }
    }
}

/// Schedule a saved mission recipe into `autonomy_targets` (`kind = "recipe_mission"`).
pub fn schedule_recipe(state: &ControlState, payload: &Value) -> Result<Value, (u16, String)> {
    let name = payload.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
    if name.is_empty() {
        return Err((400, "recipe name required".into()));
    }
    let cadence_raw = payload
        .get("cadence")
        .and_then(|v| v.as_str())
        .or_else(|| payload.get("cadence_secs").and_then(|v| v.as_i64()).map(|_| ""))
        .unwrap_or("daily");
    let cadence_secs = if let Some(n) = payload.get("cadence_secs").and_then(|v| v.as_i64()) {
        n.clamp(3_600, 2_592_000)
    } else {
        parse_cadence_secs(cadence_raw).map_err(|e| (400, e))?
    };
    let auto_deliver = payload
        .get("auto_deliver_artifacts")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);

    let store = DurableStore::open(&state.data_dir.join("control.sqlite"))
        .map_err(|e| (500, e.to_string()))?;
    let rcp = store
        .get_mission_recipe_by_name(name)
        .map_err(|e| (500, e.to_string()))?
        .ok_or_else(|| (404, format!("recipe not found: {name}")))?;

    let target_id = recipe_target_id(&rcp.name);
    let cfg = json!({
        "recipe_name": rcp.name,
        "worker": rcp.worker,
        "workspace_alias": rcp.workspace_alias,
        "auto_deliver_artifacts": auto_deliver,
        "quiet_start_hour": 23,
        "quiet_end_hour": 8,
        "script": rcp.name,
    });
    store
        .upsert_autonomy_target(&target_id, "recipe_mission", &cfg.to_string(), true, cadence_secs)
        .map_err(|e| (500, e.to_string()))?;
    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                &target_id,
                "recipe_scheduled",
                "mission_recipes",
                json!({"recipe_name": rcp.name, "cadence_secs": cadence_secs, "auto_deliver": auto_deliver}),
            );
        }
    }
    Ok(json!({
        "scheduled": true,
        "target_id": target_id,
        "recipe_name": rcp.name,
        "cadence_secs": cadence_secs,
        "auto_deliver_artifacts": auto_deliver,
    }))
}

/// Archive (disable, never delete — Constitution 1) a scheduled mission recipe.
pub fn unschedule_recipe(state: &ControlState, payload: &Value) -> Result<Value, (u16, String)> {
    let name = payload.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
    if name.is_empty() {
        return Err((400, "recipe name required".into()));
    }
    let target_id = recipe_target_id(name);
    let store = DurableStore::open(&state.data_dir.join("control.sqlite"))
        .map_err(|e| (500, e.to_string()))?;
    let targets = store.list_autonomy_targets().map_err(|e| (500, e.to_string()))?;
    let target = targets
        .into_iter()
        .find(|t| t.id == target_id && t.kind == "recipe_mission")
        .ok_or_else(|| (404, format!("scheduled recipe not found: {name}")))?;

    store
        .upsert_autonomy_target(&target.id, &target.kind, &target.config_json, false, target.cadence_secs)
        .map_err(|e| (500, e.to_string()))?;
    let _ = store.mark_target_run(&target.id, Utc::now().timestamp(), "archived_schedule", None);
    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(
                &target.id,
                "recipe_unscheduled",
                "mission_recipes",
                json!({"recipe_name": name, "archived": true}),
            );
        }
    }
    Ok(json!({
        "archived": true,
        "target_id": target.id,
        "recipe_name": name,
        "enabled": false,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifies_expected_artifacts_contract_deterministically() {
        let dir = std::env::temp_dir().join(format!("ga-rcp-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("brief.md"), "ok").unwrap();
        std::fs::write(dir.join("empty.md"), "").unwrap();

        let (ok1, miss1) = verify_expected_artifacts(&dir, r#"["brief.md"]"#);
        assert!(ok1 && miss1.is_empty());
        let (ok2, miss2) = verify_expected_artifacts(&dir, r#"["brief.md","empty.md","ghost.md"]"#);
        assert!(!ok2);
        assert_eq!(miss2, vec!["empty.md", "ghost.md"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn formats_compact_trajectory_handoff_prompt() {
        let prev = MissionRunRecord {
            id: "msn-abc".into(),
            prompt: "Write brief.md".into(),
            worker: "hermes".into(),
            requested_worker: "hermes".into(),
            status: "failed".into(),
            workdir: ".".into(),
            source: "api".into(),
            max_turns: 5,
            timeout_secs: 60,
            exit_code: Some(1),
            output_summary: "partial draft".into(),
            error_message: "bad json".into(),
            artifacts_json: r#"[{"path":"draft.md"}]"#.into(),
            created_at: "t".into(),
            started_at: "t".into(),
            finished_at: Some("t".into()),
            duration_ms: 100,
        };
        let handoff = build_handoff_prompt(&prev, "agy");
        assert!(handoff.contains("hermes -> agy"));
        assert!(handoff.contains("draft.md"));
        assert!(handoff.contains("bad json"));
        assert!(handoff.contains("Write brief.md"));
    }

    #[test]
    fn parses_cadence_labels_and_clamps_seconds() {
        assert_eq!(parse_cadence_secs("hourly").unwrap(), 3_600);
        assert_eq!(parse_cadence_secs("每小时").unwrap(), 3_600);
        assert_eq!(parse_cadence_secs("12h").unwrap(), 43_200);
        assert_eq!(parse_cadence_secs("daily").unwrap(), 86_400);
        assert_eq!(parse_cadence_secs("每天").unwrap(), 86_400);
        assert_eq!(parse_cadence_secs("weekly").unwrap(), 604_800);
        assert_eq!(parse_cadence_secs("10").unwrap(), 3_600);
        assert!(parse_cadence_secs("forever").is_err());
    }

    #[test]
    fn recipe_target_id_slugifies_safely() {
        assert_eq!(recipe_target_id("v18-xagent-smoke"), "recipe-v18-xagent-smoke");
        assert_eq!(recipe_target_id("My Daily_Brief!"), "recipe-my-daily-brief");
    }
}
