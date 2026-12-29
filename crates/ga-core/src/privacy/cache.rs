//! Confidence gate and read-only public semantic cache for Layer 03 (Upgrade 3A).

use super::Sensitivity;

/// Confidence gate (Upgrade 3A): `max(p0) >= 0.90` emits directly; `< 0.90` triggers slow reasoning.
pub struct ConfidenceGate;

impl ConfidenceGate {
    pub const FAST_EMIT_THRESHOLD: f64 = 0.90;

    pub fn should_fast_emit(max_p0: f64) -> bool {
        max_p0.is_finite() && max_p0 >= Self::FAST_EMIT_THRESHOLD
    }
}

#[derive(Debug, Clone)]
struct CacheEntry {
    embedding: Vec<f32>,
    response: String,
}

/// Read-only low-sensitivity semantic cache (backed by `embeddinggemma-2` vectors).
#[derive(Debug, Clone)]
pub struct SemanticCache {
    min_similarity: f32,
    entries: Vec<CacheEntry>,
}

impl SemanticCache {
    pub fn new(min_similarity: f32) -> Self {
        Self {
            min_similarity,
            entries: Vec::new(),
        }
    }

    pub fn lookup(
        &self,
        embedding: &[f32],
        read_only: bool,
        sensitivity: Sensitivity,
    ) -> Option<&str> {
        if !read_only || sensitivity != Sensitivity::Public || embedding.is_empty() {
            return None;
        }
        let mut best: Option<(f32, &str)> = None;
        for entry in &self.entries {
            let sim = cosine_similarity(embedding, &entry.embedding);
            if sim >= self.min_similarity && best.map(|(b, _)| sim > b).unwrap_or(true) {
                best = Some((sim, entry.response.as_str()));
            }
        }
        best.map(|(_, resp)| resp)
    }

    pub fn insert(
        &mut self,
        embedding: Vec<f32>,
        response: String,
        read_only: bool,
        sensitivity: Sensitivity,
    ) -> bool {
        if !read_only || sensitivity != Sensitivity::Public || embedding.is_empty() {
            return false;
        }
        self.entries.push(CacheEntry {
            embedding,
            response,
        });
        true
    }
}

pub(crate) fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let (mut dot, mut na, mut nb) = (0.0f32, 0.0f32, 0.0f32);
    for (x, y) in a.iter().zip(b.iter()) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    if na == 0.0 || nb == 0.0 {
        0.0
    } else {
        dot / (na.sqrt() * nb.sqrt())
    }
}
