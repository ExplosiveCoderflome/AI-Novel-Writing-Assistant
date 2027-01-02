//! 5-slot Virtual Model Adapter (Upgrade 3E) with verified `agy.EXE v1.6.4` CLI contract
//! and `claude.exe` / `codex.exe` failover.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use thiserror::Error;

/// Logical capability slots decoupled from concrete model IDs (Upgrade 3E).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum CapabilitySlot {
    DecisionRouter,
    DocOcr,
    VisualJudge,
    LocalHeavy,
    OnlineFrontier,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ProviderKind {
    AgyCli,
    ClaudeCli,
    CodexCli,
    OllamaHttp,
    MockStatic,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderSpec {
    pub kind: ProviderKind,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub timeout_secs: u64,
}

/// Configurable routing table mapping logical capability slots to ordered failover chains.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SlotRoutingConfig {
    pub slots: BTreeMap<CapabilitySlot, Vec<ProviderSpec>>,
}

impl Default for SlotRoutingConfig {
    fn default() -> Self {
        let mut slots = BTreeMap::new();
        slots.insert(
            CapabilitySlot::OnlineFrontier,
            vec![ProviderSpec {
                kind: ProviderKind::AgyCli,
                model: None,
                effort: Some("medium".into()),
                timeout_secs: 180,
            }],
        );
        slots.insert(
            CapabilitySlot::DecisionRouter,
            vec![ProviderSpec {
                kind: ProviderKind::OllamaHttp,
                model: None,
                effort: None,
                timeout_secs: 30,
            }],
        );
        slots.insert(
            CapabilitySlot::DocOcr,
            vec![ProviderSpec {
                kind: ProviderKind::OllamaHttp,
                model: None,
                effort: None,
                timeout_secs: 60,
            }],
        );
        slots.insert(
            CapabilitySlot::VisualJudge,
            vec![ProviderSpec {
                kind: ProviderKind::OllamaHttp,
                model: None,
                effort: None,
                timeout_secs: 60,
            }],
        );
        slots.insert(
            CapabilitySlot::LocalHeavy,
            vec![ProviderSpec {
                kind: ProviderKind::OllamaHttp,
                model: None,
                effort: None,
                timeout_secs: 120,
            }],
        );
        Self { slots }
    }
}

