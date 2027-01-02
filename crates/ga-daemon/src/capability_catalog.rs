//! Unified Capability Manifest (`capability.v1.json`) builder and local
//! embedding cache across `SkillMarts`, `xagent`, and local MCP servers.
//! Strictly read-only against upstream repositories.

use crate::relay_clients::OllamaClient;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

pub fn default_skillmarts_root() -> String {
    crate::ecosystem_topology::resolve_skillmarts_root()
}
pub fn default_xagent_root() -> String {
    crate::ecosystem_topology::resolve_xagent_root()
}
pub const EMBED_MODEL: &str = "embeddinggemma-2:latest";
const EMBED_BATCH_SIZE: usize = 32;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SkillPpMeta {
    #[serde(default)]
    pub name_qualifier: String,
    #[serde(default)]
    pub distinction: String,
    #[serde(default)]
    pub exclusions: String,
    #[serde(default)]
    pub neighbors: Vec<String>,
    #[serde(default)]
    pub synthetic_queries: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilityV1 {
    pub id: String,
    pub kind: String, // "doc_skill" | "skill_capsule" | "expert_service" | "mcp_tool"
    pub version: String,
    pub status: String,
    pub title: String,
    pub owner_repo: String,
    pub domain_fence: String, // "public" | "personal" | "corp_internal"
    pub risk_tier: String,    // "R0_READ" | "R1_LOCAL_WRITE" | "R2_NETWORK_READ" | "R3_EXTERNAL_MUTATE"
    pub description: String,
    #[serde(default)]
    pub roles: Vec<String>,
    #[serde(default)]
    pub bilingual_aliases: Vec<String>,
    #[serde(default)]
    pub skillpp: SkillPpMeta,
    pub entrypoint: String,
    #[serde(default)]
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilityCatalogV1 {
    pub schema_version: String,
    pub generated_at_utc: String,
    pub total_count: usize,
    pub by_kind: BTreeMap<String, usize>,
    pub capabilities: Vec<CapabilityV1>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedEmbedding {
    text_sha256: String,
    vec: Vec<f32>,
}

pub fn capability_text_for_embedding(cap: &CapabilityV1) -> String {
    let mut parts = vec![cap.id.clone(), cap.title.clone(), cap.description.clone()];
    if !cap.bilingual_aliases.is_empty() {
        parts.push(cap.bilingual_aliases.join(", "));
    }
    if !cap.skillpp.distinction.is_empty() {
        let pos = cap.skillpp.distinction
            .split("When NOT to use:").next().unwrap_or(&cap.skillpp.distinction)
            .split("Does not cover:").next().unwrap_or(&cap.skillpp.distinction)
            .trim();
        if !pos.is_empty() {
            parts.push(pos.chars().take(400).collect());
        }
    }
    if !cap.skillpp.synthetic_queries.is_empty() {
        parts.push(cap.skillpp.synthetic_queries.join(" | "));
    }
    parts.join("\n")
}

fn sha256_str(s: &str) -> String {
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    hex::encode(h.finalize())
}

pub fn l2_normalize(v: &[f32]) -> Vec<f32> {
    let norm = v.iter().map(|x| (*x as f64) * (*x as f64)).sum::<f64>().sqrt();
    if norm <= 1e-12 {
        return Vec::new();
    }
    v.iter().map(|x| (*x as f64 / norm) as f32).collect()
}

fn expert_bilingual_aliases(expert_id: &str) -> Vec<String> {
    let list: &[&str] = match expert_id {
        "sre_google" => &[
            "故障复盘", "无指责", "复盘", "燃尽率", "错误预算", "可靠性", "值班", "告警",
            "westrum", "blameless", "postmortem", "error budget", "slo burn", "incident learning",
        ],
        "harari_info_networks" => &[
            "信息网络", "算法治理", "数据主义", "自我纠错", "虚构故事", "大脱钩", "赫拉利",
            "nexus", "dataism", "sapiens", "homo deus", "imagined order",
        ],
        "rule_of_law_governance" => &[
            "法治", "双轨国家", "司法审查", "宪法", "排斥条款", "越权", "法律风险", "正当程序",
            "dual state", "ouster clause", "rule by law", "judicial review",
        ],
        "aws_cloud_architecture" => &[
            "aws", "云架构", "多可用区", "高可用", "容灾", "成本优化", "温备", "弹性伸缩",
            "架构评审", "well-architected", "multi-az", "graviton", "disaster recovery", "finops",
        ],
        "ai_cybersecurity" => &[
            "网络安全", "网安", "威胁建模", "提示词注入", "越狱", "数据中毒", "对抗攻击",
            "漏洞分级", "红蓝对抗", "stride", "cvss", "csaf", "epss", "prompt injection", "attack tree",
        ],
        "consulting_slide_craft" => &[
            "咨询汇报", "ppt", "金字塔原理", "逻辑树", "scqa", "结论先行", "行动标题",
            "图表", "可视化", "汇报材料", "演示文稿", "pyramid principle", "action title", "storyline",
        ],
        _ => &[],
    };
    list.iter().map(|s| (*s).to_string()).collect()
}

fn load_skillmarts_capabilities(root: &Path) -> Vec<CapabilityV1> {
    let reg = root.join("registry");
    let idx_path = reg.join("index.json");
    let Ok(idx_raw) = fs::read_to_string(&idx_path) else { return Vec::new() };
    let Ok(idx_val) = serde_json::from_str::<Value>(&idx_raw) else { return Vec::new() };

    let mut withdrawn = HashSet::new();
    if let Ok(w_raw) = fs::read_to_string(reg.join("withdrawn.json")) {
        if let Ok(w_val) = serde_json::from_str::<Value>(&w_raw) {
            if let Some(arr) = w_val.get("withdrawn").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(n) = item.get("name").and_then(|v| v.as_str()) {
                        withdrawn.insert(n.trim().to_ascii_lowercase());
                    }
                }
            }
        }
    }

    let mut not_for_map: HashMap<String, String> = HashMap::new();
    if let Ok(ov_raw) = fs::read_to_string(reg.join("routing_overrides.json")) {
        if let Ok(ov_val) = serde_json::from_str::<Value>(&ov_raw) {
            if let Some(obj) = ov_val.get("not_for").and_then(|v| v.as_object()) {
                for (k, v) in obj {
                    if let Some(s) = v.as_str() {
                        not_for_map.insert(k.trim().to_string(), s.trim().to_string());
                    }
                }
            }
        }
    }

    let mut out = Vec::new();
    let Some(skills) = idx_val.get("skills").and_then(|v| v.as_array()) else { return out };
    for s in skills {
        let id = s.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
        let status = s.get("status").and_then(|v| v.as_str()).unwrap_or("registered").trim();
        if id.is_empty() || withdrawn.contains(&id.to_ascii_lowercase()) || status == "withdrawn" || status == "archived" {
            continue;
        }
        let origin_type = s.get("origin").and_then(|o| o.get("type")).and_then(|v| v.as_str()).unwrap_or("external");
        let fence = if origin_type.eq_ignore_ascii_case("in-house") { "corp_internal" } else { "public" };
        let roles: Vec<String> = s.get("roles").and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(ToString::to_string)).collect())
            .unwrap_or_default();
        let spp_val = s.get("skillpp");
        let mut distinction = spp_val.and_then(|p| p.get("distinction")).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let mut exclusions = spp_val.and_then(|p| p.get("exclusions")).and_then(|v| v.as_str()).unwrap_or("").to_string();
        if let Some(ov) = not_for_map.get(id) {
            if !distinction.contains(ov) {
                distinction = format!("{distinction} When NOT to use: {ov}").trim().to_string();
            }
            if !exclusions.contains(ov) {
                exclusions = format!("{exclusions} When NOT to use: {ov}").trim().to_string();
            }
        }
        let skillpp = SkillPpMeta {
            name_qualifier: spp_val.and_then(|p| p.get("name_qualifier")).and_then(|v| v.as_str()).unwrap_or(id).to_string(),
            distinction,
            exclusions,
            neighbors: spp_val.and_then(|p| p.get("neighbors")).and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(ToString::to_string)).collect())
                .unwrap_or_default(),
            synthetic_queries: spp_val.and_then(|p| p.get("synthetic_queries")).and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(ToString::to_string)).collect())
                .unwrap_or_default(),
        };
        let skill_md_path = root.join("skills").join(id).join("SKILL.md");
        let pinned_sha = if let Ok(meta) = fs::symlink_metadata(&skill_md_path) {
            if !ga_core::scope_guard::is_symlink_or_reparse(&meta) && meta.is_file() {
                fs::read(&skill_md_path)
                    .ok()
                    .map(|b| {
                        let norm: Vec<u8> = b.into_iter().filter(|&x| x != b'\r').collect();
                        let mut h = Sha256::new();
                        h.update(&norm);
                        hex::encode(h.finalize())
                    })
                    .unwrap_or_default()
            } else {
                String::new()
            }
        } else {
            s.get("sha256").and_then(|v| v.as_str()).unwrap_or("").to_string()
        };
        out.push(CapabilityV1 {
            id: id.to_string(),
            kind: "doc_skill".into(),
            version: s.get("registered_on").and_then(|v| v.as_str()).unwrap_or("1.0").to_string(),
            status: "active".into(),
            title: s.get("name").and_then(|v| v.as_str()).unwrap_or(id).to_string(),
            owner_repo: "SkillMarts".into(),
            domain_fence: fence.into(),
            risk_tier: "R0_READ".into(),
            description: s.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            roles,
            bilingual_aliases: Vec::new(),
            skillpp,
            entrypoint: format!("skill://{}/skills/{id}/SKILL.md", root.display()),
            sha256: pinned_sha,
        });
    }
    out
}

