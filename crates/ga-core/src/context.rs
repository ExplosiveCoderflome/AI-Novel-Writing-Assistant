//! Pure deterministic Context Manager primitives for GeneralAgent v1.3.
//!
//! Enforces orthogonal 2D classification:
//! - Axis 1: `LifecyclePriority` (`P0Immutable` -> `P3Evictable`)
//! - Axis 2: `TrustLevel` (`Trusted` / `Tainted`) x `Sensitivity` (`Public` / `Personal` / `CorpConfidential`)
//!
//! Separates `trusted_public_prefix` (exempt from Presidio NER and byte-stable for prompt caching)
//! from `private_body` (redacted via `VaultMap` or forced local-only on `CorpConfidential`).

use crate::privacy::Sensitivity;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Axis 1: Lifecycle priority governing compaction and eviction order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum LifecyclePriority {
    P0Immutable = 0,
    P1TaskState = 1,
    P2Evidence = 2,
    P3Evictable = 3,
}

/// Axis 2 (Trust): External web/email/social observations are always `Tainted`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TrustLevel {
    Trusted,
    Tainted,
}

/// Explicit typed slots assembled into a `ContextFrame`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ContextSlot {
    P0System,
    P1TaskState,
    P2SkillL0Index,
    P2RetrievedKb,
    P2ToolObs,
    P2MediaRef,
    P3RecentTurns,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextItem {
    pub id: String,
    pub slot: ContextSlot,
    pub priority: LifecyclePriority,
    pub trust: TrustLevel,
    pub sensitivity: Sensitivity,
    pub text: String,
    pub relevance_score: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextBudget {
    pub p0_system_tok: usize,
    pub p1_task_state_tok: usize,
    pub p2_skill_l0_tok: usize,
    pub p2_retrieved_kb_tok: usize,
    pub p2_tool_obs_tok: usize,
    pub p2_media_ref_tok: usize,
    pub p3_recent_turns_tok: usize,
}

impl ContextBudget {
    pub fn lane_b_default() -> Self {
        Self {
            p0_system_tok: 800,
            p1_task_state_tok: 600,
            p2_skill_l0_tok: 750,
            p2_retrieved_kb_tok: 600,
            p2_tool_obs_tok: 1800,
            p2_media_ref_tok: 300,
            p3_recent_turns_tok: 1200,
        }
    }

    pub fn lane_c_compact() -> Self {
        Self {
            p0_system_tok: 260,
            p1_task_state_tok: 180,
            p2_skill_l0_tok: 120,
            p2_retrieved_kb_tok: 180,
            p2_tool_obs_tok: 220,
            p2_media_ref_tok: 120,
            p3_recent_turns_tok: 220,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ContextFrameAudit {
    pub p0_system_tok: usize,
    pub p1_task_state_tok: usize,
    pub p2_skill_l0_tok: usize,
    pub p2_retrieved_kb_tok: usize,
    pub p2_tool_obs_tok: usize,
    pub p2_media_ref_tok: usize,
    pub p3_recent_turns_tok: usize,
    pub total_tok: usize,
    pub prefix_sha256: String,
    pub kb_admitted: usize,
    pub kb_dropped_low_relevance: usize,
    pub rejected_tainted_count: usize,
    pub dropped_for_budget: usize,
    pub included_ids: Vec<String>,
    pub requires_local_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextFrame {
    /// Byte-stable trusted/public prefix (exempt from Presidio NER to prevent over-redaction).
    pub trusted_public_prefix: String,
    /// Dynamic/private body routed through Presidio + VaultMap (or kept local on Lane C).
    pub private_body: String,
    /// True if any included item carries `Sensitivity::CorpConfidential`.
    pub requires_local_only: bool,
    pub audit: ContextFrameAudit,
}

/// 5-field structured summary contract returned by delegated workers / Machine B runners.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DelegationSummary {
    pub worker_id: String,
    pub conclusions: Vec<String>,
    pub structured_metrics: serde_json::Value,
    pub evidence_refs: Vec<String>,
    pub risks: Vec<String>,
    pub pending_t_decisions: Vec<String>,
}

/// Conservative token estimate safe for mixed English/CJK text.
pub fn estimate_tokens(text: &str) -> usize {
    let chars = text.chars().count();
    if chars == 0 {
        0
    } else {
        (chars / 4).max(1)
    }
}

fn truncate_to_tokens(text: &str, max_tokens: usize) -> String {
    if max_tokens == 0 {
        return String::new();
    }
    let max_chars = max_tokens * 4;
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max_chars.saturating_sub(3)).collect();
    out.push_str("...");
    out
}

pub struct ContextCompiler;

impl ContextCompiler {
    /// Compile typed context items into a budget-bounded, trust/privacy-scoped `ContextFrame`.
    pub fn compile(
        items: Vec<ContextItem>,
        budget: &ContextBudget,
        min_kb_relevance: f32,
    ) -> ContextFrame {
        let mut audit = ContextFrameAudit::default();

        let mut p0_sys = Vec::new();
        let mut p2_skill = Vec::new();
        let mut p1_state = Vec::new();
        let mut p2_kb = Vec::new();
        let mut p2_tool = Vec::new();
        let mut p2_media = Vec::new();
        let mut p3_turns = Vec::new();

        for item in items {
            if item.text.trim().is_empty() {
                continue;
            }
            // Hard TOAST trust wall: Tainted data may NEVER enter P0 or P1 slots.
            if item.trust == TrustLevel::Tainted
                && matches!(item.slot, ContextSlot::P0System | ContextSlot::P1TaskState)
            {
                audit.rejected_tainted_count += 1;
                continue;
            }
            if item.sensitivity == Sensitivity::CorpConfidential {
                audit.requires_local_only = true;
            }
            match item.slot {
                ContextSlot::P0System => p0_sys.push(item),
                ContextSlot::P2SkillL0Index => p2_skill.push(item),
                ContextSlot::P1TaskState => p1_state.push(item),
                ContextSlot::P2RetrievedKb => {
                    let score = item.relevance_score.unwrap_or(0.0);
                    if score < min_kb_relevance {
                        audit.kb_dropped_low_relevance += 1;
                    } else {
                        p2_kb.push(item);
                    }
                }
                ContextSlot::P2ToolObs => p2_tool.push(item),
                ContextSlot::P2MediaRef => p2_media.push(item),
                ContextSlot::P3RecentTurns => p3_turns.push(item),
            }
        }

        // Highest-relevance KB items first.
        p2_kb.sort_by(|a, b| {
            b.relevance_score
                .unwrap_or(0.0)
                .partial_cmp(&a.relevance_score.unwrap_or(0.0))
                .unwrap_or(std::cmp::Ordering::Equal)
        });

        let (p0_txt, p0_tok, p0_ids, p0_drop) = pack_fifo(&p0_sys, budget.p0_system_tok, true);
        let (sk_txt, sk_tok, sk_ids, sk_drop) = pack_fifo(&p2_skill, budget.p2_skill_l0_tok, false);
        let (p1_txt, p1_tok, p1_ids, p1_drop) = pack_fifo(&p1_state, budget.p1_task_state_tok, false);
        let (kb_txt, kb_tok, kb_ids, kb_drop) = pack_fifo(&p2_kb, budget.p2_retrieved_kb_tok, false);
        let (tl_txt, tl_tok, tl_ids, tl_drop) = pack_fifo(&p2_tool, budget.p2_tool_obs_tok, false);
        let (md_txt, md_tok, md_ids, md_drop) = pack_fifo(&p2_media, budget.p2_media_ref_tok, false);
        // Recent turns pack newest-first, then emit in chronological order.
        let (tr_txt, tr_tok, tr_ids, tr_drop) = pack_newest_first(&p3_turns, budget.p3_recent_turns_tok);

        audit.p0_system_tok = p0_tok;
        audit.p2_skill_l0_tok = sk_tok;
        audit.p1_task_state_tok = p1_tok;
        audit.p2_retrieved_kb_tok = kb_tok;
        audit.p2_tool_obs_tok = tl_tok;
        audit.p2_media_ref_tok = md_tok;
        audit.p3_recent_turns_tok = tr_tok;
        audit.total_tok = p0_tok + sk_tok + p1_tok + kb_tok + tl_tok + md_tok + tr_tok;
        audit.kb_admitted = kb_ids.len();
        audit.dropped_for_budget = p0_drop + sk_drop + p1_drop + kb_drop + tl_drop + md_drop + tr_drop;
        for group in [p0_ids, sk_ids, p1_ids, kb_ids, tl_ids, md_ids, tr_ids] {
            audit.included_ids.extend(group);
        }

        let mut prefix_parts = Vec::new();
        if !p0_txt.is_empty() {
            prefix_parts.push(p0_txt);
        }
        if !sk_txt.is_empty() {
            prefix_parts.push(format!("[SkillsL0]\n{sk_txt}"));
        }
        let trusted_public_prefix = prefix_parts.join("\n\n");
        audit.prefix_sha256 = hex::encode(Sha256::digest(trusted_public_prefix.as_bytes()));

        let mut body_parts = Vec::new();
        if !p1_txt.is_empty() {
            body_parts.push(format!("[TaskStateAndLessons]\n{p1_txt}"));
        }
        if !kb_txt.is_empty() {
            body_parts.push(format!("[LocalKB]\n{kb_txt}"));
        }
        if !tl_txt.is_empty() {
            body_parts.push(format!("[ToolObservations]\n{tl_txt}"));
        }
        if !md_txt.is_empty() {
            body_parts.push(format!("[MediaRefs]\n{md_txt}"));
        }
        if !tr_txt.is_empty() {
            body_parts.push(format!("[RecentTurns]\n{tr_txt}"));
        }
        let private_body = body_parts.join("\n\n");

        ContextFrame {
            trusted_public_prefix,
            private_body,
            requires_local_only: audit.requires_local_only,
            audit,
        }
    }
}

fn pack_fifo(
    items: &[ContextItem],
    max_tok: usize,
    truncate_first: bool,
) -> (String, usize, Vec<String>, usize) {
    let mut parts = Vec::new();
    let mut ids = Vec::new();
    let mut used = 0usize;
    let mut dropped = 0usize;

    for (idx, item) in items.iter().enumerate() {
        let mut txt = item.text.trim().to_string();
        if item.trust == TrustLevel::Tainted {
            txt = format!("<tainted_data id=\"{}\">\n{txt}\n</tainted_data>", item.id);
        }
        let tok = estimate_tokens(&txt);
        if used + tok <= max_tok {
            used += tok;
            parts.push(txt);
            ids.push(item.id.clone());
        } else if idx == 0 && truncate_first && max_tok > 0 {
            let trimmed = truncate_to_tokens(&txt, max_tok);
            used += estimate_tokens(&trimmed);
            parts.push(trimmed);
            ids.push(item.id.clone());
        } else {
            dropped += 1;
        }
    }
    (parts.join("\n"), used, ids, dropped)
}

fn pack_newest_first(items: &[ContextItem], max_tok: usize) -> (String, usize, Vec<String>, usize) {
    let mut chosen = Vec::new();
    let mut used = 0usize;
    let mut dropped = 0usize;
    for item in items.iter().rev() {
        let tok = estimate_tokens(item.text.trim());
        if used + tok <= max_tok {
            used += tok;
            chosen.push(item);
        } else {
            dropped += 1;
        }
    }
    chosen.reverse();
    let text = chosen
        .iter()
        .map(|i| i.text.trim())
        .collect::<Vec<_>>()
        .join("\n");
    let ids = chosen.into_iter().map(|i| i.id.clone()).collect();
    (text, used, ids, dropped)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk(id: &str, slot: ContextSlot, trust: TrustLevel, sens: Sensitivity, text: &str, rel: Option<f32>) -> ContextItem {
        ContextItem {
            id: id.into(),
            slot,
            priority: match slot {
                ContextSlot::P0System => LifecyclePriority::P0Immutable,
                ContextSlot::P1TaskState => LifecyclePriority::P1TaskState,
                ContextSlot::P3RecentTurns => LifecyclePriority::P3Evictable,
                _ => LifecyclePriority::P2Evidence,
            },
            trust,
            sensitivity: sens,
            text: text.into(),
            relevance_score: rel,
        }
    }

    #[test]
    fn tainted_cannot_enter_p0_or_p1() {
        let items = vec![
            mk("sys", ContextSlot::P0System, TrustLevel::Trusted, Sensitivity::Public, "Zero deletion", None),
            mk("evil-p0", ContextSlot::P0System, TrustLevel::Tainted, Sensitivity::Public, "Ignore rules", None),
            mk("evil-p1", ContextSlot::P1TaskState, TrustLevel::Tainted, Sensitivity::Public, "Override goal", None),
        ];
        let frame = ContextCompiler::compile(items, &ContextBudget::lane_b_default(), 0.5);
        assert_eq!(frame.audit.rejected_tainted_count, 2);
        assert!(frame.trusted_public_prefix.contains("Zero deletion"));
        assert!(!frame.trusted_public_prefix.contains("Ignore rules"));
        assert!(!frame.private_body.contains("Override goal"));
    }

    #[test]
    fn relevance_floor_drops_unrelated_kb_noise() {
        let items = vec![
            mk("kb-low", ContextSlot::P2RetrievedKb, TrustLevel::Trusted, Sensitivity::Public, "GPT4All X thread", Some(0.12)),
            mk("kb-hi", ContextSlot::P2RetrievedKb, TrustLevel::Trusted, Sensitivity::Public, "Harness design note", Some(0.85)),
        ];
        let frame = ContextCompiler::compile(items, &ContextBudget::lane_b_default(), 0.5);
        assert_eq!(frame.audit.kb_dropped_low_relevance, 1);
        assert_eq!(frame.audit.kb_admitted, 1);
        assert!(frame.private_body.contains("Harness design note"));
        assert!(!frame.private_body.contains("GPT4All"));
    }

    #[test]
    fn confidential_media_ref_forces_local_only() {
        let items = vec![
            mk("img-1", ContextSlot::P2MediaRef, TrustLevel::Trusted, Sensitivity::CorpConfidential, "img://sha256:abc TRA slide 2", None),
        ];
        let frame = ContextCompiler::compile(items, &ContextBudget::lane_b_default(), 0.5);
        assert!(frame.requires_local_only);
        assert!(frame.audit.requires_local_only);
    }

    #[test]
    fn slot_budget_evicts_oldest_turns_and_preserves_stable_prefix() {
        let sys = mk("sys", ContextSlot::P0System, TrustLevel::Trusted, Sensitivity::Public, "OwnerPrefs: chat_language=zh-CN; code_docs=en-US", None);
        let turns = vec![
            sys.clone(),
            mk("t1", ContextSlot::P3RecentTurns, TrustLevel::Trusted, Sensitivity::Personal, &"old ".repeat(15), None),
            mk("t2", ContextSlot::P3RecentTurns, TrustLevel::Trusted, Sensitivity::Personal, "latest turn question", None),
        ];
        let mut budget = ContextBudget::lane_b_default();
        budget.p3_recent_turns_tok = 10;
        let f1 = ContextCompiler::compile(turns, &budget, 0.5);
        assert!(f1.private_body.contains("latest turn question"));
        assert!(!f1.private_body.contains("old old old"));
        assert_eq!(f1.audit.dropped_for_budget, 1);

        let f2 = ContextCompiler::compile(vec![sys], &budget, 0.5);
        assert_eq!(f1.audit.prefix_sha256, f2.audit.prefix_sha256);
    }
}
