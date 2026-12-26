//! ZeroGrep byte-stable prompt prefix builder (Upgrade 4B) and strong-model
//! base system prompt cap (`<= 4,500` chars, Upgrade 4D).

use ga_core::scope_guard::compute_file_sha256;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;
use thiserror::Error;

pub const MAX_STRONG_BASE_PROMPT_CHARS: usize = 4_500;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum PromptError {
    #[error("base system prompt exceeds {MAX_STRONG_BASE_PROMPT_CHARS} chars (got {0})")]
    BasePromptTooLong(usize),
    #[error("disk truth check failed for missing path: {0}")]
    MissingDiskFact(String),
    #[error("failed to hash disk file '{path}': {detail}")]
    HashFailure { path: String, detail: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiskFact {
    pub path: String,
    pub sha256: String,
    pub size_bytes: u64,
}

/// Freezes the immutable prefix for KV-cache hits and appends changes strictly as `<delta rev=N>`.
#[derive(Debug, Clone)]
pub struct StablePromptBuilder {
    frozen_prefix: String,
    #[allow(dead_code)]
    prefix_sha256: String,
    deltas: Vec<(u64, String)>,
}

impl StablePromptBuilder {
    pub fn new(base_system_prompt: &str, frozen_context: &str) -> Result<Self, PromptError> {
        let base_len = base_system_prompt.chars().count();
        if base_len > MAX_STRONG_BASE_PROMPT_CHARS {
            return Err(PromptError::BasePromptTooLong(base_len));
        }
        let frozen_prefix = if frozen_context.trim().is_empty() {
            base_system_prompt.to_string()
        } else {
            format!("{base_system_prompt}\n\n{frozen_context}")
        };
        let prefix_sha256 = hex::encode(Sha256::digest(frozen_prefix.as_bytes()));
        Ok(Self {
            frozen_prefix,
            prefix_sha256,
            deltas: Vec::new(),
        })
    }

    #[allow(dead_code)]
    pub fn prefix_sha256(&self) -> &str {
        &self.prefix_sha256
    }

    /// Append mutable turn state strictly at the tail without invalidating prefix bytes.
    pub fn push_delta(&mut self, body: impl Into<String>) -> u64 {
        let rev = (self.deltas.len() as u64) + 1;
        self.deltas.push((rev, body.into()));
        rev
    }

    /// Verify referenced files exist on disk and return their live SHA-256 fingerprints.
    pub fn verify_disk_facts(paths: &[&Path]) -> Result<Vec<DiskFact>, PromptError> {
        let mut facts = Vec::with_capacity(paths.len());
        for p in paths {
            if !p.is_file() {
                return Err(PromptError::MissingDiskFact(p.display().to_string()));
            }
            let sha256 = compute_file_sha256(p).map_err(|e| PromptError::HashFailure {
                path: p.display().to_string(),
                detail: e.to_string(),
            })?;
            let size_bytes = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
            facts.push(DiskFact {
                path: p.display().to_string(),
                sha256,
                size_bytes,
            });
        }
        Ok(facts)
    }

    /// Render the complete prompt string preserving byte-identical prefix bytes.
    pub fn render(&self) -> String {
        let mut out = self.frozen_prefix.clone();
        for (rev, body) in &self.deltas {
            out.push_str(&format!("\n\n<delta rev={rev}>\n{body}\n</delta>"));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_base_prompt_cap_and_stable_prefix() {
        let too_long = "x".repeat(MAX_STRONG_BASE_PROMPT_CHARS + 1);
        assert!(matches!(
            StablePromptBuilder::new(&too_long, ""),
            Err(PromptError::BasePromptTooLong(_))
        ));

        let mut b = StablePromptBuilder::new("System rules.", "Frozen target context.").unwrap();
        let h0 = b.prefix_sha256().to_string();
        let r0 = b.render();
        let rev = b.push_delta("failure trace line 1");
        assert_eq!(rev, 1);
        assert_eq!(b.prefix_sha256(), h0);
        let r1 = b.render();
        assert!(r1.starts_with(&r0));
        assert!(r1.contains("<delta rev=1>"));
    }
}
