"""Deterministic Stage 0 DoD verification checks (read-only)."""
from __future__ import annotations

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    errors: list[str] = []

    agents = ROOT / "AGENTS.md"
    if not agents.is_file():
        errors.append("Missing AGENTS.md")
    else:
        size = agents.stat().st_size
        if size >= 16384:
            errors.append(f"AGENTS.md too large: {size} bytes (limit < 16384)")

    for rel in (
        "roadmap.md",
        "design.md",
        "action_tracking.md",
        "README.md",
        "README.legacy-novel.md",
        "docs/wiki/legacy/AGENTS.legacy-novel.md",
        "Cargo.toml",
        "services/ga-gateway/go.mod",
        "services/presidio-worker/pyproject.toml",
        "web/index.html",
        "skills/README.md",
        "eval/README.md",
    ):
        if not (ROOT / rel).is_file():
            errors.append(f"Missing required file: {rel}")

    for legacy_dir in ("client", "server", "desktop", "shared"):
        if not (ROOT / legacy_dir).is_dir():
            errors.append(f"Legacy directory missing: {legacy_dir}")

    cases_path = ROOT / "eval/invariants/constitutional_cases.json"
    if not cases_path.is_file():
        errors.append("Missing eval/invariants/constitutional_cases.json")
    else:
        data = json.loads(cases_path.read_text(encoding="utf-8"))
        cases = data.get("cases", [])
        if len(cases) < 12:
            errors.append(f"Expected >= 12 constitutional cases, got {len(cases)}")
        seen_constitutions = {c.get("constitution") for c in cases}
        for req in (1, 2, 3):
            if req not in seen_constitutions:
                errors.append(f"Missing cases for Constitution {req}")

    if errors:
        for err in errors:
            print(f"FAIL: {err}", file=sys.stderr)
        return 1

    print(
        f"PASS: Stage 0 checks green (AGENTS.md={agents.stat().st_size}B, "
        f"constitutional_cases={len(cases)}, legacy dirs intact)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
