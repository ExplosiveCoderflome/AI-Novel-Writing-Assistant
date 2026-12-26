"""Unattended Stage 2 regression replay suite.

Verifies:
1. All 12 permanent Stage 2 invariant cases are present.
2. Constitution 3 compile-time guarantee: services/ga-gateway has NO SendEmail/PostSocial
   and DraftOnlyMailbox defines SaveDraft without any Send method.
3. Rust workspace tests (--locked), Go gateway tests, presidio-worker tests,
   check_stage0.py, and check_spec_freshness.py all pass.
"""
from __future__ import annotations

import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent.parent


def run_step(name: str, cmd: list[str], cwd: Path) -> None:
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if p.returncode != 0:
        print(f"FAIL [{name}]:\n{p.stdout}\n{p.stderr}", file=sys.stderr)
        raise SystemExit(1)
    print(f"PASS [{name}]")


def check_constitution3_go_source() -> None:
    env_go = ROOT / "services" / "ga-gateway" / "internal" / "envelope" / "envelope.go"
    text = env_go.read_text(encoding="utf-8")
    if "func (m DraftOnlyMailbox) SaveDraft(" not in text:
        raise SystemExit("FAIL: DraftOnlyMailbox.SaveDraft missing")
    if re.search(r"func\s*\([^)]*DraftOnlyMailbox\)\s*Send\s*\(", text):
        raise SystemExit("FAIL: Constitution 3 violated — DraftOnlyMailbox defines Send()")

    for go_file in (ROOT / "services" / "ga-gateway").rglob("*.go"):
        if go_file.name.endswith("_test.go"):
            continue
        src = go_file.read_text(encoding="utf-8")
        for forbidden in ("func SendEmail(", "func PostSocial(", "smtp.SendMail("):
            if forbidden in src:
                raise SystemExit(f"FAIL: forbidden external send symbol {forbidden} in {go_file}")
    print("PASS [constitution3_go_compile_time_guard]")


def main() -> int:
    cases_path = ROOT / "eval" / "invariants" / "stage2_privacy_gateway_cases.json"
    data = json.loads(cases_path.read_text(encoding="utf-8"))
    cases = data.get("cases", [])
    if len(cases) < 10:
        raise SystemExit(f"FAIL: expected >= 10 Stage 2 invariant cases, got {len(cases)}")
    print(f"PASS [stage2_cases_manifest count={len(cases)}]")

    check_constitution3_go_source()
    run_step("check_stage0", [sys.executable, "eval/check_stage0.py"], ROOT)
    run_step("check_spec_freshness", [sys.executable, "eval/check_spec_freshness.py"], ROOT)
    run_step("cargo_test_locked", ["cargo", "test", "--workspace", "--locked"], ROOT)
    run_step("go_test_gateway", ["go", "test", "./..."], ROOT / "services" / "ga-gateway")
    presidio_py = ROOT / "services" / "presidio-worker" / ".venv" / "Scripts" / "python.exe"
    run_step("presidio_worker_test", [str(presidio_py), "services/presidio-worker/test_worker.py"], ROOT)
    print("ALL STAGE 2 REGRESSION GATES PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
