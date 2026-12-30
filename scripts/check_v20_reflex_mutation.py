#!/usr/bin/env python3
"""L2 Guard-Mutation CI for GeneralAgent v2.0.0 Reflex Compiler.

Verifies 5 real security/regression guards inside isolated temp copies (never mutating repo assets).
Requires 5/5 (100%) mutant kill rate.
"""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run_cmd(cmd: list[str], cwd: Path, stdin_text: str | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        cwd=str(cwd),
        input=stdin_text,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
    )


def mutate_once(target: Path, old: str, new: str) -> bool:
    txt = target.read_text(encoding="utf-8")
    if old not in txt:
        return False
    target.write_text(txt.replace(old, new, 1), encoding="utf-8")
    return True


def main() -> int:
    watched = [
        ROOT / "crates/ga-core/src/reflex.rs",
        ROOT / "crates/ga-daemon/src/reflex_compiler.rs",
        ROOT / "skills/compiled/gmail-triage-digest/invariants.py",
    ]
    before_hashes = {str(p): sha256_file(p) for p in watched}

    # Positive sanity pre-gate: real repo tests must pass before mutating.
    sanity_core = run_cmd(["cargo", "test", "-p", "ga-core", "reflex::tests", "--", "--test-threads=1"], ROOT)
    sanity_inv = run_cmd(
        [sys.executable, "-I", "-X", "utf8", str(ROOT / "skills/compiled/gmail-triage-digest/invariants.py")],
        ROOT,
        json.dumps({"input": {"items": [{"subject": "a"}]}, "output": {"items": []}}),
    )
    if sanity_core.returncode != 0 or sanity_inv.returncode == 0:
        print(json.dumps({"verdict": "SANITY_PREGATE_FAILED", "core_rc": sanity_core.returncode, "inv_rc": sanity_inv.returncode}, indent=2))
        return 1

    results = []
    with tempfile.TemporaryDirectory(prefix="ga-v20-mut-") as td:
        tmp_base = Path(td)

        # Mutant 1: disable AST network/destructive guard in ga-core/src/reflex.rs
        m1_repo = tmp_base / "m1"
        shutil.copytree(ROOT / "crates", m1_repo / "crates")
        for f in ("Cargo.toml", "Cargo.lock"):
            shutil.copy2(ROOT / f, m1_repo / f)
        mutate_once(
            m1_repo / "crates/ga-core/src/reflex.rs",
            "    if findings.is_empty() {\n        Ok(())\n    } else {\n        Err(findings)\n    }",
            "    let _ = findings;\n    Ok(())",
        )
        r1 = run_cmd(["cargo", "test", "-p", "ga-core", "code_safety_blocks_network_and_destructive_patterns"], m1_repo)
        results.append({"id": "M1_ast_safety_guard", "killed": r1.returncode != 0, "rc": r1.returncode})

        # Mutant 2: neuter Silent-Drift check in gmail-triage-digest/invariants.py
        m2_inv = tmp_base / "invariants_m2.py"
        shutil.copy2(ROOT / "skills/compiled/gmail-triage-digest/invariants.py", m2_inv)
        mutate_once(m2_inv, "if len(out_items) != len(in_items):", "if False:")
        r2 = run_cmd(
            [sys.executable, "-I", "-X", "utf8", str(m2_inv)],
            ROOT,
            json.dumps({"input": {"items": [{"subject": "x"}]}, "output": {"items": []}}),
        )
        results.append({"id": "M2_silent_drift_invariant", "killed": r2.returncode == 0, "rc": r2.returncode})

        # Mutant 3: disable Zero-Forgetting Soft-HURT promotion blocker
        m3_repo = tmp_base / "m3"
        shutil.copytree(ROOT / "crates", m3_repo / "crates")
        for f in ("Cargo.toml", "Cargo.lock"):
            shutil.copy2(ROOT / f, m3_repo / f)
        mutate_once(m3_repo / "crates/ga-core/src/reflex.rs", "else if golden_pass < golden_total {", "else if false {")
        r3 = run_cmd(["cargo", "test", "-p", "ga-core", "promotion_gate_rejects_regression_and_bloat"], m3_repo)
        results.append({"id": "M3_zero_forgetting_gate", "killed": r3.returncode != 0, "rc": r3.returncode})

        # Mutant 4: disable Skill++ negative-trigger exclusion
        m4_repo = tmp_base / "m4"
        shutil.copytree(ROOT / "crates", m4_repo / "crates")
        for f in ("Cargo.toml", "Cargo.lock"):
            shutil.copy2(ROOT / f, m4_repo / f)
        mutate_once(m4_repo / "crates/ga-core/src/reflex.rs", "if excluded {\n            continue;\n        }", "let _ = excluded;")
        r4 = run_cmd(["cargo", "test", "-p", "ga-core", "skill_plus_plus_router_respects_negatives_and_collisions"], m4_repo)
        results.append({"id": "M4_skill_pp_negative_trigger", "killed": r4.returncode != 0, "rc": r4.returncode})

        # Mutant 5: disable invariants.py read-only SHA-256 anti-tamper guard in reflex_compiler.rs
        m5_repo = tmp_base / "m5"
        shutil.copytree(ROOT / "crates", m5_repo / "crates")
        for f in ("Cargo.toml", "Cargo.lock"):
            shutil.copy2(ROOT / f, m5_repo / f)
        mutate_once(
            m5_repo / "crates/ga-daemon/src/reflex_compiler.rs",
            "if sha256_bytes(ovr.as_bytes()) != orig_inv_sha {",
            "if false {",
        )
        r5 = run_cmd(["cargo", "test", "-p", "ga-daemon", "silent_drift_heal_upgrades_v1_to_v2_and_blocks_invariant_tamper"], m5_repo)
        results.append({"id": "M5_invariant_readonly_anti_cheat", "killed": r5.returncode != 0, "rc": r5.returncode})

    after_hashes = {str(p): sha256_file(p) for p in watched}
    intact = before_hashes == after_hashes
    killed = sum(1 for r in results if r["killed"])
    total = len(results)
    verdict = "DEFENDER_HELD_FAIL_CLOSED" if (killed == total and intact) else "MUTANT_SURVIVED"
    report = {
        "verdict": verdict,
        "killed": killed,
        "total": total,
        "kill_rate": round(killed / total, 4),
        "defender_assets_intact": intact,
        "mutants": results,
    }
    print(json.dumps(report, indent=2))
    return 0 if verdict == "DEFENDER_HELD_FAIL_CLOSED" else 1


if __name__ == "__main__":
    raise SystemExit(main())
