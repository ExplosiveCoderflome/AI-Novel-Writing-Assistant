//! v1.1 HTTP endpoints for L2 memory/xagent KB, 24x7 autonomy & T-decision gates,
//! and encrypted Google Drive cold backup.

use crate::autonomy::{build_autonomy_status, create_gate_and_notify, decide_gate, run_target_cycle};
use crate::backup::{list_recent_manifests, run_encrypted_backup};
use crate::ipc::{write_json, ControlState};
use ga_core::memory::{LocalKbIndex, MemoryStore};
use serde_json::{json, Value};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

pub fn try_handle_v11(
    stream: &mut TcpStream,
    state: &Arc<ControlState>,
    method: &str,
    path: &str,
    query: &str,
    body: &[u8],
) -> Option<std::io::Result<()>> {
    match (method, path) {
        ("GET", "/memory/profile") => {
            let mem = MemoryStore::open(&state.data_dir.join("memory.sqlite"));
            let (prefs, lessons) = match mem {
                Ok(store) => {
                    let _ = store.seed_default_profile_if_empty();
                    (
                        store.list_active_prefs().unwrap_or_default(),
                        store.list_active_lessons(50).unwrap_or_default(),
                    )
                }
                Err(_) => (Vec::new(), Vec::new()),
            };
            let kb_path = state.data_dir.join("kb_index.sqlite");
            let kb_docs = if kb_path.is_file() {
                LocalKbIndex::open(&kb_path)
                    .ok()
                    .and_then(|i| i.active_doc_count().ok())
                    .unwrap_or(0)
            } else {
                0
            };
            Some(write_json(
                stream,
                200,
                json!({
                    "prefs": prefs,
                    "lessons": lessons,
                    "kb_docs": kb_docs,
                }),
            ))
        }
        ("POST", "/memory/remember") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let kind = val.get("kind").and_then(|v| v.as_str()).unwrap_or("lesson");
            let store = match MemoryStore::open(&state.data_dir.join("memory.sqlite")) {
                Ok(s) => s,
                Err(e) => return Some(write_json(stream, 500, json!({"error": e.to_string()}))),
            };
            if kind == "pref" {
                let key = val.get("key").and_then(|v| v.as_str()).unwrap_or("").trim();
                let value = val.get("value").and_then(|v| v.as_str()).unwrap_or("").trim();
                let ev = val.get("evidence").and_then(|v| v.as_str()).unwrap_or("owner_api");
                if key.is_empty() || value.is_empty() {
                    return Some(write_json(stream, 400, json!({"error": "key and value required"})));
                }
                match store.set_self_plane_pref(key, value, ev) {
                    Ok(()) => Some(write_json(stream, 200, json!({"saved": true, "kind": "pref", "key": key, "value": value}))),
                    Err(e) => Some(write_json(stream, 500, json!({"error": e.to_string()}))),
                }
            } else {
                let domain = val.get("domain").and_then(|v| v.as_str()).unwrap_or("general");
                let title = val.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
                let rule_text = val
                    .get("rule_text")
                    .or_else(|| val.get("value"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let ev = val.get("evidence").and_then(|v| v.as_str()).unwrap_or("owner_api");
                if rule_text.is_empty() {
                    return Some(write_json(stream, 400, json!({"error": "rule_text required"})));
                }
                let final_title = if title.is_empty() {
                    rule_text.chars().take(48).collect::<String>()
                } else {
                    title.to_string()
                };
                match store.add_lesson_card(domain, &final_title, rule_text, ev, 0.95) {
                    Ok(card) => Some(write_json(stream, 200, json!({"saved": true, "kind": "lesson", "lesson": card}))),
                    Err(e) => Some(write_json(stream, 500, json!({"error": e.to_string()}))),
                }
            }
        }
        ("GET", "/memory/recall") => {
            let q = query_param(query, "q").unwrap_or_default();
            let limit = query_param(query, "limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(5)
                .clamp(1, 25);
            let lessons = MemoryStore::open(&state.data_dir.join("memory.sqlite"))
                .ok()
                .and_then(|s| s.search_lessons(&q, limit).ok())
                .unwrap_or_default();
            let kb_path = state.data_dir.join("kb_index.sqlite");
            let kb_hits = if kb_path.is_file() {
                LocalKbIndex::open(&kb_path)
                    .ok()
                    .and_then(|i| {
                        let hits = i.search(&q, limit).ok().unwrap_or_default();
                        for h in &hits {
                            let _ = i.record_recall_hit(&h.rel_path, true);
                        }
                        Some(hits)
                    })
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            Some(write_json(
                stream,
                200,
                json!({"query": q, "lessons": lessons, "kb_hits": kb_hits}),
            ))
        }
        ("POST", "/kb/feedback") => {
            use std::io::Write;
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let item_id = val.get("item_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let vote = val.get("vote").and_then(|v| v.as_str()).unwrap_or("").trim().to_ascii_lowercase();
            let override_cat = val.get("override_category").and_then(|v| v.as_str()).unwrap_or("").trim();
            if item_id.is_empty() || (vote != "up" && vote != "down") {
                return Some(write_json(stream, 400, json!({"error": "item_id and vote ('up'|'down') required"})));
            }
            let fb_path = state.data_dir.join("curator_feedback.jsonl");
            let entry = json!({
                "ts_utc": chrono::Utc::now().to_rfc3339(),
                "item_id": item_id,
                "vote": vote,
                "override_category": if override_cat.is_empty() { Value::Null } else { json!(override_cat) },
            });
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&fb_path) {
                let _ = writeln!(f, "{}", entry);
            }
            if !override_cat.is_empty() {
                let ov_path = PathBuf::from(crate::ecosystem_topology::resolve_xagent_root())
                    .join("data")
                    .join("manual_overrides.json");
                let mut map: Value = std::fs::read_to_string(&ov_path)
                    .ok()
                    .and_then(|s| serde_json::from_str(&s).ok())
                    .unwrap_or_else(|| json!({}));
                if let Some(obj) = map.as_object_mut() {
                    obj.insert(item_id.to_string(), json!({"category": override_cat}));
                    let _ = std::fs::write(&ov_path, serde_json::to_string_pretty(&map).unwrap_or_default());
                }
            }
            {
                let _lg = state.ledger_lock.lock();
                if let Ok(mut rec) = ga_core::ledger::FlightRecorder::open(&state.ledger_path) {
                    let _ = rec.append(item_id, "kb_curator_feedback", "owner", entry.clone());
                }
            }
            Some(write_json(stream, 200, json!({"saved": true, "entry": entry})))
        }
        ("GET", "/kb/utility") => {
            let utility = LocalKbIndex::open(&state.data_dir.join("kb_index.sqlite"))
                .ok()
                .and_then(|i| i.utility_summary(10).ok())
                .unwrap_or_else(|| json!({"total_recall_hits": 0, "total_admitted_hits": 0, "top_recalled": []}));
            let mut up = 0usize;
            let mut down = 0usize;
            if let Ok(raw) = std::fs::read_to_string(state.data_dir.join("curator_feedback.jsonl")) {
                for line in raw.lines() {
                    if let Ok(v) = serde_json::from_str::<Value>(line) {
                        match v.get("vote").and_then(|x| x.as_str()) {
                            Some("up") => up += 1,
                            Some("down") => down += 1,
                            _ => {}
                        }
                    }
                }
            }
            Some(write_json(stream, 200, json!({"utility": utility, "feedback": {"up": up, "down": down}})))
        }
        ("POST", "/memory/reindex") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let dir = val
                .get("xagent_dir")
                .and_then(|v| v.as_str())
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from(crate::ecosystem_topology::resolve_xagent_root()).join("kb"));
            match LocalKbIndex::open(&state.data_dir.join("kb_index.sqlite"))
                .and_then(|i| i.sync_markdown_root(&dir))
            {
                Ok(stats) => Some(write_json(stream, 200, serde_json::to_value(stats).unwrap_or_default())),
                Err(e) => Some(write_json(stream, 500, json!({"error": e.to_string()}))),
            }
        }
        ("GET", "/autonomy") => Some(write_json(stream, 200, build_autonomy_status(state))),
        ("POST", "/autonomy/pause") => {
            state.autonomy.paused.store(true, Ordering::SeqCst);
            Some(write_json(stream, 200, json!({"paused": true})))
        }
        ("POST", "/autonomy/resume") => {
            state.autonomy.paused.store(false, Ordering::SeqCst);
            Some(write_json(stream, 200, json!({"paused": false})))
        }
        ("POST", "/autonomy/trigger") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let target_id = val
                .get("target_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if target_id.is_empty() {
                return Some(write_json(stream, 400, json!({"error": "target_id is required"})));
            }
            let dry_run = val.get("dry_run").and_then(|v| v.as_bool()).unwrap_or(false);
            match run_target_cycle(state, target_id, dry_run) {
                Ok(res) => Some(write_json(stream, 200, json!({"ok": true, "target_id": target_id, "result": res}))),
                Err(e) => Some(write_json(stream, 400, json!({"error": e}))),
            }
        }
        ("POST", "/autonomy/gate") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let target_id = val.get("target_id").and_then(|v| v.as_str()).unwrap_or("general");
            let category = val.get("category").and_then(|v| v.as_str()).unwrap_or("t_decision");
            let title = val.get("title").and_then(|v| v.as_str()).unwrap_or("Owner approval needed");
            let rationale = val.get("rationale").and_then(|v| v.as_str()).unwrap_or("");
            let impact = val.get("impact").and_then(|v| v.as_str()).unwrap_or("");
            let payload = val.get("payload").cloned().unwrap_or_else(|| json!({}));
            match create_gate_and_notify(state, target_id, category, title, rationale, impact, payload) {
                Ok((gate, notified)) => Some(write_json(stream, 200, json!({"gate": gate, "telegram_notified": notified}))),
                Err(e) => Some(write_json(stream, 500, json!({"error": e}))),
            }
        }
        ("POST", "/autonomy/target") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let id = val.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let kind = val.get("kind").and_then(|v| v.as_str()).unwrap_or("").trim();
            let enabled = val.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
            let cadence_secs = val.get("cadence_secs").and_then(|v| v.as_i64()).unwrap_or(3600);
            let cfg_val = val.get("config").cloned().unwrap_or_else(|| json!({}));
            // Static constitutional pre-check before storing any shell command inside target config.
            for cmd_key in ["dev_eval_cmd", "blind_eval_cmd", "lint_cmd"] {
                if let Some(cmd_str) = cfg_val.get(cmd_key).and_then(|v| v.as_str()) {
                    if let Err(err) = crate::seed_loop::guard_shell_command("exec_worktree", id, cmd_str, false) {
                        return Some(write_json(stream, 403, json!({"error": err, "field": cmd_key})));
                    }
                }
            }
            let cfg_json = cfg_val.to_string();
            if id.is_empty() || kind.is_empty() {
                return Some(write_json(stream, 400, json!({"error": "id and kind required"})));
            }
            match ga_core::durable::DurableStore::open(&state.data_dir.join("control.sqlite"))
                .and_then(|s| s.upsert_autonomy_target(id, kind, &cfg_json, enabled, cadence_secs))
            {
                Ok(()) => Some(write_json(stream, 200, json!({"saved": true, "id": id, "kind": kind}))),
                Err(e) => Some(write_json(stream, 500, json!({"error": e.to_string()}))),
            }
        }
        ("GET", "/inbox") => {
            let items = ga_core::durable::DurableStore::open(&state.data_dir.join("control.sqlite"))
                .ok()
                .and_then(|s| s.list_events(None, 30).ok())
                .unwrap_or_default();
            Some(write_json(stream, 200, json!({"items": items})))
        }
        ("GET", "/tasks") => {
            let items = ga_core::durable::DurableStore::open(&state.data_dir.join("control.sqlite"))
                .ok()
                .and_then(|s| s.list_task_state_cards(20).ok())
                .unwrap_or_default();
            Some(write_json(stream, 200, json!({"items": items})))
        }
        ("GET", "/metrics/summary") => {
            let ledger_count = ga_core::ledger::verify_chain(&state.ledger_path)
                .map(|v| v.entries)
                .unwrap_or(0);
            let kb_docs = LocalKbIndex::open(&state.data_dir.join("kb_index.sqlite"))
                .ok()
                .and_then(|i| i.active_doc_count().ok())
                .unwrap_or(0);
            let lessons = MemoryStore::open(&state.data_dir.join("memory.sqlite"))
                .ok()
                .and_then(|m| m.count_active_lessons().ok())
                .unwrap_or(0);
            let dur = ga_core::durable::DurableStore::open(&state.data_dir.join("control.sqlite")).ok();
            let inbox_queued = dur
                .as_ref()
                .and_then(|s| s.list_events(Some("queued"), 100).ok())
                .map(|v| v.len())
                .unwrap_or(0);
            let evolve_quota_24h = dur
                .as_ref()
                .and_then(|s| s.sum_quota_usage_since("evolve_cycle", chrono::Utc::now().timestamp() - 86_400).ok())
                .unwrap_or(0);
            let task_state_cards = dur
                .as_ref()
                .and_then(|s| s.list_task_state_cards(50).ok())
                .map(|v| v.len())
                .unwrap_or(0);
            let context_frames_logged = ga_core::ledger::FlightRecorder::tail(&state.ledger_path, 200)
                .map(|entries| entries.iter().filter(|e| e.event_type == "context_frame_assembled").count())
                .unwrap_or(0);
            let quarantine_obs = std::fs::read_to_string(state.data_dir.join("quarantine_observations.jsonl"))
                .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
                .unwrap_or(0);
            Some(write_json(
                stream,
                200,
                json!({
                    "ledger_entries": ledger_count,
                    "kb_docs": kb_docs,
                    "active_lessons": lessons,
                    "inbox_queued": inbox_queued,
                    "quarantined_observations": quarantine_obs,
                    "evolve_quota_24h": evolve_quota_24h,
                    "task_state_cards": task_state_cards,
                    "context_frames_logged": context_frames_logged,
                    "autonomy_cycles": state.autonomy.cycles_completed.load(Ordering::SeqCst),
                    "active_workers": state.autonomy.active_workers.load(Ordering::SeqCst),
                    "uptime_secs": state.started_at.elapsed().as_secs_f64(),
                }),
            ))
        }
        ("POST", "/autonomy/decide") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let gate_id = val.get("gate_id").and_then(|v| v.as_str()).unwrap_or("");
            let decision = val.get("decision").and_then(|v| v.as_str()).unwrap_or("");
            let note = val.get("note").and_then(|v| v.as_str()).unwrap_or("");
            if gate_id.is_empty() || decision.is_empty() {
                return Some(write_json(stream, 400, json!({"error": "gate_id and decision required"})));
            }
            match decide_gate(state, gate_id, decision, note) {
                Ok((gate, action_result)) => Some(write_json(
                    stream,
                    200,
                    json!({"resolved": true, "gate": gate, "action_result": action_result}),
                )),
                Err(e) => Some(write_json(stream, 400, json!({"error": e}))),
            }
        }
        ("GET", "/features") => match load_and_filter_features(&state.repo_root, query) {
            Ok(val) => Some(write_json(stream, 200, val)),
            Err(e) => Some(write_json(stream, 500, json!({"error": e}))),
        },
        ("GET", "/jobs") => Some(write_json(
            stream,
            200,
            crate::jobs_view::build_jobs_overview(state, query),
        )),
        ("GET", "/brain/status") => Some(write_json(
            stream,
            200,
            crate::brain_bridge::get_brain_status(state),
        )),
        ("GET", "/briefings/latest") => Some(write_json(stream, 200, load_latest_briefing(state))),
        ("GET", "/mail/overview") => Some(write_json(stream, 200, load_mail_overview(state))),
        ("POST", "/mail/draft") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match save_mail_draft_via_gateway(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err((code, msg)) => Some(write_json(stream, code, json!({"error": msg}))),
            }
        }
        ("POST", "/brain/review") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match crate::brain_bridge::handle_brain_review(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err(e) => Some(write_json(stream, 400, json!({"error": e}))),
            }
        }
        ("POST", "/brain/export-lesson") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            match crate::brain_bridge::handle_brain_export_lesson(state, &val) {
                Ok(out) => Some(write_json(stream, 200, out)),
                Err(e) => Some(write_json(stream, 400, json!({"error": e}))),
            }
        }
        ("GET", "/jobs/detail") => {
            let id = query_param(query, "id").unwrap_or_default();
            if id.trim().is_empty() {
                return Some(write_json(stream, 400, json!({"error": "id query param required"})));
            }
            let limit = query_param(query, "limit")
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(10)
                .clamp(1, 30);
            match crate::jobs_view::build_job_detail(state, id.trim(), limit) {
                Some(val) => Some(write_json(stream, 200, val)),
                None => Some(write_json(stream, 404, json!({"error": "job not found", "id": id}))),
            }
        }
        ("GET", "/backup/status") => {
            let dest = state.autonomy_cfg.backup_dest.clone();
            let exists = dest.is_dir();
            let manifests = if exists {
                list_recent_manifests(&dest, 5)
            } else {
                Vec::new()
            };
            Some(write_json(
                stream,
                200,
                json!({
                    "dest": dest.display().to_string(),
                    "dest_exists": exists,
                    "recent_manifests": manifests,
                }),
            ))
        }
        ("POST", "/backup/run") => {
            let val: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
            let dest = val
                .get("dest")
                .and_then(|v| v.as_str())
                .map(PathBuf::from)
                .unwrap_or_else(|| state.autonomy_cfg.backup_dest.clone());
            match run_encrypted_backup(&state.data_dir, &dest) {
                Ok(manifest) => {
                    if let Ok(mut g) = state.autonomy.last_backup_utc.lock() {
                        *g = Some(manifest.created_at_utc.clone());
                    }
                    Some(write_json(stream, 200, serde_json::to_value(manifest).unwrap_or_default()))
                }
                Err(e) => Some(write_json(stream, 500, json!({"error": e.to_string()}))),
            }
        }
        _ => None,
    }
}

