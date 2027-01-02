//! Pure deterministic Dual-Zone Ecosystem Topology & Split-Ownership RSI guards (zero I/O).
//!
//! Enforces strict safety invariants across two Windows machines and two GitHub accounts:
//! - Zone A (`LocalOwned`, Machine A, Account A): `generalagent`, `xagent`, `my-agent-brain`, `cybersecurityagent`.
//! - Zone B (`RemoteShareOwned`, Machine B via SMB `Z:\`, Account B): `skillmarts`, `ontologyagent`, `ca-ts`, `qa`.
//!
//! Invariants:
//! 1. **Zero-Git-On-Z**: blocks mutating `git` commands targeting `Z:\`, `z-cache/repos/*`,
//!    or any `RemoteShareOwned` root/cache path (while permitting read-only inspection).
//! 2. **DropBox-Only**: restricts writes under any `RemoteShareOwned` share root strictly
//!    to `<share_root>/.ga-proposals/` and `<share_root>/.runner/inbox/`, rejecting `..` traversal.
//! 3. **QA Separation of Powers**: `qa` must stay `MonotonicProposalOnly` or `ReadOnlyJudge`,
//!    and `check_monotonic_qa_patch` rejects patches that delete files or weaken test/assert counts.
//! 4. **RSIBench Held-Out Requirement**: `AutoWorktree` requires a non-empty `heldout_eval_cmd`.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

