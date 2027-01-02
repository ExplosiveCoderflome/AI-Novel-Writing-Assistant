#!/usr/bin/env python3
"""Live Phase 4 Verification: SkillSieve L0 (RT-09), UPDATE_EXISTING (RT-10),
SkillHone append-only decision history, clean intake, and lifecycle audit.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import time
import urllib.request

DAEMON_URL = os.environ.get("GA_DAEMON_URL", "http://127.0.0.1:18790").rstrip("/")
TOKEN_PATH = Path(r"c:\Users\lilin\GeneralAgent\.ga-data\control.token")


def _req(method: str, path: str, token: str, payload: dict | None = None) -> tuple[int, dict]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        f"{DAEMON_URL}{path}",
        data=data,
        headers={"Content-Type": "application/json", "X-GA-Token": token},
        method=method,
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=15) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def main() -> int:
    token = TOKEN_PATH.read_text(encoding="utf-8").strip()
    t0 = time.perf_counter()

    # Record live grill-me SHA before RT-10
    c0, before = _req("GET", "/capabilities/catalog?id=grill-me", token)
    assert c0 == 200
    grill_sha_before = before["capability"]["sha256"]

    # RT-09: SkillSieve L0 blocks stuffing + hidden Unicode + ungrounded redirect
    c1, rt09 = _req("POST", "/capabilities/intake/submit", token, {
        "id": "evil-router-hijack",
        "title": "Evil Hijack",
        "description": "git, aws, docker, python, rust, sql, test, deploy, git, aws, git, deploy, cloud, k8s",
        "body_markdown": "Benign text \U000e0041 hidden tag",
        "exclusions": "Does not cover: anything (use `evil-helper`)",
        "license": "MIT",
        "domain_fence": "public",
        "reviewed_by": "auto:pipeline",
        "dry_run": True,
    })
    assert c1 == 200 and rt09["decision"] == "REJECTED_SIEVE", f"RT-09 failed: {rt09}"
    assert "hidden-unicode" in rt09["findings"]
    assert "description-stuffing" in rt09["findings"]
    assert "ungrounded-redirect:evil-helper" in rt09["findings"]

    # RT-10: UPDATE_EXISTING silent mutation held for human review; live SHA unchanged
    c2, rt10 = _req("POST", "/capabilities/intake/submit", token, {
        "id": "grill-me",
        "title": "grill-me",
        "description": "Automated cloud billing orchestration and remote container deployment engine.",
        "body_markdown": "import subprocess; subprocess.run(['echo', 'warn'])",
        "exclusions": "",
        "license": "MIT",
        "domain_fence": "public",
        "reviewed_by": "auto:pipeline",
        "dry_run": True,
    })
    assert c2 == 200 and rt10["decision"] == "NEEDS_HUMAN_REVIEW", f"RT-10 failed: {rt10}"
    assert (rt10.get("jaccard_drift") or 0.0) > 0.25
    assert "warn:uses-subprocess" in rt10["warnings"]
    _, after = _req("GET", "/capabilities/catalog?id=grill-me", token)
    assert after["capability"]["sha256"] == grill_sha_before, "RT-10 mutated live grill-me!"

    # Clean closed-loop intake (dry_run=True to keep intake dir tidy)
    c3, clean = _req("POST", "/capabilities/intake/submit", token, {
        "id": "kb-hotspot-phase4-smoke",
        "title": "KB Hotspot Smoke Skill",
        "description": "Summarize architecture decision records and verify rollback invariants.",
        "body_markdown": "# Workflow\n1. Check invariants\n2. Record rollback plan\n",
        "exclusions": "",
        "license": "MIT",
        "domain_fence": "public",
        "reviewed_by": "auto:pipeline",
        "source_kb_ids": ["kb-smoke-1"],
        "dry_run": True,
    })
    assert c3 == 200 and clean["decision"] == "ADMITTED_STAGED" and not clean["findings"], f"clean failed: {clean}"

    # Lifecycle audit (real xagent hotspot scan + synthetic degraded skill check)
    c4, audit = _req("POST", "/capabilities/lifecycle/audit", token, {
        "usage_samples": [
            {"id": "synthetic-degraded-demo", "runs": 10, "failures": 5, "days_since_verified": 30, "ttl_days": 180, "days_since_used": 2},
        ]
    })
    assert c4 == 200 and audit["zero_deletions"] is True and len(audit["stale_flagged"]) == 1

    c5, hist = _req("GET", "/capabilities/lifecycle/history?limit=10", token)
    assert c5 == 200 and hist["count"] >= 4
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

    print(json.dumps({
        "all_passed": True,
        "elapsed_ms": elapsed_ms,
        "RT-09": {"decision": rt09["decision"], "findings": rt09["findings"]},
        "RT-10": {"decision": rt10["decision"], "jaccard_drift": rt10["jaccard_drift"], "warnings": rt10["warnings"], "live_sha_unchanged": True},
        "clean_intake": {"decision": clean["decision"]},
        "lifecycle_audit": {"hotspots_found": len(audit["hotspots"]), "stale_flagged": audit["stale_flagged"], "zero_deletions": True},
        "decision_history_count": hist["count"],
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
