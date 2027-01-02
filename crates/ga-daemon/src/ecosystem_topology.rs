//! Host-derived Ecosystem Topology loader, atomic `.ga-proposals/` drop-box stager,
//! and Account B `decision.json` feedback collector (feeding `SkillHone` + `FlightRecorder`).

use crate::cage::read_remote_path_with_timeout;
use crate::capability_lifecycle::record_skillopt_decision;
use chrono::Utc;
use ga_core::ecosystem::{
    check_monotonic_qa_patch, check_remote_share_write_path, EcosystemTopology, FileDigestEntry,
    OwnershipZone, ProposalDecision, ProposalDecisionStatus, ProposalManifest,
    RepoTopologyEntry,
};
use ga_core::ledger::FlightRecorder;
use ga_core::privacy::{egress_dlp_check, VaultMap};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const TOPOLOGY_FILE: &str = "ecosystem_topology.v1.json";
pub const DECISIONS_LEDGER_FILE: &str = "rsi_remote_decisions.jsonl";

fn non_empty_env(name: &str) -> Option<String> {
    env::var(name)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Resolve current user home directory without hardcoding any personal username.
pub fn host_home_dir() -> PathBuf {
    non_empty_env("USERPROFILE")
        .or_else(|| non_empty_env("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn default_z_share_root() -> PathBuf {
    non_empty_env("GA_Z_SHARE_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"Z:\"))
}

pub fn default_z_cache_root() -> PathBuf {
    non_empty_env("GA_Z_CACHE_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| host_home_dir().join("z-cache"))
}

pub fn resolve_z_cache_root() -> String {
    default_z_cache_root().display().to_string()
}

pub fn resolve_xagent_root() -> String {
    non_empty_env("GA_XAGENT_ROOT")
        .unwrap_or_else(|| host_home_dir().join("xagent").display().to_string())
}

pub fn resolve_brain_root() -> String {
    non_empty_env("GA_BRAIN_ROOT")
        .unwrap_or_else(|| host_home_dir().join("my-agent-brain").display().to_string())
}

pub fn resolve_csa_root() -> String {
    non_empty_env("GA_CSA_ROOT")
        .unwrap_or_else(|| host_home_dir().join("CybersecurityAgent").display().to_string())
}

pub fn resolve_skillmarts_root() -> String {
    non_empty_env("GA_SKILLMARTS_ROOT").unwrap_or_else(|| {
        default_z_cache_root()
            .join("repos")
            .join("SkillMarts")
            .display()
            .to_string()
    })
}

pub fn resolve_qa_cache_root() -> String {
    default_z_cache_root()
        .join("repos")
        .join("QA")
        .display()
        .to_string()
}

pub fn resolve_cats_cache_root() -> String {
    default_z_cache_root()
        .join("repos")
        .join("ca-ts")
        .display()
        .to_string()
}

pub fn resolve_ontology_cache_root() -> String {
    non_empty_env("GA_ODCO_REPO").unwrap_or_else(|| {
        default_z_cache_root()
            .join("repos")
            .join("OntologyAgent")
            .display()
            .to_string()
    })
}

pub fn resolve_cats_runner_root() -> String {
    non_empty_env("GA_CATS_RUNNER_ROOT").unwrap_or_else(|| {
        default_z_share_root()
            .join("ca-ts")
            .join(".runner")
            .display()
            .to_string()
    })
}

pub fn default_topology_for_repo(repo_root: &Path) -> EcosystemTopology {
    EcosystemTopology::default_for_host(
        &host_home_dir().display().to_string(),
        &repo_root.display().to_string(),
        &default_z_share_root().display().to_string(),
        &default_z_cache_root().display().to_string(),
    )
}

pub fn topology_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join(TOPOLOGY_FILE)
}

/// Load and strictly validate `<data_dir>/ecosystem_topology.v1.json`, seeding defaults if absent.
pub fn load_or_seed_topology(data_dir: &Path, repo_root: &Path) -> Result<EcosystemTopology, String> {
    let path = topology_file_path(data_dir);
    let topo = if path.is_file() {
        let raw = fs::read_to_string(&path).map_err(|e| format!("read topology failed: {e}"))?;
        serde_json::from_str::<EcosystemTopology>(&raw)
            .map_err(|e| format!("parse topology failed: {e}"))?
    } else {
        let seeded = default_topology_for_repo(repo_root);
        let _ = fs::create_dir_all(data_dir);
        let tmp = data_dir.join(format!("{TOPOLOGY_FILE}.tmp"));
        let body = serde_json::to_string_pretty(&seeded).map_err(|e| e.to_string())?;
        fs::write(&tmp, body).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
        seeded
    };
    topo.validate().map_err(|errs| errs.join("; "))?;
    Ok(topo)
}

/// Canonical LF-normalized SHA-256 digest matching `scripts/apply_ga_proposal.ps1`.
pub fn compute_bundle_sha256(patch: &str, checklist: &str, verify_cmd: &str) -> String {
    let p = patch.replace("\r\n", "\n");
    let c = checklist.replace("\r\n", "\n");
    let v = verify_cmd.replace("\r\n", "\n");
    let canonical = format!("changes.patch\n{p}\nAPPLY_CHECKLIST.md\n{c}\nverify_cmd.txt\n{v}");
    let mut h = Sha256::new();
    h.update(canonical.as_bytes());
    hex::encode(h.finalize())
}

fn atomic_write_utf8(path: &Path, content: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("missing parent directory for {}", path.display()))?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let tmp = parent.join(format!("{file_name}.tmp"));
    fs::write(&tmp, content.as_bytes()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[derive(Debug, Clone)]
pub struct StageProposalRequest {
    pub proposal_id: String,
    pub repo_id: String,
    pub dropbox_dir: PathBuf,
    pub base_head_sha: String,
    pub summary: String,
    pub patch_text: String,
    pub checklist_md: String,
    pub verify_cmd: String,
    pub file_digests: Vec<FileDigestEntry>,
}

/// Atomically stage a reviewable proposal bundle under `.ga-proposals/<proposal_id>/`.
pub fn stage_remote_proposal(
    data_dir: &Path,
    repo_root: &Path,
    req: &StageProposalRequest,
) -> Result<ProposalManifest, String> {
    let pid = req.proposal_id.trim();
    if pid.is_empty()
        || !pid
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("proposal_id must be non-empty ASCII alphanumeric, '-', or '_'".into());
    }
    let topo = load_or_seed_topology(data_dir, repo_root)?;
    let entry = topo
        .find_repo(&req.repo_id)
        .ok_or_else(|| format!("unknown repo_id '{}'", req.repo_id))?;

    let bundle_dir = req.dropbox_dir.join(pid);
    check_remote_share_write_path(&bundle_dir.join("manifest.json").display().to_string(), &topo)?;
    // Always enforce drop-box folder naming even when staging into a temp dir during tests.
    let norm_dropbox = req.dropbox_dir.display().to_string().replace('/', "\\").to_ascii_lowercase();
    if !norm_dropbox.contains("\\.ga-proposals") && !norm_dropbox.ends_with(".ga-proposals") {
        return Err("dropbox-only blocked: staging directory must reside under .ga-proposals".into());
    }

    if entry.repo_id.eq_ignore_ascii_case("qa") {
        check_monotonic_qa_patch(&req.patch_text)?;
    }

    let dlp_text = format!("{}\n{}", req.summary, req.checklist_md);
    egress_dlp_check(&dlp_text, &VaultMap::default(), &[])
        .map_err(|e| format!("proposal DLP blocked: {e:?}"))?;

    let patch_lf = req.patch_text.replace("\r\n", "\n");
    let checklist_lf = req.checklist_md.replace("\r\n", "\n");
    let verify_lf = req.verify_cmd.replace("\r\n", "\n");
    let bundle_sha256 = compute_bundle_sha256(&patch_lf, &checklist_lf, &verify_lf);

    let manifest = ProposalManifest {
        proposal_id: pid.to_string(),
        repo_id: entry.repo_id.clone(),
        base_head_sha: req.base_head_sha.trim().to_string(),
        created_at_utc: Utc::now().to_rfc3339(),
        source_zone: "account_a".into(),
        target_zone: entry.github_account_zone.clone(),
        summary: req.summary.trim().to_string(),
        file_digests: req.file_digests.clone(),
        bundle_sha256,
    };

    atomic_write_utf8(&bundle_dir.join("changes.patch"), &patch_lf)?;
    atomic_write_utf8(&bundle_dir.join("APPLY_CHECKLIST.md"), &checklist_lf)?;
    atomic_write_utf8(&bundle_dir.join("verify_cmd.txt"), &verify_lf)?;
    let manifest_json = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
    atomic_write_utf8(&bundle_dir.join("manifest.json"), &manifest_json)?;

    if let Ok(mut rec) = FlightRecorder::open(data_dir.join("flight_recorder.jsonl")) {
        let _ = rec.append(
            pid,
            "ecosystem_proposal_staged",
            "ecosystem_topology",
            json!({
                "repo_id": manifest.repo_id,
                "bundle_sha256": manifest.bundle_sha256,
                "target_zone": manifest.target_zone,
            }),
        );
    }
    Ok(manifest)
}

fn load_ingested_decision_ids(ledger_path: &Path) -> HashSet<String> {
    let mut ids = HashSet::new();
    let Ok(raw) = fs::read_to_string(ledger_path) else {
        return ids;
    };
    for line in raw.lines() {
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        if let Ok(v) = serde_json::from_str::<ProposalDecision>(t) {
            ids.insert(format!("{}:{}", v.repo_id.to_ascii_lowercase(), v.proposal_id));
        }
    }
    ids
}

fn append_decision_jsonl(ledger_path: &Path, decision: &ProposalDecision) -> Result<(), String> {
    if let Some(parent) = ledger_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(ledger_path)
        .map_err(|e| e.to_string())?;
    let line = serde_json::to_string(decision).map_err(|e| e.to_string())?;
    writeln!(file, "{line}").map_err(|e| e.to_string())
}

fn collect_decisions_from_dir(
    proposals_dir: &Path,
    use_smb_timeout: bool,
    data_dir: &Path,
    ledger_path: &Path,
    seen: &mut HashSet<String>,
    ingested: &mut Vec<ProposalDecision>,
) {
    let Ok(entries) = fs::read_dir(proposals_dir) else {
        return;
    };
    for ent in entries.flatten() {
        let pdir = ent.path();
        if !pdir.is_dir() {
            continue;
        }
        let dpath = pdir.join("decision.json");
        let raw_opt = if use_smb_timeout {
            read_remote_path_with_timeout(dpath, Duration::from_secs(3)).ok()
        } else {
            fs::read_to_string(&dpath).ok()
        };
        let Some(raw) = raw_opt else {
            continue;
        };
        let Ok(dec) = serde_json::from_str::<ProposalDecision>(&raw) else {
            continue;
        };
        let key = format!("{}:{}", dec.repo_id.to_ascii_lowercase(), dec.proposal_id);
        if seen.contains(&key) {
            continue;
        }
        if append_decision_jsonl(ledger_path, &dec).is_err() {
            continue;
        }
        seen.insert(key);
        if matches!(
            dec.status,
            ProposalDecisionStatus::Rejected | ProposalDecisionStatus::SupersededDrift
        ) {
            let tag = match dec.status {
                ProposalDecisionStatus::Rejected => "REMOTE_REJECTED",
                ProposalDecisionStatus::SupersededDrift => "REMOTE_SUPERSEDED_DRIFT",
                ProposalDecisionStatus::Merged => "REMOTE_MERGED",
            };
            record_skillopt_decision(
                data_dir,
                &format!("repo:{}", dec.repo_id),
                tag,
                dec.merged_commit_sha.as_deref().unwrap_or(""),
                vec![dec.reviewer_reason.clone()],
                &format!(
                    "Account B decision for proposal '{}' on repo '{}': {}",
                    dec.proposal_id, dec.repo_id, dec.reviewer_reason
                ),
            );
        }
        if let Ok(mut rec) = FlightRecorder::open(data_dir.join("flight_recorder.jsonl")) {
            let _ = rec.append(
                &dec.proposal_id,
                "ecosystem_decision_ingested",
                "ecosystem_topology",
                json!({
                    "repo_id": dec.repo_id,
                    "status": dec.status,
                    "account_zone": dec.account_zone,
                }),
            );
        }
        ingested.push(dec);
    }
}

/// Collect Account B `decision.json` verdicts from cached (and optionally online) `.ga-proposals/`.
pub fn collect_remote_decisions(data_dir: &Path, repo_root: &Path) -> Result<Value, String> {
    let topo = load_or_seed_topology(data_dir, repo_root)?;
    let ledger_path = data_dir.join(DECISIONS_LEDGER_FILE);
    let mut seen = load_ingested_decision_ids(&ledger_path);
    let mut ingested = Vec::new();
    let skip_remote = env::var("GA_ISOLATED_TEST_MODE").as_deref() == Ok("1");

    for r in &topo.repos {
        if r.ownership_zone != OwnershipZone::RemoteShareOwned {
            continue;
        }
        let dropbox_rel = r.dropbox_rel.as_deref().unwrap_or(".ga-proposals");
        if let Some(cache) = &r.cache_root {
            let pdir = Path::new(cache).join(dropbox_rel);
            if pdir.is_dir() {
                collect_decisions_from_dir(&pdir, false, data_dir, &ledger_path, &mut seen, &mut ingested);
            }
        }
        if !skip_remote {
            if let Some(share) = &r.remote_share_root {
                let pdir = Path::new(share).join(dropbox_rel);
                if remote_dir_exists_with_timeout(&pdir, Duration::from_secs(2)) {
                    collect_decisions_from_dir(&pdir, true, data_dir, &ledger_path, &mut seen, &mut ingested);
                }
            }
        }
    }

    Ok(json!({
        "ok": true,
        "newly_ingested": ingested.len(),
        "total_recorded": seen.len(),
        "decisions": ingested,
    }))
}

fn remote_dir_exists_with_timeout(path: &Path, timeout: Duration) -> bool {
    let p = path.to_path_buf();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(p.is_dir());
    });
    rx.recv_timeout(timeout).unwrap_or(false)
}

fn count_pending_proposals(entry: &RepoTopologyEntry) -> usize {
    let Some(cache) = &entry.cache_root else {
        return 0;
    };
    let rel = entry.dropbox_rel.as_deref().unwrap_or(".ga-proposals");
    let dir = Path::new(cache).join(rel);
    let Ok(rd) = fs::read_dir(&dir) else {
        return 0;
    };
    rd.flatten()
        .filter(|e| e.path().is_dir() && e.path().join("manifest.json").is_file() && !e.path().join("decision.json").is_file())
        .count()
}

pub fn build_topology_status(data_dir: &Path, repo_root: &Path) -> Result<Value, String> {
    let topo = load_or_seed_topology(data_dir, repo_root)?;
    let ledger_path = data_dir.join(DECISIONS_LEDGER_FILE);
    let decisions_count = load_ingested_decision_ids(&ledger_path).len();
    let repo_status: Vec<Value> = topo
        .repos
        .iter()
        .map(|r| {
            let local_exists = r.local_root.as_deref().map(|p| Path::new(p).is_dir()).unwrap_or(false);
            let cache_exists = r.cache_root.as_deref().map(|p| Path::new(p).is_dir()).unwrap_or(false);
            json!({
                "repo_id": r.repo_id,
                "ownership_zone": r.ownership_zone,
                "github_account_zone": r.github_account_zone,
                "trust_zone": r.trust_zone,
                "mutation_policy": r.mutation_policy,
                "local_exists": local_exists,
                "cache_exists": cache_exists,
                "pending_proposals_count": count_pending_proposals(r),
                "has_heldout_eval": r.heldout_eval_cmd.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false),
                "error_budget_4w": r.error_budget_4w,
            })
        })
        .collect();
    Ok(json!({
        "ok": true,
        "schema_version": topo.schema_version,
        "topology_path": topology_file_path(data_dir).display().to_string(),
        "repo_count": topo.repos.len(),
        "handoff_edge_count": topo.handoff_edges.len(),
        "decisions_ingested_count": decisions_count,
        "repos": repo_status,
        "handoff_edges": topo.handoff_edges,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn temp_dir(tag: &str) -> PathBuf {
        let p = env::temp_dir().join(format!("ga_eco_{tag}_{}", Uuid::new_v4().simple()));
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn seed_validate_and_stage_proposal_roundtrip() {
        let root = temp_dir("stage");
        let data_dir = root.join("data");
        let repo_root = root.join("GeneralAgent");
        let topo = load_or_seed_topology(&data_dir, &repo_root).unwrap();
        assert_eq!(topo.repos.len(), 8);
        assert!(topology_file_path(&data_dir).is_file());

        // Reject writing outside .ga-proposals
        let bad_req = StageProposalRequest {
            proposal_id: "prop-bad".into(),
            repo_id: "ca-ts".into(),
            dropbox_dir: root.join("src"),
            base_head_sha: "abc123".into(),
            summary: "Direct write attempt".into(),
            patch_text: "--- a/x.ts\n+++ b/x.ts\n".into(),
            checklist_md: "- check".into(),
            verify_cmd: "npm run build".into(),
            file_digests: vec![],
        };
        assert!(stage_remote_proposal(&data_dir, &repo_root, &bad_req).is_err());

        // Reject QA test-deleting patch
        let qa_bad = StageProposalRequest {
            proposal_id: "prop-qa-bad".into(),
            repo_id: "qa".into(),
            dropbox_dir: root.join("qa").join(".ga-proposals"),
            base_head_sha: "abc123".into(),
            summary: "Remove test".into(),
            patch_text: "--- a/t.py\n+++ b/t.py\n-def test_guard():\n-    assert check_a()\n".into(),
            checklist_md: "- verify".into(),
            verify_cmd: "pytest".into(),
            file_digests: vec![],
        };
        assert!(stage_remote_proposal(&data_dir, &repo_root, &qa_bad).is_err());

        // Stage valid proposal into temp .ga-proposals
        let dropbox = root.join("ca-ts").join(".ga-proposals");
        let ok_req = StageProposalRequest {
            proposal_id: "prop-001".into(),
            repo_id: "ca-ts".into(),
            dropbox_dir: dropbox.clone(),
            base_head_sha: "deadbeef".into(),
            summary: "Tighten action title lint".into(),
            patch_text: "--- a/a.ts\n+++ b/a.ts\n+const ok = true;\n".into(),
            checklist_md: "# Checklist\n- Review diff\n".into(),
            verify_cmd: "npm run build".into(),
            file_digests: vec![],
        };
        let manifest = stage_remote_proposal(&data_dir, &repo_root, &ok_req).unwrap();
        let expected = compute_bundle_sha256(&ok_req.patch_text, &ok_req.checklist_md, &ok_req.verify_cmd);
        assert_eq!(manifest.bundle_sha256, expected);
        assert!(dropbox.join("prop-001").join("manifest.json").is_file());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collect_decisions_ingests_reject_into_skillhone_and_deduplicates() {
        let root = temp_dir("collect");
        let data_dir = root.join("data");
        let repo_root = root.join("GeneralAgent");
        let cache_cats = root.join("z-cache").join("repos").join("ca-ts");
        let pdir = cache_cats.join(".ga-proposals").join("prop-r1");
        fs::create_dir_all(&pdir).unwrap();

        let mut topo = EcosystemTopology::default_for_host(
            &root.display().to_string(),
            &repo_root.display().to_string(),
            r"Z:\",
            &root.join("z-cache").display().to_string(),
        );
        topo.repos.iter_mut().find(|r| r.repo_id == "ca-ts").unwrap().remote_share_root = None;
        fs::create_dir_all(&data_dir).unwrap();
        fs::write(topology_file_path(&data_dir), serde_json::to_string_pretty(&topo).unwrap()).unwrap();

        let dec = ProposalDecision {
            proposal_id: "prop-r1".into(),
            repo_id: "ca-ts".into(),
            status: ProposalDecisionStatus::Rejected,
            reviewer_reason: "Broke fixed template header".into(),
            merged_commit_sha: None,
            decided_at_utc: Utc::now().to_rfc3339(),
            account_zone: "account_b".into(),
        };
        fs::write(pdir.join("decision.json"), serde_json::to_string_pretty(&dec).unwrap()).unwrap();

        let first = collect_remote_decisions(&data_dir, &repo_root).unwrap();
        assert_eq!(first["newly_ingested"], 1);
        let second = collect_remote_decisions(&data_dir, &repo_root).unwrap();
        assert_eq!(second["newly_ingested"], 0);
        assert_eq!(second["total_recorded"], 1);

        let history = fs::read_to_string(data_dir.join("capabilities").join("decision_history.jsonl")).unwrap();
        assert!(history.contains("REMOTE_REJECTED"));
        assert!(history.contains("Broke fixed template header"));
        let _ = fs::remove_dir_all(&root);
    }
}