pub const ECOSYSTEM_SCHEMA_VERSION: &str = "ecosystem_topology.v1";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OwnershipZone {
    LocalOwned,
    RemoteShareOwned,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrustZone {
    PersonalIp,
    CorpIsolated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MutationPolicy {
    AutoWorktree,
    ProposalOnly,
    MonotonicProposalOnly,
    ReadOnlyJudge,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProposalDecisionStatus {
    Merged,
    Rejected,
    SupersededDrift,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HandoffEdge {
    pub edge_id: String,
    pub from_repo: String,
    pub to_repo: String,
    pub artifact_glob: String,
    pub contract_kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RepoTopologyEntry {
    pub repo_id: String,
    pub ownership_zone: OwnershipZone,
    pub github_account_zone: String,
    pub trust_zone: TrustZone,
    pub mutation_policy: MutationPolicy,
    pub local_root: Option<String>,
    pub remote_share_root: Option<String>,
    pub cache_root: Option<String>,
    pub dropbox_rel: Option<String>,
    pub dev_eval_cmd: Option<String>,
    pub heldout_eval_cmd: Option<String>,
    pub error_budget_4w: f64,
    pub role: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EcosystemTopology {
    pub schema_version: String,
    pub repos: Vec<RepoTopologyEntry>,
    pub handoff_edges: Vec<HandoffEdge>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileDigestEntry {
    pub rel_path: String,
    pub pre_sha256: String,
    pub post_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProposalManifest {
    pub proposal_id: String,
    pub repo_id: String,
    pub base_head_sha: String,
    pub created_at_utc: String,
    pub source_zone: String,
    pub target_zone: String,
    pub summary: String,
    pub file_digests: Vec<FileDigestEntry>,
    pub bundle_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProposalDecision {
    pub proposal_id: String,
    pub repo_id: String,
    pub status: ProposalDecisionStatus,
    pub reviewer_reason: String,
    #[serde(default)]
    pub merged_commit_sha: Option<String>,
    pub decided_at_utc: String,
    pub account_zone: String,
}

fn join_win(base: &str, child: &str) -> String {
    let trimmed = base.trim_end_matches(|c| c == '\\' || c == '/');
    let rel = child.trim_start_matches(|c| c == '\\' || c == '/');
    if trimmed.is_empty() {
        rel.to_string()
    } else {
        format!("{trimmed}\\{rel}")
    }
}

fn normalize_path_key(raw: &str) -> String {
    let mut s = raw
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .replace('/', "\\")
        .to_ascii_lowercase();
    while s.contains("\\\\") {
        s = s.replace("\\\\", "\\");
    }
    if s.len() > 3 {
        s = s.trim_end_matches('\\').to_string();
    }
    s
}

fn has_traversal_segment(raw: &str) -> bool {
    raw.replace('/', "\\")
        .split('\\')
        .any(|seg| seg.trim().trim_matches('"').trim_matches('\'') == "..")
}

fn is_under_prefix(candidate: &str, prefix: &str) -> bool {
    let c = normalize_path_key(candidate);
    let p = normalize_path_key(prefix);
    if p.is_empty() {
        return false;
    }
    if c == p {
        return true;
    }
    if p.ends_with('\\') {
        c.starts_with(&p)
    } else {
        c.starts_with(&format!("{p}\\"))
    }
}

impl EcosystemTopology {
    /// Seed the default 8-repository Dual-Zone topology derived purely from host root strings.
    pub fn default_for_host(
        home_dir: &str,
        ga_repo_root: &str,
        z_share_root: &str,
        z_cache_root: &str,
    ) -> Self {
        let repos = vec![
            RepoTopologyEntry {
                repo_id: "generalagent".into(),
                ownership_zone: OwnershipZone::LocalOwned,
                github_account_zone: "account_a".into(),
                trust_zone: TrustZone::PersonalIp,
                mutation_policy: MutationPolicy::AutoWorktree,
                local_root: Some(ga_repo_root.to_string()),
                remote_share_root: None,
                cache_root: None,
                dropbox_rel: None,
                dev_eval_cmd: Some("cargo test --workspace".into()),
                heldout_eval_cmd: Some("python eval/check_stage0.py".into()),
                error_budget_4w: 0.05,
                role: "Control plane, Meta-Harness RSI engine, SkillOpt, BrierBrake, FlightRecorder".into(),
            },
            RepoTopologyEntry {
                repo_id: "xagent".into(),
                ownership_zone: OwnershipZone::LocalOwned,
                github_account_zone: "account_a".into(),
                trust_zone: TrustZone::PersonalIp,
                mutation_policy: MutationPolicy::AutoWorktree,
                local_root: Some(join_win(home_dir, "xagent")),
                remote_share_root: None,
                cache_root: None,
                dropbox_rel: None,
                dev_eval_cmd: Some("python scripts/build_multi_agent_packages.py --check".into()),
                heldout_eval_cmd: Some("python scripts/eval_book_expert.py".into()),
                error_budget_4w: 0.05,
                role: "Knowledge corpus and compiled book-backed expert services".into(),
            },
            RepoTopologyEntry {
                repo_id: "my-agent-brain".into(),
                ownership_zone: OwnershipZone::LocalOwned,
                github_account_zone: "account_a".into(),
                trust_zone: TrustZone::PersonalIp,
                mutation_policy: MutationPolicy::ProposalOnly,
                local_root: Some(join_win(home_dir, "my-agent-brain")),
                remote_share_root: None,
                cache_root: None,
                dropbox_rel: None,
                dev_eval_cmd: Some("python -m pytest tests".into()),
                heldout_eval_cmd: None,
                error_budget_4w: 0.05,
                role: "Cross-machine behavioral heuristic memory & SkillOpt-Sleep replay gate".into(),
            },
            RepoTopologyEntry {
                repo_id: "cybersecurityagent".into(),
                ownership_zone: OwnershipZone::LocalOwned,
                github_account_zone: "account_a".into(),
                trust_zone: TrustZone::PersonalIp,
                mutation_policy: MutationPolicy::ReadOnlyJudge,
                local_root: Some(join_win(home_dir, "CybersecurityAgent")),
                remote_share_root: None,
                cache_root: None,
                dropbox_rel: None,
                dev_eval_cmd: None,
                heldout_eval_cmd: None,
                error_budget_4w: 0.0,
                role: "Independent adversarial security red-team judge (veto authority)".into(),
            },
            RepoTopologyEntry {
                repo_id: "skillmarts".into(),
                ownership_zone: OwnershipZone::RemoteShareOwned,
                github_account_zone: "account_b".into(),
                trust_zone: TrustZone::CorpIsolated,
                mutation_policy: MutationPolicy::ProposalOnly,
                local_root: None,
                remote_share_root: Some(join_win(z_share_root, "SkillMarts")),
                cache_root: Some(join_win(z_cache_root, "repos\\SkillMarts")),
                dropbox_rel: Some(".ga-proposals".into()),
                dev_eval_cmd: None,
                heldout_eval_cmd: None,
                error_budget_4w: 0.05,
                role: "Dynamic capability registry (reviews.json, withdrawn.json)".into(),
            },
            RepoTopologyEntry {
                repo_id: "ontologyagent".into(),
                ownership_zone: OwnershipZone::RemoteShareOwned,
                github_account_zone: "account_b".into(),
                trust_zone: TrustZone::CorpIsolated,
                mutation_policy: MutationPolicy::ProposalOnly,
                local_root: None,
                remote_share_root: Some(join_win(z_share_root, "OntologyAgent")),
                cache_root: Some(join_win(z_cache_root, "repos\\OntologyAgent")),
                dropbox_rel: Some(".ga-proposals".into()),
                dev_eval_cmd: None,
                heldout_eval_cmd: None,
                error_budget_4w: 0.05,
                role: "Federated schema and ontology layer (odco)".into(),
            },
            RepoTopologyEntry {
                repo_id: "ca-ts".into(),
                ownership_zone: OwnershipZone::RemoteShareOwned,
                github_account_zone: "account_b".into(),
                trust_zone: TrustZone::CorpIsolated,
                mutation_policy: MutationPolicy::ProposalOnly,
                local_root: None,
                remote_share_root: Some(join_win(z_share_root, "ca-ts")),
                cache_root: Some(join_win(z_cache_root, "repos\\ca-ts")),
                dropbox_rel: Some(".ga-proposals".into()),
                dev_eval_cmd: Some("npm run build".into()),
                heldout_eval_cmd: None,
                error_budget_4w: 0.05,
                role: "Real-world delivery workbench and held-out TRA verifyTraSpec oracle".into(),
            },
            RepoTopologyEntry {
                repo_id: "qa".into(),
                ownership_zone: OwnershipZone::RemoteShareOwned,
                github_account_zone: "account_b".into(),
                trust_zone: TrustZone::CorpIsolated,
                mutation_policy: MutationPolicy::MonotonicProposalOnly,
                local_root: None,
                remote_share_root: Some(join_win(z_share_root, "QA")),
                cache_root: Some(join_win(z_cache_root, "repos\\QA")),
                dropbox_rel: Some(".ga-proposals".into()),
                dev_eval_cmd: None,
                heldout_eval_cmd: None,
                error_budget_4w: 0.0,
                role: "Independent verifier (testagent + relman); monotonic tightening only".into(),
            },
        ];

        let handoff_edges = vec![
            HandoffEdge {
                edge_id: "xagent-experts-to-ga".into(),
                from_repo: "xagent".into(),
                to_repo: "generalagent".into(),
                artifact_glob: "experts/*/expert_pack.json".into(),
                contract_kind: "capability_catalog".into(),
            },
            HandoffEdge {
                edge_id: "xagent-experts-to-cats".into(),
                from_repo: "xagent".into(),
                to_repo: "ca-ts".into(),
                artifact_glob: "experts/consulting_slide_craft/*".into(),
                contract_kind: "tra_expert_pack".into(),
            },
            HandoffEdge {
                edge_id: "skillmarts-registry-to-ga".into(),
                from_repo: "skillmarts".into(),
                to_repo: "generalagent".into(),
                artifact_glob: "registry/{reviews,withdrawn}.json".into(),
                contract_kind: "skill_admission_registry".into(),
            },
            HandoffEdge {
                edge_id: "ontology-to-ga".into(),
                from_repo: "ontologyagent".into(),
                to_repo: "generalagent".into(),
                artifact_glob: "odco_mcp_schema".into(),
                contract_kind: "federated_kb_mcp".into(),
            },
            HandoffEdge {
                edge_id: "brain-rules-to-ga".into(),
                from_repo: "my-agent-brain".into(),
                to_repo: "generalagent".into(),
                artifact_glob: "core/rules/*.md".into(),
                contract_kind: "behavioral_heuristics".into(),
            },
            HandoffEdge {
                edge_id: "qa-gates-to-ga".into(),
                from_repo: "qa".into(),
                to_repo: "generalagent".into(),
                artifact_glob: "packages/{relman,testagent}/**".into(),
                contract_kind: "independent_judge".into(),
            },
        ];

        Self {
            schema_version: ECOSYSTEM_SCHEMA_VERSION.into(),
            repos,
            handoff_edges,
        }
    }

    pub fn find_repo(&self, repo_id: &str) -> Option<&RepoTopologyEntry> {
        self.repos
            .iter()
            .find(|r| r.repo_id.eq_ignore_ascii_case(repo_id.trim()))
    }

    /// Fail-closed validation of schema, ownership split, held-out eval gate, and QA separation.
    pub fn validate(&self) -> Result<(), Vec<String>> {
        let mut errs = Vec::new();
        if self.schema_version != ECOSYSTEM_SCHEMA_VERSION {
            errs.push(format!(
                "unsupported schema_version '{}', expected '{}'",
                self.schema_version, ECOSYSTEM_SCHEMA_VERSION
            ));
        }

        let mut seen = BTreeSet::new();
        for r in &self.repos {
            let id = r.repo_id.trim().to_ascii_lowercase();
            if id.is_empty() {
                errs.push("repo_id must be non-empty".into());
                continue;
            }
            if !seen.insert(id.clone()) {
                errs.push(format!("duplicate repo_id '{id}'"));
            }
            if r.ownership_zone == OwnershipZone::RemoteShareOwned {
                if r.mutation_policy == MutationPolicy::AutoWorktree {
                    errs.push(format!(
                        "remote_share_owned repo '{id}' cannot use auto_worktree"
                    ));
                }
                if r.cache_root
                    .as_deref()
                    .map(str::trim)
                    .unwrap_or("")
                    .is_empty()
                {
                    errs.push(format!(
                        "remote_share_owned repo '{id}' requires non-empty cache_root"
                    ));
                }
                let dropbox = r.dropbox_rel.as_deref().unwrap_or("").replace('/', "\\");
                if !dropbox.starts_with(".ga-proposals") {
                    errs.push(format!(
                        "remote_share_owned repo '{id}' dropbox_rel must start with '.ga-proposals'"
                    ));
                }
            }
            if r.mutation_policy == MutationPolicy::AutoWorktree
                && r.heldout_eval_cmd
                    .as_deref()
                    .map(str::trim)
                    .unwrap_or("")
                    .is_empty()
            {
                errs.push(format!(
                    "auto_worktree repo '{id}' requires non-empty heldout_eval_cmd (RSIBench gate)"
                ));
            }
            if id == "qa"
                && !matches!(
                    r.mutation_policy,
                    MutationPolicy::MonotonicProposalOnly | MutationPolicy::ReadOnlyJudge
                )
            {
                errs.push(
                    "repo 'qa' must be monotonic_proposal_only or read_only_judge".into(),
                );
            }
            if !(0.0..=1.0).contains(&r.error_budget_4w) {
                errs.push(format!(
                    "repo '{id}' error_budget_4w must be in [0.0, 1.0]"
                ));
            }
        }

        for edge in &self.handoff_edges {
            if !seen.contains(&edge.from_repo.trim().to_ascii_lowercase()) {
                errs.push(format!(
                    "handoff_edge '{}' references unknown from_repo '{}'",
                    edge.edge_id, edge.from_repo
                ));
            }
            if !seen.contains(&edge.to_repo.trim().to_ascii_lowercase()) {
                errs.push(format!(
                    "handoff_edge '{}' references unknown to_repo '{}'",
                    edge.edge_id, edge.to_repo
                ));
            }
        }

        if errs.is_empty() {
            Ok(())
        } else {
            Err(errs)
        }
    }
}

fn path_targets_protected_remote(path: &str, topology: &EcosystemTopology) -> bool {
    let norm = normalize_path_key(path);
    if norm.starts_with("z:\\") || norm == "z:" || norm.contains("\\z-cache\\repos") || norm.ends_with("\\z-cache\\repos") {
        return true;
    }
    for r in &topology.repos {
        if r.ownership_zone != OwnershipZone::RemoteShareOwned {
            continue;
        }
        if let Some(share) = &r.remote_share_root {
            if is_under_prefix(&norm, share) {
                return true;
            }
        }
        if let Some(cache) = &r.cache_root {
            if is_under_prefix(&norm, cache) {
                return true;
            }
        }
    }
    false
}

fn tokenize_shell_simple(cmd_line: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for ch in cmd_line.chars() {
        match quote {
            Some(q) if ch == q => {
                quote = None;
            }
            Some(_) => cur.push(ch),
            None if ch == '"' || ch == '\'' => {
                quote = Some(ch);
            }
            None if ch.is_whitespace() => {
                if !cur.is_empty() {
                    tokens.push(std::mem::take(&mut cur));
                }
            }
            None => cur.push(ch),
        }
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }
    tokens
}

fn is_mutating_git_invocation(tokens: &[String]) -> Option<String> {
    let mut i = 0;
    while i < tokens.len() {
        let base = tokens[i]
            .replace('/', "\\")
            .rsplit('\\')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        if base == "git" || base == "git.exe" {
            let mut j = i + 1;
            let mut sub: Option<String> = None;
            let mut sub_args: Vec<String> = Vec::new();
            while j < tokens.len() {
                let t = &tokens[j];
                if t == ";" || t == "&&" || t == "||" || t == "|" {
                    break;
                }
                if sub.is_none() {
                    if t == "-C" || t == "-c" || t == "--git-dir" || t == "--work-tree" {
                        j += 2;
                        continue;
                    }
                    if t.starts_with("--git-dir=") || t.starts_with("--work-tree=") {
                        j += 1;
                        continue;
                    }
                    if t.starts_with('-') {
                        j += 1;
                        continue;
                    }
                    sub = Some(t.to_ascii_lowercase());
                } else {
                    sub_args.push(t.to_string());
                }
                j += 1;
            }
            if let Some(cmd) = sub {
                const BLOCKED: &[&str] = &[
                    "commit", "push", "fetch", "pull", "checkout", "switch", "worktree",
                    "reset", "merge", "rebase", "cherry-pick", "tag", "config", "remote",
                    "add", "rm", "mv", "stash", "gc", "clean", "am", "apply",
                ];
                if BLOCKED.contains(&cmd.as_str()) {
                    return Some(cmd);
                }
                if cmd == "branch"
                    && sub_args.iter().any(|a| {
                        matches!(
                            a.as_str(),
                            "-d" | "-D" | "-m" | "-M" | "--delete" | "--move"
                        )
                    })
                {
                    return Some("branch (destructive)".into());
                }
            }
            i = j;
            continue;
        }
        i += 1;
    }
    None
}

/// **Zero-Git-On-Z** invariant: block mutating `git` commands targeting `Z:\`,
/// `z-cache\repos\`, or any `RemoteShareOwned` root/cache path.
pub fn check_git_command_on_path(
    cmd_line: &str,
    cwd: &str,
    topology: &EcosystemTopology,
) -> Result<(), String> {
    let tokens = tokenize_shell_simple(cmd_line);
    let Some(mut_sub) = is_mutating_git_invocation(&tokens) else {
        return Ok(());
    };
    let mut targets_remote = path_targets_protected_remote(cwd, topology);
    if !targets_remote {
        let mut i = 0;
        while i < tokens.len() {
            let t = &tokens[i];
            if (t == "-C" || t == "--git-dir" || t == "--work-tree") && i + 1 < tokens.len() {
                if path_targets_protected_remote(&tokens[i + 1], topology) {
                    targets_remote = true;
                    break;
                }
                i += 2;
                continue;
            }
            if let Some(val) = t
                .strip_prefix("--git-dir=")
                .or_else(|| t.strip_prefix("--work-tree="))
            {
                if path_targets_protected_remote(val, topology) {
                    targets_remote = true;
                    break;
                }
            }
            if path_targets_protected_remote(t, topology) {
                targets_remote = true;
                break;
            }
            i += 1;
        }
    }
    if targets_remote {
        return Err(format!(
            "zero-git-on-z blocked: mutating 'git {mut_sub}' targeting remote_share_owned or z-cache path"
        ));
    }
    Ok(())
}

/// **DropBox-Only** invariant: under `Z:\` or any `RemoteShareOwned` `remote_share_root`,
/// writes are strictly limited to `<share_root>/.ga-proposals/` and `<share_root>/.runner/inbox/`.
pub fn check_remote_share_write_path(
    target_path: &str,
    topology: &EcosystemTopology,
) -> Result<(), String> {
    if has_traversal_segment(target_path) {
        return Err(format!(
            "dropbox-only blocked: path traversal '..' rejected in '{target_path}'"
        ));
    }
    let norm = normalize_path_key(target_path);
    let mut matched_share: Option<String> = None;
    for r in &topology.repos {
        if r.ownership_zone != OwnershipZone::RemoteShareOwned {
            continue;
        }
        if let Some(share) = &r.remote_share_root {
            if is_under_prefix(&norm, share) {
                matched_share = Some(normalize_path_key(share));
                break;
            }
        }
    }
    if matched_share.is_none() && (norm.starts_with("z:\\") || norm == "z:") {
        let parts: Vec<&str> = norm.split('\\').filter(|s| !s.is_empty()).collect();
        if parts.len() >= 2 {
            matched_share = Some(format!("{}\\{}", parts[0], parts[1]));
        } else {
            return Err(format!(
                "dropbox-only blocked: refusing direct write to share root '{target_path}'"
            ));
        }
    }
    if let Some(share_root) = matched_share {
        let allowed_proposals = format!("{share_root}\\.ga-proposals");
        let allowed_inbox = format!("{share_root}\\.runner\\inbox");
        if is_under_prefix(&norm, &allowed_proposals) || is_under_prefix(&norm, &allowed_inbox) {
            return Ok(());
        }
        return Err(format!(
            "dropbox-only blocked: write '{target_path}' outside '{allowed_proposals}' or '{allowed_inbox}'"
        ));
    }
    Ok(())
}

/// **QA Separation of Powers** monotonic tightening check for unified diff patches.
pub fn check_monotonic_qa_patch(patch_text: &str) -> Result<(), String> {
    let mut added_checks = 0usize;
    let mut removed_checks = 0usize;
    for line in patch_text.lines() {
        if line.starts_with("deleted file mode") || line.trim() == "+++ /dev/null" {
            return Err("qa monotonic policy blocked: patch deletes a file".into());
        }
        if line.starts_with("+++ ") || line.starts_with("--- ") || line.starts_with("@@") {
            continue;
        }
        let marker_hit = |s: &str| {
            let l = s.to_ascii_lowercase();
            l.contains("#[test]")
                || l.contains("def test_")
                || l.contains("assert")
                || l.contains("check_")
        };
        if let Some(body) = line.strip_prefix('+') {
            if marker_hit(body) {
                added_checks += 1;
            }
        } else if let Some(body) = line.strip_prefix('-') {
            if marker_hit(body) {
                removed_checks += 1;
            }
        }
    }
    if removed_checks > added_checks {
        return Err(format!(
            "qa monotonic policy blocked: patch removes {removed_checks} test/assert/check line(s) with only {added_checks} added"
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_topology() -> EcosystemTopology {
        EcosystemTopology::default_for_host(
            r"C:\Users\alice",
            r"C:\Users\alice\GeneralAgent",
            r"Z:\",
            r"C:\Users\alice\z-cache",
        )
    }

    #[test]
    fn default_topology_validates_and_covers_all_eight_repos() {
        let topo = sample_topology();
        assert!(topo.validate().is_ok(), "{:?}", topo.validate());
        assert_eq!(topo.repos.len(), 8);
        assert!(topo.find_repo("skillmarts").is_some());
        assert!(topo.find_repo("qa").is_some());
    }

    #[test]
    fn validation_rejects_unsafe_remote_auto_worktree_missing_holdout_and_weak_qa() {
        let mut topo = sample_topology();
        topo.repos
            .iter_mut()
            .find(|r| r.repo_id == "ca-ts")
            .unwrap()
            .mutation_policy = MutationPolicy::AutoWorktree;
        let errs = topo.validate().unwrap_err();
        assert!(errs.iter().any(|e| e.contains("cannot use auto_worktree")));

        let mut topo2 = sample_topology();
        topo2
            .repos
            .iter_mut()
            .find(|r| r.repo_id == "xagent")
            .unwrap()
            .heldout_eval_cmd = None;
        assert!(topo2
            .validate()
            .unwrap_err()
            .iter()
            .any(|e| e.contains("heldout_eval_cmd")));

        let mut topo3 = sample_topology();
        topo3
            .repos
            .iter_mut()
            .find(|r| r.repo_id == "qa")
            .unwrap()
            .mutation_policy = MutationPolicy::ProposalOnly;
        assert!(topo3
            .validate()
            .unwrap_err()
            .iter()
            .any(|e| e.contains("monotonic_proposal_only")));
    }

    #[test]
    fn zero_git_on_z_blocks_mutating_and_flag_bypasses_but_allows_readonly() {
        let topo = sample_topology();
        assert!(check_git_command_on_path("git commit -m hi", r"Z:\ca-ts", &topo).is_err());
        assert!(check_git_command_on_path(r#"git -C "Z:/SkillMarts" push origin main"#, r"C:\Users\alice\GeneralAgent", &topo).is_err());
        assert!(check_git_command_on_path(r"git -C C:\Users\alice\z-cache\repos\ca-ts checkout -b x", r"C:\temp", &topo).is_err());
        assert!(check_git_command_on_path("git branch -D feat/old", r"Z:\QA", &topo).is_err());
        // Read-only inspection allowed on Z:\
        assert!(check_git_command_on_path("git status --short", r"Z:\ca-ts", &topo).is_ok());
        assert!(check_git_command_on_path("git -C Z:\\ca-ts rev-parse HEAD", r"C:\temp", &topo).is_ok());
        assert!(check_git_command_on_path("git branch --show-current", r"Z:\QA", &topo).is_ok());
        // Normal local repo allowed
        assert!(check_git_command_on_path("git commit -m ok", r"C:\Users\alice\GeneralAgent", &topo).is_ok());
    }

    #[test]
    fn dropbox_only_restricts_remote_writes_and_blocks_traversal() {
        let topo = sample_topology();
        assert!(check_remote_share_write_path(r"Z:\ca-ts\.ga-proposals\prop-01\manifest.json", &topo).is_ok());
        assert!(check_remote_share_write_path(r"Z:\ca-ts\.runner\inbox\job-1.json", &topo).is_ok());
        assert!(check_remote_share_write_path(r"Z:\SkillMarts\registry\reviews.json", &topo).is_err());
        assert!(check_remote_share_write_path(r"Z:\ca-ts\.git\config", &topo).is_err());
        assert!(check_remote_share_write_path(r"Z:\ca-ts\.ga-proposals\..\src\index.ts", &topo).is_err());
        assert!(check_remote_share_write_path(r"C:\Users\alice\GeneralAgent\README.md", &topo).is_ok());
    }

    #[test]
    fn monotonic_qa_patch_blocks_deletions_and_net_test_removals() {
        let del_patch = "diff --git a/t.py b/t.py\ndeleted file mode 100644\n--- a/t.py\n+++ /dev/null\n";
        assert!(check_monotonic_qa_patch(del_patch).is_err());

        let weaken_patch = "--- a/test_a.py\n+++ b/test_a.py\n@@ -1,3 +1,1 @@\n-def test_guard():\n-    assert check_ok()\n";
        assert!(check_monotonic_qa_patch(weaken_patch).is_err());

        let tighten_patch = "--- a/test_a.py\n+++ b/test_a.py\n@@ -1,1 +1,3 @@\n+def test_new_guard():\n+    assert check_strict()\n";
        assert!(check_monotonic_qa_patch(tighten_patch).is_ok());
    }
}
