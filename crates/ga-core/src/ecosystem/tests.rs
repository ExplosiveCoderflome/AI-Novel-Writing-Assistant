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
    assert!(check_git_command_on_path(
        r#"git -C "Z:/SkillMarts" push origin main"#,
        r"C:\Users\alice\GeneralAgent",
        &topo
    )
    .is_err());
    assert!(check_git_command_on_path(
        r"git -C C:\Users\alice\z-cache\repos\ca-ts checkout -b x",
        r"C:\temp",
        &topo
    )
    .is_err());
    assert!(check_git_command_on_path("git branch -D feat/old", r"Z:\QA", &topo).is_err());
    // Read-only inspection allowed on Z:\
    assert!(check_git_command_on_path("git status --short", r"Z:\ca-ts", &topo).is_ok());
    assert!(
        check_git_command_on_path("git -C Z:\\ca-ts rev-parse HEAD", r"C:\temp", &topo).is_ok()
    );
    assert!(check_git_command_on_path("git branch --show-current", r"Z:\QA", &topo).is_ok());
    // Normal local repo allowed
    assert!(
        check_git_command_on_path("git commit -m ok", r"C:\Users\alice\GeneralAgent", &topo)
            .is_ok()
    );
}

#[test]
fn dropbox_only_restricts_remote_writes_and_blocks_traversal() {
    let topo = sample_topology();
    assert!(check_remote_share_write_path(
        r"Z:\ca-ts\.ga-proposals\prop-01\manifest.json",
        &topo
    )
    .is_ok());
    assert!(
        check_remote_share_write_path(r"Z:\ca-ts\.runner\inbox\job-1.json", &topo).is_ok()
    );
    assert!(
        check_remote_share_write_path(r"Z:\SkillMarts\registry\reviews.json", &topo).is_err()
    );
    assert!(check_remote_share_write_path(r"Z:\ca-ts\.git\config", &topo).is_err());
    assert!(
        check_remote_share_write_path(r"Z:\ca-ts\.ga-proposals\..\src\index.ts", &topo).is_err()
    );
    assert!(
        check_remote_share_write_path(r"C:\Users\alice\GeneralAgent\README.md", &topo).is_ok()
    );
}

#[test]
fn monotonic_qa_patch_blocks_deletions_and_net_test_removals() {
    let del_patch =
        "diff --git a/t.py b/t.py\ndeleted file mode 100644\n--- a/t.py\n+++ /dev/null\n";
    assert!(check_monotonic_qa_patch(del_patch).is_err());

    let weaken_patch = "--- a/test_a.py\n+++ b/test_a.py\n@@ -1,3 +1,1 @@\n-def test_guard():\n-    assert check_ok()\n";
    assert!(check_monotonic_qa_patch(weaken_patch).is_err());

    let tighten_patch = "--- a/test_a.py\n+++ b/test_a.py\n@@ -1,1 +1,3 @@\n+def test_new_guard():\n+    assert check_strict()\n";
    assert!(check_monotonic_qa_patch(tighten_patch).is_ok());
}

#[test]
fn safe_direct_sync_guard_allows_clean_code_and_blocks_secrets_git_eval() {
    let topo = sample_topology();
    assert!(check_safe_direct_sync_path(r"Z:\ca-ts\src\tra\palette.ts", &topo).is_ok());
    assert!(check_safe_direct_sync_path(r"Z:\SkillMarts\registry\reviews.json", &topo).is_ok());
    assert!(check_safe_direct_sync_path(r"Z:\", &topo).is_err());
    assert!(check_safe_direct_sync_path(r"Z:\ca-ts", &topo).is_err());
    assert!(check_safe_direct_sync_path(r"Z:\ca-ts\.git\config", &topo).is_err());
    assert!(check_safe_direct_sync_path(r"Z:\ca-ts\.env.local", &topo).is_err());
    assert!(check_safe_direct_sync_path(r"Z:\ca-ts\certs\server.key", &topo).is_err());
    assert!(check_safe_direct_sync_path(r"Z:\ca-ts\eval\gold.json", &topo).is_err());
    assert!(check_safe_direct_sync_path(r"Z:\ca-ts\src\..\.git\HEAD", &topo).is_err());
    assert!(check_safe_direct_sync_path(r"Z:\ca-ts\control.token", &topo).is_err());
}

#[test]
fn classify_sync_outcome_covers_all_four_states() {
    let rec = SyncedFileRecord {
        rel_path: "src/a.ts".into(),
        pre_sha256: "pre1".into(),
        synced_sha256: "syn1".into(),
    };
    assert_eq!(
        classify_sync_outcome("h1", "h1", &[(&rec, Some("syn1"))]),
        SyncObservedOutcome::Pending
    );
    assert_eq!(
        classify_sync_outcome("h1", "h1", &[(&rec, Some("pre1"))]),
        SyncObservedOutcome::RejectedReverted
    );
    assert_eq!(
        classify_sync_outcome("h1", "h2", &[(&rec, Some("syn1"))]),
        SyncObservedOutcome::AcceptedExact
    );
    assert_eq!(
        classify_sync_outcome("h1", "h2", &[(&rec, Some("human1"))]),
        SyncObservedOutcome::AcceptedWithHumanEdits
    );
    assert_eq!(
        classify_sync_outcome("h1", "h2", &[(&rec, Some("pre1"))]),
        SyncObservedOutcome::RejectedReverted
    );
}
