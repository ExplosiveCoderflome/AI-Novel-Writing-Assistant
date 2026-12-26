"""Stage 4 Core RSI Flywheel DoD verification suite.

Verifies:
1. 5-round flywheel simulation (real SQLite WAL + SHA-256 FlightRecorder):
   >=3 strict promotions, >=1 rejected bloated candidate, 0 regressions,
   Brier brake trips on 2 overconfident failures, AutoFA distills checker,
   and Leave-One-Out ablation flags zero-value component as ArchiveCandidate.
2. FlightRecorder hash-chain verification on the generated flywheel ledger.
3. Full Stage 3 DoD suite (which chains Stage 2, Stage 0, spec freshness,
   50-case privacy red-team, RTX 4090 gpu-yield, embedded web UI,
   cargo test --workspace --locked, Go tests, and presidio-worker).
"""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent.parent
DAEMON = ROOT / "target" / "release" / "ga-daemon.exe"
CLI = ROOT / "target" / "release" / "ga-cli.exe"


def run_step(name: str, cmd: list[str]) -> subprocess.CompletedProcess[str]:
    p = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if p.returncode != 0:
        print(f"FAIL [{name}]:\n{p.stdout}\n{p.stderr}", file=sys.stderr)
        raise SystemExit(1)
    print(f"PASS [{name}]")
    return p


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="ga_s4_fw_") as td:
        fw = run_step("rsi_verify_flywheel", [str(DAEMON), "rsi-verify-flywheel", "--data-dir", td])
        data = json.loads(fw.stdout.strip())
        assert data["promoted_rounds"] >= 3, data
        assert data["rejected_rounds"] >= 1, data
        assert data["regression_count"] == 0, data
        assert data["final_brier_brake_tripped"] is True, data
        assert data["distilled_checker_count"] >= 1, data
        assert "redundant_debate_layer" in data["archive_candidates"], data
        curve = data["historical_best_curve"]
        assert curve == sorted(curve) and curve[-1] > curve[0], f"non-monotonic curve: {curve}"

        ledger = Path(td) / "flywheel_flight_recorder.jsonl"
        run_step("flywheel_ledger_verify", [str(CLI), "verify-log", str(ledger)])
        print(f"FLYWHEEL_METRICS={json.dumps(data)}")

    run_step("stage3_dod_suite", [sys.executable, "eval/dev/stage3_dod_suite.py"])
    print("ALL STAGE 4 CORE FLYWHEEL DOD CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
