//! Read-only *GraphMeta* cross-repo handoff contract checks for all 6 declared edges.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
pub(crate) struct EdgeAuditResult {
    pub edge_id: String,
    pub from_repo: String,
    pub to_repo: String,
    pub status: &'static str, // "pass" | "fail" | "degraded"
    pub signature: String,
    pub detail: String,
}

pub(crate) fn check_xagent_experts_to_ga(xagent_root: &Path) -> EdgeAuditResult {
    let experts_dir = xagent_root.join("experts");
    if !experts_dir.is_dir() {
        return EdgeAuditResult {
            edge_id: "xagent-experts-to-ga".into(),
            from_repo: "xagent".into(),
            to_repo: "generalagent".into(),
            status: "degraded",
            signature: "xagent_experts_missing".into(),
            detail: format!("experts dir not found at {}", experts_dir.display()),
        };
    }
    let Ok(rd) = fs::read_dir(&experts_dir) else {
        return EdgeAuditResult {
            edge_id: "xagent-experts-to-ga".into(),
            from_repo: "xagent".into(),
            to_repo: "generalagent".into(),
            status: "fail",
            signature: "xagent_experts_unreadable".into(),
            detail: "failed to list experts directory".into(),
        };
    };
    let mut checked = 0usize;
    let mut issues = Vec::new();
    for ent in rd.flatten() {
        let path = ent.path();
        if !path.is_dir() {
            continue;
        }
        let name = ent.file_name().to_string_lossy().to_string();
        if name.starts_with('_') || name.starts_with('.') {
            continue;
        }
        checked += 1;
        for jf in ["expert_pack.json", "manifest.json"] {
            let p = path.join(jf);
            match fs::read_to_string(&p) {
                Ok(raw) => {
                    if serde_json::from_str::<Value>(&raw).is_err() {
                        issues.push(format!("{name}/{jf}: invalid JSON"));
                    }
                }
                Err(_) => issues.push(format!("{name}/{jf}: missing")),
            }
        }
        let skill_md = path.join("SKILL.md");
        match fs::read_to_string(&skill_md) {
            Ok(raw) => {
                let low = raw.to_ascii_lowercase();
                if !low.contains("out-of-scope") && !low.contains("honesty gate") {
                    issues.push(format!("{name}/SKILL.md: missing Out-of-Scope / Honesty Gate"));
                }
            }
            Err(_) => issues.push(format!("{name}/SKILL.md: missing")),
        }
    }
    if checked == 0 {
        return EdgeAuditResult {
            edge_id: "xagent-experts-to-ga".into(),
            from_repo: "xagent".into(),
            to_repo: "generalagent".into(),
            status: "fail",
            signature: "no_experts_found".into(),
            detail: "zero expert packages found under experts/".into(),
        };
    }
    if issues.is_empty() {
        EdgeAuditResult {
            edge_id: "xagent-experts-to-ga".into(),
            from_repo: "xagent".into(),
            to_repo: "generalagent".into(),
            status: "pass",
            signature: "ok".into(),
            detail: format!("verified {checked} expert packages (JSON + SKILL honesty gate)"),
        }
    } else {
        EdgeAuditResult {
            edge_id: "xagent-experts-to-ga".into(),
            from_repo: "xagent".into(),
            to_repo: "generalagent".into(),
            status: "fail",
            signature: "xagent_expert_contract_drift".into(),
            detail: issues.join("; "),
        }
    }
}

