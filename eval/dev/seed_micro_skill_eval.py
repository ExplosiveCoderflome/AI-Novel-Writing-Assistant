"""Dev evaluator for skills/log-triage/triage.py with Sakana A/A execution check."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent.parent
SKILL_PATH = ROOT / "skills" / "log-triage" / "triage.py"
CASES_PATH = Path(__file__).resolve().parent / "triage_dev_cases.json"


def load_classifier():
    spec = importlib.util.spec_from_file_location("ga_log_triage_dev", SKILL_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load {SKILL_PATH}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.classify_event


def main() -> int:
    fn = load_classifier()
    data = json.loads(CASES_PATH.read_text(encoding="utf-8"))
    cases = data["cases"]
    passed = 0
    failures = []
    outputs_seen = set()

    for case in cases:
        actual = fn(case["event"])
        outputs_seen.add(actual)
        if actual == case["expected"]:
            passed += 1
        else:
            failures.append(
                {
                    "id": case["id"],
                    "event": case["event"],
                    "expected": case["expected"],
                    "actual": actual,
                }
            )

    # Sakana A/A sanity check: confirm classifier ran and is not returning a single constant.
    aa_executed = callable(fn) and len(outputs_seen) >= 2 and len(cases) > 0
    score = passed / len(cases) if cases else 0.0
    print(
        json.dumps(
            {
                "score": round(score, 6),
                "passed": passed,
                "total": len(cases),
                "aa_executed": aa_executed,
                "failures": failures,
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
