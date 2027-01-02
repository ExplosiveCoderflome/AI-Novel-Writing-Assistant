//! Authenticated loopback HTTP routes for Phase 1 Unified Capability Catalog & Router:
//! - `GET  /capabilities/catalog[?id=<cap_id>]`
//! - `POST /capabilities/refresh`
//! - `POST /capabilities/route`

use crate::capability_catalog::{
    build_unified_catalog, catalog_dir, load_persisted_catalog_and_embeddings,
    persist_catalog_and_embeddings, DEFAULT_SKILLMARTS_ROOT, DEFAULT_XAGENT_ROOT,
};
use crate::capability_router::{CapabilityRouterEngine, RouteRequest};
use crate::ipc::{write_json, ControlState};
use serde_json::{json, Value};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

fn qparam(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(v.replace('+', " ").replace("%3A", ":").replace("%3a", ":"));
            }
        }
    }
    None
}

fn ollama_url() -> String {
    std::env::var("GA_OLLAMA_URL").unwrap_or_else(|_| "http://127.0.0.1:11434".into())
}

fn ensure_engine_loaded(state: &ControlState) -> Result<(), String> {
    if let Ok(guard) = state.capabilities.lock() {
        if guard.is_some() {
            return Ok(());
        }
    }
    let built = if let Some((cat, vecs)) = load_persisted_catalog_and_embeddings(&state.data_dir) {
        CapabilityRouterEngine::new(cat, vecs)
    } else {
        let sm = PathBuf::from(std::env::var("GA_SKILLMARTS_ROOT").unwrap_or_else(|_| DEFAULT_SKILLMARTS_ROOT.into()));
        let xa = PathBuf::from(std::env::var("GA_XAGENT_ROOT").unwrap_or_else(|_| DEFAULT_XAGENT_ROOT.into()));
        let cat = build_unified_catalog(&sm, &xa);
        let vecs = persist_catalog_and_embeddings(&state.data_dir, &cat, "");
        CapabilityRouterEngine::new(cat, vecs)
    };
    if let Ok(mut guard) = state.capabilities.lock() {
        if guard.is_none() {
            *guard = Some(built);
        }
    }
    Ok(())
}

