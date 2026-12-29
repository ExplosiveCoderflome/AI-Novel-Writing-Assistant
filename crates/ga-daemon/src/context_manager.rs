//! Runtime Context Manager for GeneralAgent v1.3.
//!
//! Assembles typed, budget-bounded, trust/privacy-scoped `ContextFrame`s:
//! - `P0System`: Constitutional walls + allowlisted `OwnerPrefs` (exempt from Presidio NER)
//! - `P2SkillL0Index`: Compact `<= 3 KB` metadata index of local `skills/`
//! - `P1TaskState`: Active `TaskStateCard` from `control.sqlite` + lexically matched `LessonCard`s
//! - `P2RetrievedKb`: Relevance-gated local KB snippets (zero unrelated pollution)
//! - `P3RecentTurns`: Thread-scoped multi-turn history from `memory.sqlite`

use crate::privacy_relay::{cosine_sim, OllamaClient};
use ga_core::context::{
    ContextBudget, ContextCompiler, ContextFrame, ContextItem, ContextSlot, LifecyclePriority,
    TrustLevel,
};
use ga_core::durable::DurableStore;
use ga_core::memory::{LocalKbIndex, MemoryStore};
use ga_core::privacy::Sensitivity;
use std::fs;
use std::path::Path;

pub const DEFAULT_MIN_KB_RELEVANCE: f32 = 0.50;
pub const SKILL_L0_MAX_BYTES: usize = 3072;

const STOPWORDS: &[&str] = &[
    "the", "and", "for", "with", "that", "this", "from", "into", "about", "what", "how", "why",
    "can", "will", "you", "your", "are", "was", "were", "have", "has", "had", "not", "but",
    "analyze", "analyse", "review", "check", "help", "please", "file", "files", "read", "show",
    "tell", "make", "need", "want", "using", "local", "pure",
];

fn extract_substantive_terms(query: &str) -> Vec<String> {
    let mut terms = Vec::new();
    for raw in query.split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-') {
        let t = raw.trim().to_ascii_lowercase();
        if t.chars().count() < 3 {
            continue;
        }
        // Skip noisy pure-extension or synthetic test words? Keep domain terms, drop stopwords.
        if STOPWORDS.contains(&t.as_str()) {
            continue;
        }
        if !terms.contains(&t) {
            terms.push(t);
        }
    }
    terms
}

/// Compute honest lexical match ratio in `[0.0, 1.0]` between substantive query terms and a doc.
pub fn compute_lexical_relevance(query: &str, title: &str, snippet: &str) -> f32 {
    let terms = extract_substantive_terms(query);
    if terms.is_empty() {
        return 0.0;
    }
    let haystack = format!("{} {}", title, snippet).to_ascii_lowercase();
    let matched = terms.iter().filter(|t| haystack.contains(t.as_str())).count();
    matched as f32 / terms.len() as f32
}

/// Build a `<= 3 KB` L0 metadata catalog from `skills/*/SKILL.md` (or `README.md` fallback).
pub fn load_skill_l0_index(repo_root: &Path) -> String {
    let skills_dir = repo_root.join("skills");
    let Ok(entries) = fs::read_dir(&skills_dir) else {
        return String::new();
    };
    let mut dirs: Vec<_> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .collect();
    dirs.sort_by_key(|e| e.file_name());

    let mut lines = Vec::new();
    let mut used_bytes = 0usize;
    for entry in dirs {
        let name = entry.file_name().to_string_lossy().to_string();
        let skill_md = entry.path().join("SKILL.md");
        let readme_md = entry.path().join("README.md");
        let doc_path = if skill_md.is_file() {
            skill_md
        } else if readme_md.is_file() {
            readme_md
        } else {
            continue;
        };
        let summary = fs::read_to_string(&doc_path)
            .ok()
            .and_then(|s| {
                s.lines()
                    .map(str::trim)
                    .find(|l| !l.is_empty() && !l.starts_with("---") && !l.starts_with("name:"))
                    .map(|l| l.trim_start_matches('#').trim().chars().take(90).collect::<String>())
            })
            .unwrap_or_else(|| "local skill".into());
        let line = format!("- {name}: {summary}");
        if used_bytes + line.len() + 1 > SKILL_L0_MAX_BYTES {
            break;
        }
        used_bytes += line.len() + 1;
        lines.push(line);
    }
    lines.join("\n")
}