fn load_xagent_capabilities(xagent_root: &Path) -> Vec<CapabilityV1> {
    let mut out = Vec::new();
    let experts_dir = xagent_root.join("experts");
    if let Ok(entries) = fs::read_dir(&experts_dir) {
        let mut dirs: Vec<PathBuf> = entries.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
        dirs.sort();
        for dir in dirs {
            let name = dir.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            if name.starts_with('_') { continue; }
            let mp = dir.join("manifest.json");
            let Ok(raw) = fs::read_to_string(&mp) else { continue };
            let Ok(m) = serde_json::from_str::<Value>(&raw) else { continue };
            let eid = m.get("expert_id").and_then(|v| v.as_str()).unwrap_or(&name);
            let title = m.get("title").and_then(|v| v.as_str()).unwrap_or(eid);
            let domain = m.get("domain").and_then(|v| v.as_str()).unwrap_or("");
            out.push(CapabilityV1 {
                id: format!("expert:{eid}"),
                kind: "expert_service".into(),
                version: "4.0.0".into(),
                status: "active".into(),
                title: title.to_string(),
                owner_repo: "xagent".into(),
                domain_fence: "personal".into(),
                risk_tier: "R0_READ".into(),
                description: format!("Book-grounded domain expert service: {domain}"),
                roles: vec!["common".into(), "architect".into(), "engineer".into()],
                bilingual_aliases: expert_bilingual_aliases(eid),
                skillpp: SkillPpMeta {
                    name_qualifier: format!("{eid} (book-expert)"),
                    distinction: format!("Deterministic book-grounded expert for {domain}."),
                    exclusions: String::new(),
                    neighbors: Vec::new(),
                    synthetic_queries: Vec::new(),
                },
                entrypoint: format!("gateway://xagent_book_experts/{eid}"),
                sha256: sha256_str(&raw),
            });
        }
    }

    // Flattened xagent_gateway virtual MCP capabilities (18 R0 + 3 R1, matching Phase 0 hardening).
    const XAGENT_TOOLS: &[(&str, &str, &str, &[&str])] = &[
        ("xagent.status", "R0_READ", "Show mounted xagent experts, LRU slots, and session status.", &["expert status"]),
        ("xagent.list", "R0_READ", "List available compiled xagent book experts.", &["list experts"]),
        ("xagent.route", "R0_READ", "Route query to matching xagent domain expert and mount LRU.", &["route expert"]),
        ("xagent.load", "R0_READ", "Mount an xagent expert module into LRU session memory.", &[]),
        ("xagent.unload", "R0_READ", "Unload an xagent expert module from LRU session memory.", &[]),
        ("xagent.vault_search", "R0_READ", "Search raw book vault chapters via read-only SQLite FTS5.", &["book vault", "search books", "搜书"]),
        ("xagent.vault_read", "R0_READ", "Read chapter text slice from xagent book vault.", &["read chapter"]),
        ("xagent.kb_search", "R0_READ", "Search personal xagent_kb frontline notes via read-only FTS5.", &["xagent kb", "知识库搜索"]),
        ("xagent.vs_kb", "R0_READ", "Contrast compiled book expert rules against xagent_kb frontline notes.", &["vs kb", "contrast kb"]),
        ("xagent.playbook", "R0_READ", "Fetch book-grounded operational playbook from a compiled expert.", &["playbook"]),
        ("xagent.diagnose", "R0_READ", "Run read-only expert diagnosis with deterministic checks (log_drift=false).", &["diagnose"]),
        ("xagent.review", "R0_READ", "Review artifact against expert rubrics and invariants (log_drift=false).", &["expert review"]),
        ("xagent.drift_triage", "R0_READ", "Read open and promoted Double Ratchet drift inbox entries.", &["drift inbox"]),
        ("xagent.rsi_hotspots", "R0_READ", "List uncompiled KB/book query hotspots for RSI skill evolution.", &["rsi hotspots"]),
        ("xagent.hillclimb", "R0_READ", "Deterministic T0-T3 stakes classification and frozen-scorecard hillclimb.", &["hillclimb", "scorecard"]),
        ("xagent.jit_interrogate", "R0_READ", "Federated read-only KB interrogation with internal trace logging.", &["jit interrogate"]),
        ("xagent.verify_artifact", "R0_READ", "Verify artifact against expert invariants (log_drift=false).", &["verify artifact"]),
        ("xagent.journey_read", "R0_READ", "List or inspect stateful multi-phase expert journeys (read-only).", &["journey status"]),
        ("xagent.export_ca", "R1_LOCAL_WRITE", "Export provenance-grounded expert evidence packet for Consultant Agent.", &["export ca"]),
        ("xagent.verify_artifact_record_drift", "R1_LOCAL_WRITE", "Verify artifact and append detected drift into drift_inbox.jsonl.", &["record drift"]),
        ("xagent.journey_mutate", "R1_LOCAL_WRITE", "Initialize or advance a persistent multi-phase expert journey state file.", &["advance journey"]),
    ];
    for &(id, risk, desc, aliases) in XAGENT_TOOLS {
        out.push(CapabilityV1 {
            id: id.into(),
            kind: "mcp_tool".into(),
            version: "2.0.0".into(),
            status: "active".into(),
            title: id.into(),
            owner_repo: "xagent".into(),
            domain_fence: "personal".into(),
            risk_tier: risk.into(),
            description: desc.into(),
            roles: vec!["common".into(), "engineer".into()],
            bilingual_aliases: aliases.iter().map(|s| (*s).to_string()).collect(),
            skillpp: SkillPpMeta::default(),
            entrypoint: format!("gateway://xagent_book_experts/{id}"),
            sha256: String::new(),
        });
    }
    out
}

