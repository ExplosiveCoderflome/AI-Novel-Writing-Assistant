//! HTTP clients for local RTX 4090 Ollama pool and CPU-only Presidio NER worker.

use crate::privacy_relay::RelayError;
use ga_core::privacy::ExternalSpan;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::env;
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PoolEnvStatus {
    pub flash_attention: String,
    pub kv_cache_type: String,
    pub compliant: bool,
}

/// Client for local RTX 4090 Ollama resident pool (`http://127.0.0.1:11434`).
pub struct OllamaClient {
    base_url: String,
}

impl OllamaClient {
    pub fn new(base_url: impl Into<String>) -> Self {
        Self {
            base_url: base_url.into().trim_end_matches('/').to_string(),
        }
    }

    /// Check `OLLAMA_FLASH_ATTENTION=1` and `OLLAMA_KV_CACHE_TYPE=q8_0` (Upgrade 3B).
    pub fn check_pool_env() -> PoolEnvStatus {
        let flash = env::var("OLLAMA_FLASH_ATTENTION").unwrap_or_default();
        let kv = env::var("OLLAMA_KV_CACHE_TYPE").unwrap_or_default();
        let compliant = flash == "1" && kv.eq_ignore_ascii_case("q8_0");
        PoolEnvStatus {
            flash_attention: flash,
            kv_cache_type: kv,
            compliant,
        }
    }

    /// Compute embedding vector via `embeddinggemma-2:latest` (768 dims).
    pub fn embed(&self, model: &str, text: &str) -> Result<Vec<f32>, RelayError> {
        let mut batch = self.embed_batch(model, &[text.to_string()], 30_000)?;
        batch
            .pop()
            .ok_or_else(|| RelayError::Ollama("missing embeddings array in response".into()))
    }

    /// Compute batch embedding vectors with an explicit timeout in milliseconds.
    pub fn embed_batch(
        &self,
        model: &str,
        texts: &[String],
        timeout_ms: u64,
    ) -> Result<Vec<Vec<f32>>, RelayError> {
        if texts.is_empty() {
            return Ok(Vec::new());
        }
        let url = format!("{}/api/embed", self.base_url);
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_millis(timeout_ms.max(50)))
            .build();
        let resp = agent
            .post(&url)
            .send_json(json!({"model": model, "input": texts}))
            .map_err(|e| RelayError::Ollama(e.to_string()))?;
        let val: Value = resp
            .into_json()
            .map_err(|e| RelayError::Ollama(e.to_string()))?;
        let arr = val
            .get("embeddings")
            .and_then(|e| e.as_array())
            .ok_or_else(|| RelayError::Ollama("missing embeddings array in response".into()))?;
        Ok(arr
            .iter()
            .map(|row| {
                row.as_array()
                    .map(|a| a.iter().filter_map(|n| n.as_f64().map(|f| f as f32)).collect())
                    .unwrap_or_default()
            })
            .collect())
    }

    /// Invoke `ovisocr3:latest` (1.0 GB) for OCR / table / redaction-box extraction (Upgrade 3C).
    #[allow(dead_code)]
    pub fn ocr_extract(
        &self,
        model: &str,
        prompt: &str,
        image_b64: &str,
    ) -> Result<String, RelayError> {
        let url = format!("{}/api/generate", self.base_url);
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(60))
            .build();
        let resp = agent
            .post(&url)
            .send_json(json!({
                "model": model,
                "prompt": prompt,
                "images": [image_b64],
                "stream": false
            }))
            .map_err(|e| RelayError::Ollama(e.to_string()))?;
        let val: Value = resp
            .into_json()
            .map_err(|e| RelayError::Ollama(e.to_string()))?;
        Ok(val
            .get("response")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string())
    }

    pub fn list_models(&self) -> Result<Vec<String>, RelayError> {
        let url = format!("{}/api/tags", self.base_url);
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(5))
            .build();
        let val: Value = agent
            .get(&url)
            .call()
            .map_err(|e| RelayError::Ollama(e.to_string()))?
            .into_json()
            .map_err(|e| RelayError::Ollama(e.to_string()))?;
        Ok(val
            .get("models")
            .and_then(|m| m.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.get("name").and_then(|n| n.as_str()).map(ToString::to_string))
                    .collect()
            })
            .unwrap_or_default())
    }
}

/// Fail-Closed client for local CPU-only `services/presidio-worker`.
pub struct PresidioClient {
    base_url: String,
    timeout: Duration,
}

#[derive(Debug, Deserialize)]
struct PresidioResponse {
    entities: Vec<ExternalSpan>,
    #[serde(default)]
    exempt_preserved: Vec<String>,
    #[serde(default)]
    latency_ms: f64,
}

impl PresidioClient {
    pub fn new(base_url: impl Into<String>) -> Self {
        Self {
            base_url: base_url.into().trim_end_matches('/').to_string(),
            timeout: Duration::from_secs(5),
        }
    }

    pub fn analyze(
        &self,
        text: &str,
        custom_terms: &[String],
    ) -> Result<(Vec<ExternalSpan>, usize, f64), RelayError> {
        let url = format!("{}/analyze", self.base_url);
        let agent = ureq::AgentBuilder::new().timeout(self.timeout).build();
        let resp = agent
            .post(&url)
            .send_json(json!({
                "text": text,
                "custom_terms": custom_terms,
                "language": "en"
            }))
            .map_err(|e| RelayError::PresidioUnavailable(e.to_string()))?;
        let parsed: PresidioResponse = resp
            .into_json()
            .map_err(|e| RelayError::PresidioUnavailable(e.to_string()))?;
        Ok((
            parsed.entities,
            parsed.exempt_preserved.len(),
            parsed.latency_ms,
        ))
    }
}

pub(crate) fn cosine_sim(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let (mut dot, mut na, mut nb) = (0.0f32, 0.0f32, 0.0f32);
    for (x, y) in a.iter().zip(b.iter()) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    let denom = na.sqrt() * nb.sqrt();
    if denom == 0.0 {
        0.0
    } else {
        dot / denom
    }
}
