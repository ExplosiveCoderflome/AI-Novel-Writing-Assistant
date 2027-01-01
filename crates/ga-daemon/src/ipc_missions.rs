//! Authenticated HTTP routes for GeneralAgent v1.8.0 Mission Delivery Center:
//! `/missions*`, `/recipes*`, and `/workspaces*`.

use crate::ipc::{write_json, ControlState};
use crate::mission_recipes::{
    build_handoff_prompt, list_recipes_json, run_recipe, save_mission_as_recipe, schedule_recipe,
    unschedule_recipe,
};
use crate::mission_runner::{
    build_missions_overview, cancel_mission, get_mission_detail, start_mission,
};
use crate::mission_ux::{
    classify_natural_intent, confirm_pending_proposal, export_mission_worktree_branch,
    get_mission_diff,
};
use crate::mission_workspace::{
    load_workspace_aliases, upsert_workspace_alias, validate_artifact_for_telegram,
};
use ga_core::durable::DurableStore;
use serde_json::{json, Value};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::Arc;

pub fn try_handle_missions(
    stream: &mut TcpStream,
    state: &Arc<ControlState>,
    method: &str,
    path: &str,
    query: &str,
    body: &[u8],
) -> Option<std::io::Result<()>> {
    match (method, path) {
        ("GET", "/missions") => {
            let limit = qparam(query, "limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(20)
                .clamp(1, 100);
            Some(write_json(stream, 200, build_missions_overview(state, limit)))
        }
        ("GET", "/missions/detail") => {
            let id = qparam(query, "id").unwrap_or_default();
            if id.trim().is_empty() {
                return Some(write_json(stream, 400, json!({"error": "id query param required"})));
            }
            match get_mission_detail(state, id.trim()) {
                Some(val) => Some(write_json(stream, 200, val)),
                None => Some(write_json(stream, 404, json!({"error": "mission not found", "id": id}))),
            }
        }
        ("POST", "/missions/run") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match start_mission(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/missions/cancel") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let id = val.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
            match cancel_mission(state, id) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err(msg) => Some(write_json(stream, 404, json!({"error": msg}))),
            }
        }
        ("POST", "/missions/classify") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let text = val.get("text").or_else(|| val.get("prompt")).and_then(|v| v.as_str()).unwrap_or("");
            Some(write_json(stream, 200, classify_natural_intent(state, text)))
        }
        ("POST", "/missions/confirm") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let pid = val.get("proposal_id").and_then(|v| v.as_str()).unwrap_or("");
            let action = val.get("action").and_then(|v| v.as_str()).unwrap_or("execute");
            match confirm_pending_proposal(state, pid, action) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("GET", "/missions/diff") => {
            let id = qparam(query, "id").unwrap_or_default();
            match get_mission_diff(state, &id) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/missions/export-branch") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let id = val.get("mission_id").or_else(|| val.get("id")).and_then(|v| v.as_str()).unwrap_or("");
            let branch = val.get("branch_name").or_else(|| val.get("branch")).and_then(|v| v.as_str());
            match export_mission_worktree_branch(state, id, branch) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/missions/retry") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let id = val.get("mission_id").or_else(|| val.get("id")).and_then(|v| v.as_str()).unwrap_or("").trim();
            if id.is_empty() {
                return Some(write_json(stream, 400, json!({"error": "mission_id required"})));
            }
            let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) else {
                return Some(write_json(stream, 500, json!({"error": "db unavailable"})));
            };
            let prev = match store.get_mission_run(id) {
                Ok(Some(p)) => p,
                _ => return Some(write_json(stream, 404, json!({"error": "mission not found"}))),
            };
            let next_worker = val
                .get("worker")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| if prev.worker == "hermes" { "agy" } else { "hermes" });
            let meta = store.get_mission_meta(id).ok().flatten();
            let ws_alias = meta.map(|m| m.0).unwrap_or_default();
            let handoff_prompt = build_handoff_prompt(&prev, next_worker);
            let req = json!({
                "prompt": handoff_prompt,
                "worker": next_worker,
                "workspace_alias": ws_alias,
                "parent_mission_id": prev.id,
                "max_turns": prev.max_turns,
                "timeout_secs": prev.timeout_secs,
                "source": "handoff",
            });
            match start_mission(state, &req) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/missions/deliver") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let id = val.get("mission_id").or_else(|| val.get("id")).and_then(|v| v.as_str()).unwrap_or("").trim();
            if id.is_empty() {
                return Some(write_json(stream, 400, json!({"error": "mission_id required"})));
            }
            let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) else {
                return Some(write_json(stream, 500, json!({"error": "db unavailable"})));
            };
            let rec = match store.get_mission_run(id) {
                Ok(Some(r)) => r,
                _ => return Some(write_json(stream, 404, json!({"error": "mission not found"}))),
            };
            let workdir = PathBuf::from(&rec.workdir);
            let explicit = val.get("path").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());
            let candidates: Vec<String> = if let Some(p) = explicit {
                vec![p.to_string()]
            } else {
                let arts: Vec<Value> = serde_json::from_str(&rec.artifacts_json).unwrap_or_default();
                arts.iter()
                    .filter_map(|a| a.get("path").and_then(|v| v.as_str()).map(ToString::to_string))
                    .take(5)
                    .collect()
            };
            if candidates.is_empty() {
                return Some(write_json(stream, 400, json!({"error": "no artifacts to deliver"})));
            }
            let mut cleared = Vec::new();
            let mut blocked = Vec::new();
            for rel in candidates {
                match validate_artifact_for_telegram(&workdir, &rel) {
                    Ok(info) => cleared.push(info),
                    Err(reason) => blocked.push(json!({"rel_path": rel, "reason": reason})),
                }
            }
            if cleared.is_empty() {
                return Some(write_json(stream, 403, json!({"error": "all requested artifacts blocked", "blocked": blocked})));
            }
            Some(write_json(stream, 200, json!({"mission_id": id, "files": cleared, "blocked": blocked})))
        }
        ("GET", "/recipes") => Some(write_json(stream, 200, list_recipes_json(state))),
        ("POST", "/recipes/save") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match save_mission_as_recipe(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/recipes/run") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match run_recipe(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/recipes/schedule") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match schedule_recipe(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/recipes/unschedule") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match unschedule_recipe(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("GET", "/projects/status") => {
            let alias = qparam(query, "alias").unwrap_or_default();
            match crate::project_loop::inspect_project_status(state, &alias) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/projects/step") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match crate::project_loop::start_project_step(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/projects/cancel") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let alias = val.get("alias").and_then(|v| v.as_str()).unwrap_or("");
            match crate::project_loop::cancel_project_step(alias) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", p) if p.starts_with("/missions/") && p.ends_with("/mark_bad") => {
            let mid = p.trim_start_matches("/missions/").trim_end_matches("/mark_bad");
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let reason = val.get("reason").and_then(|v| v.as_str()).unwrap_or("");
            match crate::decision_feedback::mark_mission_bad(state, mid, reason) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("GET", "/workspaces") => {
            let aliases = load_workspace_aliases(&state.data_dir, &state.repo_root);
            Some(write_json(stream, 200, json!({"workspaces": aliases, "count": aliases.len()})))
        }
        ("POST", "/workspaces") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let alias = val.get("alias").and_then(|v| v.as_str()).unwrap_or("");
            let ws_path = val.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let mode = val.get("mode").and_then(|v| v.as_str()).unwrap_or("ro");
            let desc = val.get("description").and_then(|v| v.as_str()).unwrap_or("");
            match upsert_workspace_alias(&state.data_dir, &state.repo_root, alias, ws_path, mode, desc) {
                Ok(entry) => Some(write_json(stream, 200, json!({"saved": true, "workspace": entry}))),
                Err(msg) => Some(write_json(stream, 403, json!({"error": msg}))),
            }
        }
        _ => None,
    }
}

fn qparam(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(v.replace('+', " "));
            }
        }
    }
    None
}