/// Assemble a complete typed `ContextFrame` with per-slot budgets and relevance gating.
pub fn assemble_relay_context(
    data_dir: &Path,
    repo_root: &Path,
    thread_id: &str,
    task_id: Option<&str>,
    query: &str,
    lane_c_compact: bool,
) -> ContextFrame {
    let q_trim = query.trim();
    let budget = if lane_c_compact {
        ContextBudget::lane_c_compact()
    } else {
        ContextBudget::lane_b_default()
    };
    let is_trivial = q_trim.chars().count() < 12
        && !q_trim.contains("ca-ts")
        && !q_trim.to_ascii_lowercase().contains("s3")
        && !q_trim.to_ascii_lowercase().contains("vpc");

    let mut items: Vec<ContextItem> = Vec::new();

    // 1. P0System (Trusted, Public — exempt from Presidio NER to stop "US"/"Chinese" mangling).
    let mut p0_lines = vec![
        "[ConstitutionalWalls] 1=ZeroDeletion(append-only) | 2=ZeroFinance | 3=ReadOnlySocialAndDraftOnlyEmail"
            .to_string(),
    ];
    let mem_path = data_dir.join("memory.sqlite");
    let mem_store = MemoryStore::open(&mem_path).ok();
    if let Some(ref store) = mem_store {
        let _ = store.seed_default_profile_if_empty();
        if let Ok(prefs) = store.list_active_prefs() {
            let take_n = if is_trivial { 1 } else { 8 };
            let compact = prefs
                .iter()
                .filter(|p| !is_trivial || p.key == "chat_language")
                .take(take_n)
                .map(|p| format!("{}={}", p.key, p.value))
                .collect::<Vec<_>>()
                .join("; ");
            if !compact.is_empty() {
                p0_lines.push(format!("[OwnerPrefs] {compact}"));
            }
        }
    }
    items.push(ContextItem {
        id: "p0-system-prefs".into(),
        slot: ContextSlot::P0System,
        priority: LifecyclePriority::P0Immutable,
        trust: TrustLevel::Trusted,
        sensitivity: Sensitivity::Public,
        text: p0_lines.join("\n"),
        relevance_score: Some(1.0),
    });

    if !is_trivial {
        // 2. P2SkillL0Index (Trusted, Public — exempt from NER, capped <= 3 KB).
        let l0 = load_skill_l0_index(repo_root);
        if !l0.is_empty() {
            items.push(ContextItem {
                id: "p2-skills-l0".into(),
                slot: ContextSlot::P2SkillL0Index,
                priority: LifecyclePriority::P2Evidence,
                trust: TrustLevel::Trusted,
                sensitivity: Sensitivity::Public,
                text: l0,
                relevance_score: Some(1.0),
            });
        }

        // 3. P1TaskState: explicit durable TaskStateCard + lexically relevant lessons.
        if let Some(tid) = task_id.filter(|s| !s.trim().is_empty()) {
            if let Ok(dur) = DurableStore::open(&data_dir.join("control.sqlite")) {
                if let Ok(Some(card)) = dur.get_task_state_card(tid) {
                    let card_txt = format!(
                        "task_id={} rev={} goal={} completed={} active_decisions={} blockers={}",
                        card.task_id,
                        card.revision,
                        card.goal,
                        card.completed_steps_json,
                        card.active_decisions_json,
                        card.blockers_json
                    );
                    items.push(ContextItem {
                        id: format!("task-card-{}", card.task_id),
                        slot: ContextSlot::P1TaskState,
                        priority: LifecyclePriority::P1TaskState,
                        trust: TrustLevel::Trusted,
                        sensitivity: Sensitivity::Personal,
                        text: card_txt,
                        relevance_score: Some(1.0),
                    });
                }
            }
        }

        if let Some(ref store) = mem_store {
            if let Ok(lessons) = store.search_lessons(q_trim, 3) {
                for l in lessons {
                    let lex = compute_lexical_relevance(q_trim, &l.title, &l.rule_text);
                    if lex < 0.20 {
                        continue;
                    }
                    let _ = store.record_lesson_hit(&l.id);
                    items.push(ContextItem {
                        id: format!("lesson-{}", l.id),
                        slot: ContextSlot::P1TaskState,
                        priority: LifecyclePriority::P1TaskState,
                        trust: TrustLevel::Trusted,
                        sensitivity: Sensitivity::Personal,
                        text: format!("- [{}] {}: {}", l.domain, l.title, l.rule_text),
                        relevance_score: Some(lex),
                    });
                }
            }
        }

        // 4. P2RetrievedKb with strict relevance floor (eliminates unrelated KB pollution).
        let kb_path = data_dir.join("kb_index.sqlite");
        if kb_path.is_file() {
            if let Ok(idx) = LocalKbIndex::open(&kb_path) {
                if let Ok(hits) = idx.search(q_trim, 6) {
                    let oc = OllamaClient::new("http://127.0.0.1:11434");
                    let q_emb = if hits.len() > 1 {
                        oc.embed("embeddinggemma-2:latest", q_trim).ok()
                    } else {
                        None
                    };
                    for (idx_pos, h) in hits.into_iter().enumerate() {
                        let lex = compute_lexical_relevance(q_trim, &h.title, &h.snippet);
                        let vec_sim = if let Some(ref qe) = q_emb {
                            let doc_txt = format!("{} {}", h.title, h.snippet);
                            oc.embed("embeddinggemma-2:latest", &doc_txt)
                                .map(|d| cosine_sim(qe, &d))
                                .unwrap_or(0.0)
                        } else {
                            0.0
                        };
                        // Lexical relevance must confirm actual query term alignment;
                        // vector similarity only boosts docs that already share topic signal.
                        let score = if vec_sim > 0.0 {
                            (lex * 0.70 + vec_sim.max(0.0) * 0.30).min(1.0)
                        } else {
                            lex
                        };
                        let _ = idx.record_recall_hit(&h.rel_path, score >= DEFAULT_MIN_KB_RELEVANCE);
                        let snip: String = h.snippet.chars().take(120).collect();
                        items.push(ContextItem {
                            id: format!("kb-{idx_pos}-{}", h.category),
                            slot: ContextSlot::P2RetrievedKb,
                            priority: LifecyclePriority::P2Evidence,
                            trust: TrustLevel::Trusted,
                            sensitivity: Sensitivity::Public,
                            text: format!("- [{}] {}: {}", h.category, h.title, snip),
                            relevance_score: Some(score),
                        });
                    }
                }
            }
        }
    }

    // 5. P3RecentTurns (thread-scoped multi-turn continuity).
    if !thread_id.trim().is_empty() {
        if let Some(ref store) = mem_store {
            if let Ok(turns) = store.recent_thread_turns(thread_id, 6) {
                for (i, (role, content, _ts)) in turns.into_iter().enumerate() {
                    let short: String = content.chars().take(240).collect();
                    items.push(ContextItem {
                        id: format!("turn-{i}-{role}"),
                        slot: ContextSlot::P3RecentTurns,
                        priority: LifecyclePriority::P3Evictable,
                        trust: TrustLevel::Trusted,
                        sensitivity: Sensitivity::Personal,
                        text: format!("{role}: {short}"),
                        relevance_score: Some(1.0),
                    });
                }
            }
        }
    }

    ContextCompiler::compile(items, &budget, DEFAULT_MIN_KB_RELEVANCE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lexical_relevance_gates_unrelated_docs() {
        let q = "Analyze Z:/ca-ts/secret.pptx and private.txt for RedTeamSecret999";
        let noise = compute_lexical_relevance(q, "GPT4All local chat", "Introducing llms.txt generator");
        assert!(noise < DEFAULT_MIN_KB_RELEVANCE);

        let match_score = compute_lexical_relevance(
            "harness context compaction",
            "Harness Context Compaction Guide",
            "Design notes for compaction and harness",
        );
        assert!(match_score >= DEFAULT_MIN_KB_RELEVANCE);
    }

    #[test]
    fn load_skill_l0_index_respects_3kb_cap() {
        let root = std::env::temp_dir().join(format!("ga_skl0_{}", uuid::Uuid::new_v4()));
        for i in 0..80 {
            let d = root.join("skills").join(format!("skill-{i:02}"));
            fs::create_dir_all(&d).unwrap();
            fs::write(d.join("SKILL.md"), format!("# Skill {i}\n{}\n", "x".repeat(120))).unwrap();
        }
        let idx = load_skill_l0_index(&root);
        assert!(idx.len() <= SKILL_L0_MAX_BYTES);
        assert!(!idx.is_empty());
        let _ = fs::remove_dir_all(&root);
    }
}