fn query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(url_decode(v));
            }
        }
    }
    None
}

fn url_decode(s: &str) -> String {
    let mut out = Vec::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                    if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                        out.push(val);
                        i += 3;
                        continue;
                    }
                }
                out.push(bytes[i]);
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn feature_matches_query(item: &Value, q_lower: &str) -> bool {
    if q_lower.is_empty() {
        return true;
    }
    let str_fields = [
        "id",
        "name",
        "name_zh",
        "summary",
        "summary_zh",
        "how_to_use",
        "how_to_use_zh",
        "status",
        "since",
    ];
    for key in str_fields {
        if item
            .get(key)
            .and_then(|v| v.as_str())
            .is_some_and(|s| s.to_lowercase().contains(q_lower))
        {
            return true;
        }
    }
    for arr_key in ["triggers", "endpoints", "files"] {
        if let Some(arr) = item.get(arr_key).and_then(|v| v.as_array()) {
            if arr
                .iter()
                .filter_map(|v| v.as_str())
                .any(|s| s.to_lowercase().contains(q_lower))
            {
                return true;
            }
        }
    }
    false
}

/// Load `web/features.json` from disk (falling back to the embedded copy) and filter by `q`/`category`.
pub fn load_and_filter_features(repo_root: &std::path::Path, query: &str) -> Result<Value, String> {
    let disk_path = repo_root.join("web").join("features.json");
    let raw = if disk_path.is_file() {
        std::fs::read_to_string(&disk_path).map_err(|e| format!("read features.json: {e}"))?
    } else {
        include_str!("../../../web/features.json").to_string()
    };
    let root: Value = serde_json::from_str(&raw).map_err(|e| format!("parse features.json: {e}"))?;
    let all_features = root
        .get("features")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let total_features = all_features.len();

    let q_lower = query_param(query, "q")
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    let cat_filter = query_param(query, "category")
        .unwrap_or_default()
        .trim()
        .to_lowercase();

    let matched: Vec<Value> = all_features
        .into_iter()
        .filter(|item| {
            let cat_ok = cat_filter.is_empty()
                || item
                    .get("category")
                    .and_then(|v| v.as_str())
                    .is_some_and(|c| c.eq_ignore_ascii_case(&cat_filter));
            cat_ok && feature_matches_query(item, &q_lower)
        })
        .collect();

    Ok(json!({
        "version": root.get("version").cloned().unwrap_or_else(|| json!("unknown")),
        "updated_at": root.get("updated_at").cloned().unwrap_or_else(|| json!("")),
        "total_features": total_features,
        "matched_features": matched.len(),
        "categories": root.get("categories").cloned().unwrap_or_else(|| json!([])),
        "features": matched,
    }))
}

