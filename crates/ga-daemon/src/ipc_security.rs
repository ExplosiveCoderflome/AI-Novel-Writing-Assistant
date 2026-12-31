//! Authenticated HTTP routes for the Aegis 2.0 Security Shield (`/security/*`).

use crate::ipc::{write_json, ControlState};
use crate::secretless_proxy::{bind_secret_placeholder, proxy_status_json};
use crate::security_ops::{
    build_security_status, eval_atomic_probe, handle_security_action,
    read_supply_chain_and_rsi_status, run_full_security_scan, run_security_rsi_script,
    run_supply_chain_guard_script, scan_single_file,
};
use crate::security_sandbox::{run_sandboxed, SandboxRunRequest};
use serde_json::{json, Value};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::Arc;

pub fn try_handle_security(
    stream: &mut TcpStream,
    state: &Arc<ControlState>,
    method: &str,
    path: &str,
    body: &[u8],
) -> Option<std::io::Result<()>> {
    match (method, path) {
        ("GET", "/security/status") => Some(write_json(stream, 200, build_security_status(state, None))),
        ("POST", "/security/scan") => Some(write_json(stream, 200, run_full_security_scan(state))),
        ("POST", "/security/action") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match handle_security_action(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err(err) => Some(write_json(stream, 400, json!({"error": err}))),
            }
        }
        ("POST", "/security/scan-file") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let raw_path = val.get("path").and_then(|v| v.as_str()).unwrap_or("").trim();
            if raw_path.is_empty() {
                return Some(write_json(stream, 400, json!({"error": "path is required"})));
            }
            let p = PathBuf::from(raw_path);
            if !p.is_file() {
                return Some(write_json(stream, 404, json!({"error": "file not found", "path": raw_path})));
            }
            Some(write_json(stream, 200, scan_single_file(state, &p)))
        }
        ("POST", "/security/eval-atomic") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            Some(write_json(stream, 200, eval_atomic_probe(state, &val)))
        }
        ("GET", "/security/proxy/status") => Some(write_json(stream, 200, proxy_status_json(state))),
        ("POST", "/security/proxy/bind") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match bind_secret_placeholder(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err(err) => Some(write_json(stream, 400, json!({"error": err}))),
            }
        }
        ("POST", "/security/sandbox/run") => {
            let req: SandboxRunRequest = match serde_json::from_slice(body) {
                Ok(r) => r,
                Err(e) => return Some(write_json(stream, 400, json!({"error": format!("invalid sandbox request: {e}")}))),
            };
            match run_sandboxed(state, &req) {
                Ok((code, out)) => Some(write_json(stream, code, out)),
                Err(err) => Some(write_json(stream, 400, json!({"error": err}))),
            }
        }
        ("GET", "/security/supply-chain/status") => {
            Some(write_json(stream, 200, read_supply_chain_and_rsi_status(&state.data_dir)))
        }
        ("POST", "/security/supply-chain/scan") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let offline = val.get("offline").and_then(|v| v.as_bool()).unwrap_or(false);
            Some(write_json(stream, 200, run_supply_chain_guard_script(state, offline)))
        }
        ("POST", "/security/rsi/run") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let dry_run = val.get("dry_run").and_then(|v| v.as_bool()).unwrap_or(false);
            Some(write_json(stream, 200, run_security_rsi_script(state, dry_run)))
        }
        ("GET", "/security/csa/status") => Some(write_json(stream, 200, crate::csa_bridge::build_csa_status(state))),
        ("POST", "/security/csa/audit") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let alias = val.get("alias").and_then(|v| v.as_str()).unwrap_or("generalagent");
            match crate::csa_bridge::start_whitebox_audit(state, alias) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/security/csa/request-active") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match crate::csa_bridge::request_active_lab_approval(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/security/csa/approve") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let aid = val.get("approval_id").and_then(|v| v.as_str()).unwrap_or("");
            let decision = val.get("decision").and_then(|v| v.as_str()).unwrap_or("");
            match crate::csa_bridge::resolve_active_lab_approval(state, aid, decision) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        _ => None,
    }
}
