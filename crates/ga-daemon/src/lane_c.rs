//! Lane C heavy local harness compensating for small local context windows & instability:
//! - `<= 500`-token `AnchorCard`
//! - Thinking token cap & repeating n-gram loop cutoff (Upgrade 3B)
//! - Deterministic JSON fence/trailing-comma repair
//! - Map-Reduce chunker
//! - Meta AI `RTV` recursive tournament voting (Upgrade 3D)
//! - DLP-gated offline `Strong-to-Weak` distillation candidate logger (Upgrade 3D)

use ga_core::privacy::{egress_dlp_check, VaultMap};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

#[allow(dead_code)]
pub const MAX_ANCHOR_TOKENS: usize = 500;

/// Compact state anchor card (`<= 500` est. tokens) injected at each local model turn.
#[allow(dead_code)]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AnchorCard {
    pub goal: String,
    pub constraints: Vec<String>,
    pub active_facts: Vec<String>,
}

#[allow(dead_code)]
impl AnchorCard {
    /// Estimate token count conservatively (~4 chars/token for ASCII, ~1.5 chars/token for CJK).
    pub fn estimate_tokens(text: &str) -> usize {
        let mut units = 0usize;
        for ch in text.chars() {
            units += if ch.is_ascii() { 1 } else { 3 };
        }
        units.div_ceil(4)
    }

    /// Enforce `<= 500`-token budget deterministically by trimming lowest-priority facts first.
    pub fn enforce_500_token_budget(&mut self) -> usize {
        while Self::estimate_tokens(&self.render()) > MAX_ANCHOR_TOKENS
            && !self.active_facts.is_empty()
        {
            self.active_facts.pop();
        }
        while Self::estimate_tokens(&self.render()) > MAX_ANCHOR_TOKENS
            && !self.constraints.is_empty()
        {
            self.constraints.pop();
        }
        let est = Self::estimate_tokens(&self.render());
        if est > MAX_ANCHOR_TOKENS {
            let max_chars = MAX_ANCHOR_TOKENS * 2;
            self.goal = self.goal.chars().take(max_chars).collect();
        }
        Self::estimate_tokens(&self.render())
    }

    pub fn render(&self) -> String {
        let mut out = format!("GOAL: {}\n", self.goal);
        if !self.constraints.is_empty() {
            out.push_str("CONSTRAINTS:\n");
            for c in &self.constraints {
                out.push_str(&format!("- {c}\n"));
            }
        }
        if !self.active_facts.is_empty() {
            out.push_str("FACTS:\n");
            for f in &self.active_facts {
                out.push_str(&format!("- {f}\n"));
            }
        }
        out
    }
}

/// Sliding-window n-gram loop detector catching degenerate local reasoning loops (Upgrade 3B).
#[allow(dead_code)]
pub fn detect_ngram_loop(text: &str, n: usize, max_repeats: usize) -> Option<String> {
    if n == 0 || max_repeats < 2 {
        return None;
    }
    let words: Vec<&str> = text.split_whitespace().collect();
    if words.len() < n * max_repeats {
        return None;
    }
    let mut counts: HashMap<String, usize> = HashMap::new();
    for window in words.windows(n) {
        let gram = window.join(" ");
        let c = counts.entry(gram.clone()).or_insert(0);
        *c += 1;
        if *c >= max_repeats {
            return Some(gram);
        }
    }
    None
}

#[allow(dead_code)]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CutoffResult {
    pub text: String,
    pub thinking_capped: bool,
    pub loop_detected: Option<String>,
}

