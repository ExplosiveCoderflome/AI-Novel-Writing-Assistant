//! Minimal zero-LLM loopback HTTP/1.1 control server (`127.0.0.1:18790`).
//! Guarantees `< 10 ms` P0 `/halt` response via direct `AtomicBool` flip.

use crate::autonomy::{AutonomyConfig, AutonomyHandle};
use ga_core::ledger::FlightRecorder;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

pub struct ControlState {
    pub halted: AtomicBool,
    pub repo_root: PathBuf,
    pub data_dir: PathBuf,
    pub ledger_path: PathBuf,
    pub started_at: Instant,
    pub steers: Mutex<Vec<String>>,
    pub quarantine_items: Mutex<Vec<Value>>,
    pub ledger_lock: Mutex<()>,
    pub autonomy: Arc<AutonomyHandle>,
    pub autonomy_cfg: AutonomyConfig,
    pub control_token: String,
    pub security: Arc<Mutex<crate::security_sentinel::SecurityState>>,
    pub secretless_proxy: Arc<Mutex<crate::secretless_proxy::SecretlessProxyState>>,
    pub capabilities: Arc<Mutex<Option<crate::capability_router::CapabilityRouterEngine>>>,
    pub sandbox_runs_count: std::sync::atomic::AtomicU64,
}

impl ControlState {
    pub fn new(repo_root: &Path, data_dir: &Path) -> Self {
        let control_token = crate::ipc_auth::load_or_create_control_token(data_dir);
        let security = Arc::new(Mutex::new(crate::security_sentinel::SecurityState::new(data_dir)));
        let secretless_proxy = Arc::new(Mutex::new(crate::secretless_proxy::SecretlessProxyState::default()));
        Self {
            halted: AtomicBool::new(false),
            repo_root: repo_root.to_path_buf(),
            data_dir: data_dir.to_path_buf(),
            ledger_path: data_dir.join("flight_recorder.jsonl"),
            started_at: Instant::now(),
            steers: Mutex::new(Vec::new()),
            quarantine_items: Mutex::new(Vec::new()),
            ledger_lock: Mutex::new(()),
            autonomy: Arc::new(AutonomyHandle::default()),
            autonomy_cfg: AutonomyConfig::default(),
            control_token,
            security,
            secretless_proxy,
            capabilities: Arc::new(Mutex::new(None)),
            sandbox_runs_count: std::sync::atomic::AtomicU64::new(0),
        }
    }
}

pub fn serve_control_loop(listen_addr: &str, state: Arc<ControlState>) -> std::io::Result<()> {
    let listener = TcpListener::bind(listen_addr)?;
    eprintln!("ga-daemon listening on http://{listen_addr}");
    for stream in listener.incoming() {
        match stream {
            Ok(s) => {
                // Spawn a worker thread per request so P0 /halt and /status never wait behind /relay.
                let st = Arc::clone(&state);
                std::thread::spawn(move || {
                    let _ = handle_connection(s, &st);
                });
            }
            Err(e) => eprintln!("control accept error: {e}"),
        }
    }
    Ok(())
}

