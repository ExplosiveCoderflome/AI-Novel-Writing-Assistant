"""Windows-side persistent HTTP/1.1 relay for WSL2 loopback bridging.

Reads newline-delimited JSON requests from stdin, dispatches each concurrently
to a Windows loopback target via http.client, and writes JSON responses to stdout.
Zero network sockets are opened by this relay.
"""

from __future__ import annotations

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
import sys
import threading

_HOP_BY_HOP = frozenset({
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
})


def _handle_request(req: dict, host: str, port: int, timeout: float, write_lock: threading.Lock) -> None:
    req_id = req["id"]
    method = req["method"]
    path = req["path"]
    raw_headers = req.get("headers") or {}
    body = base64.b64decode(req.get("body_b64") or "")

    headers = {
        k: v
        for k, v in raw_headers.items()
        if k.lower() not in _HOP_BY_HOP and k.lower() != "content-length"
    }
    if body:
        headers["Content-Length"] = str(len(body))
    headers["Connection"] = "close"

    try:
        conn = http.client.HTTPConnection(host, port, timeout=timeout)
        try:
            conn.request(method, path, body=body if body else None, headers=headers)
            resp = conn.getresponse()
            resp_body = resp.read()
            resp_headers = [
                [k, v]
                for k, v in resp.getheaders()
                if k.lower() not in _HOP_BY_HOP and k.lower() != "content-length"
            ]
            payload = {
                "id": req_id,
                "status": resp.status,
                "reason": resp.reason,
                "headers": resp_headers,
                "body_b64": base64.b64encode(resp_body).decode("ascii"),
            }
        finally:
            conn.close()
    except Exception as exc:
        err_bytes = json.dumps({"error": f"relay error: {exc}"}).encode("utf-8")
        payload = {
            "id": req_id,
            "status": 502,
            "reason": "Bad Gateway",
            "headers": [["Content-Type", "application/json"]],
            "body_b64": base64.b64encode(err_bytes).decode("ascii"),
        }

    line = json.dumps(payload, separators=(",", ":")) + "\n"
    with write_lock:
        sys.stdout.write(line)
        sys.stdout.flush()


def main() -> int:
    parser = argparse.ArgumentParser(description="Persistent stdio HTTP/1.1 loopback relay")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--timeout", type=float, default=15.0)
    args = parser.parse_args()

    write_lock = threading.Lock()
    with ThreadPoolExecutor(max_workers=16) as pool:
        for line in sys.stdin:
            text = line.strip()
            if not text:
                continue
            try:
                req = json.loads(text)
            except json.JSONDecodeError:
                continue
            pool.submit(_handle_request, req, args.host, args.port, args.timeout, write_lock)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