/// Apply hard thinking-token ceiling and repeating n-gram cutoff (Upgrade 3B).
#[allow(dead_code)]
pub fn apply_thinking_and_loop_cutoff(raw: &str, max_thinking_tokens: usize) -> CutoffResult {
    let mut thinking_capped = false;
    let mut out = raw.to_string();
    if let (Some(s), Some(e)) = (raw.find("<think>"), raw.find("</think>")) {
        if e > s + 7 {
            let think_body = &raw[s + 7..e];
            if AnchorCard::estimate_tokens(think_body) > max_thinking_tokens {
                thinking_capped = true;
                let kept: String = think_body
                    .chars()
                    .take(max_thinking_tokens.saturating_mul(3))
                    .collect();
                out = format!("{}\n<think>{kept} [TRUNCATED]</think>{}", &raw[..s], &raw[e + 8..]);
            }
        }
    }
    let loop_detected = detect_ngram_loop(&out, 6, 3);
    if let Some(ref gram) = loop_detected {
        if let Some(pos) = out.find(gram.as_str()) {
            let cut = pos + gram.len();
            out = format!("{} [LOOP_CUTOFF]", &out[..cut]);
        }
    }
    CutoffResult {
        text: out,
        thinking_capped,
        loop_detected,
    }
}

/// Deterministic JSON repair: strips markdown fences, extracts balanced braces, drops trailing commas.
#[allow(dead_code)]
pub fn repair_json_response(raw: &str) -> Result<Value, String> {
    let stripped = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    if let Ok(v) = serde_json::from_str::<Value>(stripped) {
        return Ok(v);
    }
    let extracted = extract_balanced_json(stripped)
        .ok_or_else(|| "no balanced JSON object or array found".to_string())?;
    let fixed = remove_trailing_commas(extracted);
    serde_json::from_str::<Value>(&fixed).map_err(|e| format!("JSON repair failed: {e}"))
}

#[allow(dead_code)]
fn extract_balanced_json(s: &str) -> Option<&str> {
    let start = s.find(|c| c == '{' || c == '[')?;
    let open = s.as_bytes()[start];
    let close = if open == b'{' { b'}' } else { b']' };
    let mut depth = 0usize;
    let mut in_str = false;
    let mut esc = false;
    for (rel, &b) in s.as_bytes()[start..].iter().enumerate() {
        if in_str {
            if esc {
                esc = false;
            } else if b == b'\\' {
                esc = true;
            } else if b == b'"' {
                in_str = false;
            }
            continue;
        }
        match b {
            b'"' => in_str = true,
            x if x == open => depth += 1,
            x if x == close => {
                depth -= 1;
                if depth == 0 {
                    return Some(&s[start..=start + rel]);
                }
            }
            _ => {}
        }
    }
    None
}