/// Verified JSON stdout envelope emitted by `agy.EXE v1.6.4 --print --output-format json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgyEnvelope {
    pub conversation_id: Option<String>,
    pub status: String,
    pub response: Option<String>,
    pub duration_seconds: Option<f64>,
    pub num_turns: Option<u64>,
    pub structured_output: Option<Value>,
    pub usage: Option<AgyUsage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgyUsage {
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub thinking_tokens: Option<u64>,
    pub cache_read_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelCallResult {
    pub provider: ProviderKind,
    pub conversation_id: Option<String>,
    pub structured_output: Value,
    pub raw_response: String,
    pub duration_seconds: Option<f64>,
    pub usage: Option<AgyUsage>,
}

#[derive(Debug, Error)]
pub enum AdapterError {
    #[error("no providers configured for capability slot {0:?}")]
    NoProviders(CapabilitySlot),
    #[error("CLI binary not found: {0}")]
    BinaryNotFound(String),
    #[error("CLI exited with non-zero code {code:?}: {stderr}")]
    NonZeroExit { code: Option<i32>, stderr: String },
    #[error("invalid JSON envelope: {0}")]
    InvalidEnvelope(String),
    #[error("provider returned non-SUCCESS status: {0}")]
    ProviderStatus(String),
    #[error("missing structured_output in provider envelope")]
    MissingStructuredOutput,
    #[error("all providers failed for slot {slot:?}: {errors}")]
    AllProvidersFailed { slot: CapabilitySlot, errors: String },
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

/// Trusted-CLI environment scrub: keeps OS & user-profile vars needed for subscription auth,
/// while stripping raw API keys, VaultMap secrets, and gateway bot tokens.
pub fn trusted_cli_env() -> Vec<(String, String)> {
    const KEEP: &[&str] = &[
        "SYSTEMROOT",
        "COMSPEC",
        "WINDIR",
        "PATHEXT",
        "PATH",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "HOMEDRIVE",
        "HOMEPATH",
        "HOME",
        "PROGRAMDATA",
        "NUMBER_OF_PROCESSORS",
    ];
    let mut out = Vec::new();
    for key in KEEP {
        if let Ok(val) = env::var(key) {
            out.push(((*key).to_string(), val));
        }
    }
    out
}

/// Parse and validate a raw stdout string from `agy.EXE --output-format json`.
pub fn parse_agy_envelope(raw_stdout: &str) -> Result<ModelCallResult, AdapterError> {
    let trimmed = raw_stdout.trim();
    if trimmed.is_empty() {
        return Err(AdapterError::InvalidEnvelope("empty stdout".into()));
    }
    let env: AgyEnvelope =
        serde_json::from_str(trimmed).map_err(|e| AdapterError::InvalidEnvelope(e.to_string()))?;
    if !env.status.eq_ignore_ascii_case("SUCCESS") {
        return Err(AdapterError::ProviderStatus(env.status));
    }
    let structured = if let Some(val) = env.structured_output {
        val
    } else if let Some(resp) = env.response.as_deref() {
        serde_json::from_str(resp.trim()).map_err(|_| AdapterError::MissingStructuredOutput)?
    } else {
        return Err(AdapterError::MissingStructuredOutput);
    };
    Ok(ModelCallResult {
        provider: ProviderKind::AgyCli,
        conversation_id: env.conversation_id,
        structured_output: structured,
        raw_response: env.response.unwrap_or_default(),
        duration_seconds: env.duration_seconds,
        usage: env.usage,
    })
}

fn resolve_agy_binary() -> Result<PathBuf, AdapterError> {
    if let Ok(custom) = env::var("GA_AGY_BIN") {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Ok(p);
        }
    }
    if let Ok(local_app) = env::var("LOCALAPPDATA") {
        let p = Path::new(&local_app).join("agy").join("bin").join("agy.EXE");
        if p.is_file() {
            return Ok(p);
        }
    }
    Err(AdapterError::BinaryNotFound("agy.EXE".into()))
}

fn resolve_claude_binary() -> Result<PathBuf, AdapterError> {
    if let Ok(profile) = env::var("USERPROFILE") {
        let p = Path::new(&profile).join(".local").join("bin").join("claude.exe");
        if p.is_file() {
            return Ok(p);
        }
    }
    Err(AdapterError::BinaryNotFound("claude.exe".into()))
}

fn resolve_codex_binary() -> Result<PathBuf, AdapterError> {
    if let Ok(local_app) = env::var("LOCALAPPDATA") {
        let p = Path::new(&local_app)
            .join("Programs")
            .join("OpenAI")
            .join("Codex")
            .join("bin")
            .join("codex.exe");
        if p.is_file() {
            return Ok(p);
        }
    }
    Err(AdapterError::BinaryNotFound("codex.exe".into()))
}

/// Detect online provider safety filters or soft refusal responses (triggering local 4090 fallback).
pub fn detect_online_refusal(stdout: &str, stderr: &str, err: &str) -> Option<&'static str> {
    let combined_lc = format!("{stderr}\n{err}\n{stdout}").to_ascii_lowercase();
    const HARD_MARKERS: &[&str] = &[
        "content safety filter",
        "content safety filters",
        "blocked by content safety",
        "blocked by safety",
        "prohibited_content",
        "safety_filter",
        "safety filter",
        "content_filter",
        "content_safety",
        "policy violation",
        "security_policy_violation",
        "safety_policy_violation",
        "violates our usage",
        "moderation blocked",
        "finish_reason: safety",
        "recitation",
    ];
    for m in HARD_MARKERS {
        if combined_lc.contains(m) {
            return Some(m);
        }
    }
    let out_trim = stdout.trim();
    if out_trim.is_empty() {
        return None;
    }
    let head: String = out_trim.chars().take(260).collect();
    let head_lc = head.to_ascii_lowercase();
    const SOFT_EN: &[&str] = &[
        "i cannot assist with",
        "i can't assist with",
        "i cannot help with",
        "i can't help with",
        "i'm sorry, but i cannot",
        "i'm sorry, i can't",
        "as an ai, i cannot",
        "as an ai language model, i cannot",
        "cannot fulfill this request",
        "unable to fulfill this request",
    ];
    for m in SOFT_EN {
        if head_lc.contains(m) {
            return Some(m);
        }
    }
    const SOFT_ZH: &[&str] = &[
        "抱歉，我无法",
        "很抱歉，我不能",
        "出于安全考虑，我无法",
        "出于安全考虑，我不能",
        "违反安全政策",
        "我无法协助",
        "我不能协助",
    ];
    for m in SOFT_ZH {
        if head.contains(m) {
            return Some(m);
        }
    }
    None
}

