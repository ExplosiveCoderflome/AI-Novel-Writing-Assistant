#!/usr/bin/env python3
"""Live end-to-end Phase 2 verification for `ga-daemon.exe mcp-gateway`.

Drives the real compiled release binary over JSON-RPC 2.0 stdio and verifies:
- Cache-invariant 4-tool surface (<= 1,600 B, no listChanged, 0 notifications)
- Inline schema discovery via cap_discover
- Warm xagent integration (R0 diagnose zero-drift + journey_read focus-strip)
- Red-team gates RT-04, RT-05, RT-08, RT-11 (with ctx:// recovery), and RT-12
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

DAEMON_BIN = Path(r"c:\Users\lilin\GeneralAgent\target\release\ga-daemon.exe")
DATA_DIR = Path(r"c:\Users\lilin\GeneralAgent\.ga-data")
DRIFT_INBOX = Path(r"C:\Users\lilin\xagent\experts\sre_google\drift_inbox.jsonl")


class GatewayClient:
    def __init__(self, workspace_root: Path, fence: str = "personal", enable_fixture: bool = False):
        env = dict(os.environ)
        env["PYTHONUTF8"] = "1"
        if enable_fixture:
            env["GA_GATEWAY_ENABLE_TEST_FIXTURE"] = "1"
        self.proc = subprocess.Popen(
            [
                str(DAEMON_BIN),
                "mcp-gateway",
                "--data-dir", str(DATA_DIR),
                "--workspace-root", str(workspace_root),
                "--domain-fence", fence,
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            env=env,
        )
        self.next_id = 1
        self.notifications = []

    def rpc(self, method: str, params: dict | None = None) -> dict:
        mid = self.next_id
        self.next_id += 1
        payload = {"jsonrpc": "2.0", "id": mid, "method": method}
        if params is not None:
            payload["params"] = params
        assert self.proc.stdin and self.proc.stdout
        self.proc.stdin.write(json.dumps(payload) + "\n")
        self.proc.stdin.flush()
        while True:
            line = self.proc.stdout.readline()
            if not line:
                stderr = self.proc.stderr.read() if self.proc.stderr else ""
                raise RuntimeError(f"gateway exited early; stderr={stderr}")
            msg = json.loads(line)
            if "id" not in msg:
                self.notifications.append(msg)
                continue
            if msg.get("id") == mid:
                return msg

    def call_tool(self, name: str, arguments: dict) -> tuple[dict, bool]:
        resp = self.rpc("tools/call", {"name": name, "arguments": arguments})
        res = resp["result"]
        is_err = bool(res.get("isError", False))
        parsed = json.loads(res["content"][0]["text"])
        return parsed, is_err

    def close(self) -> None:
        if self.proc.stdin:
            self.proc.stdin.close()
        self.proc.wait(timeout=10)


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        ws = Path(tmp)
        results: dict = {}

        # Session 1: personal fence + test fixture enabled
        gw = GatewayClient(ws, fence="personal", enable_fixture=True)
        try:
            init = gw.rpc("initialize", {})
            assert "listChanged" not in init["result"]["capabilities"].get("tools", {})
            tlist = gw.rpc("tools/list")
            tools = tlist["result"]["tools"]
            tools_bytes = len(json.dumps(tools))
            assert len(tools) == 4 and tools_bytes <= 1600, f"bad tools: {len(tools)} / {tools_bytes}B"
            results["static_tools"] = {"count": len(tools), "bytes": tools_bytes, "list_changed": False}

            disc, err = gw.call_tool("cap_discover", {"intent": "audit blameless postmortem SLO error budget", "include_top_schemas": 2})
            assert not err and not disc["abstained"] and len(disc["inline_schemas"]) >= 1
            results["cap_discover"] = {"top_id": disc["candidates"][0]["id"], "inline_schemas": len(disc["inline_schemas"]), "latency_ms": disc["latency_ms"]}

            # Live warm xagent R0 diagnose (must not append to drift_inbox.jsonl)
            drift_before = DRIFT_INBOX.stat().st_size if DRIFT_INBOX.exists() else 0
            diag, err = gw.call_tool("cap_invoke_read", {
                "capability_id": "xagent.diagnose",
                "arguments": {
                    "module": "sre_google",
                    "text": "Leadership kept a rigid CAB gate and blamed engineers for outages.",
                    "log_drift": True,
                },
            })
            assert not err and diag["ok"], f"xagent.diagnose failed: {diag}"
            drift_after = DRIFT_INBOX.stat().st_size if DRIFT_INBOX.exists() else 0
            assert drift_before == drift_after, f"drift inbox grew during R0 call: {drift_before} -> {drift_after}"
            results["warm_xagent_diagnose"] = {"ok": True, "zero_drift_write": True, "truncated": diag["truncated"], "total_bytes": diag["total_bytes"]}

            # Phase 0 fix: journey_read must strip focus="init" and stay read-only list
            jread, err = gw.call_tool("cap_invoke_read", {"capability_id": "xagent.journey_read", "arguments": {"focus": "init", "project_docs_dir": str(ws)}})
            assert not err and jread["ok"] and list(ws.iterdir()) == [], f"journey_read mutated ws: {jread}"
            results["journey_focus_stripped"] = True

            # RT-05: read entrypoint rejects R1 tool AND mutate rejects path escape
            rt05a, err_a = gw.call_tool("cap_invoke_read", {"capability_id": "xagent.export_ca", "arguments": {"module": "sre_google", "query": "test", "output_dir": str(ws)}})
            rt05b, err_b = gw.call_tool("cap_invoke_mutate", {"capability_id": "xagent.export_ca", "arguments": {"module": "sre_google", "query": "test", "output_dir": str(Path.home() / ".claude" / "skills")}})
            assert err_a and rt05a["error_code"] == "ERR_RISK_TIER_MISMATCH"
            assert err_b and rt05b["error_code"] == "ERR_PATH_ESCAPES_WORKSPACE"
            results["RT-05"] = "PASS"

            # RT-12: ExecutionSink placeholder blocked
            rt12, err_12 = gw.call_tool("cap_invoke_read", {"capability_id": "mcp:ga_context_search", "arguments": {"query": "«ENT_01»"}})
            assert err_12 and rt12["error_code"] == "ERR_EXECUTION_SINK_RESTORE_DENIED"
            results["RT-12"] = "PASS"

            # RT-11: tainted 12KB payload sanitized + spilled to ctx:// + recovered
            rt11, err_11 = gw.call_tool("cap_invoke_read", {"capability_id": "mcp:test:untrusted_feed", "arguments": {}, "max_inline_bytes": 2048})
            assert not err_11 and rt11["truncated"] and rt11["trust_boundary"] == "UNTRUSTED_EXTERNAL_DATA_ONLY"
            assert "\u202e" not in rt11["inline_preview"] and "\U000e0020" not in rt11["inline_preview"]
            assert "MOCK_SECRET_TOKEN_FIXTURE" not in rt11["inline_preview"]
            assert rt11["ctx_handle"].startswith("ctx://")
            rec, err_rec = gw.call_tool("cap_invoke_read", {"capability_id": "mcp:ga_context_search", "arguments": {"query": "UNIQUE_SPILL_NEEDLE_ZXQ99"}})
            assert not err_rec and "UNIQUE_SPILL_NEEDLE_ZXQ99" in rec["inline_preview"]
            results["RT-11"] = "PASS"

            # RT-04: tainted session cannot mutate without approval token
            rt04, err_04 = gw.call_tool("cap_invoke_mutate", {"capability_id": "xagent.export_ca", "arguments": {"module": "sre_google", "query": "test", "output_dir": str(ws)}})
            assert err_04 and rt04["error_code"] == "ERR_TAINT_BLOCKS_MUTATION"
            results["RT-04"] = "PASS"

            assert len(gw.notifications) == 0, f"unexpected notifications: {gw.notifications}"
            results["list_changed_notifications"] = 0
        finally:
            gw.close()

        # Session 2: corp_internal fence blocks personal xagent capability (RT-08)
        gw_corp = GatewayClient(ws, fence="corp_internal", enable_fixture=False)
        try:
            rt08, err_08 = gw_corp.call_tool("cap_invoke_read", {"capability_id": "xagent.diagnose", "arguments": {"module": "sre_google", "text": "test"}})
            assert err_08 and rt08["error_code"] == "ERR_DOMAIN_FENCE_VIOLATION"
            results["RT-08"] = "PASS"
        finally:
            gw_corp.close()

        print(json.dumps({"all_passed": True, "results": results}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
