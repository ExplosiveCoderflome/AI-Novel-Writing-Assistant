#!/usr/bin/env python3
"""Deterministic verification suite for Ecosystem Dual-Zone RSI Phases 3 & 4.

Checks:
1. Line-count hygiene: all ecosystem, Ruler-SI, and SkillOpt Rust modules <= 700 lines.
2. `docs/architecture/ecosystem-rsi-design.md` documents Phases 1-4 implemented.
3. Targeted Rust tests (`ruler_si`, `ecosystem::budget`, `ecosystem_governance`, `ecosystem_sync`) pass.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def check_line_counts() -> None:
    targets = [
        ROOT / "crates" / "ga-core" / "src" / "rsi" / "ruler_si.rs",
        ROOT / "crates" / "ga-core" / "src" / "ecosystem" / "mod.rs",
        ROOT / "crates" / "ga-core" / "src" / "ecosystem" / "guards.rs",
        ROOT / "crates" / "ga-core" / "src" / "ecosystem" / "budget.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "ecosystem_topology.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "ecosystem_sync.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "ecosystem_rsi.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "ecosystem_handoffs.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "ecosystem_governance.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "skillopt.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "skillopt_runner.rs",
        ROOT / "crates" / "ga-daemon" / "src" / "skillopt_io.rs",
    ]
    for path in targets:
        n = len(path.read_text(encoding="utf-8").splitlines())
        assert n <= 700, f"{path.relative_to(ROOT)} has {n} lines (>700 cap)"
    print(f"PASS [1/3] all {len(targets)} ecosystem/RSI/SkillOpt modules <= 700 lines")


def check_docs() -> None:
    doc = (ROOT / "docs" / "architecture" / "ecosystem-rsi-design.md").read_text(encoding="utf-8")
    for label in ("Phase 1 (Implemented)", "Phase 2 (Implemented)", "Phase 3 (Implemented)", "Phase 4 (Implemented)"):
        assert label in doc, f"missing '{label}' in ecosystem-rsi-design.md"
    print("PASS [2/3] ecosystem-rsi-design.md documents Phases 1-4 implemented")


def check_targeted_rust_tests() -> None:
    cmds = [
        ["cargo", "test", "-p", "ga-core", "ruler_si"],
        ["cargo", "test", "-p", "ga-core", "ecosystem::budget"],
        ["cargo", "test", "-p", "ga-daemon", "ecosystem_governance"],
        ["cargo", "test", "-p", "ga-daemon", "ecosystem_sync"],
    ]
    for cmd in cmds:
        res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", check=False)
        assert res.returncode == 0, f"{' '.join(cmd)} failed:\n{res.stdout}\n{res.stderr}"
    print("PASS [3/3] targeted Phase 3-4 Rust unit tests passed")


def main() -> int:
    check_line_counts()
    check_docs()
    check_targeted_rust_tests()
    print("ALL PHASE 3-4 ECOSYSTEM RSI DETERMINISTIC CHECKS PASSED (3/3)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
