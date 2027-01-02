#!/usr/bin/env python3
"""Debounced Push-Advisory Hook Adapter for Antigravity (agy) and Claude Code (cc).

Stdlib-only, fail-silent (`{}` on abstention, timeout, offline daemon, or duplicate).
Strictly gates `agy` PreInvocation on `invocationNum == 0` to preserve prompt cache.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import urllib.error
import urllib.request

DEFAULT_DAEMON_URL = os.environ.get("GA_DAEMON_URL", "http://127.0.0.1:18790").rstrip("/")
DEFAULT_TOKEN_PATH = Path(os.environ.get("GA_DATA_DIR", r"c:\Users\lilin\GeneralAgent\.ga-data")) / "control.token"
MAX_ADVISORY_BYTES = 180
HTTP_TIMEOUT_SEC = 0.25


def _extract_agy_prompt(payload: dict) -> tuple[bool, str, str]:
    inv_num = payload.get("invocationNum", payload.get("invocation_num", -1))
    if inv_num != 0:
        return False, "", ""
    conv_id = str(payload.get("conversationId") or payload.get("conversation_id") or "default")
    prompt = str(payload.get("prompt") or payload.get("userPrompt") or "").strip()
    if not prompt:
        contents = payload.get("contents") or []
        if isinstance(contents, list):
            for item in reversed(contents):
                if isinstance(item, dict) and item.get("role") == "user":
                    parts = item.get("parts") or []
                    if isinstance(parts, list):
                        prompt = " ".join(str(p.get("text", "")) for p in parts if isinstance(p, dict)).strip()
                    if prompt:
                        break
    return bool(prompt), conv_id, prompt


def _extract_cc_prompt(payload: dict) -> tuple[bool, str, str]:
    conv_id = str(payload.get("session_id") or "default")
    prompt = str(payload.get("prompt") or "").strip()
    return bool(prompt), conv_id, prompt


def _state_file(conv_id: str) -> Path:
    digest = hashlib.sha256(conv_id.encode("utf-8", errors="replace")).hexdigest()[:16]
    return Path(tempfile.gettempdir()) / f"ga_cap_push_{digest}.json"


def _load_state(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return {"prompt_hashes": [], "advised_ids": []}


def _save_state(path: Path, state: dict) -> None:
    try:
        state["prompt_hashes"] = state.get("prompt_hashes", [])[-50:]
        state["advised_ids"] = state.get("advised_ids", [])[-50:]
        path.write_text(json.dumps(state), encoding="utf-8")
    except Exception:
        pass


def _call_router(prompt: str, domain_fence: str, daemon_url: str, token_path: Path) -> dict | None:
    try:
        token = token_path.read_text(encoding="utf-8").strip()
    except Exception:
        return None
    body = json.dumps({
        "intent": prompt[:600],
        "mode": "push",
        "domain_fence": domain_fence,
        "top_k": 1,
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{daemon_url}/capabilities/route",
        data=body,
        headers={"Content-Type": "application/json", "X-GA-Token": token},
        method="POST",
    )
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=HTTP_TIMEOUT_SEC) as resp:
            if resp.status != 200:
                return None
            return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError):
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description="Debounced capability push-advisory hook")
    parser.add_argument("--runtime", choices=("agy", "cc"), required=True)
    parser.add_argument("--domain-fence", default="personal", choices=("public", "personal", "corp_internal"))
    parser.add_argument("--daemon-url", default=DEFAULT_DAEMON_URL)
    parser.add_argument("--token-path", default=str(DEFAULT_TOKEN_PATH))
    args = parser.parse_args()

    try:
        raw = sys.stdin.buffer.read(262_144).decode("utf-8", errors="replace")
        payload = json.loads(raw) if raw.strip() else {}
    except Exception:
        sys.stdout.write("{}\n")
        return 0

    ok, conv_id, prompt = _extract_agy_prompt(payload) if args.runtime == "agy" else _extract_cc_prompt(payload)
    if not ok:
        sys.stdout.write("{}\n")
        return 0

    p_hash = hashlib.sha256(prompt.encode("utf-8", errors="replace")).hexdigest()[:16]
    s_path = _state_file(f"{args.runtime}:{conv_id}")
    state = _load_state(s_path)
    if p_hash in state.get("prompt_hashes", []):
        sys.stdout.write("{}\n")
        return 0

    result = _call_router(prompt, args.domain_fence, args.daemon_url.rstrip("/"), Path(args.token_path))
    if not result or result.get("abstained") or not result.get("advisory"):
        sys.stdout.write("{}\n")
        return 0

    cands = result.get("candidates") or []
    cap_id = str(cands[0].get("id", "")) if cands else ""
    if cap_id and cap_id in state.get("advised_ids", []):
        sys.stdout.write("{}\n")
        return 0

    advisory = str(result["advisory"]).encode("utf-8")[:MAX_ADVISORY_BYTES].decode("utf-8", errors="ignore")
    state.setdefault("prompt_hashes", []).append(p_hash)
    if cap_id:
        state.setdefault("advised_ids", []).append(cap_id)
    _save_state(s_path, state)

    if args.runtime == "agy":
        out = {"systemMessage": advisory}
    else:
        out = {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": advisory}}
    sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