pub(crate) fn check_xagent_experts_to_cats(xagent_root: &Path, cats_cache: &Path) -> EdgeAuditResult {
    let pack = xagent_root
        .join("experts")
        .join("consulting_slide_craft")
        .join("expert_pack.json");
    if !cats_cache.is_dir() {
        return EdgeAuditResult {
            edge_id: "xagent-experts-to-cats".into(),
            from_repo: "xagent".into(),
            to_repo: "ca-ts".into(),
            status: "degraded",
            signature: "cats_cache_missing".into(),
            detail: format!("ca-ts cache not found at {}", cats_cache.display()),
        };
    }
    let consumer = cats_cache.join("src").join("tra").join("expert_pack.ts");
    if !pack.is_file() {
        return EdgeAuditResult {
            edge_id: "xagent-experts-to-cats".into(),
            from_repo: "xagent".into(),
            to_repo: "ca-ts".into(),
            status: "fail",
            signature: "consulting_expert_pack_missing".into(),
            detail: format!("missing {}", pack.display()),
        };
    }
    if !consumer.is_file() {
        return EdgeAuditResult {
            edge_id: "xagent-experts-to-cats".into(),
            from_repo: "xagent".into(),
            to_repo: "ca-ts".into(),
            status: "fail",
            signature: "cats_consumer_missing".into(),
            detail: format!("missing {}", consumer.display()),
        };
    }
    match fs::read_to_string(&pack).and_then(|s| {
        serde_json::from_str::<Value>(&s)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
    }) {
        Ok(_) => EdgeAuditResult {
            edge_id: "xagent-experts-to-cats".into(),
            from_repo: "xagent".into(),
            to_repo: "ca-ts".into(),
            status: "pass",
            signature: "ok".into(),
            detail: "consulting_slide_craft expert_pack.json and ca-ts consumer present".into(),
        },
        Err(e) => EdgeAuditResult {
            edge_id: "xagent-experts-to-cats".into(),
            from_repo: "xagent".into(),
            to_repo: "ca-ts".into(),
            status: "fail",
            signature: "consulting_expert_pack_invalid_json".into(),
            detail: e.to_string(),
        },
    }
}

pub(crate) fn check_skillmarts_registry_to_ga(data_dir: &Path, sm_cache: &Path) -> EdgeAuditResult {
    let reg = sm_cache.join("registry");
    if !reg.is_dir() {
        return EdgeAuditResult {
            edge_id: "skillmarts-registry-to-ga".into(),
            from_repo: "skillmarts".into(),
            to_repo: "generalagent".into(),
            status: "degraded",
            signature: "skillmarts_registry_missing".into(),
            detail: format!("SkillMarts registry not found at {}", reg.display()),
        };
    }
    let reviews_path = reg.join("reviews.json");
    let withdrawn_path = reg.join("withdrawn.json");
    let reviews_raw = fs::read_to_string(&reviews_path).unwrap_or_default();
    if reviews_raw.is_empty() || serde_json::from_str::<Value>(&reviews_raw).is_err() {
        return EdgeAuditResult {
            edge_id: "skillmarts-registry-to-ga".into(),
            from_repo: "skillmarts".into(),
            to_repo: "generalagent".into(),
            status: "fail",
            signature: "skillmarts_reviews_invalid".into(),
            detail: "reviews.json missing or invalid JSON".into(),
        };
    }
    let withdrawn_raw = fs::read_to_string(&withdrawn_path).unwrap_or_default();
    let Ok(w_val) = serde_json::from_str::<Value>(&withdrawn_raw) else {
        return EdgeAuditResult {
            edge_id: "skillmarts-registry-to-ga".into(),
            from_repo: "skillmarts".into(),
            to_repo: "generalagent".into(),
            status: "fail",
            signature: "skillmarts_withdrawn_invalid".into(),
            detail: "withdrawn.json missing or invalid JSON".into(),
        };
    };
    let mut withdrawn: HashSet<String> = HashSet::new();
    if let Some(arr) = w_val.get("withdrawn").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(n) = item
                .get("name")
                .or_else(|| item.get("id"))
                .and_then(|v| v.as_str())
            {
                withdrawn.insert(n.trim().to_ascii_lowercase());
            }
        }
    }
    let cat_path = data_dir.join("capabilities").join("capability.v1.json");
    if cat_path.is_file() {
        if let Ok(cat_val) = fs::read_to_string(&cat_path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .ok_or(())
        {
            let mut zombies = Vec::new();
            if let Some(caps) = cat_val.get("capabilities").and_then(|v| v.as_array()) {
                for c in caps {
                    let cid = c.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if withdrawn.contains(&cid.to_ascii_lowercase()) {
                        zombies.push(cid.to_string());
                    }
                }
            }
            if !zombies.is_empty() {
                return EdgeAuditResult {
                    edge_id: "skillmarts-registry-to-ga".into(),
                    from_repo: "skillmarts".into(),
                    to_repo: "generalagent".into(),
                    status: "fail",
                    signature: "withdrawn_zombie_in_catalog".into(),
                    detail: format!(
                        "withdrawn skill(s) still active in capability.v1.json: {}",
                        zombies.join(", ")
                    ),
                };
            }
        }
    }
    EdgeAuditResult {
        edge_id: "skillmarts-registry-to-ga".into(),
        from_repo: "skillmarts".into(),
        to_repo: "generalagent".into(),
        status: "pass",
        signature: "ok".into(),
        detail: format!("reviews/withdrawn valid ({} withdrawn), zero zombie leaks", withdrawn.len()),
    }
}

