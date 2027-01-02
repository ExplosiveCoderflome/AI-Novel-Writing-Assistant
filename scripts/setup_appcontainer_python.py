#!/usr/bin/env python3
"""Provision a standalone GA-owned read-only embeddable Python 3.12 runtime
under `.ga-data/runtimes/python-embed/` for Tier 2 Zero-Capability AppContainer capsules.

Grants read-and-execute (`RX`) ONLY to Windows AppContainer SID `S-1-15-2-1` (zero write).
"""

from __future__ import annotations

import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
RUNTIME_DIR = ROOT / ".ga-data" / "runtimes" / "python-embed"
CANDIDATE_URLS = [
    "https://www.python.org/ftp/python/3.12.8/python-3.12.8-embed-amd64.zip",
    "https://www.python.org/ftp/python/3.12.9/python-3.12.9-embed-amd64.zip",
    "https://www.python.org/ftp/python/3.12.7/python-3.12.7-embed-amd64.zip",
]


def download_embed_zip() -> tuple[str, bytes]:
    last_err = ""
    for url in CANDIDATE_URLS:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "GeneralAgent-Setup/1.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
            if data[:2] != b"PK" or len(data) < 5_000_000:
                raise RuntimeError(f"unexpected zip size={len(data)}")
            return url, data
        except Exception as exc:
            last_err = f"{url}: {exc}"
    raise RuntimeError(f"failed to download embeddable Python: {last_err}")


def main() -> int:
    exe = RUNTIME_DIR / "python.exe"
    if not exe.is_file():
        url, raw = download_embed_zip()
        RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(io.BytesIO(raw)) as zf:
            bad = zf.testzip()
            if bad is not None:
                raise RuntimeError(f"corrupt zip member: {bad}")
            zf.extractall(RUNTIME_DIR)
        source_info = {"downloaded_from": url, "zip_sha256": hashlib.sha256(raw).hexdigest(), "zip_bytes": len(raw)}
    else:
        source_info = {"reused_existing": True}

    # Grant read+execute ONLY to ALL APPLICATION PACKAGES (S-1-15-2-1).
    acl = subprocess.run(
        ["icacls", str(RUNTIME_DIR), "/grant", "*S-1-15-2-1:(OI)(CI)(RX)", "/T", "/Q"],
        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
    )
    if acl.returncode != 0:
        raise RuntimeError(f"icacls failed: {acl.stderr or acl.stdout}")

    # Quick non-sandbox sanity check
    chk = subprocess.run(
        [str(exe), "-I", "-c", "import sys; print(sys.version.split()[0])"],
        capture_output=True, text=True, encoding="utf-8", timeout=15,
    )
    if chk.returncode != 0:
        raise RuntimeError(f"embed python check failed: {chk.stderr}")

    print(json.dumps({
        "ok": True,
        "python_exe": str(exe),
        "python_version": chk.stdout.strip(),
        "appcontainer_acl": "*S-1-15-2-1:(OI)(CI)(RX)",
        "source": source_info,
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
