//! Phase 2 Cross-Repo Ecosystem RSI engine:
//! - Append-only `HeuristicCard` bus (`rsi_heuristics.jsonl`) with DLP gating and `AutoFaClusterer`.
//! - *GraphMeta* cross-repo handoff contract audit (read-only across all 6 declared edges).
//! - Live Drop-Box proposal staging IPC wrapper enforcing `DropBox-Only`, `QA` monotonicity, and DLP.
//! - Scheduled `ecosystem-rsi-sync` orchestrator combining decision collection + audit + clustering.

use crate::ecosystem_handoffs::{
    check_brain_rules_to_ga, check_ontology_to_ga, check_qa_gates_to_ga,
    check_skillmarts_registry_to_ga, check_xagent_experts_to_cats, check_xagent_experts_to_ga,
};
use crate::ecosystem_topology::{
    collect_remote_decisions, load_or_seed_topology, stage_remote_proposal, StageProposalRequest,
};
use chrono::Utc;
use ga_core::ecosystem::{FileDigestEntry, OwnershipZone};
use ga_core::ledger::FlightRecorder;
use ga_core::privacy::{egress_dlp_check, VaultMap};
use ga_core::rsi::{AutoFaClusterer, CheckerKind, FailureSample};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub const HEURISTICS_FILE: &str = "rsi_heuristics.jsonl";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeuristicCard {
    pub card_id: String,
    pub ts_utc: String,
    pub origin_repo: String,
    #[serde(default)]
    pub handoff_edge: Option<String>,
    pub category: String,
    pub signature: String,
    pub detail: String,
    pub hypothesis: String,
    pub prior_confidence: f64,
    pub distilled_tier: String, // "lint_hook" | "eval_gate" | "skill_rule"
    pub status: String,         // "open" | "resolved" | "refuted"
}

fn infer_distilled_tier(category: &str) -> &'static str {
    let sample = FailureSample {
        id: "probe".into(),
        category: category.to_string(),
        module_path: String::new(),
        signature: "probe".into(),
        detail: String::new(),
    };
    match AutoFaClusterer::cluster_and_distill(&[sample])
        .first()
        .map(|c| c.distilled_checker.kind)
        .unwrap_or(CheckerKind::SkillRule)
    {
        CheckerKind::LintHook => "lint_hook",
        CheckerKind::EvalGate => "eval_gate",
        CheckerKind::SkillRule => "skill_rule",
    }
}

pub fn heuristics_path(data_dir: &Path) -> PathBuf {
    data_dir.join(HEURISTICS_FILE)
}

/// Append a DLP-checked `HeuristicCard` to `<data_dir>/rsi_heuristics.jsonl` (Zero Deletion).
pub fn append_heuristic_card(data_dir: &Path, card: &HeuristicCard) -> Result<(), String> {
    if card.origin_repo.trim().is_empty() || card.signature.trim().is_empty() {
        return Err("origin_repo and signature are required".into());
    }
    if !(0.0..=1.0).contains(&card.prior_confidence) {
        return Err("prior_confidence must be in [0.0, 1.0]".into());
    }
    let dlp_text = format!("{}\n{}\n{}", card.signature, card.detail, card.hypothesis);
    egress_dlp_check(&dlp_text, &VaultMap::default(), &[])
        .map_err(|e| format!("heuristic DLP blocked: {e:?}"))?;

    fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let mut f = OpenOptions::new()
        .create(true)
        .append(true)
        .open(heuristics_path(data_dir))
        .map_err(|e| e.to_string())?;
    let line = serde_json::to_string(card).map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())?;

    if let Ok(mut rec) = FlightRecorder::open(data_dir.join("flight_recorder.jsonl")) {
        let _ = rec.append(
            &card.card_id,
            "ecosystem_heuristic_recorded",
            "ecosystem_rsi",
            json!({
                "origin_repo": card.origin_repo,
                "handoff_edge": card.handoff_edge,
                "category": card.category,
                "distilled_tier": card.distilled_tier,
                "status": card.status,
            }),
        );
    }
    Ok(())
}

