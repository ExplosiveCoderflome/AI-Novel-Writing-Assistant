//! In-process NER consolidation slot preparing the future 6 -> 5 process
//! Rust `ort` ONNX merge without inflating release binary size today.

use super::scanner::scan_deterministic_secret_spans;
use super::ExternalSpan;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;

/// Pluggable local NER backend interface (zero GPU VRAM required).
pub trait LocalNerProvider {
    fn backend_name(&self) -> &'static str;
    fn detect(&self, text: &str) -> Vec<ExternalSpan>;
}

/// Zero-dependency in-process deterministic fallback NER provider.
#[derive(Debug, Default)]
pub struct InProcessHeuristicNer;

impl LocalNerProvider for InProcessHeuristicNer {
    fn backend_name(&self) -> &'static str {
        "in_process_heuristic_v1"
    }

    fn detect(&self, text: &str) -> Vec<ExternalSpan> {
        scan_deterministic_secret_spans(text)
            .into_iter()
            .map(|(start, end)| ExternalSpan {
                start,
                end,
                entity_type: "SENSITIVE_SPAN".into(),
                score: 1.0,
                text: text[start..end].to_string(),
            })
            .collect()
    }
}

/// Signed manifest descriptor for a future drop-in Rust `ort` ONNX NER model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnnxModelManifest {
    pub model_name: String,
    pub sha256: String,
    pub vram_bytes: u64,
}

impl OnnxModelManifest {
    pub fn verify_model_file(&self, path: &Path) -> Result<(), String> {
        if self.vram_bytes != 0 {
            return Err("NER ONNX model must stay CPU-only (0 VRAM bytes)".into());
        }
        let bytes = fs::read(path).map_err(|e| format!("read model failed: {e}"))?;
        let actual = hex::encode(Sha256::digest(&bytes));
        if !actual.eq_ignore_ascii_case(&self.sha256) {
            return Err(format!(
                "ONNX manifest SHA-256 mismatch: expected {}, actual {}",
                self.sha256, actual
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn in_process_ner_and_onnx_manifest_verify() {
        let ner = InProcessHeuristicNer;
        let spans = ner.detect("email alice@example.com");
        assert_eq!(spans.len(), 1);
        assert_eq!(spans[0].text, "alice@example.com");

        let p = std::env::temp_dir().join(format!("ga_onnx_{}.bin", uuid::Uuid::new_v4()));
        fs::write(&p, b"onnx-weights").unwrap();
        let sha = hex::encode(Sha256::digest(b"onnx-weights"));
        let manifest = OnnxModelManifest {
            model_name: "ner-int8".into(),
            sha256: sha,
            vram_bytes: 0,
        };
        assert!(manifest.verify_model_file(&p).is_ok());
        let _ = fs::remove_file(&p);
    }
}