pub(crate) fn check_ontology_to_ga(odco_cache: &Path) -> EdgeAuditResult {
    if !odco_cache.is_dir() {
        return EdgeAuditResult {
            edge_id: "ontology-to-ga".into(),
            from_repo: "ontologyagent".into(),
            to_repo: "generalagent".into(),
            status: "degraded",
            signature: "ontology_cache_missing".into(),
            detail: format!("OntologyAgent cache not found at {}", odco_cache.display()),
        };
    }
    let ok = odco_cache.join("adapters").is_dir() || odco_cache.join("pyproject.toml").is_file();
    if ok {
        EdgeAuditResult {
            edge_id: "ontology-to-ga".into(),
            from_repo: "ontologyagent".into(),
            to_repo: "generalagent".into(),
            status: "pass",
            signature: "ok".into(),
            detail: "OntologyAgent adapters/pyproject structure intact".into(),
        }
    } else {
        EdgeAuditResult {
            edge_id: "ontology-to-ga".into(),
            from_repo: "ontologyagent".into(),
            to_repo: "generalagent".into(),
            status: "fail",
            signature: "ontology_layout_drift".into(),
            detail: "neither adapters/ nor pyproject.toml found in OntologyAgent cache".into(),
        }
    }
}

pub(crate) fn check_brain_rules_to_ga(brain_root: &Path) -> EdgeAuditResult {
    let rules_dir = brain_root.join("core").join("rules");
    if !rules_dir.is_dir() {
        return EdgeAuditResult {
            edge_id: "brain-rules-to-ga".into(),
            from_repo: "my-agent-brain".into(),
            to_repo: "generalagent".into(),
            status: "degraded",
            signature: "brain_rules_missing".into(),
            detail: format!("rules dir not found at {}", rules_dir.display()),
        };
    }
    let mut issues = Vec::new();
    for (fname, max_bytes) in [("global.md", 4096usize), ("os-windows.md", 2048usize)] {
        let p = rules_dir.join(fname);
        match fs::metadata(&p) {
            Ok(m) => {
                if m.len() as usize > max_bytes {
                    issues.push(format!("{fname}: {} B > {max_bytes} B budget", m.len()));
                }
            }
            Err(_) => issues.push(format!("{fname}: missing")),
        }
    }
    if issues.is_empty() {
        EdgeAuditResult {
            edge_id: "brain-rules-to-ga".into(),
            from_repo: "my-agent-brain".into(),
            to_repo: "generalagent".into(),
            status: "pass",
            signature: "ok".into(),
            detail: "global.md <= 4096 B and os-windows.md <= 2048 B".into(),
        }
    } else {
        EdgeAuditResult {
            edge_id: "brain-rules-to-ga".into(),
            from_repo: "my-agent-brain".into(),
            to_repo: "generalagent".into(),
            status: "fail",
            signature: "brain_rule_budget_violation".into(),
            detail: issues.join("; "),
        }
    }
}

pub(crate) fn check_qa_gates_to_ga(qa_cache: &Path, home_qa: &Path) -> EdgeAuditResult {
    let root = if qa_cache.is_dir() {
        qa_cache
    } else if home_qa.is_dir() {
        home_qa
    } else {
        return EdgeAuditResult {
            edge_id: "qa-gates-to-ga".into(),
            from_repo: "qa".into(),
            to_repo: "generalagent".into(),
            status: "degraded",
            signature: "qa_cache_missing".into(),
            detail: "neither z-cache/repos/QA nor <home>/qa found".into(),
        };
    };
    let relman_ok = root.join("packages").join("relman").is_dir();
    let testagent_ok = root.join("packages").join("testagent").is_dir();
    if relman_ok && testagent_ok {
        EdgeAuditResult {
            edge_id: "qa-gates-to-ga".into(),
            from_repo: "qa".into(),
            to_repo: "generalagent".into(),
            status: "pass",
            signature: "ok".into(),
            detail: format!("relman & testagent present under {}", root.display()),
        }
    } else {
        EdgeAuditResult {
            edge_id: "qa-gates-to-ga".into(),
            from_repo: "qa".into(),
            to_repo: "generalagent".into(),
            status: "fail",
            signature: "qa_packages_incomplete".into(),
            detail: format!("relman_ok={relman_ok}, testagent_ok={testagent_ok}"),
        }
    }
}