pub fn list_heuristic_cards(data_dir: &Path, limit: usize) -> Vec<HeuristicCard> {
    let Ok(raw) = fs::read_to_string(heuristics_path(data_dir)) else {
        return Vec::new();
    };
    let mut cards: Vec<HeuristicCard> = raw
        .lines()
        .filter_map(|l| serde_json::from_str::<HeuristicCard>(l.trim()).ok())
        .collect();
    cards.reverse();
    cards.truncate(limit.clamp(1, 500));
    cards
}

pub fn cluster_open_heuristics(data_dir: &Path) -> Value {
    let open: Vec<HeuristicCard> = list_heuristic_cards(data_dir, 500)
        .into_iter()
        .filter(|c| c.status.eq_ignore_ascii_case("open"))
        .collect();
    let samples: Vec<FailureSample> = open
        .iter()
        .map(|c| FailureSample {
            id: c.card_id.clone(),
            category: c.category.clone(),
            module_path: c
                .handoff_edge
                .clone()
                .unwrap_or_else(|| c.origin_repo.clone()),
            signature: c.signature.clone(),
            detail: c.detail.clone(),
        })
        .collect();
    let clusters = AutoFaClusterer::cluster_and_distill(&samples);
    json!({
        "open_cards": open.len(),
        "cluster_count": clusters.len(),
        "clusters": clusters,
    })
}

pub fn handle_append_heuristic_json(data_dir: &Path, payload: &Value) -> Result<Value, String> {
    let get_s = |k: &str| payload.get(k).and_then(|v| v.as_str()).unwrap_or("").trim();
    let category = {
        let c = get_s("category");
        if c.is_empty() { "behavioral" } else { c }
    };
    let card = HeuristicCard {
        card_id: {
            let id = get_s("card_id");
            if id.is_empty() {
                format!("hc-{}", &Uuid::new_v4().simple().to_string()[..12])
            } else {
                id.to_string()
            }
        },
        ts_utc: Utc::now().to_rfc3339(),
        origin_repo: get_s("origin_repo").to_string(),
        handoff_edge: payload
            .get("handoff_edge")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string),
        category: category.to_string(),
        signature: get_s("signature").to_string(),
        detail: get_s("detail").to_string(),
        hypothesis: get_s("hypothesis").to_string(),
        prior_confidence: payload
            .get("prior_confidence")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.5),
        distilled_tier: infer_distilled_tier(category).to_string(),
        status: {
            let st = get_s("status");
            if matches!(st, "open" | "resolved" | "refuted") {
                st.to_string()
            } else {
                "open".to_string()
            }
        },
    };
    append_heuristic_card(data_dir, &card)?;
    Ok(json!({"ok": true, "card": card}))
}

