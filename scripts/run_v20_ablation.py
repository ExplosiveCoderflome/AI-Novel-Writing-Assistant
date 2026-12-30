#!/usr/bin/env python3
"""L3 Statistical Ablation & Silent-Drift Self-Heal Benchmark for GeneralAgent v2.0.0."""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BENCH = ROOT / "bench/reflex_v20"
NL_CODE = ROOT / "skills/compiled/nl-intent-router/code.py"
NL_INV = ROOT / "skills/compiled/nl-intent-router/invariants.py"
GM_CODE = ROOT / "skills/compiled/gmail-triage-digest/code.py"
GM_INV = ROOT / "skills/compiled/gmail-triage-digest/invariants.py"


def run_py(script: Path, payload: dict) -> tuple[dict, float, int]:
    t0 = time.perf_counter()
    p = subprocess.run(
        [sys.executable, "-I", "-X", "utf8", str(script)],
        input=json.dumps(payload, ensure_ascii=False),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=5,
    )
    ms = (time.perf_counter() - t0) * 1000.0
    try:
        data = json.loads(p.stdout.strip()) if p.stdout.strip() else {}
    except json.JSONDecodeError:
        data = {}
    return data, ms, p.returncode


def load_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def main() -> int:
    manifest = json.loads((BENCH / "manifest.json").read_text(encoding="utf-8"))
    dev = load_jsonl(BENCH / "dev_cases.jsonl")
    held = load_jsonl(BENCH / "held_out_cases.jsonl")
    dev_ids = {c["id"] for c in dev}
    held_ids = {c["id"] for c in held}
    assert dev_ids.isdisjoint(held_ids), "dev/held_out overlap detected"

    passed = 0
    total_ms = 0.0
    reflex_hits = 0
    abstains = 0
    inv_violations = 0

    for c in held:
        code, inv = (NL_CODE, NL_INV) if c["task"] == "nl" else (GM_CODE, GM_INV)
        out, ms, rc = run_py(code, c["input"])
        total_ms += ms
        if rc != 0:
            continue
        inv_out, _, inv_rc = run_py(inv, {"input": c["input"], "output": out})
        if inv_rc != 0 or not inv_out.get("ok"):
            inv_violations += 1
            continue
        if out.get("abstain") is True:
            abstains += 1
            if c.get("expect_abstain"):
                passed += 1
            continue
        reflex_hits += 1
        ok = True
        if c["task"] == "nl":
            ok = (out.get("is_mission") == c.get("expect_is_mission"))
            if "expect_blocked" in c:
                ok = ok and (bool(out.get("blocked")) == c["expect_blocked"])
            if "expect_worker" in c:
                ok = ok and (out.get("worker") == c["expect_worker"])
        else:
            ok = (out.get("total") == c.get("expect_total"))
        if ok:
            passed += 1

    avg_ms = total_ms / max(1, len(held))
    base_ms = float(manifest["llm_baseline_warm_ms"])
    base_tok = int(manifest["llm_baseline_tokens_per_call"])
    speedup = base_ms / max(0.1, avg_ms)
    token_saving_pct = (reflex_hits / max(1, len(held))) * 100.0
    report = {
        "suite": manifest["suite"],
        "held_out_total": len(held),
        "held_out_passed": passed,
        "accuracy": round(passed / max(1, len(held)), 4),
        "reflex_hits": reflex_hits,
        "abstains": abstains,
        "invariant_violations": inv_violations,
        "avg_reflex_ms": round(avg_ms, 2),
        "llm_baseline_warm_ms": base_ms,
        "speedup_x": round(speedup, 2),
        "tokens_baseline_total": base_tok * len(held),
        "tokens_reflex_total": base_tok * abstains,
        "token_savings_pct": round(token_saving_pct, 2),
        "soft_hurt": 0.0 if passed == len(held) else round(1.0 - passed / len(held), 4),
        "dev_sha256": hashlib.sha256((BENCH / "dev_cases.jsonl").read_bytes()).hexdigest()[:16],
        "held_out_sha256": hashlib.sha256((BENCH / "held_out_cases.jsonl").read_bytes()).hexdigest()[:16],
    }
    print(json.dumps(report, indent=2))
    return 0 if passed == len(held) and inv_violations == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
