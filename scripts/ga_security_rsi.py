#!/usr/bin/env python3
"""Aegis 2.0 Phase 3 — SafeMind-style closed-loop Security-RSI.

Reads local security alerts, SupplyChainGuard reports, and recent xagent/kb security notes,
enforces a benign-domain allowlist (recording rejected candidates as `refuted_hypothesis`,
Zero Deletion) and the read-only purple-team gate (`eval/security_atomic_redteam.py`),
archives prior IOC feeds, and writes a weekly English Markdown digest.
"""

from __future__ import annotations

import argparse
import ipaddress
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.request import Request, urlopen

PUBLIC_IP_FEEDS = (
    ("feodo_tracker", "https://feodotracker.abuse.ch/downloads/ipblocklist.txt"),
    ("emerging_threats_compromised", "https://rules.emergingthreats.net/blockrules/compromised-ips.txt"),
)
MAX_BLOCKED_IPS = 2500

PROTECTED_BENIGN_SUFFIXES = (
    "github.com",
    "githubusercontent.com",
    "openai.com",
    "anthropic.com",
    "microsoft.com",
    "windowsupdate.com",
    "cloudfront.net",
    "googleapis.com",
    "google.com",
    "gstatic.com",
    "huggingface.co",
    "arxiv.org",
    "pypi.org",
    "pythonhosted.org",
    "crates.io",
    "npmjs.org",
    "x.com",
    "twimg.com",
    "telegram.org",
    "tailscale.com",
    "localhost",
)

DOMAIN_RE = re.compile(r"\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{1,63})+)\b", re.I)
SECURITY_KW_RE = re.compile(r"(sandbox|supply.?chain|exfiltrat|prompt.?inject|malware|cve-|mal-|zero.?trust|firewall|dlp|canary|dns)", re.I)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def is_protected_benign_domain(domain: str) -> bool:
    d = domain.strip().strip(".").lower()
    if not d:
        return True
    if d.endswith((".local", ".internal", ".arpa")):
        return True
    return any(d == suf or d.endswith("." + suf) for suf in PROTECTED_BENIGN_SUFFIXES)


def filter_candidate_domains(candidates: list[str]) -> tuple[list[str], list[dict[str, str]]]:
    accepted: list[str] = []
    refuted: list[dict[str, str]] = []
    seen: set[str] = set()
    for raw in candidates:
        d = raw.strip().lower().strip(".")
        if not d or d in seen or not DOMAIN_RE.fullmatch(d):
            continue
        seen.add(d)
        if is_protected_benign_domain(d):
            refuted.append({
                "candidate": d,
                "status": "refuted_hypothesis",
                "reason": "protected_benign_allowlist",
            })
        else:
            accepted.append(d)
    return accepted, refuted


def load_recent_alerts(alerts_path: Path, limit: int = 50) -> list[dict[str, Any]]:
    if not alerts_path.is_file():
        return []
    out: list[dict[str, Any]] = []
    for line in alerts_path.read_text(encoding="utf-8", errors="ignore").splitlines()[-limit:]:
        try:
            obj = json.loads(line)
            if isinstance(obj, dict):
                out.append(obj)
        except Exception:
            continue
    return out


def scan_recent_xagent_security_notes(kb_dir: Path, limit: int = 20) -> list[dict[str, str]]:
    cat_dir = kb_dir / "Categories"
    if not cat_dir.is_dir():
        return []
    files = sorted(
        (p for p in cat_dir.rglob("*.md") if p.name != "_Index.md"),
        key=lambda p: p.name,
        reverse=True,
    )
    matched: list[dict[str, str]] = []
    for p in files[:250]:
        try:
            head = p.read_text(encoding="utf-8", errors="ignore")[:1800]
        except Exception:
            continue
        if SECURITY_KW_RE.search(p.name + "\n" + head):
            title = p.stem
            for line in head.splitlines():
                if line.startswith("# "):
                    title = line[2:].strip()
                    break
            matched.append({"file": p.name, "title": title[:110]})
            if len(matched) >= limit:
                break
    return matched


