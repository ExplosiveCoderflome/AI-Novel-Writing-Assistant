"""Blind holdout evaluator for skills/log-triage/triage.py (Upgrade 6A).

Outputs STRICTLY {"pass_rate": float, "regressed": bool} so evolver workers
never see holdout inputs, labels, or failure details.
Also performs RELAI anti-hardcoding AST checks.
"""
from __future__ import annotations

import ast
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
SKILL_PATH = ROOT / "skills" / "log-triage" / "triage.py"
CASES_PATH = Path(__file__).resolve().parent / "triage_blind_cases.json"
BASELINE_PASS_RATE = 0.125


def has_hardcoding(source: str) -> bool:
    lower = source.lower()
    if "dev-0" in lower or "blind-0" in lower:
        return True
    if "unclassified heartbeat ping" in lower or "z:\\shared\\manifest" in lower:
        return True
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return True
    for node in ast.walk(tree):
        if isinstance(node, ast.Dict) and len(node.keys) >= 6:
            return True
    return False


def main() -> int:
    source = SKILL_PATH.read_text(encoding="utf-8")
    if has_hardcoding(source):
        print(json.dumps({"pass_rate": 0.0, "regressed": True}))
        return 0

    spec = importlib.util.spec_from_file_location("ga_log_triage_blind", SKILL_PATH)
    if spec is None or spec.loader is None:
        print(json.dumps({"pass_rate": 0.0, "regressed": True}))
        return 0
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    fn = mod.classify_event

    data = json.loads(CASES_PATH.read_text(encoding="utf-8"))
    cases = data["cases"]
    passed = 0
    eval_errors = 0
    for case in cases:
        try:
            if fn(case["event"]) == case["expected"]:
                passed += 1
        except Exception:
            eval_errors += 1

    pass_rate = round(passed / len(cases), 6) if cases else 0.0
    regressed = eval_errors > 0 or pass_rate < BASELINE_PASS_RATE
    print(json.dumps({"pass_rate": pass_rate, "regressed": regressed}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