/// Read-only *GraphMeta* contract audit across all 6 declared cross-repo handoff edges.
pub fn run_handoff_contract_audit(
    data_dir: &Path,
    repo_root: &Path,
    record_failures: bool,
) -> Result<Value, String> {
    let topo = load_or_seed_topology(data_dir, repo_root)?;
    let root_of = |id: &str, cache: bool| -> PathBuf {
        topo.find_repo(id)
            .and_then(|r| if cache { r.cache_root.as_deref() } else { r.local_root.as_deref() })
            .map(PathBuf::from)
            .unwrap_or_default()
    };
    let home_qa = crate::ecosystem_topology::host_home_dir().join("qa");
    let results = vec![
        check_xagent_experts_to_ga(&root_of("xagent", false)),
        check_xagent_experts_to_cats(&root_of("xagent", false), &root_of("ca-ts", true)),
        check_skillmarts_registry_to_ga(data_dir, &root_of("skillmarts", true)),
        check_ontology_to_ga(&root_of("ontologyagent", true)),
        check_brain_rules_to_ga(&root_of("my-agent-brain", false)),
        check_qa_gates_to_ga(&root_of("qa", true), &home_qa),
    ];

    let mut passed = 0usize;
    let mut failed = 0usize;
    let mut degraded = 0usize;
    let mut open_sigs: HashSet<(String, String, String)> = list_heuristic_cards(data_dir, 500)
        .into_iter()
        .filter(|c| c.status == "open")
        .map(|c| {
            (
                c.origin_repo.to_ascii_lowercase(),
                c.handoff_edge.unwrap_or_default().to_ascii_lowercase(),
                c.signature.to_ascii_lowercase(),
            )
        })
        .collect();

    let mut heuristics_added = 0usize;
    for r in &results {
        match r.status {
            "pass" => passed += 1,
            "fail" => {
                failed += 1;
                if record_failures {
                    let key = (
                        r.from_repo.to_ascii_lowercase(),
                        r.edge_id.to_ascii_lowercase(),
                        r.signature.to_ascii_lowercase(),
                    );
                    if open_sigs.insert(key) {
                        let card = HeuristicCard {
                            card_id: format!("hc-{}", &Uuid::new_v4().simple().to_string()[..12]),
                            ts_utc: Utc::now().to_rfc3339(),
                            origin_repo: r.from_repo.clone(),
                            handoff_edge: Some(r.edge_id.clone()),
                            category: "schema".into(),
                            signature: r.signature.clone(),
                            detail: r.detail.clone(),
                            hypothesis: format!(
                                "Repair cross-repo handoff contract '{}' to eliminate silent drift.",
                                r.edge_id
                            ),
                            prior_confidence: 0.8,
                            distilled_tier: infer_distilled_tier("schema").into(),
                            status: "open".into(),
                        };
                        if append_heuristic_card(data_dir, &card).is_ok() {
                            heuristics_added += 1;
                        }
                    }
                }
            }
            _ => degraded += 1,
        }
    }

    if record_failures {
        if let Ok(mut rec) = FlightRecorder::open(data_dir.join("flight_recorder.jsonl")) {
            let _ = rec.append(
                "handoff-audit",
                "ecosystem_handoff_audit",
                "ecosystem_rsi",
                json!({
                    "passed": passed,
                    "failed": failed,
                    "degraded": degraded,
                    "heuristics_added": heuristics_added,
                }),
            );
        }
    }

    Ok(json!({
        "ok": failed == 0,
        "edges_passed": passed,
        "edges_failed": failed,
        "edges_degraded": degraded,
        "heuristics_added": heuristics_added,
        "edges": results,
    }))
}

/// Live Drop-Box staging IPC handler enforcing `DropBox-Only`, `QA` monotonicity, and DLP.
pub fn handle_stage_proposal_json(
    data_dir: &Path,
    repo_root: &Path,
    payload: &Value,
) -> Result<Value, String> {
    let get_s = |k: &str| payload.get(k).and_then(|v| v.as_str()).unwrap_or("").trim();
    let repo_id = get_s("repo_id");
    if repo_id.is_empty() {
        return Err("repo_id is required".into());
    }
    let topo = load_or_seed_topology(data_dir, repo_root)?;
    let entry = topo
        .find_repo(repo_id)
        .ok_or_else(|| format!("unknown repo_id '{repo_id}'"))?;
    let dropbox_dir = if let Some(explicit) = payload.get("dropbox_dir").and_then(|v| v.as_str()) {
        PathBuf::from(explicit.trim())
    } else if entry.ownership_zone == OwnershipZone::RemoteShareOwned {
        let share = entry
            .remote_share_root
            .as_deref()
            .ok_or_else(|| format!("repo '{repo_id}' missing remote_share_root"))?;
        let rel = entry.dropbox_rel.as_deref().unwrap_or(".ga-proposals");
        Path::new(share).join(rel)
    } else {
        return Err(format!(
            "repo '{repo_id}' is not remote_share_owned; explicit dropbox_dir required"
        ));
    };
    let file_digests: Vec<FileDigestEntry> = payload
        .get("file_digests")
        .cloned()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    let req = StageProposalRequest {
        proposal_id: get_s("proposal_id").to_string(),
        repo_id: repo_id.to_string(),
        dropbox_dir,
        base_head_sha: get_s("base_head_sha").to_string(),
        summary: get_s("summary").to_string(),
        patch_text: payload.get("patch_text").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        checklist_md: payload.get("checklist_md").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        verify_cmd: payload.get("verify_cmd").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        file_digests,
    };
    let manifest = stage_remote_proposal(data_dir, repo_root, &req)?;
    Ok(json!({"ok": true, "manifest": manifest}))
}

