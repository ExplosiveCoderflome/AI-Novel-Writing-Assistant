#!/usr/bin/env python3
"""Deterministic verification suite for Ecosystem Dual-Zone RSI Phase 2.

Checks:
1. Line-count hygiene: `crates/ga-core/src/ecosystem/mod.rs` and `crates/ga-daemon/src/ecosystem_rsi.rs` <= 700 lines.
2. `scripts/machine_b_proposal_watcher.ps1` passes PowerShell 5.1 AST parse.
3. Temp-repo E2E test with `-Once -AutoCommitBranch` and dirty untracked file on `main`:
   - `main` HEAD and working tree remain untouched;
   - `feat/rsi-prop-watch-01` branch created with Account B commit;
   - `decision.json` records `merged`, `account_zone == "account_b"`, and non-empty `merged_commit_sha`.
4. Failing `verify_cmd.txt` (`exit 1`) in `prop-watch-fail` records `rejected` and cleans up worktree/branch.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def sha256_bundle(patch: str, checklist: str, verify_cmd: str) -> str:
    p = patch.replace("\r\n", "\n")
    c = checklist.replace("\r\n", "\n")
    v = verify_cmd.replace("\r\n", "\n")
    canonical = f"changes.patch\n{p}\nAPPLY_CHECKLIST.md\n{c}\nverify_cmd.txt\n{v}"
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def check_line_counts() -> None:
    targets = [
        ROOT / "crates" / "ga-core" / "src" / "ecosystem" / "mod.rs",
        ROOT / "crates" / "ga-core" / "src" / "ecosystem" / "guards.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "ecosystem_rsi.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "ecosystem_sync.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "ecosystem_topology.rs",
    ]
    for path in targets:
        n = len(path.read_text(encoding="utf-8").splitlines())
        assert n <= 700, f"{path.relative_to(ROOT)} has {n} lines (>700 cap)"
    print("PASS [1/4] module line counts all <= 700 lines")


def check_ps1_ast() -> None:
    script = ROOT / "scripts" / "machine_b_proposal_watcher.ps1"
    assert script.is_file(), f"missing {script}"
    ps_code = (
        "$errors = $null; $tokens = $null; "
        f"[void][System.Management.Automation.Language.Parser]::ParseFile('{script}', [ref]$tokens, [ref]$errors); "
        "if ($errors -and $errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.ToString() }; exit 1 } "
        "Write-Output 'AST_OK'"
    )
    res = subprocess.run(
        ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_code],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert res.returncode == 0 and "AST_OK" in res.stdout, (
        f"PowerShell 5.1 AST parse failed:\nstdout={res.stdout}\nstderr={res.stderr}"
    )
    print("PASS [2/4] machine_b_proposal_watcher.ps1 passes PowerShell 5.1 AST parse")


def write_bundle(repo: Path, prop_id: str, head_sha: str, patch: str, verify_cmd: str) -> Path:
    checklist = "# Review\n- Check isolated worktree apply.\n"
    pdir = repo / ".ga-proposals" / prop_id
    pdir.mkdir(parents=True)
    (pdir / "changes.patch").write_text(patch, encoding="utf-8", newline="\n")
    (pdir / "APPLY_CHECKLIST.md").write_text(checklist, encoding="utf-8", newline="\n")
    (pdir / "verify_cmd.txt").write_text(verify_cmd, encoding="utf-8", newline="\n")
    manifest = {
        "proposal_id": prop_id,
        "repo_id": "ca-ts",
        "base_head_sha": head_sha,
        "created_at_utc": "2027-01-02T00:00:00Z",
        "source_zone": "account_a",
        "target_zone": "account_b",
        "summary": f"Watcher test {prop_id}",
        "file_digests": [],
        "bundle_sha256": sha256_bundle(patch, checklist, verify_cmd),
    }
    (pdir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return pdir


def check_watcher_e2e() -> None:
    script = ROOT / "scripts" / "machine_b_proposal_watcher.ps1"
    with tempfile.TemporaryDirectory(prefix="ga_watch_") as td:
        repo = Path(td) / "ca-ts-temp"
        repo.mkdir(parents=True)
        subprocess.run(["git", "-C", str(repo), "init", "-b", "main"], check=True, capture_output=True)
        subprocess.run(["git", "-C", str(repo), "config", "user.email", "acct-b@example.local"], check=True)
        subprocess.run(["git", "-C", str(repo), "config", "user.name", "Account B"], check=True)
        (repo / "sample.txt").write_text("base\n", encoding="utf-8")
        subprocess.run(["git", "-C", str(repo), "add", "sample.txt"], check=True)
        subprocess.run(["git", "-C", str(repo), "commit", "-m", "init"], check=True, capture_output=True)
        main_head = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "HEAD"], check=True, capture_output=True, text=True
        ).stdout.strip()

        # Dirty untracked file on main to prove watcher never touches active tree
        (repo / "dirty_local.txt").write_text("wip\n", encoding="utf-8")

        ok_patch = (
            "diff --git a/sample.txt b/sample.txt\n"
            "--- a/sample.txt\n"
            "+++ b/sample.txt\n"
            "@@ -1 +1,2 @@\n"
            " base\n"
            "+improved\n"
        )
        fail_patch = (
            "diff --git a/sample.txt b/sample.txt\n"
            "--- a/sample.txt\n"
            "+++ b/sample.txt\n"
            "@@ -1 +1,2 @@\n"
            " base\n"
            "+broken\n"
        )
        p_ok = write_bundle(repo, "prop-watch-01", main_head, ok_patch, "cmd /c exit 0\n")
        p_fail = write_bundle(repo, "prop-watch-fail", main_head, fail_patch, "cmd /c exit 1\n")

        res = subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                str(script),
                "-RepoRoots",
                str(repo),
                "-Once",
                "-AutoCommitBranch",
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        assert res.returncode == 0, f"watcher failed: {res.stdout}\n{res.stderr}"

        # Assert main untouched
        after_head = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "HEAD"], check=True, capture_output=True, text=True
        ).stdout.strip()
        assert after_head == main_head, "main HEAD changed!"
        assert (repo / "sample.txt").read_text(encoding="utf-8") == "base\n", "main sample.txt mutated!"
        assert (repo / "dirty_local.txt").is_file(), "dirty_local.txt lost!"

        # Check prop-watch-01 merged onto isolated branch under Account B
        dec_ok = json.loads((p_ok / "decision.json").read_text(encoding="utf-8"))
        assert dec_ok["status"] == "merged", dec_ok
        assert dec_ok["account_zone"] == "account_b", dec_ok
        assert dec_ok["merged_commit_sha"], dec_ok
        branch_check = subprocess.run(
            ["git", "-C", str(repo), "show", "feat/rsi-prop-watch-01:sample.txt"],
            check=True,
            capture_output=True,
            text=True,
        ).stdout
        assert "improved" in branch_check
        print("PASS [3/4] watcher commits verified patch on Account B branch without touching main")

        # Check prop-watch-fail rejected and branch cleaned up
        dec_fail = json.loads((p_fail / "decision.json").read_text(encoding="utf-8"))
        assert dec_fail["status"] == "rejected", dec_fail
        assert "exit code 1" in dec_fail["reviewer_reason"], dec_fail
        branches = subprocess.run(
            ["git", "-C", str(repo), "branch", "--list", "feat/rsi-prop-watch-fail"],
            check=True,
            capture_output=True,
            text=True,
        ).stdout.strip()
        assert branches == "", f"failed proposal branch was not cleaned up: {branches}"
        print("PASS [4/4] watcher rejects failing verify_cmd and cleans up temp worktree/branch")


def main() -> int:
    check_line_counts()
    check_ps1_ast()
    check_watcher_e2e()
    print("ALL PHASE 2 ECOSYSTEM RSI DETERMINISTIC CHECKS PASSED (4/4)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
