#!/usr/bin/env python3
"""Read-only regression verifier for xagent/scripts/classify_bookmarks.py."""

from __future__ import annotations

import json
from pathlib import Path
import sys

XAGENT_SCRIPTS = Path(r"C:\Users\lilin\xagent\scripts")
GOLD_PATH = Path(__file__).resolve().parent / "kb_classifier_gold.json"


def main() -> int:
    if not XAGENT_SCRIPTS.is_dir():
        print(json.dumps({"ok": False, "error": f"missing {XAGENT_SCRIPTS}"}))
        return 1
    sys.path.insert(0, str(XAGENT_SCRIPTS))
    from classify_bookmarks import classify_one  # type: ignore

    payload = json.loads(GOLD_PATH.read_text(encoding="utf-8"))
    cases = payload.get("cases") or []
    passed = 0
    mismatches = []

    for case in cases:
        cid = case["id"]
        expected = case["expected_category"]
        rec = dict(case["record"])
        rec.setdefault("created_date", "2026-12-29")
        res = classify_one(rec, None)
        got = res["category"]
        if got == expected:
            passed += 1
        else:
            mismatches.append({
                "id": cid,
                "expected": expected,
                "got": got,
                "score": res.get("score"),
                "title": rec.get("title"),
            })

    total = len(cases)
    report = {
        "ok": len(mismatches) == 0,
        "passed": passed,
        "total": total,
        "accuracy": round(passed / total, 4) if total else 0.0,
        "mismatches": mismatches,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
