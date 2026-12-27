#!/usr/bin/env python3
"""Phase 3 DoD verifier: generate Draw.io + Excel from synthetic benchmark and run full audits + Excel COM."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIRROR = ROOT / ".ga-data" / "workspaces" / "ca-ts"
EVAL_DIR = ROOT / "eval" / "ca-ts"
BENCH = ROOT / ".ga-data" / "ca_ts_eval" / "benchmark"
OUT = ROOT / ".ga-data" / "ca_ts_eval" / "phase3_run"


def run(cmd: list[str], cwd: Path | None = None, timeout: int = 120) -> str:
    proc = subprocess.run(cmd, cwd=str(cwd) if cwd else None, capture_output=True, text=True, encoding="utf-8", timeout=timeout)
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
    return proc.stdout


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    # 1. Ensure synthetic benchmark exists
    if not (BENCH / "sources").is_dir():
        run(["node", str(EVAL_DIR / "build_synthetic_benchmark.mjs"), "--out-dir", str(BENCH), "--jszip-from", str(MIRROR)], cwd=ROOT)

    # 2. Generate Draw.io + Excel via run_artifacts.ts --mode mock
    run([
        "node", "--import", "tsx", str(MIRROR / "src" / "cli" / "run_artifacts.ts"),
        "--sources-dir", str(BENCH / "sources"),
        "--out-dir", str(OUT),
        "--title", "Northstar Cloud Platform Architecture & KPIs",
        "--mode", "mock",
    ], cwd=MIRROR)

    # 3. Audit Draw.io
    drawio_audit = json.loads(run([sys.executable, str(EVAL_DIR / "drawio_audit.py"), "--drawio", str(OUT / "architecture.drawio")]))

    # 4. Audit Excel (Tier-1 OOXML + Tier-2 live Excel COM recalculation)
    xlsx_audit = json.loads(run([sys.executable, str(EVAL_DIR / "xlsx_audit.py"), "--xlsx", str(OUT / "deliverable.xlsx")]))

    gates = {
        "drawio_valid_xml": drawio_audit["valid_xml"] is True,
        "drawio_zero_overlap": drawio_audit["overlap_count"] == 0,
        "drawio_zero_dangling_edges": drawio_audit["dangling_edges"] == 0,
        "drawio_score_ge_95": drawio_audit["composite_drawio_score"] >= 95.0,
        "xlsx_excel_com_verified": xlsx_audit["excel_com_verified"] is True,
        "xlsx_zero_formula_errors": xlsx_audit["formula_error_count"] == 0,
        "xlsx_has_live_formulas": xlsx_audit["formula_count"] > 0,
        "xlsx_has_traceability": xlsx_audit["has_traceability_sheet"] is True,
        "xlsx_score_ge_95": xlsx_audit["composite_xlsx_score"] >= 95.0,
    }
    report = {
        "all_gates_passed": all(gates.values()),
        "gates": gates,
        "drawio_audit": drawio_audit,
        "xlsx_audit": xlsx_audit,
    }
    report_path = OUT / "phase3_dod_report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({
        "all_gates_passed": report["all_gates_passed"],
        "gates": gates,
        "drawio_score": drawio_audit["composite_drawio_score"],
        "xlsx_score": xlsx_audit["composite_xlsx_score"],
        "excel_formula_count": xlsx_audit.get("excel_formula_count"),
        "formula_error_count": xlsx_audit.get("formula_error_count"),
        "report_path": str(report_path),
    }, indent=2))
    return 0 if report["all_gates_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
