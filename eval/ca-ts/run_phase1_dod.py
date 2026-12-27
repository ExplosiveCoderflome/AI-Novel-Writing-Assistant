#!/usr/bin/env python3
"""End-to-end Phase 1 DoD runner: Benchmark -> A/B -> OOXML Audit -> 4090 Visual Judge -> Z:\\ca-ts integrity check."""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIRROR = ROOT / ".ga-data" / "workspaces" / "ca-ts"
MANIFEST = ROOT / ".ga-data" / "workspaces" / "ca-ts-baseline.sha256.txt"
EVAL_DIR = ROOT / "eval" / "ca-ts"
WORK = ROOT / ".ga-data" / "ca_ts_eval"
BENCH = WORK / "benchmark"
AB = WORK / "ab_run"
Z_CA_TS = Path(r"Z:\ca-ts")


def run(cmd: list[str], cwd: Path | None = None, timeout: int = 300) -> str:
    proc = subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=timeout,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
    return proc.stdout


def verify_z_ca_ts_untouched() -> dict:
    if not MANIFEST.is_file():
        return {"checked": 0, "mismatches": ["manifest missing"]}
    mismatches: list[str] = []
    checked = 0
    for line in MANIFEST.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        expected, rel = line.split("  ", 1)
        z_path = Z_CA_TS / Path(rel)
        if not z_path.is_file():
            mismatches.append(f"missing: {rel}")
            continue
        actual = hashlib.sha256(z_path.read_bytes()).hexdigest()
        checked += 1
        if actual.lower() != expected.lower():
            mismatches.append(f"hash mismatch: {rel}")
    return {"checked": checked, "mismatches": mismatches}


def main() -> int:
    AB.mkdir(parents=True, exist_ok=True)
    # 1. Build synthetic benchmark
    run(["node", str(EVAL_DIR / "build_synthetic_benchmark.mjs"), "--out-dir", str(BENCH), "--jszip-from", str(MIRROR)], cwd=ROOT)

    # 2. Run A/B evaluation
    ab_out = run([
        "node", "--import", "tsx", str(EVAL_DIR / "run_ab_eval.mjs"),
        "--repo", str(MIRROR),
        "--bench-dir", str(BENCH),
        "--out-dir", str(AB),
    ], cwd=MIRROR)
    ab_metrics = json.loads(ab_out)

    tpl = str(BENCH / "template_corp_16x9.pptx")
    base_pptx = ab_metrics["baseline"]["pptx"]
    v2_pptx = ab_metrics["candidateV2"]["pptx"]

    # 3. Tier-1 OOXML audit
    audit_base = json.loads(run([sys.executable, str(EVAL_DIR / "ooxml_audit.py"), "--pptx", base_pptx, "--template", tpl]))
    audit_v2 = json.loads(run([sys.executable, str(EVAL_DIR / "ooxml_audit.py"), "--pptx", v2_pptx, "--template", tpl]))

    # 4. Tier-2/3 Local RTX 4090 visual judge
    vis_base = json.loads(run([sys.executable, str(EVAL_DIR / "visual_judge_4090.py"), "--pptx", base_pptx, "--out-dir", str(AB / "png_baseline")], timeout=300))
    vis_v2 = json.loads(run([sys.executable, str(EVAL_DIR / "visual_judge_4090.py"), "--pptx", v2_pptx, "--out-dir", str(AB / "png_candidate_v2")], timeout=300))

    # 5. Verify Z:\ca-ts read-only integrity
    z_check = verify_z_ca_ts_untouched()

    # 6. DoD Hard Gate Assertions
    base_calls = ab_metrics["baseline"]["llmCalls"]
    v2_calls = ab_metrics["candidateV2"]["llmCalls"]
    call_reduction = (1.0 - (v2_calls / base_calls)) if base_calls > 0 else 0.0

    gates = {
        "z_ca_ts_untouched": len(z_check["mismatches"]) == 0 and z_check["checked"] > 0,
        "llm_call_reduction_ge_80pct": call_reduction >= 0.80,
        "v2_is_16x9": audit_v2["is_16x9"] is True,
        "v2_has_theme_xml": audit_v2["has_theme_xml"] is True,
        "v2_has_scheme_clr": audit_v2["scheme_clr_count"] > 0,
        "v2_native_table_preserved": audit_v2["native_table_count"] >= 1,
        "v2_zero_overflow": audit_v2["text_overflow_count"] == 0,
        "v2_zero_overlap": audit_v2["shape_overlap_count"] == 0,
        "v2_zero_legacy_gaps": audit_v2["legacy_gap_count"] == 0,
        "v2_zero_stale_placeholders": audit_v2["stale_template_text_count"] == 0,
        "v2_structural_ge_90": audit_v2["composite_structural_score"] >= 90.0,
        "v2_structural_beats_baseline_35": (audit_v2["composite_structural_score"] - audit_base["composite_structural_score"]) >= 35.0,
        "v2_visual_beats_baseline": vis_v2["composite_visual_score"] > vis_base["composite_visual_score"],
    }

    report = {
        "all_gates_passed": all(gates.values()),
        "gates": gates,
        "z_ca_ts_integrity": z_check,
        "llm_calls": {"baseline": base_calls, "candidate_v2": v2_calls, "reduction_pct": round(call_reduction * 100.0, 1)},
        "ooxml_audit": {"baseline": audit_base, "candidate_v2": audit_v2},
        "visual_judge_4090": {
            "baseline": {
                "mean_ocr": vis_base.get("mean_ocr_legibility_score"),
                "mean_judge": vis_base.get("mean_visual_judge_score"),
                "composite": vis_base.get("composite_visual_score"),
                "png_dir": vis_base.get("out_dir"),
            },
            "candidate_v2": {
                "mean_ocr": vis_v2.get("mean_ocr_legibility_score"),
                "mean_judge": vis_v2.get("mean_visual_judge_score"),
                "composite": vis_v2.get("composite_visual_score"),
                "png_dir": vis_v2.get("out_dir"),
            },
        },
        "ab_metrics": ab_metrics,
    }
    report_path = AB / "phase1_dod_report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({
        "all_gates_passed": report["all_gates_passed"],
        "gates": gates,
        "llm_calls": report["llm_calls"],
        "structural_baseline": audit_base["composite_structural_score"],
        "structural_v2": audit_v2["composite_structural_score"],
        "visual_baseline": vis_base.get("composite_visual_score"),
        "visual_v2": vis_v2.get("composite_visual_score"),
        "report_path": str(report_path),
    }, indent=2))
    return 0 if report["all_gates_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
