#!/usr/bin/env python3
"""Verification suite for Phase 2 hardened Machine B runner & Machine A bridge."""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUNNER_JS = ROOT / "scripts" / "machine_b_runner.mjs"
BRIDGE_PY = ROOT / "scripts" / "ga_ca_ts_bridge.py"
MIRROR = ROOT / ".ga-data" / "workspaces" / "ca-ts"
CANDIDATE_PPTX = ROOT / ".ga-data" / "ca_ts_eval" / "ab_run" / "candidate_v2.pptx"
TEMPLATE_PPTX = ROOT / ".ga-data" / "ca_ts_eval" / "benchmark" / "template_corp_16x9.pptx"


def run(cmd: list[str], cwd: Path | None = None, check: bool = True) -> subprocess.CompletedProcess:
    proc = subprocess.run(cmd, cwd=str(cwd) if cwd else None, capture_output=True, text=True, encoding="utf-8", timeout=60)
    if check and proc.returncode != 0:
        raise AssertionError(f"Command failed ({proc.returncode}): {cmd}\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
    return proc


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="ga_phase2_test_") as tmp:
        rroot = Path(tmp) / ".runner"
        (rroot / "inbox").mkdir(parents=True)

        # 1. Queue allowed health job + disallowed exec/command jobs before single runner tick.
        (rroot / "inbox" / "job-health.json").write_text(
            json.dumps({"job_id": "job-health", "action": "health", "args": [], "timeout_secs": 15}),
            encoding="utf-8",
        )
        (rroot / "inbox" / "job-bad-cmd.json").write_text(
            json.dumps({"job_id": "job-bad-cmd", "command": "cmd.exe", "args": ["/c", "echo pwned"]}),
            encoding="utf-8",
        )
        (rroot / "inbox" / "job-bad-action.json").write_text(
            json.dumps({"job_id": "job-bad-action", "action": "exec", "args": []}),
            encoding="utf-8",
        )
        (rroot / "inbox" / "job-bad-flag.json").write_text(
            json.dumps({"job_id": "job-bad-flag", "action": "run_deck", "args": ["--template", "a;whoami"]}),
            encoding="utf-8",
        )

        run(["node", str(RUNNER_JS), str(rroot), "--repo", str(MIRROR), "--once"])

        hb = json.loads((rroot / "heartbeat.json").read_text(encoding="utf-8"))
        assert hb["pid"] > 0 and "run_deck" in hb["allowlisted_actions"]

        ping_proc = run([sys.executable, str(BRIDGE_PY), "ping", "--runner-root", str(rroot)])
        assert json.loads(ping_proc.stdout)["live"] is True

        h_res = json.loads((rroot / "outbox" / "job-health.result.json").read_text(encoding="utf-8"))
        assert h_res["exit_code"] == 0 and h_res["rejected_by_allowlist"] is False
        h_body = json.loads(h_res["stdout_tail"])
        assert h_body["models_json_exists"] is True

        for bad_id in ["job-bad-cmd", "job-bad-action", "job-bad-flag"]:
            res = json.loads((rroot / "outbox" / f"{bad_id}.result.json").read_text(encoding="utf-8"))
            assert res["exit_code"] == -2, f"{bad_id} must be rejected: {res}"
            assert res["rejected_by_allowlist"] is True

        # 2. Dispatch + SHA-256 tamper detection test.
        job_id = "job-eval-01"
        art_dir = rroot / "artifacts" / job_id
        art_dir.mkdir(parents=True)
        shutil.copy2(CANDIDATE_PPTX, art_dir / "draft_v2.pptx")
        digest = hashlib.sha256((art_dir / "draft_v2.pptx").read_bytes()).hexdigest()
        (rroot / "outbox" / f"{job_id}.result.json").write_text(
            json.dumps({
                "job_id": job_id,
                "exit_code": 0,
                "rejected_by_allowlist": False,
                "stdout_tail": "ok",
                "stderr_tail": "",
                "artifact_sha256": {"draft_v2.pptx": digest},
            }),
            encoding="utf-8",
        )

        # 3. Evaluate (skip VLM for fast unit test) & check strict DLP sanitization.
        out_fb = Path(tmp) / "sanitized.json"
        eval_proc = run([
            sys.executable, str(BRIDGE_PY), "evaluate",
            "--runner-root", str(rroot),
            "--job-id", job_id,
            "--template", str(TEMPLATE_PPTX),
            "--skip-vlm",
            "--out-json", str(out_fb),
        ])
        ev = json.loads(eval_proc.stdout)
        assert ev["ok"] is True
        raw_fb = out_fb.read_text(encoding="utf-8")
        fb = json.loads(raw_fb)
        assert fb["composite_structural_score"] >= 90.0
        assert len(fb["telegram_summary"]) <= 450
        # Ensure ZERO raw slide content or OneDrive/user paths leak into sanitized feedback JSON.
        for forbidden in ["Northstar", "Kubernetes", "OneDrive", "LingLi", "lilin"]:
            assert forbidden not in raw_fb, f"DLP leak detected in feedback: {forbidden}"

        # 4. Tamper test: corrupt artifact bytes and verify evaluate fails closed.
        (art_dir / "draft_v2.pptx").write_bytes(b"corrupted-bytes")
        tamper_proc = run([
            sys.executable, str(BRIDGE_PY), "evaluate",
            "--runner-root", str(rroot),
            "--job-id", job_id,
            "--skip-vlm",
        ], check=False)
        assert tamper_proc.returncode != 0
        assert "artifact_verification_failed" in tamper_proc.stdout

        # Clean up live_runs temp artifact created during test.
        live_copy = ROOT / ".ga-data" / "ca_ts_eval" / "live_runs" / job_id
        if live_copy.exists():
            shutil.rmtree(live_copy)

    print(json.dumps({"ok": True, "checks": ["health", "heartbeat", "ping", "allowlist_reject_3", "evaluate_dlp", "sha256_tamper_block"]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
