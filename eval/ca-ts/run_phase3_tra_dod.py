#!/usr/bin/env python3
"""Phase 3 Strict 4-Pillar TRA DoD verifier:
1) visitor-booking parity (--spec-json)
2) synthetic sources (--profile tra --mode mock)
Verifies AWS4 icons, no-fill nested AWS4 groups, step badges, legend, live draw.io PNG export,
3-sheet AWS Cost Estimate Excel COM formulas, and TRA PPTX slide/image count.
"""
from __future__ import annotations

import json
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIRROR = ROOT / ".ga-data" / "workspaces" / "ca-ts"
EVAL_DIR = ROOT / "eval" / "ca-ts"
BENCH = ROOT / ".ga-data" / "ca_ts_eval" / "benchmark"
OUT = ROOT / ".ga-data" / "ca_ts_eval" / "phase3_tra_run"
VISITOR_SPEC = Path(r"Z:\tra-deck-generator\examples\visitor-booking\tra-spec.json")


def run(cmd: list[str], cwd: Path | None = None, timeout: int = 180) -> str:
    proc = subprocess.run(cmd, cwd=str(cwd) if cwd else None, capture_output=True, text=True, encoding="utf-8", timeout=timeout)
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
    return proc.stdout


def inspect_pptx_media(pptx_path: Path) -> tuple[int, int]:
    with zipfile.ZipFile(pptx_path, "r") as zf:
        slides = sum(1 for n in zf.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml"))
        media = sum(1 for n in zf.namelist() if n.startswith("ppt/media/") and n.endswith((".png", ".jpg", ".jpeg")))
    return slides, media


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    if not (BENCH / "sources").is_dir():
        run(["node", str(EVAL_DIR / "build_synthetic_benchmark.mjs"), "--out-dir", str(BENCH), "--jszip-from", str(MIRROR)], cwd=ROOT)

    # 1) Synthetic sources run
    syn_dir = OUT / "synthetic"
    syn_dir.mkdir(parents=True, exist_ok=True)
    run([
        "node", "--import", "tsx", str(MIRROR / "src" / "cli" / "run_artifacts.ts"),
        "--profile", "tra",
        "--sources-dir", str(BENCH / "sources"),
        "--out-dir", str(syn_dir),
        "--title", "Northstar Cloud TRA Package",
        "--mode", "mock",
    ], cwd=MIRROR)

    syn_summary = json.loads((syn_dir / "artifacts_summary.json").read_text(encoding="utf-8"))
    drawio_audit = json.loads(run([
        sys.executable, str(EVAL_DIR / "drawio_audit.py"),
        "--drawio", str(syn_dir / "architecture.drawio"),
        "--profile", "tra",
    ]))
    xlsx_audit = json.loads(run([
        sys.executable, str(EVAL_DIR / "xlsx_audit.py"),
        "--xlsx", str(syn_dir / "deliverable.xlsx"),
        "--profile", "tra",
    ]))
    slides, media = inspect_pptx_media(syn_dir / "tra-deck.pptx")

    # 2) Optional visitor-booking parity run when Z:\tra-deck-generator is mounted
    vb_ok = True
    vb_drawio = {}
    vb_summary = {}
    if VISITOR_SPEC.is_file():
        vb_dir = OUT / "visitor_booking"
        vb_dir.mkdir(parents=True, exist_ok=True)
        run([
            "node", "--import", "tsx", str(MIRROR / "src" / "cli" / "run_artifacts.ts"),
            "--profile", "tra",
            "--spec-json", str(VISITOR_SPEC),
            "--out-dir", str(vb_dir),
            "--title", "Visitor Booking Portal",
        ], cwd=MIRROR)
        vb_summary = json.loads((vb_dir / "artifacts_summary.json").read_text(encoding="utf-8"))
        vb_drawio = json.loads(run([
            sys.executable, str(EVAL_DIR / "drawio_audit.py"),
            "--drawio", str(vb_dir / "architecture.drawio"),
            "--profile", "tra",
        ]))
        vb_ok = (
            vb_drawio["diagram_count"] >= 5
            and vb_drawio["aws_icon_count"] >= 10
            and vb_drawio["nofill_aws_group_count"] >= 3
            and vb_drawio["dangling_edges"] == 0
            and vb_drawio.get("vpc_placement_violations", 0) == 0
            and vb_drawio["composite_drawio_score"] >= 95.0
            and vb_summary.get("pngExported") == vb_drawio["diagram_count"]
        )

    gates = {
        "tra_drawio_ge_3_pages": drawio_audit["diagram_count"] >= 3,
        "tra_aws_icons_ge_5": drawio_audit["aws_icon_count"] >= 5,
        "tra_nofill_aws_groups_ge_3": drawio_audit["nofill_aws_group_count"] >= 3,
        "tra_step_badges_ge_3": drawio_audit["step_badge_count"] >= 3,
        "tra_legend_present": drawio_audit["legend_count"] >= 1,
        "tra_drawio_zero_dangling": drawio_audit["dangling_edges"] == 0,
        "tra_drawio_score_ge_95": drawio_audit["composite_drawio_score"] >= 95.0,
        "tra_all_pages_exported_png": syn_summary.get("pngExported") == drawio_audit["diagram_count"],
        "tra_zero_drawio_warnings": syn_summary.get("drawioWarnings") == 0,
        "tra_zero_vpc_placement_violations": drawio_audit.get("vpc_placement_violations", 0) == 0,
        "tra_xlsx_3_cost_sheets": set(xlsx_audit["sheet_names"]) == {"Summary", "Line items", "Assumptions"},
        "tra_xlsx_excel_com_verified": xlsx_audit["excel_com_verified"] is True,
        "tra_xlsx_zero_formula_errors": xlsx_audit["formula_error_count"] == 0,
        "tra_xlsx_score_ge_95": xlsx_audit["composite_xlsx_score"] >= 95.0,
        "tra_deck_slides_ge_12": slides >= 12,
        "tra_deck_embedded_pngs": media == drawio_audit["diagram_count"],
        "visitor_booking_parity": vb_ok,
    }
    report = {
        "all_gates_passed": all(gates.values()),
        "gates": gates,
        "synthetic_summary": syn_summary,
        "synthetic_drawio_audit": drawio_audit,
        "synthetic_xlsx_audit": xlsx_audit,
        "synthetic_deck": {"slides": slides, "embedded_media": media},
        "visitor_booking_summary": vb_summary,
        "visitor_booking_drawio_audit": vb_drawio,
    }
    report_path = OUT / "phase3_tra_dod_report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({
        "all_gates_passed": report["all_gates_passed"],
        "gates": gates,
        "drawio_score": drawio_audit["composite_drawio_score"],
        "drawio_warnings": syn_summary.get("drawioWarnings"),
        "vpc_placement_violations": drawio_audit.get("vpc_placement_violations", 0),
        "png_exported": syn_summary.get("pngExported"),
        "labeled_edge_ratio": drawio_audit.get("labeled_edge_ratio"),
        "aws_icons": drawio_audit["aws_icon_count"],
        "nofill_groups": drawio_audit["nofill_aws_group_count"],
        "step_badges": drawio_audit["step_badge_count"],
        "xlsx_score": xlsx_audit["composite_xlsx_score"],
        "excel_formula_count": xlsx_audit.get("excel_formula_count"),
        "formula_error_count": xlsx_audit.get("formula_error_count"),
        "deck_slides": slides,
        "deck_media": media,
        "vb_png_exported": vb_summary.get("pngExported"),
        "report_path": str(report_path),
    }, indent=2))
    return 0 if report["all_gates_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