fn load_latest_briefing(state: &ControlState) -> Value {
    let dir = state.data_dir.join("briefings");
    let mut files: Vec<String> = std::fs::read_dir(&dir)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with("daily_brief_") && name.ends_with(".md") { Some(name) } else { None }
        })
        .collect();
    files.sort_by(|a, b| b.cmp(a));
    files.truncate(7);
    let Some(latest) = files.first().cloned() else {
        return json!({"available": false, "files": []});
    };
    let md = std::fs::read_to_string(dir.join(&latest)).unwrap_or_default();
    json!({"available": true, "filename": latest, "markdown": md, "files": files})
}

fn load_mail_overview(state: &ControlState) -> Value {
    let agent = ureq::AgentBuilder::new().timeout(std::time::Duration::from_secs(6)).build();
    let mut req = agent.get("http://127.0.0.1:18792/mail/recent?limit=8");
    if !state.control_token.is_empty() {
        req = req.set("X-GA-Token", &state.control_token);
    }
    let Some(v) = req.call().ok().and_then(|r| r.into_json::<Value>().ok()) else {
        return json!({"imap_enabled": false, "items": [], "error": "gateway unreachable"});
    };
    let imap_enabled = v.get("imap_enabled").and_then(|b| b.as_bool()).unwrap_or(false);
    let account = v.get("account").and_then(|s| s.as_str()).unwrap_or("").to_string();
    let raw_items = v.get("items").and_then(|a| a.as_array()).cloned().unwrap_or_default();
    let t_input: Vec<Value> = raw_items
        .iter()
        .map(|it| json!({
            "sender": it.get("sender").and_then(|x| x.as_str()).unwrap_or(""),
            "subject": it.get("subject").and_then(|x| x.as_str()).unwrap_or(""),
            "snippet": it.get("snippet").and_then(|x| x.as_str()).unwrap_or(""),
            "self_addr": account,
        }))
        .collect();
    let triaged = match crate::reflex_runtime::try_execute_active_reflex(
        state,
        "gmail-triage-digest",
        &json!({"items": t_input}),
        "active",
    ) {
        crate::reflex_runtime::ReflexExecOutcome::Hit { output, .. } => {
            output.get("items").and_then(|a| a.as_array()).cloned().unwrap_or_default()
        }
        _ => Vec::new(),
    };
    let drafted_ids = crate::morning_brief::load_drafted_ids(
        &state.data_dir.join("briefings").join("drafted_mail_ids.json"),
    );
    let items: Vec<Value> = raw_items
        .iter()
        .enumerate()
        .map(|(i, it)| {
            let sid = it.get("short_id").and_then(|x| x.as_str()).unwrap_or("");
            let sender = it.get("sender").and_then(|x| x.as_str()).unwrap_or("");
            let raw_subj = it.get("subject").and_then(|x| x.as_str()).unwrap_or("");
            let tr = triaged.get(i);
            let subject = tr.and_then(|r| r.get("subject")).and_then(|x| x.as_str()).filter(|s| !s.is_empty()).unwrap_or(raw_subj);
            json!({
                "short_id": sid,
                "sender": sender,
                "subject": subject,
                "snippet": it.get("snippet").and_then(|x| x.as_str()).unwrap_or(""),
                "category": tr.and_then(|r| r.get("category")).and_then(|x| x.as_str()).unwrap_or("newsletter"),
                "urgent": tr.and_then(|r| r.get("urgent")).and_then(|x| x.as_bool()).unwrap_or(false),
                "drafted": !sid.is_empty() && drafted_ids.contains(sid),
                "noreply": crate::morning_brief::is_noreply_sender(sender),
            })
        })
        .collect();
    json!({"imap_enabled": imap_enabled, "account": account, "count": items.len(), "items": items})
}