fn builtin_mcp_capabilities() -> Vec<CapabilityV1> {
    vec![
        CapabilityV1 {
            id: "mcp:consultant_agent".into(),
            kind: "mcp_tool".into(),
            version: "1.0.0".into(),
            status: "active".into(),
            title: "Consultant Agent Presentation & Delivery Suite".into(),
            owner_repo: "GeneralAgent".into(),
            domain_fence: "corp_internal".into(),
            risk_tier: "R1_LOCAL_WRITE".into(),
            description: "Generate executive consulting PowerPoint decks, TRA architecture packages, and draw.io diagrams from project documents.".into(),
            roles: vec!["architect".into(), "consultant".into()],
            bilingual_aliases: vec!["ca-ts".into(), "tra package".into(), "isbd".into(), "drawio".into(), "生成ppt".into()],
            skillpp: SkillPpMeta::default(),
            entrypoint: "gateway://consultant_agent".into(),
            sha256: String::new(),
        },
        CapabilityV1 {
            id: "mcp:ga_context_search".into(),
            kind: "mcp_tool".into(),
            version: "1.0.0".into(),
            status: "active".into(),
            title: "Context Spill Search (ctx://)".into(),
            owner_repo: "GeneralAgent".into(),
            domain_fence: "public".into(),
            risk_tier: "R0_READ".into(),
            description: "Search sandboxed oversized tool outputs stored under ctx:// handles via SQLite FTS5 BM25.".into(),
            roles: vec!["common".into()],
            bilingual_aliases: vec!["ctx://".into(), "spill search".into()],
            skillpp: SkillPpMeta::default(),
            entrypoint: "gateway://ga_daemon/ctx_search".into(),
            sha256: String::new(),
        },
    ]
}

