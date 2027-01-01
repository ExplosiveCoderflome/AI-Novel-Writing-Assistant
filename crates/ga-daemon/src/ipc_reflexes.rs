//! Authenticated HTTP routes for GeneralAgent v2.0.0 Compiled Reflexes (`/reflexes*`).

use crate::cognitive_bridge::{
    call_xagent_gateway, list_cognitive_experts, preview_zlibrary_acquire, resolve_experts_dir,
    resolve_xagent_root, run_cognitive_expert,
};
use crate::ipc::{write_json, ControlState};
use crate::reflex_compiler::{compile_recipe_to_reflex, heal_reflex, record_shadow_result, rollback_reflex};
use crate::reflex_runtime::{
    compiled_root, list_reflexes_overview, load_reflex_packs, try_execute_active_reflex,
    verify_reflex_pack_all_gates, ReflexExecOutcome,
};
use serde_json::{json, Value};
use std::net::TcpStream;
use std::sync::Arc;

pub fn try_handle_reflexes(
    stream: &mut TcpStream,
    state: &Arc<ControlState>,
    method: &str,
    path: &str,
    _query: &str,
    body: &[u8],
) -> Option<std::io::Result<()>> {
    match (method, path) {
        ("GET", "/reflexes") => {
            let mut ov = list_reflexes_overview(state);
            let experts = list_cognitive_experts(&resolve_experts_dir());
            ov["cognitive_count"] = json!(experts.len());
            ov["cognitive_experts"] = json!(experts);
            Some(write_json(stream, 200, ov))
        }
        ("GET", "/experts") => {
            let dir = resolve_experts_dir();
            let experts = list_cognitive_experts(&dir);
            Some(write_json(stream, 200, json!({"experts": experts, "count": experts.len(), "read_only": true, "root": dir.display().to_string()})))
        }
        ("POST", "/experts/run") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let expert_id = val.get("expert_id").or_else(|| val.get("id")).and_then(|v| v.as_str()).unwrap_or("");
            let text = val.get("text").or_else(|| val.get("scenario")).and_then(|v| v.as_str()).unwrap_or("");
            let mode = val.get("mode").and_then(|v| v.as_str()).unwrap_or("auto");
            match run_cognitive_expert(&resolve_experts_dir(), expert_id, text, mode) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/experts/gateway") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let action = val.get("action").and_then(|v| v.as_str()).unwrap_or("");
            let export_root = state.data_dir.join("expert_exports");
            match call_xagent_gateway(&resolve_xagent_root(), action, &val, &export_root) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/experts/books/preview") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let query = val.get("query").and_then(|v| v.as_str()).unwrap_or("");
            let domain_profile = val.get("domain_profile").and_then(|v| v.as_str()).unwrap_or("auto");
            let max_books = val.get("max_books").and_then(|v| v.as_u64()).unwrap_or(2) as u32;
            let min_score = val.get("min_quality_score").and_then(|v| v.as_u64()).unwrap_or(50) as u32;
            match preview_zlibrary_acquire(&resolve_xagent_root(), query, domain_profile, max_books, min_score) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/reflexes/shadow-check") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let slug = val.get("slug").and_then(|v| v.as_str()).unwrap_or("");
            let matched = val.get("matched").and_then(|v| v.as_bool()).unwrap_or(false);
            match record_shadow_result(state, slug, matched) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/reflexes/verify") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let slug = val.get("slug").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty());
            if let Some(s) = slug {
                let res = verify_reflex_pack_all_gates(&state.repo_root, &compiled_root(&state.repo_root).join(s), true);
                let code = if res.get("all_passed").and_then(|v| v.as_bool()) == Some(true) { 200 } else { 422 };
                return Some(write_json(stream, code, res));
            }
            let packs = load_reflex_packs(&state.repo_root);
            let mut results = Vec::new();
            let mut all_ok = true;
            for p in packs {
                let r = verify_reflex_pack_all_gates(&state.repo_root, &p.dir, true);
                if r.get("all_passed").and_then(|v| v.as_bool()) != Some(true) {
                    all_ok = false;
                }
                results.push(r);
            }
            Some(write_json(stream, 200, json!({"all_passed": all_ok, "results": results, "count": results.len()})))
        }
        ("POST", "/reflexes/run") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let slug = val.get("slug").and_then(|v| v.as_str()).unwrap_or("").trim();
            if slug.is_empty() {
                return Some(write_json(stream, 400, json!({"error": "slug required"})));
            }
            let input = val.get("input").cloned().unwrap_or_else(|| json!({}));
            let mode = val.get("mode").and_then(|v| v.as_str()).unwrap_or("active");
            match try_execute_active_reflex(state, slug, &input, mode) {
                ReflexExecOutcome::Hit { output, latency_ms, spot_check_due } => Some(write_json(
                    stream,
                    200,
                    json!({
                        "outcome": "hit",
                        "slug": slug,
                        "invariant_ok": true,
                        "latency_ms": latency_ms,
                        "spot_check_due": spot_check_due,
                        "output": output
                    }),
                )),
                ReflexExecOutcome::Abstain { reason, latency_ms } => Some(write_json(
                    stream,
                    200,
                    json!({"outcome": "abstain", "slug": slug, "invariant_ok": true, "latency_ms": latency_ms, "reason": reason}),
                )),
                ReflexExecOutcome::InvariantViolation { reason, latency_ms } => Some(write_json(
                    stream,
                    422,
                    json!({"outcome": "invariant_violation", "slug": slug, "invariant_ok": false, "latency_ms": latency_ms, "error": reason}),
                )),
                ReflexExecOutcome::Error { reason, latency_ms } => Some(write_json(
                    stream,
                    500,
                    json!({"outcome": "error", "slug": slug, "invariant_ok": false, "latency_ms": latency_ms, "error": reason}),
                )),
            }
        }
        ("POST", "/reflexes/compile") | ("POST", "/recipes/compile") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match compile_recipe_to_reflex(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/reflexes/heal") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match heal_reflex(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/reflexes/rollback") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let slug = val.get("slug").and_then(|v| v.as_str()).unwrap_or("");
            match rollback_reflex(state, slug) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        _ => None,
    }
}
