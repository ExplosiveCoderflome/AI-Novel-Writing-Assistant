//! Phase 1 local hybrid intent-aware capability router (`BM25` + `embeddinggemma-2`
//! + bilingual aliases + `SKILL++` contrastive exclusions + calibrated abstention).

use crate::capability_catalog::{
    l2_normalize, CapabilityCatalogV1, CapabilityV1, EMBED_MODEL,
};
use crate::relay_clients::OllamaClient;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::time::Instant;

pub const DEFAULT_TAU_PULL: f64 = 0.42;
pub const DEFAULT_TAU_PUSH: f64 = 0.66;
pub const DEFAULT_MARGIN_MIN: f64 = 0.05;
const MAX_ADVISORY_BYTES: usize = 180;
const EMBED_QUERY_TIMEOUT_MS: u64 = 200;

#[derive(Debug, Clone, Deserialize)]
pub struct RouteRequest {
    pub intent: String,
    #[serde(default = "default_mode")]
    pub mode: String, // "pull" | "push"
    #[serde(default = "default_fence")]
    pub domain_fence: String, // "public" | "personal" | "corp_internal"
    #[serde(default)]
    pub kinds: Vec<String>,
    #[serde(default = "default_top_k")]
    pub top_k: usize,
    #[serde(default)]
    pub use_embeddings: Option<bool>,
}

fn default_mode() -> String { "pull".into() }
fn default_fence() -> String { "personal".into() }
fn default_top_k() -> usize { 3 }

#[derive(Debug, Clone, Serialize)]
pub struct RouteCandidate {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub owner_repo: String,
    pub domain_fence: String,
    pub risk_tier: String,
    pub score: f64,
    pub lex_score: f64,
    pub dense_score: f64,
    pub alias_bonus: f64,
    pub exclusion_delta: f64,
    pub entrypoint: String,
    pub distinction: String,
    pub exclusions: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RouteResponse {
    pub mode: String,
    pub abstained: bool,
    pub reason: String,
    pub degraded_mode: String, // "none" | "lexical_only"
    pub advisory: String,
    pub latency_ms: u64,
    pub tau: f64,
    pub candidates: Vec<RouteCandidate>,
}

#[derive(Clone)]
struct ExclusionRule {
    clause_tokens: HashSet<String>,
    target_id: Option<String>,
}

#[derive(Clone)]
struct IndexedDoc {
    cap: CapabilityV1,
    tf: HashMap<String, usize>,
    doc_len: usize,
    exclusions: Vec<ExclusionRule>,
    aliases_lc: Vec<String>,
    embedding: Option<Vec<f32>>,
}

pub struct CapabilityRouterEngine {
    pub catalog: CapabilityCatalogV1,
    docs: Vec<IndexedDoc>,
    id_to_idx: HashMap<String, usize>,
    idf: HashMap<String, f64>,
    avg_dl: f64,
    pub embeddings_count: usize,
}

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x4E00..=0x9FFF | 0x3400..=0x4DBF)
}

fn is_stopword(w: &str) -> bool {
    matches!(
        w,
        "the" | "and" | "for" | "with" | "this" | "that" | "from" | "into" | "your"
            | "about" | "what" | "when" | "where" | "which" | "how" | "can" | "could"
            | "would" | "should" | "will" | "are" | "was" | "were" | "have" | "has"
            | "had" | "not" | "but" | "use" | "our" | "you" | "all" | "any" | "one"
            | "out" | "get" | "make" | "does" | "cover" | "need" | "needs" | "also"
    )
}

fn stem_ascii(w: &str) -> String {
    if w.len() >= 4 && w.ends_with('s') && !w.ends_with("ss") {
        w[..w.len() - 1].to_string()
    } else {
        w.to_string()
    }
}

