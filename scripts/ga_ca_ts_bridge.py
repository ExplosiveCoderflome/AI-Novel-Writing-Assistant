#!/usr/bin/env python3
"""Machine A bridge CLI for dispatching allowlisted jobs to Machine B `.runner/` and
running DLP-sanitized local RTX 4090 visual evaluations."""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import hashlib
import json
import re
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EVAL_DIR = ROOT / "eval" / "ca-ts"
LIVE_EVAL_ROOT = ROOT / ".ga-data" / "ca_ts_eval" / "live_runs"


def read_text_with_timeout(path: Path, timeout_secs: float = 3.0) -> str:
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        fut = pool.submit(path.read_text, encoding="utf-8")
        return fut.result(timeout=timeout_secs)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def write_atomic_json(target: Path, payload: dict) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    tmp.replace(target)


def cmd_ping(args: argparse.Namespace) -> int:
    hb_path = Path(args.runner_root) / "heartbeat.json"
    try:
        hb = json.loads(read_text_with_timeout(hb_path, timeout_secs=3.0))
    except FileNotFoundError:
        print(json.dumps({"live": False, "reason": "heartbeat_missing", "path": str(hb_path)}))
        return 1
    except Exception as exc:
        print(json.dumps({"live": False, "reason": f"read_error:{type(exc).__name__}"}))
        return 1
    last_ts = dt.datetime.fromisoformat(hb["last_tick_utc"].replace("Z", "+00:00"))
    age_secs = (dt.datetime.now(dt.timezone.utc) - last_ts).total_seconds()
    hb["age_secs"] = round(age_secs, 2)
    hb["live"] = age_secs <= args.max_age_secs
    print(json.dumps(hb, indent=2))
    return 0 if hb["live"] else 1


def verify_artifacts(artifact_dir: Path, expected_map: dict[str, str]) -> list[str]:
    errors: list[str] = []
    for name, expected in expected_map.items():
        fpath = artifact_dir / name
        if not fpath.is_file():
            errors.append(f"missing_artifact:{name}")
            continue
        actual = sha256_file(fpath)
        if actual.lower() != expected.lower():
            errors.append(f"sha256_mismatch:{name}")
    return errors


def cmd_dispatch(args: argparse.Namespace) -> int:
    runner_root = Path(args.runner_root)
    job_id = args.job_id or f"ca-{dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:6]}"
    job_args = json.loads(args.args_json)
    spec = {
        "job_id": job_id,
        "action": args.action,
        "args": job_args,
        "timeout_secs": args.timeout_secs,
        "created_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
    }
    inbox_path = runner_root / "inbox" / f"{job_id}.json"
    write_atomic_json(inbox_path, spec)

    outbox_path = runner_root / "outbox" / f"{job_id}.result.json"
    deadline = time.monotonic() + args.wait_secs
    result = None
    while time.monotonic() <= deadline:
        try:
            raw = read_text_with_timeout(outbox_path, timeout_secs=3.0)
            result = json.loads(raw)
            break
        except FileNotFoundError:
            time.sleep(args.poll_secs)
        except Exception as exc:
            time.sleep(args.poll_secs)
            last_err = str(exc)
            _ = last_err

    if result is None:
        print(json.dumps({"ok": False, "job_id": job_id, "error": "timeout_waiting_outbox"}))
        return 2

    art_dir = runner_root / "artifacts" / job_id
    art_errors = verify_artifacts(art_dir, result.get("artifact_sha256", {}))
    ok = result.get("exit_code") == 0 and len(art_errors) == 0
    print(json.dumps({
        "ok": ok,
        "job_id": job_id,
        "result": result,
        "artifact_errors": art_errors,
    }, indent=2))
    return 0 if ok else 1


