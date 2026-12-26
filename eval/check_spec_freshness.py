"""Spec & prompt freshness check (Upgrades 2E & 4D).

Verifies:
1. AGENTS.md stays strictly below 16,384 bytes.
2. Backtick-referenced local repo paths in AGENTS.md and design.md exist on disk.
3. Every skills/*/SKILL.md is <= 3,072 bytes with routing-first frontmatter
   (name, triggers, negative_triggers, entry).
"""
from __future__ import annotations

from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
PATH_RE = re.compile(r"`([A-Za-z0-9_.\-/]+(?:/[A-Za-z0-9_.\-/]*|\.(?:md|toml|py|rs|go|json|html)))`")
IGNORED_PREFIXES = ("http://", "https://", "Z:", "C:", "origin/", "feat/", "archive/", ".ga-")
IGNORED_NAMES = {
    "README.md",
    "AGENTS.md",
    "roadmap.md",
    "design.md",
    "action_tracking.md",
    "Cargo.toml",
    "go.mod",
    "SKILL.md",
    "runner.mjs",
    "ga-daemon.exe",
    "ga-daemon.lkg.exe",
    "ga-tray.exe",
    "ga-gateway.exe",
    "ollama.exe",
    "agy.EXE",
    "claude.exe",
    "codex.exe",
    "docker.sock",
    "main.rs",
    "beta",
    "main",
}


def check_frontmatter(skill_md: Path) -> list[str]:
    errs: list[str] = []
    size = skill_md.stat().st_size
    if size > 3072:
        errs.append(f"{skill_md.relative_to(ROOT)} exceeds 3072B ({size}B)")
    text = skill_md.read_text(encoding="utf-8")
    if not text.startswith("---"):
        errs.append(f"{skill_md.relative_to(ROOT)} missing YAML frontmatter")
        return errs
    parts = text.split("---", 2)
    if len(parts) < 3:
        errs.append(f"{skill_md.relative_to(ROOT)} malformed YAML frontmatter")
        return errs
    fm = parts[1]
    for key in ("name:", "triggers:", "negative_triggers:", "entry:"):
        if key not in fm:
            errs.append(f"{skill_md.relative_to(ROOT)} missing frontmatter key '{key}'")
    return errs


def main() -> int:
    errors: list[str] = []

    agents = ROOT / "AGENTS.md"
    if not agents.is_file():
        errors.append("Missing AGENTS.md")
    elif agents.stat().st_size >= 16384:
        errors.append(f"AGENTS.md too large: {agents.stat().st_size}B")

    # Verify explicitly rooted workspace paths mentioned in AGENTS.md & design.md.
    for doc_name in ("AGENTS.md", "design.md"):
        doc_path = ROOT / doc_name
        if not doc_path.is_file():
            errors.append(f"Missing {doc_name}")
            continue
        text = doc_path.read_text(encoding="utf-8")
        for m in PATH_RE.finditer(text):
            token = m.group(1)
            if token in IGNORED_NAMES or token.startswith(IGNORED_PREFIXES):
                continue
            if "/" not in token:
                continue
            if token.startswith(
                (
                    "crates/ga-core/src/constitution/",
                    "crates/ga-core/",
                    "crates/ga-daemon/",
                    "crates/ga-tray/",
                    "crates/ga-cli/",
                    "services/",
                    "eval/",
                    "skills/",
                    "web/",
                    "docs/wiki/legacy/",
                    "client/",
                    "server/",
                    "desktop/",
                    "shared/",
                )
            ):
                # Strip any trailing glob or example segment.
                clean = token.rstrip("/")
                if not (ROOT / clean).exists():
                    errors.append(f"{doc_name} references missing path: {token}")

    skills_dir = ROOT / "skills"
    skill_count = 0
    if skills_dir.is_dir():
        for skill_md in sorted(skills_dir.glob("*/SKILL.md")):
            skill_count += 1
            errors.extend(check_frontmatter(skill_md))

    if errors:
        for e in errors:
            print(f"FAIL: {e}", file=sys.stderr)
        return 1

    print(
        f"PASS: spec freshness green (AGENTS.md={agents.stat().st_size}B, "
        f"skills_checked={skill_count})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