pub fn tokenize(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut ascii_buf = String::new();
    let mut cjk_buf: Vec<char> = Vec::new();
    let flush_ascii = |buf: &mut String, dest: &mut Vec<String>| {
        if !buf.is_empty() {
            let w = buf.to_ascii_lowercase();
            buf.clear();
            if w.len() >= 2 && !is_stopword(&w) {
                dest.push(stem_ascii(&w));
            }
        }
    };
    let flush_cjk = |buf: &mut Vec<char>, dest: &mut Vec<String>| {
        if buf.len() == 1 {
            dest.push(buf[0].to_string());
        } else if buf.len() >= 2 {
            for win in buf.windows(2) {
                dest.push(win.iter().collect());
            }
        }
        buf.clear();
    };
    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() {
            flush_cjk(&mut cjk_buf, &mut out);
            ascii_buf.push(ch);
        } else if is_cjk(ch) {
            flush_ascii(&mut ascii_buf, &mut out);
            cjk_buf.push(ch);
        } else {
            flush_ascii(&mut ascii_buf, &mut out);
            flush_cjk(&mut cjk_buf, &mut out);
        }
    }
    flush_ascii(&mut ascii_buf, &mut out);
    flush_cjk(&mut cjk_buf, &mut out);
    out
}

fn is_trivial_prompt(intent: &str) -> bool {
    let trimmed = intent.trim();
    if trimmed.is_empty() {
        return true;
    }
    let stripped = trimmed
        .trim_matches(|c: char| c.is_ascii_punctuation() || matches!(c, '。' | '！' | '？' | '，' | '、' | ' '))
        .to_ascii_lowercase();
    const TRIVIAL: &[&str] = &[
        "hi", "hello", "hey", "yo", "thanks", "thank you", "thx", "ok", "okay",
        "yes", "no", "nope", "yep", "sure", "continue", "go ahead", "proceed",
        "good", "great", "nice", "cool", "done", "got it", "ping", "test",
        "你好", "嗨", "好的", "好", "好吧", "谢谢", "感谢", "收到", "继续", "继续吧",
        "可以", "行", "嗯", "在吗", "没问题", "知道了", "明白", "是的", "不是",
    ];
    if TRIVIAL.contains(&stripped.as_str()) {
        return true;
    }
    let char_count = stripped.chars().count();
    let has_cjk = stripped.chars().any(is_cjk);
    if has_cjk {
        char_count < 3
    } else {
        char_count < 4
    }
}

fn fence_allows(session_fence: &str, cap_fence: &str) -> bool {
    match session_fence.trim().to_ascii_lowercase().as_str() {
        "public" => cap_fence == "public",
        "corp_internal" => cap_fence == "public" || cap_fence == "corp_internal",
        _ => cap_fence == "public" || cap_fence == "personal",
    }
}

fn positive_distinction(s: &str) -> &str {
    s.split("When NOT to use:")
        .next()
        .unwrap_or(s)
        .split("Does not cover:")
        .next()
        .unwrap_or(s)
        .trim()
}

fn parse_exclusion_rules(exclusions: &str, distinction: &str) -> Vec<ExclusionRule> {
    let mut clauses = Vec::new();
    for src in [exclusions, distinction] {
        for marker in ["Does not cover:", "When NOT to use:"] {
            if let Some(pos) = src.find(marker) {
                let tail = &src[pos + marker.len()..];
                for part in tail.split(';') {
                    let p = part.trim();
                    if !p.is_empty() {
                        clauses.push(p.to_string());
                    }
                }
            }
        }
    }
    let mut rules = Vec::new();
    for clause in clauses {
        let mut target_id: Option<String> = None;
        let lc = clause.to_ascii_lowercase();
        if let Some(idx) = lc.find("use `") {
            let rest = &clause[idx + 5..];
            if let Some(end) = rest.find('`') {
                target_id = Some(rest[..end].trim().to_string());
            }
        } else if let Some(idx) = lc.find("use ") {
            let rest = &clause[idx + 4..];
            let tok: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.')).collect();
            if tok.len() >= 3 {
                target_id = Some(tok);
            }
        }
        let body = if let Some(pos) = lc.find("(use ") { &clause[..pos] } else if let Some(pos) = lc.find("use ") { &clause[..pos] } else { &clause };
        let toks: HashSet<String> = tokenize(body).into_iter().collect();
        if toks.len() >= 2 {
            rules.push(ExclusionRule { clause_tokens: toks, target_id });
        }
    }
    rules
}