pub fn build_unified_catalog(skillmarts_root: &Path, xagent_root: &Path) -> CapabilityCatalogV1 {
    let mut capabilities = Vec::new();
    capabilities.extend(load_skillmarts_capabilities(skillmarts_root));
    capabilities.extend(load_xagent_capabilities(xagent_root));
    capabilities.extend(builtin_mcp_capabilities());
    capabilities.sort_by(|a, b| a.id.cmp(&b.id));

    let mut by_kind: BTreeMap<String, usize> = BTreeMap::new();
    for cap in &capabilities {
        *by_kind.entry(cap.kind.clone()).or_insert(0) += 1;
    }
    CapabilityCatalogV1 {
        schema_version: "capability.v1".into(),
        generated_at_utc: Utc::now().to_rfc3339(),
        total_count: capabilities.len(),
        by_kind,
        capabilities,
    }
}

pub fn catalog_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("capabilities")
}

pub fn persist_catalog_and_embeddings(
    data_dir: &Path,
    catalog: &CapabilityCatalogV1,
    ollama_url: &str,
) -> HashMap<String, Vec<f32>> {
    let dir = catalog_dir(data_dir);
    let _ = fs::create_dir_all(&dir);
    let cat_path = dir.join("capability.v1.json");
    let cat_tmp = dir.join("capability.v1.json.tmp");
    if let Ok(raw) = serde_json::to_string_pretty(catalog) {
        if fs::write(&cat_tmp, raw).is_ok() {
            let _ = fs::rename(&cat_tmp, &cat_path);
        }
    }

    let cache_path = dir.join("embeddings_cache.json");
    let mut cache: HashMap<String, CachedEmbedding> = fs::read_to_string(&cache_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let mut missing: Vec<(String, String, String)> = Vec::new();
    for cap in &catalog.capabilities {
        let text = capability_text_for_embedding(cap);
        let digest = sha256_str(&text);
        let fresh = cache.get(&cap.id).map(|c| c.text_sha256 == digest && !c.vec.is_empty()).unwrap_or(false);
        if !fresh {
            missing.push((cap.id.clone(), digest, text));
        }
    }

    if !missing.is_empty() && !ollama_url.trim().is_empty() {
        let client = OllamaClient::new(ollama_url);
        let mut updated = false;
        for chunk in missing.chunks(EMBED_BATCH_SIZE) {
            let inputs: Vec<String> = chunk.iter().map(|(_, _, t)| t.clone()).collect();
            match client.embed_batch(EMBED_MODEL, &inputs, 15_000) {
                Ok(vecs) if vecs.len() == chunk.len() => {
                    for ((id, digest, _), raw_vec) in chunk.iter().zip(vecs.into_iter()) {
                        let norm = l2_normalize(&raw_vec);
                        if !norm.is_empty() {
                            cache.insert(id.clone(), CachedEmbedding { text_sha256: digest.clone(), vec: norm });
                            updated = true;
                        }
                    }
                }
                _ => break,
            }
        }
        if updated {
            let cache_tmp = dir.join("embeddings_cache.json.tmp");
            if let Ok(raw) = serde_json::to_string(&cache) {
                if fs::write(&cache_tmp, raw).is_ok() {
                    let _ = fs::rename(&cache_tmp, &cache_path);
                }
            }
        }
    }

    let mut out = HashMap::new();
    for cap in &catalog.capabilities {
        if let Some(entry) = cache.get(&cap.id) {
            if !entry.vec.is_empty() {
                out.insert(cap.id.clone(), entry.vec.clone());
            }
        }
    }
    out
}

pub fn load_persisted_catalog_and_embeddings(data_dir: &Path) -> Option<(CapabilityCatalogV1, HashMap<String, Vec<f32>>)> {
    let dir = catalog_dir(data_dir);
    let cat_raw = fs::read_to_string(dir.join("capability.v1.json")).ok()?;
    let catalog: CapabilityCatalogV1 = serde_json::from_str(&cat_raw).ok()?;
    let cache: HashMap<String, CachedEmbedding> = fs::read_to_string(dir.join("embeddings_cache.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let mut vecs = HashMap::new();
    for cap in &catalog.capabilities {
        if let Some(e) = cache.get(&cap.id) {
            if !e.vec.is_empty() {
                vecs.insert(cap.id.clone(), e.vec.clone());
            }
        }
    }
    Some((catalog, vecs))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_unified_catalog_filters_withdrawn_and_applies_overrides() {
        let tmp = std::env::temp_dir().join(format!("ga-cat-test-{}", uuid::Uuid::new_v4()));
        let sm_reg = tmp.join("SkillMarts").join("registry");
        let xa_exp = tmp.join("xagent").join("experts").join("sre_google");
        fs::create_dir_all(&sm_reg).unwrap();
        fs::create_dir_all(&xa_exp).unwrap();
        fs::write(
            sm_reg.join("index.json"),
            r#"{"skills":[
              {"id":"grill-me","name":"grill-me","description":"Interview plan.","roles":["common"],"origin":{"type":"external"},"sha256":"aaa","status":"registered","skillpp":{"distinction":"Quick interview."}},
              {"id":"bad-withdrawn","name":"bad-withdrawn","description":"Removed.","origin":{"type":"external"},"status":"registered"}
            ]}"#,
        ).unwrap();
        fs::write(sm_reg.join("withdrawn.json"), r#"{"withdrawn":[{"name":"bad-withdrawn"}]}"#).unwrap();
        fs::write(sm_reg.join("routing_overrides.json"), r#"{"not_for":{"grill-me":"ADRs; use grill-with-docs."}}"#).unwrap();
        fs::write(xa_exp.join("manifest.json"), r#"{"expert_id":"sre_google","title":"Google SRE","domain":"SLOs & postmortems"}"#).unwrap();

        let cat = build_unified_catalog(&tmp.join("SkillMarts"), &tmp.join("xagent"));
        assert!(cat.capabilities.iter().any(|c| c.id == "grill-me"));
        assert!(!cat.capabilities.iter().any(|c| c.id == "bad-withdrawn"));
        let gm = cat.capabilities.iter().find(|c| c.id == "grill-me").unwrap();
        assert!(gm.skillpp.exclusions.contains("grill-with-docs"));
        assert!(cat.capabilities.iter().any(|c| c.id == "expert:sre_google" && c.kind == "expert_service"));
        assert_eq!(cat.capabilities.iter().filter(|c| c.owner_repo == "xagent" && c.kind == "mcp_tool").count(), 21);

        let data_dir = tmp.join("data");
        let _ = persist_catalog_and_embeddings(&data_dir, &cat, "");
        assert!(data_dir.join("capabilities").join("capability.v1.json").is_file());
        let _ = fs::remove_dir_all(&tmp);
    }
}
