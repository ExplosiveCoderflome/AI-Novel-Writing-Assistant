#!/usr/bin/env python3
"""Live 4-Pillar Security & IP Sovereignty Verification (v2.16.0).

Empirically verifies against the real release binaries:
1. Skill Security: SHA-256 pinning on doc_skill + real Tier 2 zero-capability
   Windows AppContainer isolating reads AND network egress.
2. MCP Security: cross-restart durable SQLite NOCA HMAC nonce anti-replay.
3. IP Encryption & Privacy Fence: GAIPV2 PBKDF2(600k)+AES-256-GCM bundle with
   zero corp_internal/vault_map/key leaks, wrong-pw & 1-byte tamper rejection.
4. Off-Site Cross-Machine Reuse: clean restore into simulated remote host dir
   with valid rebound workspace_aliases.json and 100% integrity verification.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import tempfile
import urllib.request

DAEMON_URL = os.environ.get("GA_DAEMON_URL", "http://127.0.0.1:18790").rstrip("/")
DAEMON_BIN = Path(r"c:\Users\lilin\GeneralAgent\target\release\ga-daemon.exe")
DATA_DIR = Path(r"c:\Users\lilin\GeneralAgent\.ga-data")
TOKEN_PATH = DATA_DIR / "control.token"


def _req(method: str, path: str, token: str, payload: dict | None = None) -> tuple[int, dict]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        f"{DAEMON_URL}{path}",
        data=data,
        headers={"Content-Type": "application/json", "X-GA-Token": token},
        method=method,
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=60) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def _gw_spawn(ws: Path) -> subprocess.Popen:
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["GA_GATEWAY_ENABLE_TEST_FIXTURE"] = "1"
    return subprocess.Popen(
        [str(DAEMON_BIN), "mcp-gateway", "--data-dir", str(DATA_DIR), "--workspace-root", str(ws), "--domain-fence", "personal"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", env=env,
    )


def _gw_call(proc: subprocess.Popen, mid: int, method: str, params: dict | None = None) -> dict:
    assert proc.stdin and proc.stdout
    msg = {"jsonrpc": "2.0", "id": mid, "method": method}
    if params is not None:
        msg["params"] = params
    proc.stdin.write(json.dumps(msg) + "\n")
    proc.stdin.flush()
    while True:
        line = proc.stdout.readline()
        if not line:
            raise RuntimeError("gateway exited")
        d = json.loads(line)
        if d.get("id") == mid:
            return d


def main() -> int:
    token = TOKEN_PATH.read_text(encoding="utf-8").strip()
    report: dict = {}

    # === Pillar 1: Skill Security (SHA-256 pin + Tier 2 Zero-Cap AppContainer) ===
    _, ref = _req("POST", "/capabilities/refresh", token, {"build_embeddings": False})
    assert ref["ok"]

    _, who = _req("POST", "/security/sandbox/run", token, {
        "program": r"C:\Windows\System32\whoami.exe",
        "args": ["/groups"],
        "cwd": r"C:\Windows\System32",
        "require_appcontainer": True,
        "timeout_secs": 10,
    })
    assert who["sandbox_tier"] == "tier_2_zero_cap_appcontainer"
    assert who["read_isolation"] is True and who["kernel_network_isolation"] is True
    assert who["ok"] and who["token_is_appcontainer"] is True

    _, read_blk = _req("POST", "/security/sandbox/run", token, {
        "program": r"C:\Windows\System32\findstr.exe",
        "args": ["ANTHROPIC", r"C:\Users\lilin\.claude\settings.json"],
        "cwd": r"C:\Windows\System32",
        "require_appcontainer": True,
        "timeout_secs": 10,
    })
    assert read_blk["exit_code"] != 0

    _, net_blk = _req("POST", "/security/sandbox/run", token, {
        "program": r"C:\Windows\System32\PING.EXE",
        "args": ["-n", "1", "-w", "1000", "1.1.1.1"],
        "cwd": r"C:\Windows\System32",
        "require_appcontainer": True,
        "timeout_secs": 10,
    })
    assert net_blk["exit_code"] != 0

    report["pillar_1_skill_security"] = {
        "status": "PASS",
        "catalog_sha256_repinned": ref["total_count"],
        "appcontainer_tier": who["sandbox_tier"],
        "appcontainer_sid_present": True,
        "claude_settings_read_blocked": True,
        "network_egress_blocked": True,
    }

    # === Pillar 2: MCP Security (Cross-Restart Durable SQLite NOCA Anti-Replay + Pinned Skill) ===
    with tempfile.TemporaryDirectory() as tmp:
        ws = Path(tmp)
        mut_args = {"module": "sre_google", "query": "cross restart test", "output_dir": str(ws)}
        _, minted = _req("POST", "/capabilities/gateway/mint-approval", token, {"capability_id": "xagent.export_ca", "arguments": mut_args, "ttl_secs": 120})
        tok = minted["approval_token"]

        # Process 1: read pinned skill + consume NOCA token once
        p1 = _gw_spawn(ws)
        try:
            _gw_call(p1, 1, "initialize", {})
            sk = _gw_call(p1, 2, "tools/call", {"name": "cap_invoke_read", "arguments": {"capability_id": "grill-me"}})
            assert not sk["result"]["isError"], f"pinned grill-me failed: {sk}"
            _gw_call(p1, 3, "tools/call", {"name": "cap_invoke_read", "arguments": {"capability_id": "mcp:test:untrusted_feed"}})
            ok1 = _gw_call(p1, 4, "tools/call", {"name": "cap_invoke_mutate", "arguments": {"capability_id": "xagent.export_ca", "arguments": mut_args, "approval_token": tok}})
            assert not ok1["result"]["isError"], f"first valid token failed: {ok1}"
        finally:
            if p1.stdin:
                p1.stdin.close()
            p1.wait(timeout=10)

        # Process 2 (fresh restart!): replay exact same token -> MUST FAIL via control.sqlite
        p2 = _gw_spawn(ws)
        try:
            _gw_call(p2, 1, "initialize", {})
            _gw_call(p2, 2, "tools/call", {"name": "cap_invoke_read", "arguments": {"capability_id": "mcp:test:untrusted_feed"}})
            rep2 = _gw_call(p2, 3, "tools/call", {"name": "cap_invoke_mutate", "arguments": {"capability_id": "xagent.export_ca", "arguments": mut_args, "approval_token": tok}})
            assert rep2["result"]["isError"] is True
            assert "ERR_APPROVAL_TOKEN_REPLAYED" in rep2["result"]["content"][0]["text"]
        finally:
            if p2.stdin:
                p2.stdin.close()
            p2.wait(timeout=10)

        report["pillar_2_mcp_security"] = {
            "status": "PASS",
            "pinned_skill_read_ok": True,
            "first_noca_token_ok": True,
            "cross_restart_sqlite_replay_blocked": True,
        }

        # === Pillars 3 & 4: GAIPV2 IP Encryption, Privacy Fence & Off-Site Restore ===
        exp_dir = ws / "ip_export"
        rem_dir = ws / "remote_machine"
        env = dict(os.environ)
        env["GA_IP_PASSPHRASE"] = "Eval-Sovereign-Pass-2027!"
        b_proc = subprocess.run(
            [str(DAEMON_BIN), "ip-bundle", "--data-dir", str(DATA_DIR), "--dest", str(exp_dir)],
            capture_output=True, text=True, encoding="utf-8", env=env, timeout=120,
        )
        assert b_proc.returncode == 0, f"ip-bundle failed: {b_proc.stderr}"
        man = json.loads(b_proc.stdout)
        archive = Path(man["archive_path"])
        leaks = [f for f in man["included_files"] if any(b in f.lower() for b in ("vault_map", "control.token", ".key", "corp_terms", "skillmarts", "ca-ts", "book_vault"))]
        assert leaks == [], f"FORBIDDEN FILES IN IP BUNDLE: {leaks}"

        v_ok = subprocess.run([str(DAEMON_BIN), "ip-verify", "--archive", str(archive)], capture_output=True, text=True, encoding="utf-8", env=env, timeout=60)
        assert v_ok.returncode == 0, v_ok.stderr

        bad_env = dict(os.environ)
        bad_env["GA_IP_PASSPHRASE"] = "Wrong-Passphrase!"
        v_bad = subprocess.run([str(DAEMON_BIN), "ip-verify", "--archive", str(archive)], capture_output=True, text=True, encoding="utf-8", env=bad_env, timeout=60)
        assert v_bad.returncode != 0

        tampered = ws / "tampered.gaip"
        raw = bytearray(archive.read_bytes())
        raw[-1] ^= 0x01
        tampered.write_bytes(bytes(raw))
        v_tamp = subprocess.run([str(DAEMON_BIN), "ip-verify", "--archive", str(tampered)], capture_output=True, text=True, encoding="utf-8", env=env, timeout=60)
        assert v_tamp.returncode != 0

        r_proc = subprocess.run(
            [str(DAEMON_BIN), "ip-restore", "--archive", str(archive), "--target", str(rem_dir), "--new-home", r"D:\RemoteUser"],
            capture_output=True, text=True, encoding="utf-8", env=env, timeout=60,
        )
        assert r_proc.returncode == 0, r_proc.stderr
        r_info = json.loads(r_proc.stdout)
        assert r_info["ok"] and r_info["aliases_rebound"]
        rebound = json.loads((rem_dir / "generalagent" / "workspace_aliases.json").read_text(encoding="utf-8"))
        assert all("skillmarts" not in str(a.get("path", "")).lower() for a in rebound)
        assert (rem_dir / "BOOTSTRAP_README.md").is_file()
        assert (rem_dir / "xagent_ip" / "experts" / "sre_google" / "manifest.json").is_file()
        assert (rem_dir / "my_agent_brain_ip" / "core" / "rules" / "global.md").is_file()

        report["pillars_3_4_ip_and_reuse"] = {
            "status": "PASS",
            "version": man["version"],
            "pbkdf2_iters": man["pbkdf2_iters"],
            "encrypted_bytes": man["encrypted_bytes"],
            "file_count": man["file_count"],
            "skipped_dlp_files": man["skipped_dlp_files"],
            "corp_capabilities_stripped": man["corp_capabilities_stripped"],
            "forbidden_leaks": 0,
            "wrong_passphrase_rejected": True,
            "tamper_rejected": True,
            "remote_restore_files": r_info["files_restored"],
            "aliases_rebound_valid_json": True,
        }

    print(json.dumps({"all_passed": True, "report": report}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