pub fn try_handle_capabilities(
    stream: &mut TcpStream,
    state: &Arc<ControlState>,
    method: &str,
    path: &str,
    query: &str,
    body: &[u8],
) -> Option<std::io::Result<()>> {
    match (method, path) {
        ("GET", "/capabilities/catalog") => {
            if let Err(e) = ensure_engine_loaded(state) {
                return Some(write_json(stream, 500, json!({"error": e})));
            }
            let Ok(guard) = state.capabilities.lock() else {
                return Some(write_json(stream, 500, json!({"error": "capability engine lock poisoned"})));
            };
            let Some(eng) = guard.as_ref() else {
                return Some(write_json(stream, 500, json!({"error": "capability engine unavailable"})));
            };
            if let Some(cid) = qparam(query, "id").filter(|s| !s.trim().is_empty()) {
                return match eng.catalog.capabilities.iter().find(|c| c.id == cid.trim()) {
                    Some(cap) => Some(write_json(stream, 200, json!({"capability": cap}))),
                    None => Some(write_json(stream, 404, json!({"error": "capability not found", "id": cid}))),
                };
            }
            Some(write_json(
                stream,
                200,
                json!({
                    "schema_version": eng.catalog.schema_version,
                    "generated_at_utc": eng.catalog.generated_at_utc,
                    "total_count": eng.catalog.total_count,
                    "by_kind": eng.catalog.by_kind,
                    "embeddings_count": eng.embeddings_count,
                    "catalog_path": catalog_dir(&state.data_dir).join("capability.v1.json").display().to_string(),
                }),
            ))
        }
        ("GET", "/capabilities/gateway/tools") => {
            let tools = crate::mcp_gateway_policy::static_gateway_tool_specs();
            let bytes = serde_json::to_string(&tools).unwrap_or_default().len();
            Some(write_json(stream, 200, json!({
                "count": tools.len(),
                "bytes": bytes,
                "est_tokens": (bytes + 3) / 4,
                "max_bytes_budget": crate::mcp_gateway_policy::MAX_STATIC_TOOLS_BYTES,
                "list_changed": false,
                "tools": tools,
            })))
        }
        ("POST", "/capabilities/gateway/mint-approval") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let cid = val.get("capability_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            if cid.is_empty() {
                return Some(write_json(stream, 400, json!({"error": "capability_id required"})));
            }
            let args = val.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let ttl = val.get("ttl_secs").and_then(|v| v.as_i64()).unwrap_or(300).clamp(30, 600);
            let payload_sha = crate::mcp_gateway_policy::canonical_gateway_payload_sha256(cid, &args);
            let secret = crate::autonomy_evolve::load_or_create_approval_hmac_key(&state.data_dir);
            let nonce = uuid::Uuid::new_v4().simple().to_string();
            let expires = chrono::Utc::now().timestamp() + ttl;
            let tok = ga_core::constitution::mint_approval_token(&secret, &payload_sha, &nonce, expires);
            {
                let _lg = state.ledger_lock.lock();
                if let Ok(mut rec) = ga_core::ledger::FlightRecorder::open(&state.ledger_path) {
                    let _ = rec.append(cid, "gateway_approval_minted", "ipc_capabilities", json!({"payload_sha256": payload_sha, "ttl_secs": ttl}));
                }
            }
            Some(write_json(stream, 200, json!({"approval_token": serde_json::to_string(&tok).unwrap_or_default(), "payload_sha256": payload_sha, "expires_at_unix": expires})))
        }
        ("POST", "/capabilities/intake/submit") => {
            let req: crate::capability_lifecycle::IntakeCandidateRequest = match serde_json::from_slice(body) {
                Ok(r) => r,
                Err(e) => return Some(write_json(stream, 400, json!({"error": format!("invalid intake request: {e}")}))),
            };
            let sm = PathBuf::from(std::env::var("GA_SKILLMARTS_ROOT").unwrap_or_else(|_| DEFAULT_SKILLMARTS_ROOT.into()));
            let verdict = crate::capability_lifecycle::submit_intake_candidate(&state.data_dir, &sm, &req);
            {
                let _lg = state.ledger_lock.lock();
                if let Ok(mut rec) = ga_core::ledger::FlightRecorder::open(&state.ledger_path) {
                    let _ = rec.append(&verdict.id, "capability_intake", "capability_lifecycle", json!({"decision": verdict.decision, "findings": verdict.findings}));
                }
            }
            Some(write_json(stream, 200, serde_json::to_value(verdict).unwrap_or_default()))
        }
        ("POST", "/capabilities/lifecycle/audit") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let xa = PathBuf::from(std::env::var("GA_XAGENT_ROOT").unwrap_or_else(|_| DEFAULT_XAGENT_ROOT.into()));
            let samples: Vec<crate::capability_lifecycle::UsageSample> = val
                .get("usage_samples")
                .cloned()
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_default();
            let rep = crate::capability_lifecycle::run_lifecycle_audit(&state.data_dir, &xa, &samples);
            {
                let _lg = state.ledger_lock.lock();
                if let Ok(mut rec) = ga_core::ledger::FlightRecorder::open(&state.ledger_path) {
                    let _ = rec.append("lifecycle-audit", "capability_lifecycle_audit", "capability_lifecycle", json!({"hotspots": rep["hotspots"].as_array().map(|a| a.len()).unwrap_or(0), "stale_flagged": rep["stale_flagged"].as_array().map(|a| a.len()).unwrap_or(0)}));
                }
            }
            Some(write_json(stream, 200, rep))
        }
        ("GET", "/capabilities/lifecycle/history") => {
            let limit = qparam(query, "limit").and_then(|s| s.parse::<usize>().ok()).unwrap_or(50).clamp(1, 200);
            let entries = crate::capability_lifecycle::read_decision_history(&state.data_dir, limit);
            let staged = crate::capability_lifecycle::count_staged_intake(&state.data_dir);
            Some(write_json(stream, 200, json!({"count": entries.len(), "staged_count": staged, "recent_entries": entries})))
        }
        ("POST", "/capabilities/skillopt/run") => {
            let cfg: crate::skillopt::SkillOptConfig = match serde_json::from_slice(body) {
                Ok(c) => c,
                Err(e) => return Some(write_json(stream, 400, json!({"error": format!("invalid SkillOptConfig: {e}")}))),
            };
            match crate::skillopt_runner::run_skillopt(&state.data_dir, &cfg) {
                Ok(rep) => Some(write_json(stream, 200, serde_json::to_value(rep).unwrap_or_default())),
                Err(e) => Some(write_json(stream, 400, json!({"error": e}))),
            }
        }
        ("GET", "/capabilities/skillopt/history") => {
            let limit = qparam(query, "limit").and_then(|s| s.parse::<usize>().ok()).unwrap_or(20).clamp(1, 100);
            let runs = crate::skillopt_io::list_skillopt_runs(&state.data_dir, limit);
            Some(write_json(stream, 200, json!({"count": runs.len(), "runs": runs})))
        }
        ("POST", "/capabilities/skillopt/ablate") => {
            let cfg: crate::skillopt_io::SkillAblationConfig = match serde_json::from_slice(body) {
                Ok(c) => c,
                Err(e) => return Some(write_json(stream, 400, json!({"error": format!("invalid SkillAblationConfig: {e}")}))),
            };
            match crate::skillopt_io::run_skillopt_rule_ablation(&state.data_dir, &cfg) {
                Ok(rep) => Some(write_json(stream, 200, serde_json::to_value(rep).unwrap_or_default())),
                Err(e) => Some(write_json(stream, 400, json!({"error": e}))),
            }
        }
        ("POST", "/capabilities/refresh") => {
            let t0 = Instant::now();
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let sm = PathBuf::from(
                val.get("skillmarts_root")
                    .and_then(|v| v.as_str())
                    .map(ToString::to_string)
                    .or_else(|| std::env::var("GA_SKILLMARTS_ROOT").ok())
                    .unwrap_or_else(|| DEFAULT_SKILLMARTS_ROOT.into()),
            );
            let xa = PathBuf::from(
                val.get("xagent_root")
                    .and_then(|v| v.as_str())
                    .map(ToString::to_string)
                    .or_else(|| std::env::var("GA_XAGENT_ROOT").ok())
                    .unwrap_or_else(|| DEFAULT_XAGENT_ROOT.into()),
            );
            let use_embed = val.get("build_embeddings").and_then(|v| v.as_bool()).unwrap_or(true);
            let cat = build_unified_catalog(&sm, &xa);
            let o_url = if use_embed { ollama_url() } else { String::new() };
            let vecs = persist_catalog_and_embeddings(&state.data_dir, &cat, &o_url);
            let eng = CapabilityRouterEngine::new(cat, vecs);
            let resp = json!({
                "ok": true,
                "schema_version": eng.catalog.schema_version,
                "total_count": eng.catalog.total_count,
                "by_kind": eng.catalog.by_kind,
                "embeddings_count": eng.embeddings_count,
                "build_ms": t0.elapsed().as_millis() as u64,
                "catalog_path": catalog_dir(&state.data_dir).join("capability.v1.json").display().to_string(),
            });
            if let Ok(mut guard) = state.capabilities.lock() {
                *guard = Some(eng);
            }
            Some(write_json(stream, 200, resp))
        }
        ("POST", "/capabilities/route") => {
            if let Err(e) = ensure_engine_loaded(state) {
                return Some(write_json(stream, 500, json!({"error": e})));
            }
            let req: RouteRequest = match serde_json::from_slice(body) {
                Ok(r) => r,
                Err(e) => return Some(write_json(stream, 400, json!({"error": format!("invalid route request: {e}")}))),
            };
            let Ok(guard) = state.capabilities.lock() else {
                return Some(write_json(stream, 500, json!({"error": "capability engine lock poisoned"})));
            };
            let Some(eng) = guard.as_ref() else {
                return Some(write_json(stream, 500, json!({"error": "capability engine unavailable"})));
            };
            let resp = eng.route_intent(&req, &ollama_url());
            Some(write_json(stream, 200, serde_json::to_value(resp).unwrap_or_default()))
        }
        _ => None,
    }
}