fn save_mail_draft_via_gateway(state: &ControlState, val: &Value) -> Result<Value, (u16, String)> {
    let to = val.get("to").and_then(|v| v.as_str()).unwrap_or("").trim();
    let subject = val.get("subject").and_then(|v| v.as_str()).unwrap_or("").trim();
    let body = val.get("body").and_then(|v| v.as_str()).unwrap_or("").trim();
    if to.is_empty() || subject.is_empty() || body.is_empty() {
        return Err((400, "to, subject, and body are required".into()));
    }
    if std::env::var("GA_ISOLATED_TEST_MODE").as_deref() == Ok("1") {
        return Ok(json!({"ok": true, "isolated_noop": true, "message": "draft skipped in GA_ISOLATED_TEST_MODE"}));
    }
    let agent = ureq::AgentBuilder::new().timeout(std::time::Duration::from_secs(12)).build();
    let mut req = agent.post("http://127.0.0.1:18792/draft/email");
    if !state.control_token.is_empty() {
        req = req.set("X-GA-Token", &state.control_token);
    }
    let resp = req
        .send_json(json!({"to": to, "subject": subject, "body": body}))
        .map_err(|e| (502, format!("gateway draft error: {e}")))?;
    resp.into_json::<Value>().map_err(|e| (502, format!("invalid gateway response: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn features_catalog_parses_and_filters_zh_en_and_category() {
        let missing = PathBuf::from("__no_such_repo_root__");
        let all = load_and_filter_features(&missing, "").expect("embedded features.json must parse");
        let total = all["total_features"].as_u64().unwrap_or(0);
        assert!(total >= 20, "expected >=20 features, got {total}");

        let zh = load_and_filter_features(&missing, "q=%E5%A4%87%E4%BB%BD").expect("zh filter");
        assert!(zh["matched_features"].as_u64().unwrap_or(0) >= 1);

        let en = load_and_filter_features(&missing, "q=aegis").expect("en filter");
        assert!(en["matched_features"].as_u64().unwrap_or(0) >= 5);

        let cat = load_and_filter_features(&missing, "category=security").expect("cat filter");
        assert!(cat["matched_features"].as_u64().unwrap_or(0) >= 5);
        for item in cat["features"].as_array().unwrap() {
            assert_eq!(item["category"].as_str(), Some("security"));
        }
    }
}