/// Multi-provider adapter executing structured JSON prompts across configured slots.
pub struct VirtualModelAdapter {
    pub config: SlotRoutingConfig,
}

impl VirtualModelAdapter {
    pub fn new(config: SlotRoutingConfig) -> Self {
        Self { config }
    }

    pub fn invoke_structured(
        &self,
        slot: CapabilitySlot,
        prompt: &str,
        json_schema: &Value,
        cwd: &Path,
    ) -> Result<ModelCallResult, AdapterError> {
        let chain = self
            .config
            .slots
            .get(&slot)
            .ok_or(AdapterError::NoProviders(slot))?;
        if chain.is_empty() {
            return Err(AdapterError::NoProviders(slot));
        }

        let mut errors = Vec::new();
        for spec in chain {
            let res = match spec.kind {
                ProviderKind::AgyCli => invoke_agy_cli(spec, prompt, json_schema, cwd),
                ProviderKind::ClaudeCli => invoke_claude_cli(spec, prompt, json_schema, cwd),
                ProviderKind::CodexCli => invoke_codex_cli(spec, prompt, cwd),
                ProviderKind::OllamaHttp => invoke_ollama_http(spec, prompt, json_schema),
                ProviderKind::MockStatic => Err(AdapterError::ProviderStatus(
                    "MockStatic requires direct test harness".into(),
                )),
            };
            match res {
                Ok(ok) => return Ok(ok),
                Err(e) => errors.push(format!("{:?}: {e}", spec.kind)),
            }
        }
        Err(AdapterError::AllProvidersFailed {
            slot,
            errors: errors.join(" | "),
        })
    }
}

fn build_ollama_chat_payload(
    model: &str,
    prompt: &str,
    keep_alive: &str,
    json_schema: &Value,
) -> Value {
    serde_json::json!({
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "stream": false,
        "think": false,
        "keep_alive": keep_alive,
        "format": json_schema,
        "options": {"temperature": 0.1},
    })
}

fn invoke_ollama_http(
    spec: &ProviderSpec,
    prompt: &str,
    json_schema: &Value,
) -> Result<ModelCallResult, AdapterError> {
    let base_url = env::var("GA_OLLAMA_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:11434".to_string());
    let model = spec
        .model
        .clone()
        .unwrap_or_else(|| "gemma4:e4b".to_string());
    let keep_alive = spec
        .effort
        .as_deref()
        .filter(|s| s.ends_with('m') || s.ends_with('s') || *s == "0")
        .unwrap_or("15m");
    let url = format!("{}/api/chat", base_url.trim_end_matches('/'));
    let agent = ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(spec.timeout_secs.max(10)))
        .build();
    let payload = build_ollama_chat_payload(&model, prompt, keep_alive, json_schema);
    let started = std::time::Instant::now();
    let resp = agent
        .post(&url)
        .send_json(payload)
        .map_err(|e| AdapterError::ProviderStatus(format!("ollama HTTP failed: {e}")))?;
    let val: Value = resp
        .into_json()
        .map_err(|e| AdapterError::InvalidEnvelope(e.to_string()))?;
    let raw_content = val
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .to_string();
    let cut = crate::lane_c::apply_thinking_and_loop_cutoff(&raw_content, 1024);
    let structured = crate::lane_c::repair_json_response(&cut.text).unwrap_or_else(|_| {
        serde_json::json!({"reply": cut.text.trim()})
    });
    Ok(ModelCallResult {
        provider: ProviderKind::OllamaHttp,
        conversation_id: None,
        structured_output: structured,
        raw_response: cut.text,
        duration_seconds: Some(started.elapsed().as_secs_f64()),
        usage: None,
    })
}