def run_atomic_gate(repo_root: Path) -> tuple[bool, int, int]:
    script = repo_root / "eval" / "security_atomic_redteam.py"
    if not script.is_file():
        return False, 0, 0
    try:
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", str(script)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
        )
        data = json.loads((proc.stdout or "{}").strip() or "{}")
        return bool(proc.returncode == 0 and data.get("ok")), int(data.get("passed") or 0), int(data.get("total") or 0)
    except Exception:
        return False, 0, 0


def run_self_test() -> int:
    accepted, refuted = filter_candidate_domains([
        "github.com",
        "api.openai.com",
        "d111111abcdef8.cloudfront.net",
        "dropper-c2.evil-invalid.xyz",
    ])
    refuted_names = {r["candidate"] for r in refuted}
    ok = (
        accepted == ["dropper-c2.evil-invalid.xyz"]
        and "github.com" in refuted_names
        and "api.openai.com" in refuted_names
        and "d111111abcdef8.cloudfront.net" in refuted_names
        and all(r["status"] == "refuted_hypothesis" for r in refuted)
    )
    print(json.dumps({
        "ok": ok,
        "accepted": accepted,
        "refuted_count": len(refuted),
        "protected_blocked": sorted(refuted_names),
    }, ensure_ascii=False, indent=2))
    return 0 if ok else 1


def is_public_routable_ipv4(raw: str) -> bool:
    try:
        ip = ipaddress.ip_address(raw.strip())
    except ValueError:
        return False
    if ip.version != 4:
        return False
    if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_unspecified:
        return False
    # Exclude Tailscale CGNAT 100.64.0.0/10
    if ip in ipaddress.ip_network("100.64.0.0/10"):
        return False
    return True


def fetch_public_threat_iocs(offline: bool) -> tuple[list[str], list[str]]:
    if offline:
        return [], ["offline"]
    ips: set[str] = set()
    statuses: list[str] = []
    for name, url in PUBLIC_IP_FEEDS:
        try:
            req = Request(url, headers={"User-Agent": "GeneralAgent-Aegis/1.5"})
            with urlopen(req, timeout=8) as resp:
                body = resp.read().decode("utf-8", errors="ignore")
            added = 0
            for ln in body.splitlines():
                s = ln.strip()
                if not s or s.startswith("#"):
                    continue
                if is_public_routable_ipv4(s):
                    ips.add(s)
                    added += 1
            statuses.append(f"{name}:ok({added})")
        except Exception as exc:
            statuses.append(f"{name}:err({type(exc).__name__})")
    return sorted(ips)[:MAX_BLOCKED_IPS], statuses


