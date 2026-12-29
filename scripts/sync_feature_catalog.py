"""Single-source Feature Catalog generator and drift checker.

Source of truth: web/features.json
Generated doc:   docs/wiki/features.md

Usage:
  python scripts/sync_feature_catalog.py --write
  python scripts/sync_feature_catalog.py --check
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
CATALOG_PATH = ROOT / "web" / "features.json"
OUT_MD_PATH = ROOT / "docs" / "wiki" / "features.md"

REQUIRED_FEATURE_KEYS = (
    "id",
    "category",
    "status",
    "since",
    "name",
    "name_zh",
    "summary",
    "summary_zh",
    "how_to_use",
    "how_to_use_zh",
    "triggers",
    "endpoints",
    "files",
)

TELEGRAM_CHEATSHEET = [
    ("`/features` / `功能列表`", "Show full feature overview or search (`查功能 <keyword>`)", "Active"),
    ("`/jobs` / `定时任务`", "List scheduled jobs & background loops, or inspect one (`查任务 <keyword/id>`)", "Active"),
    ("`/brain` / `大脑状态` / `待审提案`", "View `my-agent-brain` status, peer alerts & 1-tap review proposals", "Active"),
    ("`<any text>`", "Daily chat through Lane B privacy-stripped online brain", "Active"),
    ("`纯本地: <text>` / `local:`", "Confidential chat strictly on local RTX 4090 (zero egress)", "Active"),
    ("`/status`", "Daemon status, uptime, queued steers, and GPU VRAM", "Active"),
    ("`/security` / `安全体检`", "Aegis posture score, Defender/Firewall/canary/supply-chain summary", "Active"),
    ("`/gpu`", "RTX 4090 VRAM usage and 22 GB cap status", "Active"),
    ("`/profile`", "L2 memory counts (prefs, lessons, xagent KB docs)", "Active"),
    ("`/remember k=v` or `<lesson>`", "Append a preference or lesson to L2 memory", "Active"),
    ("`/recall <keyword>`", "Hybrid search across lessons and xagent KB notes", "Active"),
    ("`/autonomy [pause|resume|run <id>]`", "Inspect, pause, resume, or trigger scheduled targets", "Active"),
    ("`/approve <gate_id>` / `/reject <gate_id>`", "Resolve a pending T-decision gate (or tap card buttons)", "Active"),
    ("`/rsi`", "Promoted vs refuted RSI hypothesis counts and next slot", "Active"),
    ("`/backup`", "Run encrypted Google Drive cold backup now", "Active"),
    ("`/social` / `/brief`", "Poll read-only observers / view purified daily brief", "Active"),
    ("`/steer <instruction>`", "Enqueue a priority owner steer into event_inbox", "Active"),
    ("`/halt` / `/resume`", "P0 emergency pause / resume ga-daemon", "Active"),
]

SCHEDULED_TARGETS = [
    ("`nightly-memory-maintenance`", "`memory_maintenance`", "12 h", "Consolidate lessons and re-index xagent KB"),
    ("`daily-cold-backup`", "`cold_backup`", "24 h", "zstd + AES-256-GCM encrypted backup to Google Drive"),
    ("`daily-owner-brief`", "`daily_brief`", "24 h", "Purified owner brief (respects 23:00-08:00 quiet hours)"),
    ("`daily-web-kb-curator`", "`web_kb_curator`", "24 h", "Curate arXiv, Hugging Face, GitHub, and x.com via 4090"),
    ("`daily-supply-chain-guard`", "`supply_chain_guard`", "24 h", "OSV.dev + Skills/MCP supply-chain audit"),
    ("`weekly-knowledge-rsi`", "`knowledge_rsi`", "7 d", "Synthesize Knowledge-RSI report from owner feedback"),
    ("`weekly-security-rsi`", "`security_rsi`", "7 d", "Update IOC feeds gated by 20/20 atomic red-team suite"),
    ("`brain-sync-distill`", "`brain_sync`", "4 h", "Run `my-agent-brain` P2P sync/distill & push new proposals/alerts (when installed)"),
    ("`brain-daily-dream`", "`brain_dream`", "24 h", "Run `my-agent-brain` daily AutoDream consolidation (when installed)"),
]

BACKGROUND_LOOPS = [
    ("`loop-autonomy-scheduler`", "`ga-daemon.exe`", "30 s", "Renew lease, drain `event_inbox`, dispatch due scheduled jobs"),
    ("`loop-aegis-clipboard`", "`ga-daemon.exe`", "3 s", "SHA-256 secret clipboard guard (auto-clear after 60s)"),
    ("`loop-aegis-canary-downloads`", "`ga-daemon.exe`", "15 s", "Honey-token decoy `atime` checks & Downloads MOTW/Defender scan"),
    ("`loop-aegis-network-dns`", "`ga-daemon.exe`", "30 s", "Outbound C2 IP & DNS-tunnel detection (`graded` mode)"),
    ("`loop-aegis-posture`", "`ga-daemon.exe`", "30 min", "Refresh Defender, Firewall, persistence & exposed-port score"),
    ("`loop-tray-watchdog`", "`ga-tray.exe`", "2 s", "Child health probe & 3-crash/30s `.lkg.exe` rollback"),
    ("`loop-tray-gpu-telemetry`", "`ga-tray.exe`", "10 s", "Foreground fullscreen detection for RTX 4090 VRAM yielding"),
    ("`loop-gateway-telegram-poll`", "`ga-gateway.exe`", "continuous", "Owner-only Telegram long-poll for commands & 1-tap cards"),
    ("`loop-gateway-bgfeeds`", "`ga-gateway.exe`", "30 min", "Read-only `bg-feeds` observer poll (X / WeChat MP)"),
    ("`loop-gateway-rss`", "`ga-gateway.exe`", "15 min", "Standby RSS poller (active when `GA_FEED_URLS` is set)"),
    ("`loop-gateway-imap`", "`ga-gateway.exe`", "configured", "Standby IMAP read-only/draft-only poller (`GA_IMAP_*`)"),
]

CLI_CHEATSHEET = [
    ("`ga-cli status`", "Print daemon runtime JSON (`/status`)"),
    ("`ga-cli features`", "Print the live feature catalog JSON (`/features`)"),
    ("`ga-cli jobs [id]`", "List periodic jobs & loops, or inspect one job's runs"),
    ("`ga-cli brain`", "Print `my-agent-brain` bridge status & pending proposals"),
    ("`ga-cli steer \"<msg>\"`", "Enqueue an owner steer instruction"),
    ("`ga-cli halt`", "Trigger `<10ms` P0 emergency halt"),
    ("`ga-cli trace [--limit N]`", "Tail recent Flight Recorder entries"),
    ("`ga-cli verify-log <path>`", "Verify SHA-256 hash chain integrity"),
    ("`ga-cli attach`", "Stream live Flight Recorder updates"),
    ("`ga-cli memory` / `kb-query`", "Inspect L2 profile or query xagent KB"),
    ("`ga-cli autonomy`", "Print scheduler targets and pending gates"),
    ("`ga-cli backup` / `backup-verify`", "Run or verify encrypted `.gabak` archives"),
    ("`ga-cli relay` / `mcp call` / `evolve` / `rsi-report`", "Pass through advanced daemon commands"),
]


def load_catalog() -> dict:
    return json.loads(CATALOG_PATH.read_text(encoding="utf-8"))


def validate_catalog(data: dict, allow_missing_output: bool = False) -> list[str]:
    errors: list[str] = []
    if data.get("schema_version") != 1:
        errors.append(f"Unsupported schema_version: {data.get('schema_version')}")
    categories = data.get("categories")
    features = data.get("features")
    if not isinstance(categories, list) or not categories:
        errors.append("categories must be a non-empty list")
        return errors
    if not isinstance(features, list) or not features:
        errors.append("features must be a non-empty list")
        return errors

    cat_ids: set[str] = set()
    for c in categories:
        cid = c.get("id")
        if not cid or cid in cat_ids:
            errors.append(f"Duplicate or empty category id: {cid!r}")
        for k in ("id", "name", "name_zh", "order"):
            if k not in c:
                errors.append(f"Category {cid!r} missing key {k!r}")
        cat_ids.add(str(cid))

    seen_ids: set[str] = set()
    for f in features:
        fid = f.get("id", "<missing>")
        if not isinstance(fid, str) or not fid or fid in seen_ids:
            errors.append(f"Duplicate or invalid feature id: {fid!r}")
        seen_ids.add(str(fid))
        for k in REQUIRED_FEATURE_KEYS:
            if k not in f:
                errors.append(f"Feature {fid!r} missing key {k!r}")
        if f.get("category") not in cat_ids:
            errors.append(f"Feature {fid!r} references unknown category {f.get('category')!r}")
        if f.get("status") not in ("active", "standby"):
            errors.append(f"Feature {fid!r} has invalid status {f.get('status')!r}")
        for rel in f.get("files", []):
            p = ROOT / rel
            if allow_missing_output and p.resolve() == OUT_MD_PATH.resolve():
                continue
            if not p.exists():
                errors.append(f"Feature {fid!r} references missing file: {rel}")
    return errors


def md_escape(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ").strip()


def render_markdown(data: dict) -> str:
    categories = sorted(data["categories"], key=lambda c: c["order"])
    features = data["features"]
    active_count = sum(1 for f in features if f["status"] == "active")
    standby_count = sum(1 for f in features if f["status"] == "standby")

    lines: list[str] = [
        "# GeneralAgent Feature Directory",
        "",
        "> **Generated file** — do not edit by hand. Source of truth: [`web/features.json`](../../web/features.json).",
        "> Regenerate: `python scripts/sync_feature_catalog.py --write`",
        "> Drift check: `python scripts/sync_feature_catalog.py --check`",
        "> Live lookup: **Telegram** (`/features`, `功能列表`, `查功能 <keyword>`), **Web Control Room** (`http://127.0.0.1:18790`), **API** (`GET /features`), or **CLI** (`ga-cli features`).",
        "",
        f"- **Catalog Version**: `{data['version']}`",
        f"- **Last Updated**: `{data['updated_at']}`",
        f"- **Categories**: `{len(categories)}`",
        f"- **Features**: `{len(features)}` total (`{active_count}` active, `{standby_count}` standby)",
        "",
        "## Quick Cheatsheet: Telegram Commands",
        "",
        "| Command / Trigger | What It Does | Status |",
        "| :--- | :--- | :--- |",
    ]
    for cmd, desc, status in TELEGRAM_CHEATSHEET:
        lines.append(f"| {cmd} | {desc} | {status} |")

    lines.extend([
        "",
        "## Quick Cheatsheet: Default Scheduled Autonomy Targets",
        "",
        "| Target ID | Kind | Cadence | Purpose |",
        "| :--- | :--- | :--- | :--- |",
    ])
    for tid, kind, cadence, purpose in SCHEDULED_TARGETS:
        lines.append(f"| {tid} | {kind} | {cadence} | {purpose} |")

    lines.extend([
        "",
        "## Quick Cheatsheet: Background Periodic Loops",
        "",
        "| Loop ID | Process | Cadence | Purpose |",
        "| :--- | :--- | :--- | :--- |",
    ])
    for lid, proc, cadence, purpose in BACKGROUND_LOOPS:
        lines.append(f"| {lid} | {proc} | {cadence} | {purpose} |")

    lines.extend([
        "",
        "## Quick Cheatsheet: Native CLI (`ga-cli.exe`)",
        "",
        "| Command | Purpose |",
        "| :--- | :--- |",
    ])
    for cmd, purpose in CLI_CHEATSHEET:
        lines.append(f"| {cmd} | {purpose} |")

    lines.extend(["", "## Features by Everyday Scenario", ""])

    for cat in categories:
        cat_features = [f for f in features if f["category"] == cat["id"]]
        if not cat_features:
            continue
        lines.append(f"### {cat['order']}. {cat['name']}")
        lines.append("")
        lines.append("| Feature | Status | Since | What It Does | How to Use | Key Endpoints / Files |")
        lines.append("| :--- | :--- | :--- | :--- | :--- | :--- |")
        for f in cat_features:
            refs: list[str] = []
            for ep in f.get("endpoints", []):
                refs.append(f"`{ep}`")
            for rel in f.get("files", [])[:3]:
                refs.append(f"`{rel}`")
            ref_str = ", ".join(refs) if refs else "-"
            status_label = "Active" if f["status"] == "active" else "Standby"
            lines.append(
                f"| **{md_escape(f['name'])}** | {status_label} | `{f['since']}` | "
                f"{md_escape(f['summary'])} | {md_escape(f['how_to_use'])} | {md_escape(ref_str)} |"
            )
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate or verify docs/wiki/features.md from web/features.json.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--write", action="store_true", help="Write docs/wiki/features.md from web/features.json")
    group.add_argument("--check", action="store_true", help="Validate catalog, file paths, and docs/wiki/features.md drift")
    args = parser.parse_args()

    if not CATALOG_PATH.is_file():
        print(f"FAIL: missing catalog at {CATALOG_PATH}", file=sys.stderr)
        return 1

    data = load_catalog()
    errors = validate_catalog(data, allow_missing_output=args.write)
    if errors:
        for e in errors:
            print(f"FAIL: {e}", file=sys.stderr)
        return 1

    rendered = render_markdown(data)

    if args.write:
        OUT_MD_PATH.parent.mkdir(parents=True, exist_ok=True)
        OUT_MD_PATH.write_text(rendered, encoding="utf-8", newline="\n")
        print(
            f"WROTE: {OUT_MD_PATH.relative_to(ROOT)} "
            f"(features={len(data['features'])}, categories={len(data['categories'])})"
        )
        return 0

    if not OUT_MD_PATH.is_file():
        print(f"FAIL: missing generated doc {OUT_MD_PATH.relative_to(ROOT)}; run --write", file=sys.stderr)
        return 1

    existing = OUT_MD_PATH.read_text(encoding="utf-8").replace("\r\n", "\n")
    if existing != rendered.replace("\r\n", "\n"):
        print(
            f"FAIL: {OUT_MD_PATH.relative_to(ROOT)} is out of sync with {CATALOG_PATH.relative_to(ROOT)}; "
            "run: python scripts/sync_feature_catalog.py --write",
            file=sys.stderr,
        )
        return 1

    print(
        f"PASS: feature catalog green "
        f"(features={len(data['features'])}, categories={len(data['categories'])}, version={data['version']})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
