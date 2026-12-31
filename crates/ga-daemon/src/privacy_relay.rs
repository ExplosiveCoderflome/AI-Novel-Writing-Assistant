//! Layer 03 Lane B privacy relay orchestrator:
//! Presidio (CPU NER) -> Rust AC + `VaultMap` (AES-256-GCM) -> Fail-Closed Egress DLP
//! -> `VirtualModelAdapter(OnlineFrontier)` (`agy.EXE v1.6.4`) -> Local `VaultMap` restore.
//!
//! Also provides `OllamaClient` (`embeddinggemma-2` 768-d embeddings, `ovisocr3` OCR slot,
//! and `OLLAMA_FLASH_ATTENTION=1` / `OLLAMA_KV_CACHE_TYPE=q8_0` pool verification).

use crate::model_adapter::{CapabilitySlot, SlotRoutingConfig, VirtualModelAdapter};
pub use crate::relay_clients::{OllamaClient, PresidioClient};
pub(crate) use crate::relay_clients::cosine_sim;
use ga_core::ledger::{FlightRecorder, LedgerError};
use ga_core::memory::{LocalKbIndex, MemoryStore};
use ga_core::privacy::{egress_dlp_check, PrivacyError, Sensitivity, VaultMap};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum RelayError {
    #[error("presidio worker unavailable (Fail-Closed): {0}")]
    PresidioUnavailable(String),
    #[error("egress DLP blocked outbound payload: {0}")]
    EgressDlpBlocked(String),
    #[error("vault error: {0}")]
    Vault(#[from] PrivacyError),
    #[error("ledger error: {0}")]
    Ledger(#[from] LedgerError),
    #[error("model adapter error: {0}")]
    Model(String),
    #[error("ollama HTTP error: {0}")]
    Ollama(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone)]
pub enum RelayModelMode {
    LiveAgy,
    MockReply(String),
}

#[derive(Debug, Clone)]
pub struct RelayRequest {
    pub repo_root: PathBuf,
    pub data_dir: PathBuf,
    pub prompt: String,
    pub corp_terms: Vec<String>,
    pub sensitivity: Sensitivity,
    pub presidio_url: String,
    pub require_presidio: bool,
    pub force_local: bool,
    pub thread_id: Option<String>,
    pub task_id: Option<String>,
    pub mode: RelayModelMode,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayOutcome {
    pub relay_trace_id: String,
    pub vault_path: String,
    pub redacted_prompt: String,
    pub raw_online_reply: String,
    pub restored_reply: String,
    pub unique_entities: usize,
    pub total_replacements: usize,
    pub presidio_hits: usize,
    pub presidio_latency_ms: f64,
    pub exempt_preserved: usize,
    pub restored_count: usize,
    pub unresolved_tokens: Vec<String>,
    pub dlp_passed: bool,
    pub provider: String,
    #[serde(default)]
    pub l2_context_chars: usize,
    #[serde(default)]
    pub kb_hits: usize,
    #[serde(default)]
    pub distilled_lesson_id: Option<String>,
}

/// Deterministic detector for explicit owner corrections or durable rules in chat.
/// Returns `Some(lesson_id)` when a new L2 `LessonCard` is persisted; `None` for normal chat.
pub fn maybe_distill_owner_correction(
    data_dir: &Path,
    prompt: &str,
    trace_id: &str,
    ledger: &mut FlightRecorder,
) -> Option<String> {
    let trimmed = prompt.trim();
    if trimmed.chars().count() < 10 {
        return None;
    }
    let lc = trimmed.to_ascii_lowercase();
    const CN_MARKERS: &[&str] = &[
        "记住：", "记住:", "以后必须", "以后不要", "禁止", "致命问题", "位置不对", "不要放在", "绝对不能",
    ];
    const EN_MARKERS: &[&str] = &["remember:", "always ", "never ", "must not ", "do not put "];
    let matched = CN_MARKERS.iter().any(|m| trimmed.contains(m))
        || EN_MARKERS.iter().any(|m| lc.contains(m));
    if !matched {
        return None;
    }
    let rule_body = trimmed
        .trim_start_matches("记住：")
        .trim_start_matches("记住:")
        .trim();
    if rule_body.is_empty() {
        return None;
    }
    let title: String = rule_body.chars().take(48).collect();
    let store = MemoryStore::open(&data_dir.join("memory.sqlite")).ok()?;
    let card = store
        .add_lesson_card("owner_correction", &title, rule_body, trace_id, 0.92)
        .ok()?;
    let _ = ledger.append(
        trace_id,
        "owner_correction_distilled",
        "privacy_relay",
        json!({"lesson_id": card.id, "domain": card.domain}),
    );
    Some(card.id)
}

/// Load optional local confidential entity terms (never committed or backed up).
pub fn load_local_corp_terms(data_dir: &Path) -> Vec<String> {
    let p = data_dir.join("corp_terms.local.txt");
    let Ok(raw) = fs::read_to_string(&p) else {
        return Vec::new();
    };
    raw.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(ToString::to_string)
        .collect()
}

/// Gather compact L2 personal profile preferences, matching lesson cards, and local KB hits.
/// Skips heavy retrieval for trivial short greetings to prevent context bloat (+20% cost trap).
pub fn build_l2_context(data_dir: &Path, query: &str) -> (String, usize) {
    let q_trim = query.trim();
    if q_trim.chars().count() < 12 && !q_trim.contains("ca-ts") && !q_trim.to_ascii_lowercase().contains("s3") && !q_trim.to_ascii_lowercase().contains("vpc") {
        let mem_path = data_dir.join("memory.sqlite");
        if let Ok(store) = MemoryStore::open(&mem_path) {
            if let Ok(Some(lang)) = store.get_active_pref("chat_language") {
                return (format!("[OwnerPrefs] chat_language={}", lang.value), 0);
            }
        }
        return (String::new(), 0);
    }

    let mut sections: Vec<String> = Vec::new();
    let mut kb_hits = 0usize;

    let mem_path = data_dir.join("memory.sqlite");
    if let Ok(store) = MemoryStore::open(&mem_path) {
        let _ = store.seed_default_profile_if_empty();
        if let Ok(prefs) = store.list_active_prefs() {
            if !prefs.is_empty() {
                let compact = prefs
                    .iter()
                    .take(8)
                    .map(|p| format!("{}={}", p.key, p.value))
                    .collect::<Vec<_>>()
                    .join("; ");
                sections.push(format!("[OwnerPrefs] {compact}"));
            }
        }
        if let Ok(lessons) = store.search_lessons(q_trim, 3) {
            if !lessons.is_empty() {
                let mut items = Vec::with_capacity(lessons.len());
                for l in &lessons {
                    let _ = store.record_lesson_hit(&l.id);
                    items.push(format!("- [{}] {}: {}", l.domain, l.title, l.rule_text));
                }
                sections.push(format!("[Lessons]\n{}", items.join("\n")));
            }
        }
    }

    let kb_path = data_dir.join("kb_index.sqlite");
    if kb_path.is_file() {
        if let Ok(idx) = LocalKbIndex::open(&kb_path) {
            if let Ok(mut hits) = idx.search(q_trim, 6) {
                // Hybrid RRF re-rank using local embeddinggemma-2 when Ollama responds quickly.
                if hits.len() > 1 {
                    let oc = OllamaClient::new("http://127.0.0.1:11434");
                    if let Ok(q_emb) = oc.embed("embeddinggemma-2:latest", q_trim) {
                        let mut scored: Vec<(f64, ga_core::memory::KbHit)> = hits
                            .drain(..)
                            .enumerate()
                            .map(|(rank_idx, h)| {
                                let rrf_bm25 = 1.0 / (60.0 + rank_idx as f64);
                                let doc_txt = format!("{} {}", h.title, h.snippet);
                                let vec_sim = oc
                                    .embed("embeddinggemma-2:latest", &doc_txt)
                                    .map(|d| cosine_sim(&q_emb, &d))
                                    .unwrap_or(0.0);
                                (rrf_bm25 + (vec_sim as f64) * 0.02, h)
                            })
                            .collect();
                        scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
                        hits = scored.into_iter().take(3).map(|(_, h)| h).collect();
                    } else {
                        hits.truncate(3);
                    }
                }
                kb_hits = hits.len();
                if !hits.is_empty() {
                    let items = hits
                        .iter()
                        .map(|h| {
                            let snip: String = h.snippet.chars().take(120).collect();
                            format!("- [{}] {}: {}", h.category, h.title, snip)
                        })
                        .collect::<Vec<_>>()
                        .join("\n");
                    sections.push(format!("[LocalKB]\n{items}"));
                }
            }
        }
    }

    let joined: String = sections.join("\n").chars().take(1200).collect();
    (joined, kb_hits)
}

/// Load or create a local 32-byte AES-256-GCM key strictly inside `data_dir`.
fn load_or_create_vault_key(data_dir: &Path) -> Result<[u8; 32], RelayError> {
    fs::create_dir_all(data_dir)?;
    let key_path = data_dir.join("vault_map.key");
    if key_path.is_file() {
        let raw = fs::read(&key_path)?;
        if raw.len() == 32 {
            let mut key = [0u8; 32];
            key.copy_from_slice(&raw);
            return Ok(key);
        }
    }
    let mut key = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut key);
    fs::write(&key_path, key)?;
    Ok(key)
}

/// Execute the complete Layer 03 Lane B cognitive relay without leaking raw secrets.
pub fn run_lane_b_relay(req: &RelayRequest) -> Result<RelayOutcome, RelayError> {
    fs::create_dir_all(&req.data_dir)?;
    let mut ledger = FlightRecorder::open(req.data_dir.join("flight_recorder.jsonl"))?;
    let relay_trace_id = format!("rly-{}", uuid::Uuid::new_v4().simple());

    // Merge caller-supplied corp_terms with local private term list.
    let mut merged_corp_terms = req.corp_terms.clone();
    merged_corp_terms.extend(load_local_corp_terms(&req.data_dir));

    // Hop 0: Assemble typed, budget-bounded, trust/privacy-scoped ContextFrame (v1.3 WS1).
    let thread_id = req
        .thread_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("default");
    let want_local = req.sensitivity == Sensitivity::CorpConfidential || req.force_local;
    let frame = crate::context_manager::assemble_relay_context(
        &req.data_dir,
        &req.repo_root,
        thread_id,
        req.task_id.as_deref(),
        &req.prompt,
        want_local,
    );
    let _ = ledger.append(
        &relay_trace_id,
        "context_frame_assembled",
        "context_manager",
        serde_json::to_value(&frame.audit).unwrap_or_else(|_| json!({})),
    );
    let l2_context_chars =
        frame.trusted_public_prefix.chars().count() + frame.private_body.chars().count();
    let kb_hits = frame.audit.kb_admitted;
    let private_payload = if frame.private_body.is_empty() {
        format!("[UserMessage]\n{}", req.prompt)
    } else {
        format!("{}\n\n[UserMessage]\n{}", frame.private_body, req.prompt)
    };

    // Lane C local-only execution path (ZERO outbound network egress).
    if want_local || frame.requires_local_only {
        let ollama_url = std::env::var("GA_OLLAMA_URL").unwrap_or_else(|_| "http://127.0.0.1:11434".into());
        let plan = crate::gpu_governor::prepare_vram_for_model(&ollama_url, "gemma4:e4b");
        let (reply_text, _provider_label) =
            invoke_local_anchor_reply(req, &frame, Some(&plan.selected_model), Some(&plan.keep_alive))?;
        let distilled_lesson_id =
            maybe_distill_owner_correction(&req.data_dir, &req.prompt, &relay_trace_id, &mut ledger);
        // Record thread-scoped turns for Lane C too (multi-turn continuity).
        if let Ok(store) = MemoryStore::open(&req.data_dir.join("memory.sqlite")) {
            let user_tok = (req.prompt.chars().count() / 4).max(1) as i64;
            let bot_tok = (reply_text.chars().count() / 4).max(1) as i64;
            let _ = store.append_thread_turn(&format!("{relay_trace_id}-u"), thread_id, "user", &req.prompt, user_tok);
            let _ = store.append_thread_turn(&format!("{relay_trace_id}-a"), thread_id, "assistant", &reply_text, bot_tok);
        }
        ledger.append(
            &relay_trace_id,
            "lane_c_local_completed",
            "privacy_relay",
            json!({"provider": "OllamaHttp(LaneC)", "model": plan.selected_model, "l2_context_chars": l2_context_chars, "kb_hits": kb_hits, "outbound_egress": false, "thread_id": thread_id}),
        )?;
        return Ok(RelayOutcome {
            relay_trace_id,
            vault_path: String::new(),
            redacted_prompt: "[LOCAL_ONLY_NO_EGRESS]".into(),
            raw_online_reply: reply_text.clone(),
            restored_reply: reply_text,
            unique_entities: 0,
            total_replacements: 0,
            presidio_hits: 0,
            presidio_latency_ms: 0.0,
            exempt_preserved: 0,
            restored_count: 0,
            unresolved_tokens: Vec::new(),
            dlp_passed: true,
            provider: "OllamaHttp(LaneC)".into(),
            l2_context_chars,
            kb_hits,
            distilled_lesson_id,
        });
    }

    // Hop 1: Presidio CPU NER on ONLY `private_payload` (trusted_public_prefix is exempt!).
    let (ext_spans, presidio_exempt, presidio_ms) = if req.require_presidio {
        let client = PresidioClient::new(&req.presidio_url);
        match client.analyze(&private_payload, &merged_corp_terms) {
            Ok(ok) => ok,
            Err(err) => {
                let _ = ledger.append(
                    &relay_trace_id,
                    "presidio_fail_closed",
                    "privacy_relay",
                    json!({"error": err.to_string()}),
                );
                return Err(err);
            }
        }
    } else {
        (Vec::new(), 0usize, 0.0)
    };
    let presidio_hits = ext_spans.len();

    // Hop 2: Rust Aho-Corasick + deterministic secret scan + local encrypted VaultMap.
    let mut vault = VaultMap::new();
    let (redacted_private, report) =
        vault.redact_with_spans(&private_payload, &ext_spans, &merged_corp_terms);
    let redacted_prompt = if frame.trusted_public_prefix.is_empty() {
        redacted_private
    } else {
        format!("{}\n\n{redacted_private}", frame.trusted_public_prefix)
    };
    let vault_key = load_or_create_vault_key(&req.data_dir)?;
    let vault_path = req.data_dir.join(format!("vault_map_{relay_trace_id}.enc"));
    vault.save_encrypted(&vault_path, &vault_key)?;

    // Hop 3: Fail-Closed Egress DLP gate (MUST pass before any outbound online call).
    if let Err(violations) = egress_dlp_check(&redacted_prompt, &vault, &merged_corp_terms) {
        let summary = format!("{} violation(s)", violations.len());
        let _ = ledger.append(
            &relay_trace_id,
            "egress_dlp_blocked",
            "privacy_relay",
            json!({"violations": violations, "sensitivity": format!("{:?}", req.sensitivity)}),
        );
        return Err(RelayError::EgressDlpBlocked(summary));
    }

    // Hop 4: Outbound online frontier call with redacted prompt ONLY.
    let (raw_online_reply, provider) = match &req.mode {
        RelayModelMode::MockReply(text) => (text.clone(), "MockReply".to_string()),
        RelayModelMode::LiveAgy => {
            let instruction = format!(
                "You are GeneralAgent Always-On v1.0 running locally on Machine A (RTX 4090, Lane B privacy relay). \
Reply concisely (<= 400 characters) in the user's language with a natural, direct answer. \
Preserve every placeholder token like «ENT_01» verbatim (do NOT invent, translate, or alter tokens). \
Return a JSON object with field `reply`.\n\nUser message:\n{redacted_prompt}"
            );
            let schema = json!({
                "type": "object",
                "properties": { "reply": { "type": "string" } },
                "required": ["reply"]
            });
            let adapter = VirtualModelAdapter::new(SlotRoutingConfig::default());
            let online_res = adapter.invoke_structured(
                CapabilitySlot::OnlineFrontier,
                &instruction,
                &schema,
                &req.repo_root,
            );
            let fallback_reason = match &online_res {
                Ok(call) => {
                    let reply_text = call
                        .structured_output
                        .get("reply")
                        .and_then(|v| v.as_str())
                        .unwrap_or(&call.raw_response);
                    crate::model_adapter::detect_online_refusal(reply_text, "", "")
                        .map(ToString::to_string)
                }
                Err(e) => {
                    let msg = e.to_string();
                    Some(
                        crate::model_adapter::detect_online_refusal("", &msg, &msg)
                            .map(ToString::to_string)
                            .unwrap_or_else(|| "online_provider_error".into()),
                    )
                }
            };
            if let Some(reason) = fallback_reason {
                let ollama_url = std::env::var("GA_OLLAMA_URL")
                    .unwrap_or_else(|_| "http://127.0.0.1:11434".into());
                let ladder = crate::gpu_governor::default_refusal_ladder();
                let plan = crate::gpu_governor::prepare_vram_for_ladder(&ollama_url, &ladder);
                let (local_reply, _) = invoke_local_anchor_reply(
                    req,
                    &frame,
                    Some(&plan.selected_model),
                    Some(&plan.keep_alive),
                )?;
                let _ = ledger.append(
                    &relay_trace_id,
                    "online_refusal_local_fallback",
                    "privacy_relay",
                    json!({
                        "trigger_reason": reason,
                        "selected_model": plan.selected_model,
                        "evicted_models": plan.evict_models,
                        "stepped_down": plan.stepped_down,
                        "outbound_egress": false,
                    }),
                );
                (local_reply, format!("OllamaHttp(RefusalFallback:{})", plan.selected_model))
            } else {
                let call = online_res.map_err(|e| RelayError::Model(e.to_string()))?;
                let reply_text = call
                    .structured_output
                    .get("reply")
                    .and_then(|v| v.as_str())
                    .unwrap_or(&call.raw_response)
                    .to_string();
                (reply_text, format!("{:?}", call.provider))
            }
        }
    };

    // Hop 5: Local VaultMap restoration + residual placeholder check.
    let restored = vault.restore_tokens(&raw_online_reply);
    let exempt_total = report.exempt_preserved.max(presidio_exempt);

    // Automatically distill explicit owner corrections into L2 LessonCards
    // using the SAME FlightRecorder handle to preserve strict monotonic seq/hash chain.
    let distilled_lesson_id =
        maybe_distill_owner_correction(&req.data_dir, &req.prompt, &relay_trace_id, &mut ledger);

    // Best-effort thread-scoped LCM lossless turn recording (never blocks relay response).
    if let Ok(store) = MemoryStore::open(&req.data_dir.join("memory.sqlite")) {
        let user_tok = (req.prompt.chars().count() / 4).max(1) as i64;
        let bot_tok = (restored.restored_text.chars().count() / 4).max(1) as i64;
        let _ = store.append_thread_turn(
            &format!("{relay_trace_id}-u"),
            thread_id,
            "user",
            &req.prompt,
            user_tok,
        );
        let _ = store.append_thread_turn(
            &format!("{relay_trace_id}-a"),
            thread_id,
            "assistant",
            &restored.restored_text,
            bot_tok,
        );
    }

    // Record metadata-only audit entry (ZERO raw secrets/plaintexts written to ledger).
    ledger.append(
        &relay_trace_id,
        "lane_b_relay_completed",
        "privacy_relay",
        json!({
            "provider": provider,
            "unique_entities": report.unique_entities,
            "total_replacements": report.total_replacements,
            "presidio_hits": presidio_hits,
            "presidio_latency_ms": presidio_ms,
            "exempt_preserved": exempt_total,
            "restored_count": restored.restored_count,
            "unresolved_count": restored.unresolved_tokens.len(),
            "l2_context_chars": l2_context_chars,
            "kb_hits": kb_hits,
            "dlp_passed": true,
            "vault_encrypted": true,
        }),
    )?;

    Ok(RelayOutcome {
        relay_trace_id,
        vault_path: vault_path.display().to_string(),
        redacted_prompt,
        raw_online_reply,
        restored_reply: restored.restored_text,
        unique_entities: report.unique_entities,
        total_replacements: report.total_replacements,
        presidio_hits,
        presidio_latency_ms: presidio_ms,
        exempt_preserved: exempt_total,
        restored_count: restored.restored_count,
        unresolved_tokens: restored.unresolved_tokens,
        dlp_passed: true,
        provider,
        l2_context_chars,
        kb_hits,
        distilled_lesson_id,
    })
}

fn invoke_local_anchor_reply(
    req: &RelayRequest,
    frame: &ga_core::context::ContextFrame,
    model_override: Option<&str>,
    keep_alive: Option<&str>,
) -> Result<(String, String), RelayError> {
    let mut active_facts = Vec::new();
    for src in [&frame.trusted_public_prefix, &frame.private_body] {
        for l in src.lines() {
            let t = l.trim();
            if !t.is_empty() {
                active_facts.push(t.to_string());
            }
        }
    }
    active_facts.truncate(8);
    let mut card = crate::lane_c::AnchorCard {
        goal: req.prompt.clone(),
        constraints: vec![
            "Zero deletion (append-only)".into(),
            "Zero finance".into(),
            "Reply concisely in user language as JSON {\"reply\":\"...\"}".into(),
        ],
        active_facts,
    };
    let _ = card.enforce_500_token_budget();
    let prompt_local = card.render();
    let schema = json!({
        "type": "object",
        "properties": { "reply": { "type": "string" } },
        "required": ["reply"]
    });
    let mut routing = SlotRoutingConfig::default();
    if let Some(specs) = routing.slots.get_mut(&CapabilitySlot::LocalHeavy) {
        if let Some(first) = specs.first_mut() {
            if let Some(m) = model_override {
                first.model = Some(m.to_string());
            }
            if let Some(ka) = keep_alive {
                first.effort = Some(ka.to_string());
            }
        }
    }
    let adapter = VirtualModelAdapter::new(routing);
    let call = adapter
        .invoke_structured(CapabilitySlot::LocalHeavy, &prompt_local, &schema, &req.repo_root)
        .map_err(|e| RelayError::Model(e.to_string()))?;
    let reply_text = call
        .structured_output
        .get("reply")
        .and_then(|v| v.as_str())
        .unwrap_or(&call.raw_response)
        .to_string();
    Ok((reply_text, format!("{:?}", call.provider)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lane_b_relay_redacts_passes_dlp_and_restores_locally() {
        let dir = std::env::temp_dir().join(format!("ga_relay_{}", uuid::Uuid::new_v4()));
        let req = RelayRequest {
            repo_root: dir.clone(),
            data_dir: dir.clone(),
            prompt: "Review ProjectPhoenix with alice@acme.example and key sk-test1234567890abcdef in Rust.".into(),
            corp_terms: vec!["ProjectPhoenix".into()],
            sensitivity: Sensitivity::Personal,
            presidio_url: "http://127.0.0.1:18791".into(),
            require_presidio: false,
            force_local: false,
            thread_id: None,
            task_id: None,
            mode: RelayModelMode::MockReply(
                "Plan for «ENT_01» contacting «ENT_02» using «ENT_03» in Rust.".into(),
            ),
        };
        let out = run_lane_b_relay(&req).unwrap();
        assert!(out.dlp_passed);
        assert!(!out.redacted_prompt.contains("ProjectPhoenix"));
        assert!(out.redacted_prompt.contains("Rust"));
        assert!(out.restored_reply.contains("ProjectPhoenix"));
        assert!(out.unresolved_tokens.is_empty());
        assert!(Path::new(&out.vault_path).is_file());
        // Ledger must never contain raw secret plaintext.
        let ledger_text = fs::read_to_string(dir.join("flight_recorder.jsonl")).unwrap();
        assert!(!ledger_text.contains("sk-test1234567890abcdef"));
        assert!(!ledger_text.contains("alice@acme.example"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn lane_b_relay_fails_closed_when_presidio_required_and_down() {
        let dir = std::env::temp_dir().join(format!("ga_relay_fc_{}", uuid::Uuid::new_v4()));
        let req = RelayRequest {
            repo_root: dir.clone(),
            data_dir: dir.clone(),
            prompt: "Hello Alice".into(),
            corp_terms: vec![],
            sensitivity: Sensitivity::Personal,
            presidio_url: "http://127.0.0.1:19999".into(),
            require_presidio: true,
            force_local: false,
            thread_id: None,
            task_id: None,
            mode: RelayModelMode::MockReply("ok".into()),
        };
        assert!(matches!(
            run_lane_b_relay(&req),
            Err(RelayError::PresidioUnavailable(_))
        ));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn distills_explicit_correction_and_ignores_normal_chat() {
        let dir = std::env::temp_dir().join(format!("ga_distill_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let ledger_path = dir.join("flight_recorder.jsonl");
        let mut ledger = FlightRecorder::open(&ledger_path).unwrap();
        assert!(maybe_distill_owner_correction(&dir, "你活着吗", "t1", &mut ledger).is_none());
        let id = maybe_distill_owner_correction(
            &dir,
            "记住：所有外部 S3 静态站点绝对不能画进 VPC 子网",
            "t2",
            &mut ledger,
        );
        assert!(id.is_some());
        ledger
            .append("t2", "after_distill", "test", json!({"ok": true}))
            .unwrap();
        let verified = ga_core::ledger::verify_chain(&ledger_path).unwrap();
        assert_eq!(verified.entries, 2);
        let store = MemoryStore::open(&dir.join("memory.sqlite")).unwrap();
        let lessons = store.list_active_lessons(10).unwrap();
        assert_eq!(lessons.len(), 1);
        assert_eq!(lessons[0].domain, "owner_correction");
        let _ = fs::remove_dir_all(&dir);
    }
}