def main() -> int:
    parser = argparse.ArgumentParser(description="Aegis Phase 3 Security-RSI")
    parser.add_argument("--repo-root", type=Path, default=Path(r"c:\Users\lilin\GeneralAgent"))
    parser.add_argument("--data-dir", type=Path, default=None)
    parser.add_argument("--xagent-root", type=Path, default=Path(r"C:\Users\lilin\xagent"))
    parser.add_argument("--daemon-url", default="http://127.0.0.1:18790")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()

    repo_root = args.repo_root.resolve()
    data_dir = (args.data_dir or (repo_root / ".ga-data")).resolve()
    kb_dir = args.xagent_root / "kb"
    now = utc_now()
    week_tag = now.strftime("%Y-W%W")

    alerts = load_recent_alerts(data_dir / "security_alerts.jsonl")
    sc_path = data_dir / "supply_chain_latest.json"
    sc_report = json.loads(sc_path.read_text(encoding="utf-8")) if sc_path.is_file() else {}
    kb_notes = scan_recent_xagent_security_notes(kb_dir, limit=15)

    raw_domains: list[str] = []
    for a in alerts:
        if a.get("category") == "dns_exfil" and a.get("remote_addr"):
            raw_domains.append(str(a["remote_addr"]))
    accepted_domains, refuted = filter_candidate_domains(raw_domains)

    # Known historical malicious package advisories tracked from KB + SupplyChainGuard.
    mal_pkgs = list(sc_report.get("malicious_packages") or [])
    known_advisories = [{"ecosystem": "PyPI", "name": "litellm", "version": "1.82.8", "id": "MAL-2026-2144"}]
    for mp in mal_pkgs:
        known_advisories.append({
            "ecosystem": mp.get("ecosystem", ""),
            "name": mp.get("name", ""),
            "version": mp.get("version", ""),
            "id": (mp.get("ids") or ["MAL-UNKNOWN"])[0],
        })

    gate_ok, gate_passed, gate_total = run_atomic_gate(repo_root)
    blocked_ips, feed_statuses = fetch_public_threat_iocs(args.offline)

    ioc_path = data_dir / "security_ioc_feed.json"
    digest_path = kb_dir / "Synthesis" / f"Security_RSI_Digest_{week_tag}.md"
    promoted = False

    if not args.dry_run and gate_ok:
        if ioc_path.is_file():
            hist_dir = data_dir / "security_ioc_history"
            hist_dir.mkdir(parents=True, exist_ok=True)
            stamp = now.strftime("%Y%m%d_%H%M%SZ")
            shutil.copy2(ioc_path, hist_dir / f"security_ioc_feed_{stamp}.json")
        ioc_feed = {
            "updated_at_utc": now.isoformat(),
            "week": week_tag,
            "atomic_gate": f"{gate_passed}/{gate_total}",
            "threat_feeds": feed_statuses,
            "blocked_ips": blocked_ips,
            "blocked_domains": sorted(set(accepted_domains)),
            "malicious_package_advisories": known_advisories,
            "refuted_hypotheses": refuted,
        }
        atomic_write_json(ioc_path, ioc_feed)
        promoted = True

    lines = [
        f"# Security-RSI Weekly Digest ({week_tag})",
        "",
        f"- **Generated**: `{now.isoformat()}`",
        f"- **Purple-Team Gate (`eval/security_atomic_redteam.py`)**: `{gate_passed}/{gate_total}` (`ok={gate_ok}`)",
        f"- **IOC Feed Promoted**: `{promoted}`",
        f"- **Active Hostile C2 IPs Loaded**: `{len(blocked_ips)}` ({', '.join(feed_statuses)})",
        f"- **Supply-Chain Snapshot**: packages={sc_report.get('packages_audited', 0)}, malicious={sc_report.get('malicious_count', 0)}, cve_recommendations={sc_report.get('cve_count', 0)}, skills_mcp={sc_report.get('skills_audited', 0)}",
        f"- **Recent Host Alerts Reviewed**: `{len(alerts)}`",
        f"- **Candidate Domains Accepted / Refuted**: `{len(accepted_domains)}` / `{len(refuted)}`",
        "",
        "## Tracked Malicious Package Advisories",
        "",
    ]
    for adv in known_advisories:
        lines.append(f"- `{adv['ecosystem']}:{adv['name']}=={adv['version']}` ({adv['id']})")
    lines.extend(["", "## Recent Security Intelligence Notes (`xagent/kb`)", ""])
    for n in kb_notes:
        lines.append(f"- `{n['file']}` — {n['title']}")
    if not kb_notes:
        lines.append("- None found.")
    if refuted:
        lines.extend(["", "## Refuted Hypotheses (Protected Allowlist)", ""])
        for r in refuted:
            lines.append(f"- `{r['candidate']}` — {r['reason']}")

    if not args.dry_run:
        digest_path.parent.mkdir(parents=True, exist_ok=True)
        digest_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    summary = {
        "ok": gate_ok,
        "generated_at_utc": now.isoformat(),
        "week": week_tag,
        "dry_run": args.dry_run,
        "promoted": promoted,
        "atomic_gate_passed": gate_passed,
        "atomic_gate_total": gate_total,
        "alerts_reviewed": len(alerts),
        "kb_security_notes_reviewed": len(kb_notes),
        "accepted_domains_count": len(accepted_domains),
        "blocked_ips_count": len(blocked_ips),
        "threat_feeds": feed_statuses,
        "refuted_count": len(refuted),
        "ioc_path": str(ioc_path),
        "digest_path": str(digest_path),
    }
    if not args.dry_run:
        atomic_write_json(data_dir / "security_rsi_latest.json", summary)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if summary["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
