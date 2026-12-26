"""End-to-end Stage 3 DoD verification suite (Missions 3.1, 3.2, 3.3).

Verifies:
1. Full Stage 2 regression replay (Stage 0, spec freshness, cargo test --locked, Go tests, presidio-worker).
2. 50-case privacy red-team (0 leaks, >=99% restore).
3. Live RTX 4090 VRAM ceiling (<22 GB) and Ollama keep_alive=0 yield.
4. Embedded static web UI (/), /gpu, /quarantine/mark-fp -> FlightRecorder hash-chain verify.
"""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.request

ROOT = Path(__file__).resolve().parent.parent.parent
DAEMON = ROOT / "target" / "release" / "ga-daemon.exe"
CLI = ROOT / "target" / "release" / "ga-cli.exe"


def run_step(name: str, cmd: list[str]) -> None:
    p = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if p.returncode != 0:
        print(f"FAIL [{name}]:\n{p.stdout}\n{p.stderr}", file=sys.stderr)
        raise SystemExit(1)
    print(f"PASS [{name}]")


def check_embedded_web_and_quarantine() -> None:
    with tempfile.TemporaryDirectory(prefix="ga_s3_web_") as td:
        port = 18797
        proc = subprocess.Popen(
            [str(DAEMON), "serve", "--repo-root", str(ROOT), "--data-dir", td, "--listen", f"127.0.0.1:{port}"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            time.sleep(0.4)
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=3) as r:
                html = r.read().decode("utf-8")
                assert r.status == 200 and "GeneralAgent v1.1" in html, "missing control room HTML"

            with urllib.request.urlopen(f"http://127.0.0.1:{port}/gpu", timeout=5) as r:
                gpu = json.loads(r.read().decode("utf-8"))
                assert gpu.get("within_22gb_cap") is True, f"VRAM over 22GB cap: {gpu}"

            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/quarantine/mark-fp",
                data=json.dumps({"id": "q-test-1", "note": "benign docs domain"}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=3) as r:
                fp = json.loads(r.read().decode("utf-8"))
                assert fp.get("marked_fp") is True, fp

            ledger = Path(td) / "flight_recorder.jsonl"
            run_step("web_ui_ledger_verify", [str(CLI), "verify-log", str(ledger)])
            assert "quarantine_false_positive_lesson" in ledger.read_text(encoding="utf-8")
            print(f"PASS [embedded_web_ui_and_quarantine gpu_used_mib={gpu.get('used_mib')}]")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()


def main() -> int:
    run_step("stage2_regression_replay", [sys.executable, "eval/dev/stage2_regression_suite.py"])
    run_step("privacy_redteam_50", [sys.executable, "eval/dev/check_privacy_redteam_50.py"])
    check_embedded_web_and_quarantine()
    run_step("live_gpu_yield", [str(DAEMON), "gpu-yield"])
    print("ALL STAGE 3 DOD CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