def sanitize_feedback(job_id: str, audit: dict, vis: dict | None) -> dict:
    # Strictly numeric/structural aggregates ONLY — zero raw slide text, zero client names, zero private paths.
    overflow_locs = [
        {
            "slide": int(d.get("slide", 0)),
            "chars": int(d.get("chars", 0)),
            "capacity": int(d.get("capacity", 0)),
            "autofit": bool(d.get("autofit", False)),
        }
        for d in audit.get("overflow_details", [])
    ]
    overlap_locs = [
        {
            "slide": int(d.get("slide", 0)),
            "overlap_ratio": float(d.get("overlap_ratio", 0.0)),
        }
        for d in audit.get("overlap_details", [])
    ]
    fb = {
        "job_id": re.sub(r"[^A-Za-z0-9_.\-]", "_", job_id),
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "slide_count": int(audit.get("slide_count", 0)),
        "pages_with_content": int(audit.get("pages_with_content", 0)),
        "is_16x9": bool(audit.get("is_16x9", False)),
        "has_theme_xml": bool(audit.get("has_theme_xml", False)),
        "scheme_clr_count": int(audit.get("scheme_clr_count", 0)),
        "native_table_count": int(audit.get("native_table_count", 0)),
        "table_cell_count": int(audit.get("table_cell_count", 0)),
        "table_nonempty_cells": int(audit.get("table_nonempty_cells", 0)),
        "autofit_shape_count": int(audit.get("autofit_shape_count", 0)),
        "text_overflow_count": int(audit.get("text_overflow_count", 0)),
        "shape_overlap_count": int(audit.get("shape_overlap_count", 0)),
        "legacy_gap_count": int(audit.get("legacy_gap_count", 0)),
        "stale_template_text_count": int(audit.get("stale_template_text_count", 0)),
        "composite_structural_score": float(audit.get("composite_structural_score", 0.0)),
        "overflow_metrics": overflow_locs[:10],
        "overlap_metrics": overlap_locs[:10],
        "visual": None,
    }
    if vis and vis.get("vlm_ran"):
        fb["visual"] = {
            "mean_ocr_legibility_score": float(vis.get("mean_ocr_legibility_score", 0.0)),
            "mean_visual_judge_score": float(vis.get("mean_visual_judge_score", 0.0)),
            "composite_visual_score": float(vis.get("composite_visual_score", 0.0)),
        }
    vis_line = (
        f" | Visual {fb['visual']['composite_visual_score']:.1f}"
        if fb["visual"] is not None
        else " | Visual skipped"
    )
    summary = (
        f"[ca-ts {fb['job_id']}] {fb['pages_with_content']}/{fb['slide_count']} slides | "
        f"Struct {fb['composite_structural_score']:.1f}{vis_line} | "
        f"Tables={fb['native_table_count']} Overflow={fb['text_overflow_count']} "
        f"Overlap={fb['shape_overlap_count']} Gaps={fb['legacy_gap_count']}"
    )
    fb["telegram_summary"] = summary[:450]
    return fb


def cmd_evaluate(args: argparse.Namespace) -> int:
    runner_root = Path(args.runner_root)
    art_dir = runner_root / "artifacts" / args.job_id
    outbox_path = runner_root / "outbox" / f"{args.job_id}.result.json"
    if not outbox_path.is_file():
        print(json.dumps({"ok": False, "error": "result_json_missing"}))
        return 1
    result = json.loads(read_text_with_timeout(outbox_path, timeout_secs=3.0))
    art_errors = verify_artifacts(art_dir, result.get("artifact_sha256", {}))
    if art_errors:
        print(json.dumps({"ok": False, "error": "artifact_verification_failed", "details": art_errors}))
        return 1

    pptx_files = sorted(art_dir.glob("*.pptx"))
    if not pptx_files:
        print(json.dumps({"ok": False, "error": "no_pptx_artifact"}))
        return 1

    local_dir = LIVE_EVAL_ROOT / args.job_id
    local_dir.mkdir(parents=True, exist_ok=True)
    local_pptx = local_dir / pptx_files[0].name
    shutil.copy2(pptx_files[0], local_pptx)

    audit_cmd = [sys.executable, str(EVAL_DIR / "ooxml_audit.py"), "--pptx", str(local_pptx)]
    if args.template:
        audit_cmd.extend(["--template", str(Path(args.template).resolve())])
    audit_proc = subprocess.run(audit_cmd, capture_output=True, text=True, encoding="utf-8", timeout=60)
    if audit_proc.returncode != 0:
        print(json.dumps({"ok": False, "error": "ooxml_audit_failed", "stderr": audit_proc.stderr[-500:]}))
        return 1
    audit = json.loads(audit_proc.stdout)

    vis = None
    if not args.skip_vlm:
        vis_cmd = [
            sys.executable,
            str(EVAL_DIR / "visual_judge_4090.py"),
            "--pptx",
            str(local_pptx),
            "--out-dir",
            str(local_dir / "png"),
            "--max-vlm-slides",
            str(args.max_vlm_slides),
        ]
        vis_proc = subprocess.run(vis_cmd, capture_output=True, text=True, encoding="utf-8", timeout=900)
        if vis_proc.returncode != 0:
            print(json.dumps({"ok": False, "error": "visual_judge_failed", "stderr": vis_proc.stderr[-500:]}))
            return 1
        vis = json.loads(vis_proc.stdout)

    feedback = sanitize_feedback(args.job_id, audit, vis)
    out_path = Path(args.out_json) if args.out_json else (local_dir / "sanitized_rsi_feedback.json")
    out_path.write_text(json.dumps(feedback, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, "feedback_path": str(out_path), "feedback": feedback}, indent=2))
    return 0