fn alias_matches(query_lc: &str, alias_lc: &str) -> bool {
    if alias_lc.is_empty() {
        return false;
    }
    let is_ascii_short = alias_lc.is_ascii() && alias_lc.len() <= 4 && !alias_lc.contains(' ');
    if !is_ascii_short {
        return query_lc.contains(alias_lc);
    }
    let mut off = 0;
    while let Some(rel) = query_lc[off..].find(alias_lc) {
        let start = off + rel;
        let end = start + alias_lc.len();
        let left_ok = query_lc[..start].chars().last().map(|c| !c.is_ascii_alphanumeric()).unwrap_or(true);
        let right_ok = query_lc[end..].chars().next().map(|c| !c.is_ascii_alphanumeric()).unwrap_or(true);
        if left_ok && right_ok {
            return true;
        }
        off = end;
    }
    false
}

fn dot_product(a: &[f32], b: &[f32]) -> f64 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    a.iter().zip(b.iter()).map(|(x, y)| (*x as f64) * (*y as f64)).sum()
}

impl CapabilityRouterEngine {
    pub fn new(catalog: CapabilityCatalogV1, embeddings: HashMap<String, Vec<f32>>) -> Self {
        let mut docs = Vec::with_capacity(catalog.capabilities.len());
        let mut id_to_idx = HashMap::with_capacity(catalog.capabilities.len());
        let mut df: HashMap<String, usize> = HashMap::new();
        let mut total_len = 0usize;
        let mut emb_cnt = 0usize;

        for (i, cap) in catalog.capabilities.iter().enumerate() {
            let text = format!(
                "{} {} {} {} {} {} {}",
                cap.id.replace(['-', '_', ':', '.'], " "),
                cap.title,
                cap.description,
                cap.bilingual_aliases.join(" "),
                cap.roles.join(" "),
                positive_distinction(&cap.skillpp.distinction),
                cap.skillpp.synthetic_queries.join(" ")
            );
            let toks = tokenize(&text);
            let doc_len = toks.len().max(1);
            total_len += doc_len;
            let mut tf: HashMap<String, usize> = HashMap::new();
            for t in toks {
                *tf.entry(t).or_insert(0) += 1;
            }
            for k in tf.keys() {
                *df.entry(k.clone()).or_insert(0) += 1;
            }
            let emb = embeddings.get(&cap.id).cloned();
            if emb.is_some() { emb_cnt += 1; }
            id_to_idx.insert(cap.id.clone(), i);
            docs.push(IndexedDoc {
                exclusions: parse_exclusion_rules(&cap.skillpp.exclusions, &cap.skillpp.distinction),
                aliases_lc: cap.bilingual_aliases.iter().map(|a| a.to_ascii_lowercase()).collect(),
                cap: cap.clone(),
                tf,
                doc_len,
                embedding: emb,
            });
        }
        let n = docs.len().max(1) as f64;
        let avg_dl = (total_len as f64) / n;
        let mut idf = HashMap::with_capacity(df.len());
        for (term, doc_freq) in df {
            let val = ((n - doc_freq as f64 + 0.5) / (doc_freq as f64 + 0.5) + 1.0).ln();
            idf.insert(term, val.max(0.0));
        }
        Self { catalog, docs, id_to_idx, idf, avg_dl: avg_dl.max(1.0), embeddings_count: emb_cnt }
    }