/// Scheduled `ecosystem-rsi-sync` orchestrator.
pub fn run_ecosystem_rsi_sync(data_dir: &Path, repo_root: &Path, dry_run: bool) -> Value {
    let obs_res = if dry_run {
        json!({"ok": true, "newly_observed": 0, "skipped_dry_run": true})
    } else {
        crate::ecosystem_sync::observe_remote_git_feedback(data_dir, repo_root)
            .unwrap_or_else(|e| json!({"ok": false, "error": e, "newly_observed": 0}))
    };
    let dec_res = if dry_run {
        json!({"ok": true, "newly_ingested": 0, "skipped_dry_run": true})
    } else {
        collect_remote_decisions(data_dir, repo_root)
            .unwrap_or_else(|e| json!({"ok": false, "error": e, "newly_ingested": 0}))
    };
    let audit_res = run_handoff_contract_audit(data_dir, repo_root, !dry_run)
        .unwrap_or_else(|e| json!({"ok": false, "error": e, "edges_passed": 0, "edges_failed": 0, "edges_degraded": 0}));
    let clusters = cluster_open_heuristics(data_dir);
    let ok = obs_res["ok"].as_bool().unwrap_or(false)
        && dec_res["ok"].as_bool().unwrap_or(false)
        && audit_res["ok"].as_bool().unwrap_or(false);
    json!({
        "ok": ok,
        "dry_run": dry_run,
        "sync_outcomes_observed": obs_res["newly_observed"].as_u64().unwrap_or(0),
        "decisions_ingested": dec_res["newly_ingested"].as_u64().unwrap_or(0),
        "edges_passed": audit_res["edges_passed"].as_u64().unwrap_or(0),
        "edges_failed": audit_res["edges_failed"].as_u64().unwrap_or(0),
        "edges_degraded": audit_res["edges_degraded"].as_u64().unwrap_or(0),
        "heuristics_added": audit_res["heuristics_added"].as_u64().unwrap_or(0),
        "open_heuristic_clusters": clusters["cluster_count"].as_u64().unwrap_or(0),
        "edges": audit_res["edges"],
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ga_core::ecosystem::EcosystemTopology;

    fn temp_root(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("ga_eco_rsi_{tag}_{}", Uuid::new_v4().simple()));
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn heuristic_card_roundtrip_dlp_block_and_autofa_clustering() {
        let root = temp_root("hc");
        let data_dir = root.join("data");
        // Secret DLP block
        let leaked = handle_append_heuristic_json(
            &data_dir,
            &json!({
                "origin_repo": "ca-ts",
                "signature": "leak_test",
                "detail": "token ghp_abcdefghijklmnopqrstuvwxyz1234567890 leaked",
                "hypothesis": "should block"
            }),
        );
        assert!(leaked.is_err());

        // Two clean schema cards should cluster together as lint_hook
        for _ in 0..2 {
            handle_append_heuristic_json(
                &data_dir,
                &json!({
                    "origin_repo": "xagent",
                    "handoff_edge": "xagent-experts-to-ga",
                    "category": "schema",
                    "signature": "missing honesty gate header",
                    "detail": "SKILL.md omitted Out-of-Scope",
                    "hypothesis": "enforce header check",
                    "prior_confidence": 0.8
                }),
            )
            .unwrap();
        }
        let cards = list_heuristic_cards(&data_dir, 10);
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0].distilled_tier, "lint_hook");
        let clust = cluster_open_heuristics(&data_dir);
        assert_eq!(clust["cluster_count"], 1);
        assert_eq!(clust["clusters"][0]["count"], 2);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn handoff_audit_catches_withdrawn_zombie_in_catalog_and_passes_when_clean() {
        let root = temp_root("audit");
        let data_dir = root.join("data");
        let repo_root = root.join("GeneralAgent");
        let sm_reg = root.join("z-cache").join("repos").join("SkillMarts").join("registry");
        fs::create_dir_all(&sm_reg).unwrap();
        fs::write(sm_reg.join("reviews.json"), r#"{"skills":{}}"#).unwrap();
        fs::write(sm_reg.join("withdrawn.json"), r#"{"withdrawn":[{"name":"bad-skill"}]}"#).unwrap();

        let cap_dir = data_dir.join("capabilities");
        fs::create_dir_all(&cap_dir).unwrap();
        fs::write(cap_dir.join("capability.v1.json"), r#"{"capabilities":[{"id":"bad-skill"}]}"#).unwrap();

        let topo = EcosystemTopology::default_for_host(
            &root.display().to_string(),
            &repo_root.display().to_string(),
            r"Z:\",
            &root.join("z-cache").display().to_string(),
        );
        fs::write(data_dir.join("ecosystem_topology.v1.json"), serde_json::to_string_pretty(&topo).unwrap()).unwrap();

        let res_fail = run_handoff_contract_audit(&data_dir, &repo_root, true).unwrap();
        assert_eq!(res_fail["edges_failed"], 1);
        assert_eq!(res_fail["heuristics_added"], 1);

        // Remove zombie from catalog -> clean pass for SkillMarts edge
        fs::write(cap_dir.join("capability.v1.json"), r#"{"capabilities":[{"id":"good-skill"}]}"#).unwrap();
        let res_ok = run_handoff_contract_audit(&data_dir, &repo_root, false).unwrap();
        assert_eq!(res_ok["edges_failed"], 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn stage_proposal_ipc_rejects_escape_and_stages_valid_bundle() {
        let root = temp_root("stageipc");
        let data_dir = root.join("data");
        let repo_root = root.join("GeneralAgent");

        let bad = handle_stage_proposal_json(
            &data_dir,
            &repo_root,
            &json!({
                "proposal_id": "p-bad",
                "repo_id": "ca-ts",
                "dropbox_dir": root.join("ca-ts").join("src").display().to_string(),
                "base_head_sha": "abc",
                "summary": "escape",
                "patch_text": "--- a/a\n+++ b/a\n",
                "checklist_md": "- ok",
                "verify_cmd": "echo ok"
            }),
        );
        assert!(bad.is_err());

        let good_dir = root.join("ca-ts").join(".ga-proposals");
        let ok = handle_stage_proposal_json(
            &data_dir,
            &repo_root,
            &json!({
                "proposal_id": "p-ok-1",
                "repo_id": "ca-ts",
                "dropbox_dir": good_dir.display().to_string(),
                "base_head_sha": "deadbeef",
                "summary": "Valid dropbox proposal",
                "patch_text": "--- a/a.ts\n+++ b/a.ts\n+export const x = 1;\n",
                "checklist_md": "# Checklist\n- review\n",
                "verify_cmd": "npm run build"
            }),
        )
        .unwrap();
        assert_eq!(ok["ok"], true);
        assert!(good_dir.join("p-ok-1").join("manifest.json").is_file());
        let _ = fs::remove_dir_all(&root);
    }
}