def sanitize_artifacts_feedback(job_id: str, d_audit: dict, x_audit: dict, deck_info: dict | None = None) -> dict:
    # Strictly numeric/structural aggregates ONLY — zero raw text, zero sheet/node names, zero private paths.
    fb = {
        "job_id": re.sub(r"[^A-Za-z0-9_.\-]", "_", job_id),
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "drawio": {
            "valid_xml": bool(d_audit.get("valid_xml", False)),
            "diagram_count": int(d_audit.get("diagram_count", 0)),
            "swimlane_count": int(d_audit.get("swimlane_count", 0)),
            "nested_container_count": int(d_audit.get("nested_container_count", 0)),
            "aws_icon_count": int(d_audit.get("aws_icon_count", 0)),
            "nofill_aws_group_count": int(d_audit.get("nofill_aws_group_count", 0)),
            "step_badge_count": int(d_audit.get("step_badge_count", 0)),
            "legend_count": int(d_audit.get("legend_count", 0)),
            "node_count": int(d_audit.get("node_count", 0)),
            "edge_count": int(d_audit.get("edge_count", 0)),
            "orthogonal_edge_count": int(d_audit.get("orthogonal_edge_count", 0)),
            "routed_waypoint_edges": int(d_audit.get("routed_waypoint_edges", 0)),
            "diagonal_segments": int(d_audit.get("diagonal_segments", 0)),
            "dangling_edges": int(d_audit.get("dangling_edges", 0)),
            "overlap_count": int(d_audit.get("overlap_count", 0)),
            "vpc_placement_violations": int(d_audit.get("vpc_placement_violations", 0)),
            "composite_drawio_score": float(d_audit.get("composite_drawio_score", 0.0)),
        },
        "xlsx": {
            "sheet_count": int(x_audit.get("sheet_count", 0)),
            "has_styles_xml": bool(x_audit.get("has_styles_xml", False)),
            "has_full_calc_on_load": bool(x_audit.get("has_full_calc_on_load", False)),
            "has_index_sheet": bool(x_audit.get("has_index_sheet", False)),
            "has_traceability_sheet": bool(x_audit.get("has_traceability_sheet", False)),
            "formula_count": int(x_audit.get("formula_count", 0)),
            "excel_com_verified": bool(x_audit.get("excel_com_verified", False)),
            "excel_formula_count": int(x_audit.get("excel_formula_count", 0)),
            "formula_error_count": int(x_audit.get("formula_error_count", 0)),
            "missing_marker_count": int(x_audit.get("missing_marker_count", 0)),
            "derived_marker_count": int(x_audit.get("derived_marker_count", 0)),
            "composite_xlsx_score": float(x_audit.get("composite_xlsx_score", 0.0)),
        },
    }
    if deck_info is not None:
        fb["deck"] = {
            "slide_count": int(deck_info.get("slide_count", 0)),
            "embedded_media_count": int(deck_info.get("embedded_media_count", 0)),
            "png_exported_count": int(deck_info.get("png_exported_count", 0)),
        }
        summary = (
            f"[ca-ts TRA {fb['job_id']}] "
            f"Draw.io {fb['drawio']['composite_drawio_score']:.1f} "
            f"(P={fb['drawio']['diagram_count']} AWS={fb['drawio']['aws_icon_count']} "
            f"G={fb['drawio']['nofill_aws_group_count']} B={fb['drawio']['step_badge_count']} "
            f"VpcV={fb['drawio']['vpc_placement_violations']} Dang={fb['drawio']['dangling_edges']}) | "
            f"XLSX {fb['xlsx']['composite_xlsx_score']:.1f} "
            f"(Sh={fb['xlsx']['sheet_count']} F={fb['xlsx']['excel_formula_count']} Err={fb['xlsx']['formula_error_count']}) | "
            f"Deck {fb['deck']['slide_count']}sl ({fb['deck']['embedded_media_count']} PNG)"
        )
    else:
        summary = (
            f"[ca-ts artifacts {fb['job_id']}] "
            f"Draw.io {fb['drawio']['composite_drawio_score']:.1f} "
            f"(L={fb['drawio']['swimlane_count']} N={fb['drawio']['node_count']} E={fb['drawio']['edge_count']} "
            f"Ov={fb['drawio']['overlap_count']} Dang={fb['drawio']['dangling_edges']}) | "
            f"XLSX {fb['xlsx']['composite_xlsx_score']:.1f} "
            f"(Sh={fb['xlsx']['sheet_count']} F={fb['xlsx']['excel_formula_count']} "
            f"Err={fb['xlsx']['formula_error_count']} Der={fb['xlsx']['derived_marker_count']} Miss={fb['xlsx']['missing_marker_count']})"
        )
    fb["telegram_summary"] = summary[:450]
    return fb


