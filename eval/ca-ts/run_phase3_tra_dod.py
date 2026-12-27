#!/usr/bin/env python3
"""Phase 3 TRA DoD verifier: generate 2-page nested TRA Draw.io + 5-sheet TRA Excel + live Excel COM."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIRROR = ROOT / ".ga-data" / "workspaces" / "ca-ts"
EVAL_DIR = ROOT / "eval" / "ca-ts"
BENCH = ROOT / ".ga-data" / "ca_ts_eval" / "benchmark"
OUT = ROOT / ".ga-data" / "ca_ts_eval" / "phase3_tra_run"


def run(cmd: list[str], cwd: Path | None = None, timeout: int = 120) -> str:
    proc = subprocess.run(cmd, cwd=str(cwd) if cwd else None, capture_output=True, text=True, encoding="utf-8", timeout=timeout)
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
    return proc.stdout


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    if not (BENCH / "sources").is_dir():
        run(["node", str(EVAL_DIR / "build_synthetic_benchmark.mjs"), "--out-dir", str(BENCH), "--jszip-from", str(MIRROR)], cwd=ROOT)

    run([
        "node", "--import", "tsx", str(MIRROR / "src" / "cli" / "run_artifacts.ts"),
        "--profile", "tra",
        "--sources-dir", str(BENCH / "sources"),
        "--out-dir", str(OUT),
        "--title", "Northstar Cloud TRA Package",
        "--mode", "mock",
    ], cwd=MIRROR)

    drawio_audit = json.loads(run([sys.executable, str(EVAL_DIR / "drawio_audit.py"), "--drawio", str(OUT / "architecture.drawio"), "--profile", "tra"]))
    xlsx_audit = json.loads(run([sys.executable, str(EVAL_DIR / "xlsx_audit.py"), "--xlsx", str(OUT / "deliverable.xlsx")]))

    gates = {
        "tra_drawio_2_pages": drawio_audit["diagram_count"] == 2,
        "tra_nested_containers_ge_2": drawio_audit["nested_container_count"] >= 2,
        "tra_labeled_edges_ge_80pct": drawio_audit["labeled_edge_ratio"] >= 0.8,
        "tra_drawio_zero_overlap": drawio_audit["overlap_count"] == 0,
        "tra_drawio_zero_dangling": drawio_audit["dangling_edges"] == 0,
        "tra_drawio_score_ge_95": drawio_audit["composite_drawio_score"] >= 95.0,
        "tra_xlsx_5_sheets": xlsx_audit["sheet_count"] == 5,
        "tra_xlsx_excel_com_verified": xlsx_audit["excel_com_verified"] is True,
        "tra_xlsx_zero_formula_errors": xlsx_audit["formula_error_count"] == 0,
        "tra_xlsx_score_ge_95": xlsx_audit["composite_xlsx_score"] >= 95.0,
    }
    report = {
        "all_gates_passed": all(gates.values()),
        "gates": gates,
        "drawio_audit": drawio_audit,
        "xlsx_audit": xlsx_audit,
    }
    report_path = OUT / "phase3_tra_dod_report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({
        "all_gates_passed": report["all_gates_passed"],
        "gates": gates,
        "drawio_score": drawio_audit["composite_drawio_score"],
        "nested_containers": drawio_audit["nested_container_count"],
        "xlsx_score": xlsx_audit["composite_xlsx_score"],
        "excel_formula_count": xlsx_audit.get("excel_formula_count"),
        "formula_error_count": xlsx_audit.get("formula_error_count"),
        "report_path": str(report_path),
    }, indent=2))
    return 0 if report["all_gates_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