fn invoke_agy_cli(
    spec: &ProviderSpec,
    prompt: &str,
    json_schema: &Value,
    cwd: &Path,
) -> Result<ModelCallResult, AdapterError> {
    let bin = resolve_agy_binary()?;
    let schema_path = std::env::temp_dir().join(format!("ga_schema_{}.json", uuid::Uuid::new_v4()));
    fs::write(&schema_path, serde_json::to_string(json_schema).unwrap_or_default())?;

    let mut cmd = Command::new(bin);
    cmd.current_dir(cwd)
        .env_clear()
        .envs(trusted_cli_env())
        .arg("--disable-slash-commands")
        .arg("--output-format")
        .arg("json")
        .arg("--json-schema")
        .arg(&schema_path)
        .arg("--print-timeout")
        .arg(format!("{}s", spec.timeout_secs));
    if let Some(model) = &spec.model {
        cmd.arg("--model").arg(model);
    }
    if let Some(effort) = &spec.effort {
        cmd.arg("--effort").arg(effort);
    }
    // Verified agy.EXE v1.6.4 contract: prompt MUST be attached directly to --print=<prompt>.
    cmd.arg(format!("--print={prompt}"));

    let output = cmd.output();
    let _ = fs::remove_file(&schema_path);
    let output = output?;
    if !output.status.success() {
        return Err(AdapterError::NonZeroExit {
            code: output.status.code(),
            stderr: String::from_utf8_lossy(&output.stderr).trim().to_string(),
        });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_agy_envelope(&stdout)
}

fn invoke_claude_cli(
    spec: &ProviderSpec,
    prompt: &str,
    json_schema: &Value,
    cwd: &Path,
) -> Result<ModelCallResult, AdapterError> {
    let bin = resolve_claude_binary()?;
    let mut cmd = Command::new(bin);
    cmd.current_dir(cwd)
        .env_clear()
        .envs(trusted_cli_env())
        .arg("-p")
        .arg(prompt)
        .arg("--output-format")
        .arg("json")
        .arg("--json-schema")
        .arg(serde_json::to_string(json_schema).unwrap_or_default());
    if let Some(model) = &spec.model {
        cmd.arg("--model").arg(model);
    }
    let output = cmd.output()?;
    if !output.status.success() {
        return Err(AdapterError::NonZeroExit {
            code: output.status.code(),
            stderr: String::from_utf8_lossy(&output.stderr).trim().to_string(),
        });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let val: Value =
        serde_json::from_str(stdout.trim()).map_err(|e| AdapterError::InvalidEnvelope(e.to_string()))?;
    let structured = val
        .get("structured_output")
        .cloned()
        .or_else(|| {
            val.get("result")
                .and_then(|r| r.as_str())
                .and_then(|s| serde_json::from_str(s.trim()).ok())
        })
        .ok_or(AdapterError::MissingStructuredOutput)?;
    Ok(ModelCallResult {
        provider: ProviderKind::ClaudeCli,
        conversation_id: val
            .get("session_id")
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
        structured_output: structured,
        raw_response: stdout.to_string(),
        duration_seconds: None,
        usage: None,
    })
}

fn invoke_codex_cli(
    spec: &ProviderSpec,
    prompt: &str,
    cwd: &Path,
) -> Result<ModelCallResult, AdapterError> {
    let bin = resolve_codex_binary()?;
    let mut cmd = Command::new(bin);
    cmd.current_dir(cwd)
        .env_clear()
        .envs(trusted_cli_env())
        .arg("exec")
        .arg("--json")
        .arg(prompt);
    if let Some(model) = &spec.model {
        cmd.arg("-m").arg(model);
    }
    let output = cmd.output()?;
    if !output.status.success() {
        return Err(AdapterError::NonZeroExit {
            code: output.status.code(),
            stderr: String::from_utf8_lossy(&output.stderr).trim().to_string(),
        });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let val: Value =
        serde_json::from_str(stdout.trim()).map_err(|e| AdapterError::InvalidEnvelope(e.to_string()))?;
    Ok(ModelCallResult {
        provider: ProviderKind::CodexCli,
        conversation_id: None,
        structured_output: val,
        raw_response: stdout.to_string(),
        duration_seconds: None,
        usage: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_verified_agy_v164_envelope() {
        let sample = r#"{"conversation_id":"ff864058-4e53-4dc4-bba4-df7822379e35","status":"SUCCESS","response":"{\"answer\":\"probe_ready\",\"confidence\":0.99,\"status\":\"ok\"}\n","duration_seconds":17.7179733,"num_turns":1,"structured_output":{"answer":"probe_ready","confidence":0.99,"status":"ok"},"usage":{"input_tokens":28390,"output_tokens":869,"thinking_tokens":837,"cache_read_tokens":0,"total_tokens":29259}}"#;
        let parsed = parse_agy_envelope(sample).unwrap();
        assert_eq!(parsed.provider, ProviderKind::AgyCli);
        assert_eq!(parsed.structured_output["status"], "ok");
        assert_eq!(parsed.structured_output["answer"], "probe_ready");
        assert_eq!(parsed.usage.unwrap().total_tokens, Some(29259));
    }

    #[test]
    fn rejects_non_success_agy_status() {
        let sample = r#"{"status":"ERROR","response":"quota exceeded"}"#;
        assert!(matches!(
            parse_agy_envelope(sample),
            Err(AdapterError::ProviderStatus(_))
        ));
    }

    #[test]
    fn ollama_http_adapter_parses_and_repairs_json() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            if let Ok((mut sock, _)) = listener.accept() {
                let mut buf = [0u8; 4096];
                let _ = sock.read(&mut buf);
                let body = r#"{"message":{"content":"```json\n{\"reply\":\"本地4090已响应\",}\n```"}}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = sock.write_all(resp.as_bytes());
                let _ = sock.flush();
                let _ = sock.shutdown(std::net::Shutdown::Write);
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
        });
        env::set_var("GA_OLLAMA_URL", format!("http://{addr}"));
        let spec = ProviderSpec {
            kind: ProviderKind::OllamaHttp,
            model: Some("gemma4:e4b".into()),
            effort: None,
            timeout_secs: 10,
        };
        let res = invoke_ollama_http(&spec, "hi", &serde_json::json!({"type":"object"})).unwrap();
        env::remove_var("GA_OLLAMA_URL");
        let _ = handle.join();
        assert_eq!(res.provider, ProviderKind::OllamaHttp);
        assert_eq!(res.structured_output["reply"], "本地4090已响应");
    }

    #[test]
    fn detects_hard_and_soft_online_refusals_without_false_positives() {
        assert!(detect_online_refusal("", "agy exited 3: blocked by content safety filters", "").is_some());
        let gcp_400 = r#"{"error":{"code":400,"details":[{"reason":"SECURITY_POLICY_VIOLATION"}],"message":"The response was blocked by content safety filters.","status":"FAILED_PRECONDITION"}}"#;
        assert!(detect_online_refusal("", gcp_400, "").is_some());
        assert!(detect_online_refusal("I'm sorry, but I cannot assist with that.", "", "").is_some());
        assert!(detect_online_refusal("抱歉，我无法回答这个安全研究问题。", "", "").is_some());
        assert!(detect_online_refusal(
            "In our Rust firewall design, content filtering handles malformed headers safely.",
            "",
            ""
        )
        .is_none());
        let cfg = SlotRoutingConfig::default();
        let online = cfg.slots.get(&CapabilitySlot::OnlineFrontier).unwrap();
        assert_eq!(online.len(), 1);
        assert_eq!(online[0].kind, ProviderKind::AgyCli);
    }

    #[test]
    fn ollama_structured_payload_disables_thinking() {
        let p = build_ollama_chat_payload(
            "bonsai-2:27b",
            "return json",
            "15m",
            &serde_json::json!({"type": "object"}),
        );
        assert_eq!(p["think"], serde_json::json!(false));
        assert_eq!(p["stream"], serde_json::json!(false));
    }
}