    pub fn route_intent(&self, req: &RouteRequest, ollama_url: &str) -> RouteResponse {
        let t0 = Instant::now();
        let mode = if req.mode.eq_ignore_ascii_case("push") { "push" } else { "pull" };
        let tau = if mode == "push" { DEFAULT_TAU_PUSH } else { DEFAULT_TAU_PULL };
        let top_k = req.top_k.clamp(1, 8);
        let intent = req.intent.trim();

        if is_trivial_prompt(intent) {
            return RouteResponse {
                mode: mode.into(),
                abstained: true,
                reason: "trivial_or_chitchat".into(),
                degraded_mode: "none".into(),
                advisory: String::new(),
                latency_ms: t0.elapsed().as_millis() as u64,
                tau,
                candidates: Vec::new(),
            };
        }

        let want_embed = req.use_embeddings.unwrap_or(true) && self.embeddings_count > 0 && !ollama_url.trim().is_empty();
        let query_vec: Option<Vec<f32>> = if want_embed {
            OllamaClient::new(ollama_url)
                .embed_batch(EMBED_MODEL, &[intent.to_string()], EMBED_QUERY_TIMEOUT_MS)
                .ok()
                .and_then(|mut v| v.pop())
                .map(|v| l2_normalize(&v))
                .filter(|v| !v.is_empty())
        } else {
            None
        };
        let use_dense = query_vec.is_some();
        let degraded = if want_embed && !use_dense { "lexical_only" } else { "none" };

        let q_tokens = tokenize(intent);
        let q_set: HashSet<String> = q_tokens.iter().cloned().collect();
        let q_lc = intent.to_ascii_lowercase();
        let kinds_filter: HashSet<String> = req.kinds.iter().map(|k| k.to_ascii_lowercase()).collect();

        let mut base_scores = vec![0.0f64; self.docs.len()];
        let mut lex_scores = vec![0.0f64; self.docs.len()];
        let mut dense_scores = vec![0.0f64; self.docs.len()];
        let mut alias_bonuses = vec![0.0f64; self.docs.len()];
        let mut excl_deltas = vec![0.0f64; self.docs.len()];
        let mut eligible = vec![false; self.docs.len()];

        for (i, doc) in self.docs.iter().enumerate() {
            if !fence_allows(&req.domain_fence, &doc.cap.domain_fence) { continue; }
            if !kinds_filter.is_empty() && !kinds_filter.contains(&doc.cap.kind.to_ascii_lowercase()) { continue; }
            eligible[i] = true;

            let mut bm25 = 0.0f64;
            let mut idf_total = 0.0f64;
            let mut idf_matched = 0.0f64;
            for qt in &q_set {
                let idf = self.idf.get(qt).copied().unwrap_or(0.0);
                if idf <= 0.0 { continue; }
                idf_total += idf;
                if let Some(&tf) = doc.tf.get(qt) {
                    idf_matched += idf;
                    let tf_f = tf as f64;
                    let denom = tf_f + 1.2 * (1.0 - 0.75 + 0.75 * (doc.doc_len as f64 / self.avg_dl));
                    bm25 += idf * (tf_f * 2.2) / denom;
                }
            }
            let idf_recall = if idf_total > 0.0 { idf_matched / idf_total } else { 0.0 };
            let bm25_sat = bm25 / (bm25 + 3.0);
            let lex_norm = (0.75 * idf_recall + 0.25 * bm25_sat).clamp(0.0, 1.0);
            lex_scores[i] = lex_norm;

            let alias_hits = doc.aliases_lc.iter().filter(|a| alias_matches(&q_lc, a)).count();
            let id_hit = if alias_matches(&q_lc, &doc.cap.id.to_ascii_lowercase()) { 1 } else { 0 };
            let alias_norm = (((alias_hits + id_hit) as f64) * 0.45).min(1.0);
            alias_bonuses[i] = alias_norm;

            let dense_norm = match (&query_vec, &doc.embedding) {
                (Some(qv), Some(dv)) => {
                    let cos = dot_product(qv, dv);
                    ((cos - 0.30) / 0.50).clamp(0.0, 1.0)
                }
                _ => 0.0,
            };
            dense_scores[i] = dense_norm;

            base_scores[i] = if use_dense {
                0.48 * dense_norm + 0.38 * lex_norm + 0.14 * alias_norm
            } else {
                0.78 * lex_norm + 0.22 * alias_norm
            };
        }

        // SKILL++ contrastive exclusion penalty + bounded redirect transfer.
        let mut redirect_boosts: Vec<(usize, f64)> = Vec::new();
        for (i, doc) in self.docs.iter().enumerate() {
            if !eligible[i] || base_scores[i] < 0.15 { continue; }
            for rule in &doc.exclusions {
                let hits = rule.clause_tokens.iter().filter(|t| q_set.contains(*t)).count();
                let ratio = (hits as f64) / (rule.clause_tokens.len().max(1) as f64);
                if hits >= 2 && ratio >= 0.50 {
                    excl_deltas[i] -= 0.16;
                    if let Some(ref tid) = rule.target_id {
                        if let Some(&tidx) = self.id_to_idx.get(tid) {
                            if tidx != i && eligible[tidx] && base_scores[tidx] >= 0.12 {
                                redirect_boosts.push((tidx, 0.10));
                            }
                        }
                    }
                    break;
                }
            }
        }
        for (tidx, boost) in redirect_boosts {
            excl_deltas[tidx] = (excl_deltas[tidx] + boost).min(0.10);
        }

        let mut ranked: Vec<(usize, f64)> = (0..self.docs.len())
            .filter(|&i| eligible[i])
            .map(|i| (i, (base_scores[i] + excl_deltas[i]).clamp(0.0, 1.0)))
            .collect();
        ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

        let build_cand = |idx: usize, score: f64| -> RouteCandidate {
            let cap = &self.docs[idx].cap;
            RouteCandidate {
                id: cap.id.clone(),
                kind: cap.kind.clone(),
                title: cap.title.clone(),
                owner_repo: cap.owner_repo.clone(),
                domain_fence: cap.domain_fence.clone(),
                risk_tier: cap.risk_tier.clone(),
                score: (score * 1000.0).round() / 1000.0,
                lex_score: (lex_scores[idx] * 1000.0).round() / 1000.0,
                dense_score: (dense_scores[idx] * 1000.0).round() / 1000.0,
                alias_bonus: (alias_bonuses[idx] * 1000.0).round() / 1000.0,
                exclusion_delta: (excl_deltas[idx] * 1000.0).round() / 1000.0,
                entrypoint: cap.entrypoint.clone(),
                distinction: cap.skillpp.distinction.clone(),
                exclusions: cap.skillpp.exclusions.clone(),
            }
        };

        if mode == "push" {
            let top = ranked.first().copied();
            let second = ranked.get(1).copied();
            let (abstained, reason, advisory, cands) = match top {
                Some((i1, s1)) if s1 >= tau => {
                    let margin_ok = match second {
                        Some((i2, s2)) => (s1 - s2) >= DEFAULT_MARGIN_MIN || self.docs[i1].cap.kind != self.docs[i2].cap.kind,
                        None => true,
                    };
                    if margin_ok {
                        let c = build_cand(i1, s1);
                        let mut adv = format!(
                            "Suggested capability: {} ({}, score={:.2}) - call cap_discover or read SKILL.md if relevant.",
                            c.id, c.kind, c.score
                        );
                        if adv.len() > MAX_ADVISORY_BYTES {
                            adv.truncate(MAX_ADVISORY_BYTES);
                        }
                        (false, "matched_push_threshold".into(), adv, vec![c])
                    } else {
                        (true, "insufficient_margin".into(), String::new(), Vec::new())
                    }
                }
                _ => (true, "below_push_threshold".into(), String::new(), Vec::new()),
            };
            return RouteResponse {
                mode: mode.into(), abstained, reason, degraded_mode: degraded.into(),
                advisory, latency_ms: t0.elapsed().as_millis() as u64, tau, candidates: cands,
            };
        }

        let selected: Vec<RouteCandidate> = ranked
            .into_iter()
            .filter(|(_, s)| *s >= tau)
            .take(top_k)
            .map(|(i, s)| build_cand(i, s))
            .collect();
        let abstained = selected.is_empty();
        let reason = if abstained { "below_pull_threshold" } else { "matched_pull_threshold" };
        RouteResponse {
            mode: mode.into(),
            abstained,
            reason: reason.into(),
            degraded_mode: degraded.into(),
            advisory: String::new(),
            latency_ms: t0.elapsed().as_millis() as u64,
            tau,
            candidates: selected,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capability_catalog::{CapabilityCatalogV1, SkillPpMeta};
    use std::collections::BTreeMap;

    fn sample_engine() -> CapabilityRouterEngine {
        let caps = vec![
            CapabilityV1 {
                id: "grill-me".into(), kind: "doc_skill".into(), version: "1.0".into(), status: "active".into(),
                title: "grill-me".into(), owner_repo: "SkillMarts".into(), domain_fence: "public".into(), risk_tier: "R0_READ".into(),
                description: "A relentless interview to sharpen a plan or design.".into(),
                roles: vec!["common".into()], bilingual_aliases: vec![],
                skillpp: SkillPpMeta {
                    distinction: "Quick interview without document output. When NOT to use: sessions that need ADRs or glossary written; use grill-with-docs.".into(),
                    exclusions: "Does not cover: sessions needing ADRs or glossary written (use `grill-with-docs`).".into(),
                    ..Default::default()
                },
                entrypoint: "skill://grill-me".into(), sha256: String::new(),
            },
            CapabilityV1 {
                id: "grill-with-docs".into(), kind: "doc_skill".into(), version: "1.0".into(), status: "active".into(),
                title: "grill-with-docs".into(), owner_repo: "SkillMarts".into(), domain_fence: "public".into(), risk_tier: "R0_READ".into(),
                description: "Relentless interview that writes ADRs and a glossary into repository docs.".into(),
                roles: vec!["common".into()], bilingual_aliases: vec![],
                skillpp: SkillPpMeta::default(), entrypoint: "skill://grill-with-docs".into(), sha256: String::new(),
            },
            CapabilityV1 {
                id: "expert:sre_google".into(), kind: "expert_service".into(), version: "4.0".into(), status: "active".into(),
                title: "Google SRE Expert".into(), owner_repo: "xagent".into(), domain_fence: "personal".into(), risk_tier: "R0_READ".into(),
                description: "Book-grounded SRE postmortems and SLO error budgets.".into(),
                roles: vec!["engineer".into()], bilingual_aliases: vec!["故障复盘".into(), "错误预算".into(), "slo burn".into()],
                skillpp: SkillPpMeta::default(), entrypoint: "gateway://xagent/sre_google".into(), sha256: String::new(),
            },
            CapabilityV1 {
                id: "corp-secret-tool".into(), kind: "mcp_tool".into(), version: "1.0".into(), status: "active".into(),
                title: "Corp Internal Tool".into(), owner_repo: "SkillMarts".into(), domain_fence: "corp_internal".into(), risk_tier: "R0_READ".into(),
                description: "Enterprise IBM internal deployment audit helper.".into(),
                roles: vec![], bilingual_aliases: vec![], skillpp: SkillPpMeta::default(),
                entrypoint: "gateway://corp".into(), sha256: String::new(),
            },
        ];
        let cat = CapabilityCatalogV1 { schema_version: "capability.v1".into(), generated_at_utc: String::new(), total_count: caps.len(), by_kind: BTreeMap::new(), capabilities: caps };
        CapabilityRouterEngine::new(cat, HashMap::new())
    }

    #[test]
    fn abstains_on_chitchat_and_enforces_domain_fence() {
        let eng = sample_engine();
        for q in ["hi", "thanks!", "继续", "好的"] {
            let r = eng.route_intent(&RouteRequest { intent: q.into(), mode: "push".into(), domain_fence: "personal".into(), kinds: vec![], top_k: 3, use_embeddings: Some(false) }, "");
            assert!(r.abstained, "expected abstain for {q}");
            assert!(r.advisory.is_empty());
        }
        let pub_r = eng.route_intent(&RouteRequest { intent: "enterprise IBM internal deployment audit".into(), mode: "pull".into(), domain_fence: "public".into(), kinds: vec![], top_k: 3, use_embeddings: Some(false) }, "");
        assert!(!pub_r.candidates.iter().any(|c| c.id == "corp-secret-tool"));
        let corp_r = eng.route_intent(&RouteRequest { intent: "enterprise IBM internal deployment audit".into(), mode: "pull".into(), domain_fence: "corp_internal".into(), kinds: vec![], top_k: 3, use_embeddings: Some(false) }, "");
        assert_eq!(corp_r.candidates[0].id, "corp-secret-tool");
    }

    #[test]
    fn supports_bilingual_cjk_and_skillpp_exclusion_redirect() {
        let eng = sample_engine();
        let zh = eng.route_intent(&RouteRequest { intent: "帮我做故障复盘和错误预算分析".into(), mode: "pull".into(), domain_fence: "personal".into(), kinds: vec![], top_k: 3, use_embeddings: Some(false) }, "");
        assert!(!zh.abstained);
        assert_eq!(zh.candidates[0].id, "expert:sre_google");

        let ex = eng.route_intent(&RouteRequest { intent: "interview my plan with ADRs and glossary written".into(), mode: "pull".into(), domain_fence: "personal".into(), kinds: vec![], top_k: 3, use_embeddings: Some(false) }, "");
        assert!(!ex.abstained);
        assert_eq!(ex.candidates[0].id, "grill-with-docs");
    }
}