fn handle_connection(mut stream: TcpStream, state: &Arc<ControlState>) -> std::io::Result<()> {
    stream.set_nodelay(true)?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return write_json(&mut stream, 400, json!({"error": "malformed request"}));
    }
    let method = parts[0];
    let target = parts[1];

    let mut content_length = 0usize;
    let mut host_hdr = String::new();
    let mut origin_hdr = String::new();
    let mut token_hdr = String::new();
    loop {
        let mut header = String::new();
        let n = reader.read_line(&mut header)?;
        if n == 0 || header == "\r\n" || header == "\n" {
            break;
        }
        if let Some((k, v)) = header.split_once(':') {
            let kn = k.trim();
            let vn = v.trim();
            if kn.eq_ignore_ascii_case("content-length") {
                content_length = vn.parse().unwrap_or(0);
            } else if kn.eq_ignore_ascii_case("host") {
                host_hdr = vn.to_string();
            } else if kn.eq_ignore_ascii_case("origin") {
                origin_hdr = vn.to_string();
            } else if kn.eq_ignore_ascii_case("x-ga-token") {
                token_hdr = vn.to_string();
            }
        }
    }

    let mut body = vec![0u8; content_length.min(65_536)];
    if !body.is_empty() {
        let _ = reader.read_exact(&mut body);
    }

    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if let Err((code, msg)) = crate::ipc_auth::verify_request_auth(
        method,
        path,
        &host_hdr,
        &origin_hdr,
        &token_hdr,
        &state.control_token,
    ) {
        return write_json(&mut stream, code, json!({"error": msg}));
    }
    match (method, path) {
        ("GET", "/") | ("GET", "/index.html") => {
            let raw_html = include_str!("../../../web/index.html");
            let html = crate::ipc_auth::inject_token_into_html(raw_html, &state.control_token);
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nX-Frame-Options: DENY\r\nContent-Security-Policy: default-src 'self' 'unsafe-inline'\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}",
                html.len()
            );
            stream.write_all(resp.as_bytes())?;
            stream.flush()
        }
        ("GET", "/web/v23_panels.js") => {
            let js = include_str!("../../../web/v23_panels.js");
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/javascript; charset=utf-8\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{js}",
                js.len()
            );
            stream.write_all(resp.as_bytes())?;
            stream.flush()
        }
        ("GET", "/quarantine") => {
            let items = state
                .quarantine_items
                .lock()
                .map(|v| v.clone())
                .unwrap_or_default();
            write_json(&mut stream, 200, json!({"items": items}))
        }
        ("POST", "/quarantine/mark-fp") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            let qid = val.get("id").and_then(|v| v.as_str()).unwrap_or("unknown").to_string();
            let note = val.get("note").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let _guard = state.ledger_lock.lock();
            if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                let _ = rec.append(
                    &qid,
                    "quarantine_false_positive_lesson",
                    "owner_web_ui",
                    json!({"quarantine_id": qid, "note": note}),
                );
            }
            write_json(&mut stream, 200, json!({"marked_fp": true, "id": qid}))
        }
        ("GET", "/health") => write_json(
            &mut stream,
            200,
            json!({
                "ok": true,
                "halted": state.halted.load(Ordering::SeqCst),
                "uptime_secs": state.started_at.elapsed().as_secs_f64(),
            }),
        ),
        ("GET", "/status") => {
            let steers_len = state.steers.lock().map(|v| v.len()).unwrap_or(0);
            write_json(
                &mut stream,
                200,
                json!({
                    "service": "ga-daemon",
                    "version": env!("CARGO_PKG_VERSION"),
                    "halted": state.halted.load(Ordering::SeqCst),
                    "uptime_secs": state.started_at.elapsed().as_secs_f64(),
                    "queued_steers": steers_len,
                }),
            )
        }
        ("POST", "/halt") => {
            // Instant zero-LLM kill switch flip first; reply immediately for <10ms latency.
            state.halted.store(true, Ordering::SeqCst);
            let t0 = Instant::now();
            write_json(
                &mut stream,
                200,
                json!({
                    "halted": true,
                    "status": "HALT_OK",
                    "internal_us": t0.elapsed().as_micros(),
                }),
            )?;
            let _guard = state.ledger_lock.lock();
            if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                let _ = rec.append("p0-halt", "halt_requested", "control_ipc", json!({"source": "http"}));
            }
            Ok(())
        }
        ("POST", "/resume") => {
            state.halted.store(false, Ordering::SeqCst);
            let _guard = state.ledger_lock.lock();
            if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                let _ = rec.append("p0-resume", "resume_by_owner", "control_ipc", json!({"ok": true}));
            }
            write_json(&mut stream, 200, json!({"halted": false, "status": "RESUMED"}))
        }
        ("POST", "/steer") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            let msg = val
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if msg.trim().is_empty() {
                return write_json(&mut stream, 400, json!({"error": "empty steer message"}));
            }
            if let Ok(mut q) = state.steers.lock() {
                q.push(msg.clone());
            }
            if let Ok(store) = ga_core::durable::DurableStore::open(&state.data_dir.join("control.sqlite")) {
                let _ = store.enqueue_event("steer", "owner", &json!({"message": msg}).to_string());
            }
            let _guard = state.ledger_lock.lock();
            if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                let _ = rec.append("p1-steer", "owner_steer", "owner", json!({"message": msg}));
            }
            write_json(&mut stream, 200, json!({"accepted": true, "message": msg}))
        }
        ("GET", "/trace") => {
            let limit = parse_query_u64(query, "limit").unwrap_or(20).min(200) as usize;
            let entries = FlightRecorder::tail(&state.ledger_path, limit).unwrap_or_default();
            write_json(&mut stream, 200, json!({"entries": entries}))
        }
        ("GET", "/rsi") => match crate::rsi_flywheel::build_rsi_report(&state.data_dir) {
            Ok(rep) => write_json(&mut stream, 200, serde_json::to_value(rep).unwrap_or_default()),
            Err(err) => write_json(&mut stream, 500, json!({"error": err})),
        },
        ("GET", "/ecosystem/topology") => {
            match crate::ecosystem_topology::build_topology_status(&state.data_dir, &state.repo_root) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 500, json!({"error": err})),
            }
        }
        ("POST", "/ecosystem/decisions/collect") => {
            match crate::ecosystem_topology::collect_remote_decisions(&state.data_dir, &state.repo_root) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 500, json!({"error": err})),
            }
        }
        ("POST", "/ecosystem/proposals/stage") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            match crate::ecosystem_rsi::handle_stage_proposal_json(&state.data_dir, &state.repo_root, &val) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 400, json!({"error": err})),
            }
        }
        ("GET", "/ecosystem/heuristics") => {
            let cards = crate::ecosystem_rsi::list_heuristic_cards(&state.data_dir, 50);
            let clusters = crate::ecosystem_rsi::cluster_open_heuristics(&state.data_dir);
            write_json(&mut stream, 200, json!({"count": cards.len(), "cards": cards, "clustering": clusters}))
        }
        ("POST", "/ecosystem/heuristics") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            match crate::ecosystem_rsi::handle_append_heuristic_json(&state.data_dir, &val) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 400, json!({"error": err})),
            }
        }
        ("POST", "/ecosystem/handoffs/audit") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            let record_failures = val.get("record_failures").and_then(|v| v.as_bool()).unwrap_or(false);
            match crate::ecosystem_rsi::run_handoff_contract_audit(&state.data_dir, &state.repo_root, record_failures) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 500, json!({"error": err})),
            }
        }
        ("POST", "/ecosystem/sync/push") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            match crate::ecosystem_sync::sync_files_to_remote_repo(&state.data_dir, &state.repo_root, &val) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 400, json!({"error": err})),
            }
        }
        ("POST", "/ecosystem/sync/observe") => {
            match crate::ecosystem_sync::observe_remote_git_feedback(&state.data_dir, &state.repo_root) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 500, json!({"error": err})),
            }
        }
        ("GET", "/ecosystem/budgets") => {
            match crate::ecosystem_governance::evaluate_all_repo_budgets(&state.data_dir, &state.repo_root) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 500, json!({"error": err})),
            }
        }
        ("POST", "/ecosystem/budgets/record") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            match crate::ecosystem_governance::handle_record_budget_event_json(&state.data_dir, &val) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 400, json!({"error": err})),
            }
        }
        ("POST", "/ecosystem/judge/evaluate") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            match crate::ecosystem_governance::evaluate_independent_judges(&state.data_dir, &state.repo_root, &val) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 400, json!({"error": err})),
            }
        }
        ("POST", "/ecosystem/ablation/sweep") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            let dry_run = val.get("dry_run").and_then(|v| v.as_bool()).unwrap_or(false);
            match crate::ecosystem_governance::run_weekly_ecosystem_ablation(&state.data_dir, &state.repo_root, dry_run) {
                Ok(rep) => write_json(&mut stream, 200, rep),
                Err(err) => write_json(&mut stream, 500, json!({"error": err})),
            }
        }
        ("GET", "/gpu") => {
            let status = crate::gpu_governor::probe_gpu_vram();
            match status {
                Ok(s) => {
                    let ollama_url = "http://127.0.0.1:11434";
                    let budget = crate::gpu_governor::compute_vram_budget(ollama_url);
                    let installed = crate::gpu_governor::probe_ollama_tags(ollama_url);
                    let ladder = crate::gpu_governor::default_refusal_ladder();
                    let plan_preview = crate::gpu_governor::plan_vram_swap(&budget, &installed, &ladder);
                    let mut out = serde_json::to_value(s).unwrap_or_default();
                    if let Some(obj) = out.as_object_mut() {
                        obj.insert("vram_budget".into(), serde_json::to_value(budget).unwrap_or_default());
                        obj.insert("refusal_plan_preview".into(), serde_json::to_value(plan_preview).unwrap_or_default());
                    }
                    write_json(&mut stream, 200, out)
                }
                Err(e) => write_json(&mut stream, 503, json!({"error": e})),
            }
        }
        ("POST", "/telemetry/mode") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            let mode = val.get("mode").and_then(|v| v.as_str()).unwrap_or("Normal");
            let yield_res = if mode.eq_ignore_ascii_case("Stop") {
                Some(crate::gpu_governor::yield_ollama_vram(
                    "http://127.0.0.1:11434",
                    crate::gpu_governor::DEFAULT_RESIDENT_POOL,
                ))
            } else {
                None
            };
            let _guard = state.ledger_lock.lock();
            if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
                let _ = rec.append(
                    "telemetry",
                    "gpu_mode_changed",
                    "gpu_governor",
                    json!({"mode": mode, "yielded": yield_res.is_some()}),
                );
            }
            write_json(&mut stream, 200, json!({"mode": mode, "yield_report": yield_res}))
        }
        ("POST", "/relay") => {
            let val: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
            let prompt = val
                .get("prompt")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if prompt.trim().is_empty() {
                return write_json(&mut stream, 400, json!({"error": "empty prompt"}));
            }
            let corp_terms = val
                .get("corp_terms")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(ToString::to_string))
                        .collect()
                })
                .unwrap_or_default();
            let presidio_url = val
                .get("presidio_url")
                .and_then(|v| v.as_str())
                .unwrap_or("http://127.0.0.1:18791")
                .to_string();
            let mode = if let Some(mock) = val.get("mock_reply").and_then(|v| v.as_str()) {
                crate::privacy_relay::RelayModelMode::MockReply(mock.to_string())
            } else {
                crate::privacy_relay::RelayModelMode::LiveAgy
            };
            let sens_str = val.get("sensitivity").and_then(|v| v.as_str()).unwrap_or("personal");
            let sensitivity = if sens_str.eq_ignore_ascii_case("corp_confidential") {
                ga_core::privacy::Sensitivity::CorpConfidential
            } else if sens_str.eq_ignore_ascii_case("public") {
                ga_core::privacy::Sensitivity::Public
            } else {
                ga_core::privacy::Sensitivity::Personal
            };
            let force_local = val.get("force_local").and_then(|v| v.as_bool()).unwrap_or(false)
                || prompt.starts_with("纯本地:")
                || prompt.starts_with("纯本地：")
                || prompt.to_ascii_lowercase().starts_with("local:");
            let req = crate::privacy_relay::RelayRequest {
                repo_root: state.repo_root.clone(),
                data_dir: state.data_dir.clone(),
                prompt,
                corp_terms,
                sensitivity,
                presidio_url,
                require_presidio: val.get("require_presidio").and_then(|v| v.as_bool()).unwrap_or(true),
                force_local,
                thread_id: val.get("thread_id").and_then(|v| v.as_str()).map(ToString::to_string),
                task_id: val.get("task_id").and_then(|v| v.as_str()).map(ToString::to_string),
                mode,
            };
            let _guard = state.ledger_lock.lock();
            match crate::privacy_relay::run_lane_b_relay(&req) {
                Ok(out) => write_json(&mut stream, 200, serde_json::to_value(out).unwrap_or_default()),
                Err(err) => write_json(&mut stream, 503, json!({"error": err.to_string()})),
            }
        }
        _ => {
            if let Some(res) = crate::ipc_security::try_handle_security(&mut stream, state, method, path, &body) {
                res
            } else if let Some(res) = crate::ipc_capabilities::try_handle_capabilities(&mut stream, state, method, path, query, &body) {
                res
            } else if let Some(res) = crate::ipc_missions::try_handle_missions(&mut stream, state, method, path, query, &body) {
                res
            } else if let Some(res) = crate::ipc_reflexes::try_handle_reflexes(&mut stream, state, method, path, query, &body) {
                res
            } else if let Some(res) = crate::ipc_v11::try_handle_v11(&mut stream, state, method, path, query, &body) {
                res
            } else {
                write_json(&mut stream, 404, json!({"error": "not found", "path": path}))
            }
        }
    }
}

fn parse_query_u64(query: &str, key: &str) -> Option<u64> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return v.parse().ok();
            }
        }
    }
    None
}

pub(crate) fn write_json(stream: &mut TcpStream, status: u16, body: Value) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        429 => "Too Many Requests",
        _ => "Error",
    };
    let payload = serde_json::to_string(&body).unwrap_or_else(|_| "{}".into());
    let resp = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    stream.write_all(resp.as_bytes())?;
    stream.flush()
}
