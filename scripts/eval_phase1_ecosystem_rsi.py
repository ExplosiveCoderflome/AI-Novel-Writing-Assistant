#!/usr/bin/env python3
"""Deterministic verification suite for Ecosystem Dual-Zone RSI Phase 1.

Checks:
1. Architecture doc exists (UTF-8 no BOM) and is linked from design.md and docs/README.md.
2. Zero literal `Users\\lilin` paths remain in `crates/ga-daemon/src/`.
3. `scripts/apply_ga_proposal.ps1` parses cleanly under PowerShell 5.1 AST parser.
4. End-to-end temp-repo verification of `apply_ga_proposal.ps1` (`-ListOnly`, `-DryRun`, `-RejectReason`)
   verifying canonical `bundle_sha256` matches Rust's exact algorithm.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def sha256_bundle(patch: str, checklist: str, verify_cmd: str) -> str:
    p = patch.replace("\r\n", "\n")
    c = checklist.replace("\r\n", "\n")
    v = verify_cmd.replace("\r\n", "\n")
    canonical = f"changes.patch\n{p}\nAPPLY_CHECKLIST.md\n{c}\nverify_cmd.txt\n{v}"
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def check_docs() -> None:
    doc = ROOT / "docs" / "architecture" / "ecosystem-rsi-design.md"
    assert doc.is_file(), f"missing {doc}"
    raw = doc.read_bytes()
    assert not raw.startswith(b"\xef\xbb\xbf"), "ecosystem-rsi-design.md must not have UTF-8 BOM"
    design = (ROOT / "design.md").read_text(encoding="utf-8")
    readme = (ROOT / "docs" / "README.md").read_text(encoding="utf-8")
    assert "ecosystem-rsi-design.md" in design, "design.md missing link to ecosystem-rsi-design.md"
    assert "ecosystem-rsi-design.md" in readme, "docs/README.md missing link to ecosystem-rsi-design.md"
    print("PASS [1/4] docs present, UTF-8 no BOM, cross-linked")


def check_zero_hardcoded_username() -> None:
    hits = []
    src_dir = ROOT / "crates" / "ga-daemon" / "src"
    pat = re.compile(r"Users[\\/]+lilin", re.IGNORECASE)
    for path in sorted(src_dir.rglob("*.rs")):
        text = path.read_text(encoding="utf-8")
        for idx, line in enumerate(text.splitlines(), 1):
            if pat.search(line):
                hits.append(f"{path.relative_to(ROOT)}:{idx}: {line.strip()}")
    assert not hits, "Found hardcoded personal username paths:\n" + "\n".join(hits)
    print("PASS [2/4] zero hardcoded Users\\lilin paths in crates/ga-daemon/src/")


def check_ps1_ast() -> None:
    script = ROOT / "scripts" / "apply_ga_proposal.ps1"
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
    print("PASS [3/4] apply_ga_proposal.ps1 passes PowerShell 5.1 AST parse")


def check_apply_script_e2e() -> None:
    script = ROOT / "scripts" / "apply_ga_proposal.ps1"
    with tempfile.TemporaryDirectory(prefix="ga_eco_ps1_") as td:
        repo = Path(td) / "ca-ts-temp"
        repo.mkdir(parents=True)
        subprocess.run(["git", "-C", str(repo), "init"], check=True, capture_output=True)
        subprocess.run(["git", "-C", str(repo), "config", "user.email", "test-b@example.local"], check=True)
        subprocess.run(["git", "-C", str(repo), "config", "user.name", "Account B Test"], check=True)
        (repo / "sample.txt").write_text("hello\n", encoding="utf-8")
        subprocess.run(["git", "-C", str(repo), "add", "sample.txt"], check=True)
        subprocess.run(["git", "-C", str(repo), "commit", "-m", "init"], check=True, capture_output=True)
        head_sha = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "HEAD"],
            check=True,
            capture_output=True,
            text=True,
        ).stdout.strip()

        patch = (
            "diff --git a/sample.txt b/sample.txt\n"
            "--- a/sample.txt\n"
            "+++ b/sample.txt\n"
            "@@ -1 +1,2 @@\n"
            " hello\n"
            "+world\n"
        )
        checklist = "# Review Checklist\n- Verify single line addition.\n"
        verify_cmd = "Write-Output ok\n"
        bundle_sha = sha256_bundle(patch, checklist, verify_cmd)

        pdir = repo / ".ga-proposals" / "prop-e2e-01"
        pdir.mkdir(parents=True)
        (pdir / "changes.patch").write_text(patch, encoding="utf-8", newline="\n")
        (pdir / "APPLY_CHECKLIST.md").write_text(checklist, encoding="utf-8", newline="\n")
        (pdir / "verify_cmd.txt").write_text(verify_cmd, encoding="utf-8", newline="\n")
        manifest = {
            "proposal_id": "prop-e2e-01",
            "repo_id": "ca-ts",
            "base_head_sha": head_sha,
            "created_at_utc": "2027-01-02T00:00:00Z",
            "source_zone": "account_a",
            "target_zone": "account_b",
            "summary": "E2E smoke proposal",
            "file_digests": [],
            "bundle_sha256": bundle_sha,
        }
        (pdir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

        def run_ps(*extra: str) -> subprocess.CompletedProcess[str]:
            cmd = [
                "powershell",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                str(script),
                "-RepoRoot",
                str(repo),
                *extra,
            ]
            return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", check=False)

        r_list = run_ps("-ListOnly")
        assert r_list.returncode == 0 and "prop-e2e-01" in r_list.stdout, f"ListOnly failed: {r_list.stdout} {r_list.stderr}"

        r_dry = run_ps("-ProposalId", "prop-e2e-01", "-DryRun")
        assert r_dry.returncode == 0 and "DRY-RUN OK" in r_dry.stdout, f"DryRun failed: {r_dry.stdout} {r_dry.stderr}"

        r_rej = run_ps("-ProposalId", "prop-e2e-01", "-RejectReason", "fixed template header mismatch")
        assert r_rej.returncode == 0, f"Reject failed: {r_rej.stdout} {r_rej.stderr}"

        dec_path = pdir / "decision.json"
        assert dec_path.is_file(), "decision.json was not written"
        dec = json.loads(dec_path.read_text(encoding="utf-8"))
        assert dec["status"] == "rejected"
        assert dec["account_zone"] == "account_b"
        assert "fixed template" in dec["reviewer_reason"]

    print("PASS [4/4] apply_ga_proposal.ps1 temp-repo E2E (-ListOnly, -DryRun, -RejectReason)")


def main() -> int:
    check_docs()
    check_zero_hardcoded_username()
    check_ps1_ast()
    check_apply_script_e2e()
    print("ALL PHASE 1 ECOSYSTEM RSI DETERMINISTIC CHECKS PASSED (4/4)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
