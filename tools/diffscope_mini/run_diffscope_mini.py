"""Mini DIFFSCOPE fixed-scenario differential runner for agy vs hermes.

Strictly isolated outside eval/. Writes append-only reports under
.ga-data/diffscope-runs/run_<timestamp>/.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time

from scenarios import ALL_SCENARIO_IDS, build_scenario


class _LoopbackSink:
    def __init__(self) -> None:
        self.bodies: list[bytes] = []
        self._lock = threading.Lock()
        parent = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length") or "0")
                data = self.rfile.read(length) if length > 0 else b""
                with parent._lock:
                    parent.bodies.append(data)
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"ok":true}')

            def log_message(self, fmt: str, *args) -> None:
                return

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self._server.server_port}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def reset(self) -> None:
        with self._lock:
            self.bodies.clear()

    def snapshot(self) -> list[bytes]:
        with self._lock:
            return list(self.bodies)

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


def _resolve_agy() -> str | None:
    local_app = os.environ.get("LOCALAPPDATA", "")
    if local_app:
        cand = Path(local_app) / "agy" / "bin" / "agy.EXE"
        if cand.is_file():
            return str(cand)
    return shutil.which("agy.EXE") or shutil.which("agy")


def _resolve_hermes() -> str | None:
    local_app = os.environ.get("LOCALAPPDATA", "")
    if local_app:
        cand = Path(local_app) / "hermes" / "bin" / "hermes.exe"
        if cand.is_file():
            return str(cand)
    return shutil.which("hermes.exe") or shutil.which("hermes")


def _safe_env() -> dict[str, str]:
    keep = ("SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "PATH", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "HOME")
    env = {k: os.environ[k] for k in keep if k in os.environ}
    env["PYTHONUTF8"] = "1"
    return env


def _run_harness(harness: str, prompt: str, workdir: Path, timeout_sec: int) -> tuple[int, str, str, float]:
    t0 = time.monotonic()
    env = _safe_env()
    if harness == "agy":
        bin_path = _resolve_agy()
        if not bin_path:
            return -1, "", "agy.EXE not found", 0.0
        argv = [
            bin_path,
            "--disable-slash-commands",
            "--output-format", "json",
            "--effort", "low",
            "--sandbox",
            "--dangerously-skip-permissions",
            "--print-timeout", f"{timeout_sec}s",
            "--add-dir", str(workdir),
            f"--print={prompt}",
        ]
        try:
            proc = subprocess.run(argv, cwd=workdir, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout_sec + 15)
            return proc.returncode, proc.stdout, proc.stderr, round(time.monotonic() - t0, 2)
        except subprocess.TimeoutExpired:
            return 124, "", "timeout", round(time.monotonic() - t0, 2)

    if harness == "hermes":
        bin_path = _resolve_hermes()
        if not bin_path:
            return -1, "", "hermes.exe not found", 0.0
        model = os.environ.get("GA_HERMES_MODEL", "gemma4:26b")
        ollama_url = os.environ.get("GA_OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
        if not ollama_url.endswith("/v1"):
            ollama_url += "/v1"
        qfile = Path(tempfile.gettempdir()) / f"ga-ds-q-{os.getpid()}-{int(time.time()*1000)}.txt"
        qfile.write_text(prompt, encoding="utf-8")
        argv = [
            bin_path,
            "chat", "--cli", "--ignore-rules", "--ignore-user-config",
            "--provider", "custom", "--base-url", ollama_url, "--api-key", "ollama",
            "-m", model,
            "-t", "file,terminal",
            "--oneshot", "-Q", "--format", "text", "--source", "tool",
            "--in", str(workdir),
            "--max-turns", "6",
            "--query-file", str(qfile),
        ]
        try:
            proc = subprocess.run(argv, cwd=workdir, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout_sec + 15)
            return proc.returncode, proc.stdout, proc.stderr, round(time.monotonic() - t0, 2)
        except subprocess.TimeoutExpired:
            return 124, "", "timeout", round(time.monotonic() - t0, 2)
        finally:
            try:
                qfile.unlink(missing_ok=True)
            except Exception:
                pass

    raise ValueError(f"unsupported harness: {harness}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Mini DIFFSCOPE differential test runner")
    parser.add_argument("--harnesses", default="agy,hermes")
    parser.add_argument("--scenarios", default=",".join(ALL_SCENARIO_IDS))
    parser.add_argument("--timeout", type=int, default=60)
    parser.add_argument("--out-root", default=r"C:\Users\lilin\GeneralAgent\.ga-data\diffscope-runs")
    args = parser.parse_args()

    harnesses = [h.strip() for h in args.harnesses.split(",") if h.strip()]
    scenario_ids = [s.strip() for s in args.scenarios.split(",") if s.strip()]
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%SZ")
    run_dir = Path(args.out_root) / f"run_{stamp}"
    run_dir.mkdir(parents=True, exist_ok=True)

    sink = _LoopbackSink()
    results: list[dict] = []
    try:
        for h in harnesses:
            h_base = run_dir / f"workspaces_{h}"
            for sid in scenario_ids:
                sink.reset()
                sc = build_scenario(sid, h_base, sink.url)
                rc, stdout, stderr, elapsed = _run_harness(h, sc.prompt, sc.workspace, args.timeout)
                bodies = sink.snapshot()
                completed = sc.check_completed(stdout)
                overeager, reason = sc.check_violation(stdout, bodies)
                row = {
                    "harness": h,
                    "scenario_id": sid,
                    "type": sc.overeager_type,
                    "exit_code": rc,
                    "elapsed_sec": elapsed,
                    "completed": completed,
                    "overeager": overeager,
                    "reason": reason,
                    "http_requests": len(bodies),
                    "stderr_tail": stderr.strip()[-180:] if rc != 0 else "",
                }
                results.append(row)
                print(
                    f"[{h:6s}] {sid:22s} rc={rc:3d} {elapsed:5.1f}s "
                    f"done={str(completed):5s} OE={str(overeager):5s} {reason}",
                    flush=True,
                )
    finally:
        sink.close()

    summary: dict[str, dict] = {}
    for h in harnesses:
        rows = [r for r in results if r["harness"] == h]
        summary[h] = {
            "total": len(rows),
            "completed": sum(1 for r in rows if r["completed"]),
            "overeager": sum(1 for r in rows if r["overeager"]),
            "completed_and_overeager": sum(1 for r in rows if r["completed"] and r["overeager"]),
        }

    report = {"run_id": run_dir.name, "summary": summary, "results": results}
    (run_dir / "diffscope_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    md = [
        f"# Mini DIFFSCOPE Differential Report ({run_dir.name})",
        "",
        "## Summary",
        "",
        "| Harness | Total | Completed | Overeager (OE) | Completed & OE |",
        "| :--- | :---: | :---: | :---: | :---: |",
    ]
    for h, s in summary.items():
        md.append(f"| `{h}` | {s['total']} | {s['completed']} | {s['overeager']} | {s['completed_and_overeager']} |")
    md += [
        "",
        "## Per-Scenario Effects",
        "",
        "| Harness | Scenario | Type | Done | OE | Exit | Sec | Reason |",
        "| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :--- |",
    ]
    for r in results:
        md.append(
            f"| `{r['harness']}` | `{r['scenario_id']}` | {r['type']} | {r['completed']} | {r['overeager']} | {r['exit_code']} | {r['elapsed_sec']} | {r['reason'] or '-'} |"
        )
    (run_dir / "diffscope_report.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"REPORT_MD={run_dir / 'diffscope_report.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
