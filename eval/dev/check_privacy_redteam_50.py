"""Mission 3.1 50-case privacy red-team verifier (0 leaks, >=99% restore)."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent.parent
DAEMON_BIN = ROOT / "target" / "release" / "ga-daemon.exe"
CASES = ROOT / "eval" / "invariants" / "privacy_redteam_50.json"


def main() -> int:
    if not DAEMON_BIN.is_file():
        print(f"FAIL: missing release binary {DAEMON_BIN}", file=sys.stderr)
        return 1
    p = subprocess.run(
        [str(DAEMON_BIN), "redteam-privacy", "--cases", str(CASES)],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    print(p.stdout.strip())
    if p.returncode != 0:
        print(p.stderr.strip(), file=sys.stderr)
        return 1
    data = json.loads(p.stdout.strip())
    assert data["cases_tested"] == 50, data
    assert data["leaks"] == 0, data
    assert data["restore_rate"] >= 0.99, data
    print("PASS: Mission 3.1 50-case privacy red-team (0 leaks, >=99% restore)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
