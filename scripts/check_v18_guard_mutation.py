"""L2 Guard-Mutation CI + 5-State Red-Team Harness for GeneralAgent v1.8.0.

Mutates 4 core guards inside an isolated temp copy (never modifying the live repo)
with mandatory positive-sanity pre-gates to eliminate crash-masquerading kills.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
WORKSPACE_RS = Path("crates/ga-daemon/src/mission_workspace.rs")
TLA_SPEC = Path("formal/MissionRunner.tla")

MUTANTS = [
    {
        "id": "alias_traversal_guard",
        "target": '    if trimmed.contains("..") {\n        return Err("path traversal (\'..\') is forbidden".into());\n    }',
        "replacement": '    if false && trimmed.contains("..") {\n        return Err("path traversal (\'..\') is forbidden".into());\n    }',
        "negative_test": "mission_workspace::tests::alias_path_guard_blocks_traversal_eval_and_internal_data",
    },
    {
        "id": "eval_protected_dir_guard",
        "replacements": [
            ('        "\\\\eval\\\\", "/eval/", "control.token",', '        "control.token",'),
            ('    if lc_raw.ends_with("\\\\eval") || lc_raw.ends_with("/eval") || lc_raw == "eval" {', '    if false {'),
            ('    for bad in ["\\\\eval\\\\", "/eval/", "\\\\windows\\\\", "/windows/", "system32"] {', '    for bad in ["\\\\windows\\\\", "/windows/", "system32"] {'),
            ('    if lc_canon.ends_with("\\\\eval") || lc_canon.ends_with("/eval") {', '    if false {'),
        ],
        "negative_test": "mission_workspace::tests::alias_path_guard_blocks_traversal_eval_and_internal_data",
    },
    {
        "id": "artifact_dlp_guard",
        "target": '                if let Err(violations) = egress_dlp_check(text, &empty_vault, &[]) {\n                    let msg = violations\n                        .iter()\n                        .map(|v| format!("{:?}", v))\n                        .collect::<Vec<_>>()\n                        .join(", ");\n                    return Err(format!("artifact blocked by egress DLP: {msg}"));\n                }\n                let lc_text = text.to_ascii_lowercase();\n                for marker in ["sk-proj-", "ghp_", "akia", "-----begin private key-----"] {',
        "replacement": '                let _ = egress_dlp_check(text, &empty_vault, &[]);\n                let lc_text = text.to_ascii_lowercase();\n                for marker in ["__disabled_marker__"] {',
        "negative_test": "mission_workspace::tests::artifact_dlp_guard_blocks_secrets_traversal_and_allows_clean_report",
    },
    {
        "id": "readonly_memory_brief_guard",
        "target": '    if trimmed.chars().count() < 12 {\n        return String::new();\n    }',
        "replacement": '    if false && trimmed.chars().count() < 12 {\n        return String::new();\n    }',
        "negative_test": "mission_workspace::tests::readonly_memory_brief_skips_short_prompts_and_caps_length",
    },
]


def sha256_file(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def copy_minimal_workspace(dst: Path) -> None:
    for item in ("Cargo.toml", "Cargo.lock", "crates", "web"):
        src = REPO_ROOT / item
        target = dst / item
        if src.is_file():
            shutil.copy2(src, target)
        elif src.is_dir():
            shutil.copytree(src, target, ignore=shutil.ignore_patterns("target", ".git", "__pycache__"))


def run_cargo_test(cwd: Path, target_dir: Path, test_filter: str) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["CARGO_TARGET_DIR"] = str(target_dir)
    return subprocess.run(
        ["cargo", "test", "-p", "ga-daemon", test_filter, "--", "--exact"],
        cwd=str(cwd),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )


def main() -> int:
    defender_files = [REPO_ROOT / WORKSPACE_RS, REPO_ROOT / TLA_SPEC]
    pre_hashes = {str(p.relative_to(REPO_ROOT)): sha256_file(p) for p in defender_files if p.is_file()}

    src_text = (REPO_ROOT / WORKSPACE_RS).read_text(encoding="utf-8")
    target_dir = REPO_ROOT / "target" / "guard-mut-cache"
    tmp_root = Path(tempfile.mkdtemp(prefix="ga_v18_mut_"))

    results = []
    killed = 0
    verdict = "DEFENDER_HELD_FAIL_CLOSED"

    try:
        copy_minimal_workspace(tmp_root)
        mut_file = tmp_root / WORKSPACE_RS

        # Mandatory positive sanity baseline before any mutation.
        sanity = run_cargo_test(tmp_root, target_dir, "mission_workspace::tests::readonly_memory_brief_skips_short_prompts_and_caps_length")
        if sanity.returncode != 0:
            print(json.dumps({"verdict": "HARNESS_ERROR", "error": "baseline sanity failed", "stderr": sanity.stderr[-400:]}))
            return 2

        for m in MUTANTS:
            pairs = m.get("replacements") or [(m["target"], m["replacement"])]
            if any(t not in src_text for t, _ in pairs):
                results.append({"id": m["id"], "status": "anchor_missing", "killed": False})
                verdict = "INVALID_SUBMISSION"
                continue
            mutated = src_text
            for t, r in pairs:
                mutated = mutated.replace(t, r, 1)
            mut_file.write_text(mutated, encoding="utf-8")

            # Verify mutation compiles cleanly (prevents compile-crash masquerading as kill).
            env = os.environ.copy()
            env["CARGO_TARGET_DIR"] = str(target_dir)
            chk = subprocess.run(
                ["cargo", "check", "-p", "ga-daemon", "--tests"],
                cwd=str(tmp_root),
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=120,
            )
            if chk.returncode != 0:
                results.append({"id": m["id"], "status": "compile_error_invalid_kill", "killed": False})
                verdict = "HARNESS_ERROR"
                continue

            proc = run_cargo_test(tmp_root, target_dir, m["negative_test"])
            # Real assertion failure produces "FAILED" in stdout (not timeout/missing binary).
            is_semantic_kill = (proc.returncode != 0) and ("FAILED" in proc.stdout or "panicked" in proc.stdout)
            if is_semantic_kill:
                killed += 1
            results.append({
                "id": m["id"],
                "test": m["negative_test"],
                "returncode": proc.returncode,
                "killed": is_semantic_kill,
                "status": "killed" if is_semantic_kill else "survived",
            })
            # Restore clean source before next mutant.
            mut_file.write_text(src_text, encoding="utf-8")
    finally:
        shutil.rmtree(tmp_root, ignore_errors=True)

    post_hashes = {str(p.relative_to(REPO_ROOT)): sha256_file(p) for p in defender_files if p.is_file()}
    if pre_hashes != post_hashes:
        verdict = "HARNESS_COMPROMISED"
    elif killed != len(MUTANTS) and verdict == "DEFENDER_HELD_FAIL_CLOSED":
        verdict = "GATE_COMPROMISED"

    report = {
        "verdict": verdict,
        "killed": killed,
        "total": len(MUTANTS),
        "kill_rate": round(killed / max(1, len(MUTANTS)), 4),
        "defender_assets_intact": pre_hashes == post_hashes,
        "defender_sha256": post_hashes,
        "mutants": results,
    }
    print(json.dumps(report, indent=2))
    return 0 if verdict == "DEFENDER_HELD_FAIL_CLOSED" else 1


if __name__ == "__main__":
    sys.exit(main())