def _count_pptx_media(pptx_path: Path) -> tuple[int, int]:
    import zipfile
    if not pptx_path.is_file():
        return 0, 0
    with zipfile.ZipFile(pptx_path, "r") as zf:
        slides = sum(1 for n in zf.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml"))
        media = sum(1 for n in zf.namelist() if n.startswith("ppt/media/") and n.endswith((".png", ".jpg", ".jpeg")))
    return slides, media


def cmd_evaluate_artifacts(args: argparse.Namespace) -> int:
    runner_root = Path(args.runner_root)
    art_dir = runner_root / "artifacts" / args.job_id
    outbox_path = runner_root / "outbox" / f"{args.job_id}.result.json"
    if not outbox_path.is_file():
        print(json.dumps({"ok": False, "error": "result_json_missing"}))
        return 1
    result = json.loads(read_text_with_timeout(outbox_path, timeout_secs=3.0))
    art_errors = verify_artifacts(art_dir, result.get("artifact_sha256", {}))
    if art_errors:
        print(json.dumps({"ok": False, "error": "artifact_verification_failed", "details": art_errors}))
        return 1

    drawio_src = art_dir / "architecture.drawio"
    xlsx_src = art_dir / "deliverable.xlsx"
    if not drawio_src.is_file() or not xlsx_src.is_file():
        print(json.dumps({"ok": False, "error": "missing_drawio_or_xlsx_artifact"}))
        return 1

    local_dir = LIVE_EVAL_ROOT / args.job_id
    local_dir.mkdir(parents=True, exist_ok=True)
    local_drawio = local_dir / "architecture.drawio"
    local_xlsx = local_dir / "deliverable.xlsx"
    shutil.copy2(drawio_src, local_drawio)
    shutil.copy2(xlsx_src, local_xlsx)

    for extra in ("architecture.drawio.pages.json", "tra-spec.json", "tra-deck.pptx", "artifacts_summary.json"):
        src_extra = art_dir / extra
        if src_extra.is_file():
            shutil.copy2(src_extra, local_dir / extra)

    deck_info: dict | None = None
    if args.profile == "tra":
        local_spec = local_dir / "tra-spec.json"
        mirror_dir = Path(__file__).resolve().parents[1] / ".ga-data" / "workspaces" / "ca-ts"
        drawio_bin = Path(r"C:\Program Files\draw.io\draw.io.exe")
        png_exported = 0
        if local_spec.is_file() and drawio_bin.is_file() and (mirror_dir / "src" / "cli" / "run_artifacts.ts").is_file():
            # 100% offline local rebuild with draw.io.exe PNG export + crisp PPTX embedding (0 LLM calls).
            r_proc = subprocess.run(
                [
                    "node", "--import", "tsx", str(mirror_dir / "src" / "cli" / "run_artifacts.ts"),
                    "--profile", "tra",
                    "--spec-json", str(local_spec),
                    "--out-dir", str(local_dir),
                ],
                cwd=str(mirror_dir),
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=180,
            )
            if r_proc.returncode == 0 and (local_dir / "artifacts_summary.json").is_file():
                s_data = json.loads((local_dir / "artifacts_summary.json").read_text(encoding="utf-8"))
                png_exported = int(s_data.get("pngExported", 0))
        slides, media = _count_pptx_media(local_dir / "tra-deck.pptx")
        deck_info = {"slide_count": slides, "embedded_media_count": media, "png_exported_count": png_exported}

    d_proc = subprocess.run(
        [sys.executable, str(EVAL_DIR / "drawio_audit.py"), "--drawio", str(local_drawio), "--profile", args.profile],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
    )
    if d_proc.returncode != 0:
        print(json.dumps({"ok": False, "error": "drawio_audit_failed", "stderr": d_proc.stderr[-500:]}))
        return 1
    d_audit = json.loads(d_proc.stdout)

    x_cmd = [sys.executable, str(EVAL_DIR / "xlsx_audit.py"), "--xlsx", str(local_xlsx), "--profile", args.profile]
    if args.skip_excel_com:
        x_cmd.append("--skip-excel-com")
    x_proc = subprocess.run(x_cmd, capture_output=True, text=True, encoding="utf-8", timeout=120)
    if x_proc.returncode != 0:
        print(json.dumps({"ok": False, "error": "xlsx_audit_failed", "stderr": x_proc.stderr[-500:]}))
        return 1
    x_audit = json.loads(x_proc.stdout)

    feedback = sanitize_artifacts_feedback(args.job_id, d_audit, x_audit, deck_info=deck_info)
    out_path = Path(args.out_json) if args.out_json else (local_dir / "sanitized_artifacts_feedback.json")
    out_path.write_text(json.dumps(feedback, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, "feedback_path": str(out_path), "feedback": feedback}, indent=2))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="GeneralAgent Machine A <-> B `.runner/` bridge")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_ping = sub.add_parser("ping")
    p_ping.add_argument("--runner-root", required=True)
    p_ping.add_argument("--max-age-secs", type=float, default=30.0)
    p_ping.set_defaults(func=cmd_ping)

    p_disp = sub.add_parser("dispatch")
    p_disp.add_argument("--runner-root", required=True)
    p_disp.add_argument("--action", required=True, choices=["health", "test", "run_deck", "run_artifacts"])
    p_disp.add_argument("--args-json", default="[]")
    p_disp.add_argument("--job-id")
    p_disp.add_argument("--timeout-secs", type=int, default=300)
    p_disp.add_argument("--wait-secs", type=float, default=300.0)
    p_disp.add_argument("--poll-secs", type=float, default=1.0)
    p_disp.set_defaults(func=cmd_dispatch)

    p_eval = sub.add_parser("evaluate")
    p_eval.add_argument("--runner-root", required=True)
    p_eval.add_argument("--job-id", required=True)
    p_eval.add_argument("--template")
    p_eval.add_argument("--skip-vlm", action="store_true")
    p_eval.add_argument("--max-vlm-slides", type=int, default=12)
    p_eval.add_argument("--out-json")
    p_eval.set_defaults(func=cmd_evaluate)

    p_eva = sub.add_parser("evaluate-artifacts")
    p_eva.add_argument("--runner-root", required=True)
    p_eva.add_argument("--job-id", required=True)
    p_eva.add_argument("--skip-excel-com", action="store_true")
    p_eva.add_argument("--profile", default="isbd", choices=["isbd", "tra"])
    p_eva.add_argument("--out-json")
    p_eva.set_defaults(func=cmd_evaluate_artifacts)

    args = ap.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