#[allow(dead_code)]
fn remove_trailing_commas(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b',' {
            let mut j = i + 1;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < bytes.len() && matches!(bytes[j], b'}' | b']') {
                i += 1;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

/// Deterministic chunker for Map-Reduce passes over small local context windows.
#[allow(dead_code)]
pub fn map_reduce_chunks(text: &str, max_chunk_chars: usize) -> Vec<String> {
    let cap = max_chunk_chars.max(1);
    let mut chunks = Vec::new();
    let mut buf = String::new();
    for para in text.split("\n\n") {
        if !buf.is_empty() && buf.len() + para.len() + 2 > cap {
            chunks.push(std::mem::take(&mut buf));
        }
        if para.len() > cap {
            for ch_slice in para.chars().collect::<Vec<_>>().chunks(cap) {
                chunks.push(ch_slice.iter().collect());
            }
        } else {
            if !buf.is_empty() {
                buf.push_str("\n\n");
            }
            buf.push_str(para);
        }
    }
    if !buf.is_empty() {
        chunks.push(buf);
    }
    chunks
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RtvVerdict {
    pub winner_index: usize,
    pub winner_text: String,
    pub rounds: usize,
    pub consensus_score: f64,
}

/// Meta AI Recursive Tournament Voting (RTV) for structured summary selection (Upgrade 3D).
#[allow(dead_code)]
pub fn rtv_tournament_vote(candidates: &[String]) -> Option<RtvVerdict> {
    if candidates.is_empty() {
        return None;
    }
    let token_sets: Vec<BTreeSet<String>> = candidates
        .iter()
        .map(|c| {
            c.split_whitespace()
                .map(|w| w.trim_matches(|ch: char| !ch.is_alphanumeric()).to_ascii_lowercase())
                .filter(|w| w.len() >= 3)
                .collect()
        })
        .collect();

    let mut bracket: Vec<usize> = (0..candidates.len()).collect();
    let mut rounds = 0usize;
    let score_idx = |i: usize| -> f64 {
        let mut peer_overlap = 0.0f64;
        let peers = candidates.len().saturating_sub(1).max(1) as f64;
        for (j, other) in token_sets.iter().enumerate() {
            if i == j {
                continue;
            }
            let inter = token_sets[i].intersection(other).count() as f64;
            let union = token_sets[i].union(other).count().max(1) as f64;
            peer_overlap += inter / union;
        }
        let loop_penalty = if detect_ngram_loop(&candidates[i], 6, 3).is_some() {
            0.5
        } else {
            0.0
        };
        let completeness = (token_sets[i].len().min(30) as f64) / 30.0 * 0.25;
        (peer_overlap / peers) + completeness - loop_penalty
    };

    while bracket.len() > 1 {
        rounds += 1;
        let mut next = Vec::new();
        for pair in bracket.chunks(2) {
            if pair.len() == 1 {
                next.push(pair[0]);
            } else if score_idx(pair[0]) >= score_idx(pair[1]) {
                next.push(pair[0]);
            } else {
                next.push(pair[1]);
            }
        }
        bracket = next;
    }

    let winner = bracket[0];
    Some(RtvVerdict {
        winner_index: winner,
        winner_text: candidates[winner].clone(),
        rounds,
        consensus_score: (score_idx(winner) * 1000.0).round() / 1000.0,
    })
}

/// Append a verified `(redacted_prompt, output)` sample for offline `Strong-to-Weak`
/// distillation (Upgrade 3D). Strictly fails closed via `egress_dlp_check`.
#[allow(dead_code)]
pub fn save_strong_to_weak_sample(
    data_dir: &Path,
    redacted_prompt: &str,
    verified_output: &str,
    vault: &VaultMap,
    corp_terms: &[String],
) -> Result<(), String> {
    egress_dlp_check(redacted_prompt, vault, corp_terms)
        .map_err(|v| format!("distill prompt blocked by DLP: {} violation(s)", v.len()))?;
    egress_dlp_check(verified_output, vault, corp_terms)
        .map_err(|v| format!("distill output blocked by DLP: {} violation(s)", v.len()))?;
    fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let p = data_dir.join("distill_candidates.jsonl");
    let mut f = OpenOptions::new()
        .create(true)
        .append(true)
        .open(p)
        .map_err(|e| e.to_string())?;
    let line = serde_json::json!({
        "prompt": redacted_prompt,
        "output": verified_output,
    })
    .to_string();
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anchor_card_enforces_500_token_budget() {
        let mut card = AnchorCard {
            goal: "Build deterministic kernel".into(),
            constraints: vec!["No delete".into()],
            active_facts: (0..80).map(|i| format!("fact item number {i} with details about state")).collect(),
        };
        let tokens = card.enforce_500_token_budget();
        assert!(tokens <= MAX_ANCHOR_TOKENS, "tokens={tokens}");
    }

    #[test]
    fn loop_cutoff_and_json_repair_work() {
        let repeated = "alpha beta gamma delta epsilon zeta ".repeat(4);
        let cut = apply_thinking_and_loop_cutoff(&repeated, 100);
        assert!(cut.loop_detected.is_some());
        assert!(cut.text.contains("[LOOP_CUTOFF]"));

        let broken = "Here is output:\n```json\n{\"status\": \"ok\", \"count\": 3,}\n```";
        let repaired = repair_json_response(broken).unwrap();
        assert_eq!(repaired["status"], "ok");
        assert_eq!(repaired["count"], 3);
    }

    #[test]
    fn rtv_tournament_prefers_consensus_non_looping_candidate() {
        let cands = vec![
            "Use Rust SQLite WAL with SHA-256 hash chain and read-only eval.".into(),
            "Use Rust SQLite WAL with SHA-256 hash chain and immutable eval lock.".into(),
            "repeat word loop one two three ".repeat(5),
        ];
        let verdict = rtv_tournament_vote(&cands).unwrap();
        assert!(verdict.winner_index == 0 || verdict.winner_index == 1);
        assert!(verdict.rounds >= 2);
    }
}
