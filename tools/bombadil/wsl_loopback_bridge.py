"""WSL2-side HTTP/1.1 loopback bridge to a Windows loopback target.

Spawns one persistent Windows python.exe running win_http_relay.py and binds
strictly to 127.0.0.1:<listen_port> inside WSL2 so Host/Origin checks pass
without exposing any port on 0.0.0.0 or altering firewall rules.
"""

from __future__ import annotations

import argparse
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import signal
import subprocess
import sys
import threading

_DEFAULT_WIN_PYTHON = "/mnt/c/Users/lilin/AppData/Local/Programs/Python/Python312/python.exe"
_DEFAULT_WIN_RELAY = r"C:\Users\lilin\GeneralAgent\tools\bombadil\win_http_relay.py"


class _RelayClient:
    def __init__(self, win_python: str, win_relay: str, target_host: str, target_port: int) -> None:
        self._proc = subprocess.Popen(
            [win_python, win_relay, "--host", target_host, "--port", str(target_port)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            bufsize=1,
        )
        self._write_lock = threading.Lock()
        self._pending_lock = threading.Lock()
        self._pending: dict[int, tuple[threading.Event, dict]] = {}
        self._next_id = 1
        self._reader = threading.Thread(target=self._read_loop, daemon=True)
        self._reader.start()

    def _read_loop(self) -> None:
        assert self._proc.stdout is not None
        for line in self._proc.stdout:
            text = line.strip()
            if not text:
                continue
            try:
                msg = json.loads(text)
            except json.JSONDecodeError:
                continue
            req_id = msg.get("id")
            with self._pending_lock:
                slot = self._pending.pop(req_id, None)
            if slot is not None:
                ev, holder = slot
                holder.update(msg)
                ev.set()
        # Wake any waiting callers if the relay exits unexpectedly.
        with self._pending_lock:
            for ev, holder in self._pending.values():
                holder.setdefault("status", 502)
                holder.setdefault("reason", "Relay Closed")
                holder.setdefault("headers", [["Content-Type", "application/json"]])
                holder.setdefault("body_b64", base64.b64encode(b'{"error":"relay closed"}').decode("ascii"))
                ev.set()
            self._pending.clear()

    def forward(self, method: str, path: str, headers: dict[str, str], body: bytes, timeout: float = 20.0) -> dict:
        ev = threading.Event()
        holder: dict = {}
        with self._pending_lock:
            req_id = self._next_id
            self._next_id += 1
            self._pending[req_id] = (ev, holder)
        payload = {
            "id": req_id,
            "method": method,
            "path": path,
            "headers": headers,
            "body_b64": base64.b64encode(body).decode("ascii"),
        }
        line = json.dumps(payload, separators=(",", ":")) + "\n"
        with self._write_lock:
            assert self._proc.stdin is not None
            self._proc.stdin.write(line)
            self._proc.stdin.flush()
        if not ev.wait(timeout=timeout):
            with self._pending_lock:
                self._pending.pop(req_id, None)
            return {
                "status": 504,
                "reason": "Gateway Timeout",
                "headers": [["Content-Type", "application/json"]],
                "body_b64": base64.b64encode(b'{"error":"relay timeout"}').decode("ascii"),
            }
        return holder

    def close(self) -> None:
        if self._proc.poll() is None:
            self._proc.terminate()
            try:
                self._proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self._proc.kill()


def _make_handler(relay: _RelayClient):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def _dispatch(self) -> None:
            length = int(self.headers.get("Content-Length") or "0")
            body = self.rfile.read(length) if length > 0 else b""
            hdrs = {k: v for k, v in self.headers.items()}
            resp = relay.forward(self.command, self.path, hdrs, body)
            resp_body = base64.b64decode(resp.get("body_b64") or "")
            self.send_response(int(resp.get("status", 502)), resp.get("reason", ""))
            for k, v in resp.get("headers") or []:
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(resp_body)))
            self.send_header("Connection", "close")
            self.end_headers()
            if resp_body and self.command != "HEAD":
                self.wfile.write(resp_body)

        def do_GET(self) -> None: self._dispatch()
        def do_POST(self) -> None: self._dispatch()
        def do_PUT(self) -> None: self._dispatch()
        def do_DELETE(self) -> None: self._dispatch()
        def do_PATCH(self) -> None: self._dispatch()
        def do_OPTIONS(self) -> None: self._dispatch()
        def do_HEAD(self) -> None: self._dispatch()

        def log_message(self, fmt: str, *args) -> None:
            return

    return Handler


def main() -> int:
    parser = argparse.ArgumentParser(description="WSL2 loopback HTTP bridge to Windows")
    parser.add_argument("--listen-port", type=int, required=True)
    parser.add_argument("--target-host", default="127.0.0.1")
    parser.add_argument("--target-port", type=int, required=True)
    parser.add_argument("--win-python", default=_DEFAULT_WIN_PYTHON)
    parser.add_argument("--win-relay", default=_DEFAULT_WIN_RELAY)
    args = parser.parse_args()

    relay = _RelayClient(args.win_python, args.win_relay, args.target_host, args.target_port)
    server = ThreadingHTTPServer(("127.0.0.1", args.listen_port), _make_handler(relay))

    def _stop(_sig, _frame) -> None:
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)

    print(f"WSL_BRIDGE_READY 127.0.0.1:{args.listen_port} -> {args.target_host}:{args.target_port}", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        relay.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
