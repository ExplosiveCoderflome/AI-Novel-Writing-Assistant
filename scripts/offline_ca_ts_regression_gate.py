#!/usr/bin/env python3
"""Offline zero-egress regression gate for ca-ts + xagent expert packs.

Strictly anonymized stdout: NEVER prints client names, slide titles, node labels,
[TBC] bodies, or raw verification warnings. Enforces Zero Deletion for both
promotion_history.jsonl and refuted_hypotheses.jsonl.
"""

from __future__ import annotations

import argparse
import base64
from collections import Counter
from datetime import datetime, timezone
import html
import importlib.util
import json
from pathlib import Path
import re
import statistics
import subprocess
import sys
import tempfile
from typing import Any
from urllib.parse import unquote
import xml.etree.ElementTree as ET
import zipfile
import zlib

NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main"
NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main"
HTML_TAG_RE = re.compile(r"<[^>]+>")
TBC_RE = re.compile(r"\[TBC[^\]]*\]", re.I)


def _load_mod(name: str, path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, str(path))
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Failed to load module: {path}")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def _extract_strings(obj: Any, out: list[str]) -> None:
    if isinstance(obj, str) and obj.strip():
        out.append(obj)
    elif isinstance(obj, list):
        for it in obj:
            _extract_strings(it, out)
    elif isinstance(obj, dict):
        for v in obj.values():
            _extract_strings(v, out)


def _strip_html(text: str) -> str:
    return re.sub(r"\s+", " ", HTML_TAG_RE.sub(" ", html.unescape(text or ""))).strip()


def _overlap_ratio(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> float:
    ax1, ay1, acx, acy = a
    bx1, by1, bcx, bcy = b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax1 + acx, bx1 + bcx), min(ay1 + acy, by1 + bcy)
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0
    smaller = min(acx * acy, bcx * bcy)
    return ((ix2 - ix1) * (iy2 - iy1)) / smaller if smaller > 0 else 0.0


def _parse_shape(sp: ET.Element) -> tuple[list[str], str | None, tuple[int, int, int, int] | None]:
    ph_type = None
    nv_sp = sp.find(f"{{{NS_P}}}nvSpPr")
    if nv_sp is not None:
        nv = nv_sp.find(f"{{{NS_P}}}nvPr")
        if nv is not None:
            ph = nv.find(f"{{{NS_P}}}ph")
            if ph is not None:
                ph_type = ph.attrib.get("type", "body")
    bbox = None
    sp_pr = sp.find(f"{{{NS_P}}}spPr")
    xfrm = sp_pr.find(f"{{{NS_A}}}xfrm") if sp_pr is not None else None
    if xfrm is not None:
        off, ext = xfrm.find(f"{{{NS_A}}}off"), xfrm.find(f"{{{NS_A}}}ext")
        if off is not None and ext is not None:
            try:
                x, y, cx, cy = int(off.attrib["x"]), int(off.attrib["y"]), int(ext.attrib["cx"]), int(ext.attrib["cy"])
                if cx > 0 and cy > 0:
                    bbox = (x, y, cx, cy)
            except (KeyError, ValueError):
                pass
    tx = sp.find(f"{{{NS_P}}}txBody")
    if tx is None:
        return [], ph_type, bbox
    paras = []
    for p in tx.findall(f"{{{NS_A}}}p"):
        line = "".join((t.text or "") for t in p.findall(f".//{{{NS_A}}}t")).strip()
        if line:
            paras.append(line)
    return paras, ph_type, bbox


def _run_verify_anon(spec_path: Path, cats_dir: Path | None) -> dict[str, Any]:
    if cats_dir is None or not (cats_dir / "src" / "tra" / "verify.ts").is_file():
        return {"skipped": True, "fail_count": 0, "warn_count": 0, "buckets": {}}
    verify_uri = f"file:///{str(cats_dir / 'src' / 'tra' / 'verify.ts').replace(chr(92), '/')}"
    mjs = (
        f'import {{ readFileSync }} from "node:fs";\n'
        f'import {{ verifyTraSpec }} from "{verify_uri}";\n'
        f'const spec = JSON.parse(readFileSync({json.dumps(str(spec_path))}, "utf8"));\n'
        f'const findings = verifyTraSpec(spec);\n'
        f'const buckets = {{}};\n'
        f'let fails = 0, warns = 0;\n'
        f'for (const f of findings) {{\n'
        f'  if (f.level === "FAIL") fails++;\n'
        f'  if (f.level === "WARN") warns++;\n'
        f'  const m = String(f.message || "").toLowerCase();\n'
        f'  const c = m.includes("badges") && m.includes("steps") ? "badge_parity"\n'
        f'    : m.includes("missing \'") && m.includes("diagram page") ? "missing_page"\n'
        f'    : m.includes("open marker") ? "tbc_marker"\n'
        f'    : m.includes("unknown hosting") || m.includes("rather than") ? "control_citation" : "other";\n'
        f'  const k = `${{f.level}}:${{c}}`;\n'
        f'  buckets[k] = (buckets[k] || 0) + 1;\n'
        f'}}\n'
        f'console.log(JSON.stringify({{ fail_count: fails, warn_count: warns, buckets }}));\n'
    )
    with tempfile.NamedTemporaryFile("w", suffix=".mjs", delete=False, encoding="utf-8") as tf:
        tf.write(mjs)
        tmp_path = Path(tf.name)
    try:
        res = subprocess.run(
            ["node", "--experimental-strip-types", str(tmp_path)],
            capture_output=True, text=True, encoding="utf-8", check=True,
        )
        return json.loads(res.stdout.strip())
    finally:
        tmp_path.unlink(missing_ok=True)


def evaluate_arm(arm_dir: Path, aws_calc: Any, slide_calc: Any, cats_dir: Path | None) -> dict[str, Any]:
    spec = json.loads((arm_dir / "tra-spec.json").read_text(encoding="utf-8"))
    lines_for_aws: list[str] = []
    _extract_strings(spec, lines_for_aws)

    # PPTX evaluation (split prose vs table)
    scores: list[int] = []
    prose_wcs: list[int] = []
    table_wcs: list[int] = []
    action_pass = 0
    overlaps = 0
    slide_area = 12192000 * 6858000
    with zipfile.ZipFile(arm_dir / "tra-deck.pptx", "r") as zf:
        snames = sorted(
            (n for n in zf.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
            key=lambda n: int(re.search(r"(\d+)\.xml$", n).group(1)),
        )
        for sn in snames:
            root = ET.fromstring(zf.read(sn))
            shapes = []
            for sp in root.findall(f".//{{{NS_P}}}sp"):
                paras, ph_type, bbox = _parse_shape(sp)
                if paras:
                    shapes.append({"paras": paras, "ph_type": ph_type, "bbox": bbox})
            tbl_lines: list[str] = []
            for tbl in root.findall(f".//{{{NS_A}}}tbl"):
                for tr in tbl.findall(f"{{{NS_A}}}tr"):
                    cells = [
                        " ".join((t.text or "").strip() for t in tc.findall(f".//{{{NS_A}}}t") if t.text and t.text.strip()).strip()
                        for tc in tr.findall(f"{{{NS_A}}}tc")
                    ]
                    cells = [c for c in cells if c]
                    if cells:
                        tbl_lines.append(" | ".join(cells))
            tidx = next((i for i, sh in enumerate(shapes) if sh["ph_type"] in ("title", "ctrTitle")), None)
            if tidx is None and shapes:
                wb = [(i, sh["bbox"][1], sh["bbox"][0]) for i, sh in enumerate(shapes) if sh["bbox"] is not None]
                tidx = min(wb, key=lambda t: (t[1], t[2]))[0] if wb else 0
            prose_lines: list[str] = []
            if tidx is not None:
                prose_lines.extend(shapes[tidx]["paras"])
            for i, sh in enumerate(shapes):
                if i != tidx:
                    prose_lines.extend(sh["paras"])
            p_text = "\n".join(prose_lines)
            t_text = "\n".join(tbl_lines)
            lines_for_aws.extend(prose_lines)
            lines_for_aws.extend(tbl_lines)
            sc = slide_calc.audit_slide_craft(p_text, t_text)
            scores.append(int(sc["slide_score"]))
            prose_wcs.append(int(sc.get("prose_word_count", sc["word_count"])))
            table_wcs.append(int(sc.get("table_word_count", 0)))
            if sc["title_is_action_title"]:
                action_pass += 1
            cboxes = [sh["bbox"] for sh in shapes if sh["bbox"] is not None and (sh["bbox"][2] * sh["bbox"][3]) <= 0.60 * slide_area]
            overlaps += sum(1 for i in range(len(cboxes)) for j in range(i + 1, len(cboxes)) if _overlap_ratio(cboxes[i], cboxes[j]) > 0.15)

    # Drawio evaluation
    pages_path = arm_dir / "architecture.drawio.pages.json"
    warn_cats: Counter[str] = Counter()
    total_warns = 0
    if pages_path.is_file():
        pages = json.loads(pages_path.read_text(encoding="utf-8"))
        for p in pages if isinstance(pages, list) else pages.get("pages", []):
            for w in p.get("warnings") or []:
                total_warns += 1
                wl = str(w).lower()
                if "unknown icon" in wl:
                    warn_cats["unknown_icon"] += 1
                elif "overlaps group" in wl:
                    warn_cats["non_member_group_overlap"] += 1
                elif "crosses " in wl:
                    warn_cats["edge_crosses_node"] += 1
                elif "router fallback" in wl:
                    warn_cats["router_fallback"] += 1
                elif "projected text" in wl:
                    warn_cats["projected_text_too_small"] += 1
                else:
                    warn_cats["other"] += 1

    drawio_path = arm_dir / "architecture.drawio"
    if drawio_path.is_file():
        droot = ET.parse(drawio_path).getroot()
        for d in droot.findall("diagram"):
            model = d.find("mxGraphModel")
            if model is None and (d.text or "").strip():
                try:
                    model = ET.fromstring(unquote(zlib.decompress(base64.b64decode(d.text.strip()), -15).decode("utf-8", errors="replace")))
                except Exception:
                    continue
            if model is not None:
                for cell in model.findall(".//mxCell"):
                    v = _strip_html(cell.attrib.get("value", ""))
                    if v:
                        lines_for_aws.append(v)

    aws_res = aws_calc.audit_aws_architecture("\n".join(lines_for_aws))
    verify = _run_verify_anon(arm_dir / "tra-spec.json", cats_dir)
    n_slides = len(scores)
    return {
        "slide_count": n_slides,
        "action_title_pass_pct": round(100.0 * action_pass / n_slides, 1) if n_slides else 0.0,
        "slide_craft_avg_split": round(statistics.mean(scores), 1) if scores else 0.0,
        "avg_prose_words": round(statistics.mean(prose_wcs), 1) if prose_wcs else 0.0,
        "avg_table_words": round(statistics.mean(table_wcs), 1) if table_wcs else 0.0,
        "textbox_overlap_pairs": overlaps,
        "drawio_total_warnings": total_warns,
        "drawio_warning_categories": dict(warn_cats),
        "aws_architecture_score": aws_res["architecture_score"],
        "confirmed_pillar_depth_score": aws_res.get("confirmed_pillar_depth_score", aws_res["pillar_depth_score"]),
        "confirmed_pillar_signal_counts": aws_res["pillar_signal_counts"],
        "tbc_gap_pillars_flagged": aws_res.get("tbc_gap_pillars_flagged", 0),
        "tbc_gap_total_signals": aws_res.get("tbc_gap_total_signals", 0),
        "tbc_gap_signal_counts": aws_res.get("tbc_gap_signal_counts", {}),
        "verify_fail_count": verify["fail_count"],
        "verify_warn_count": verify["warn_count"],
        "verify_buckets": verify["buckets"],
        "structural_counts": {
            "diagrams": len(spec.get("diagrams") or []),
            "flows": len(spec.get("flows") or []),
            "hosting": len(spec.get("hosting") or []),
            "cyber_risk_rows": len((spec.get("cyber_risk") or {}).get("applicability") or []),
        },
        "tbc_tokens_lower": sorted({m.lower().strip() for m in TBC_RE.findall(json.dumps(spec, ensure_ascii=False))}),
    }


def _strip_internal_tokens(m: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in m.items() if k != "tbc_tokens_lower"}


def evaluate_gate(
    arm_a: dict[str, Any],
    arm_b: dict[str, Any],
    historical_best: dict[str, Any] | None,
) -> dict[str, Any]:
    baseline_ref = historical_best if historical_best is not None else arm_a
    failures: list[str] = []

    # Factual preservation checks against Arm A
    if arm_b["structural_counts"] != arm_a["structural_counts"]:
        failures.append("structural_counts_changed")
    if not set(arm_a["tbc_tokens_lower"]).issubset(set(arm_b["tbc_tokens_lower"])):
        failures.append("baseline_tbc_token_dropped")
    if arm_b["verify_fail_count"] > arm_a["verify_fail_count"]:
        failures.append("verify_fail_count_increased")

    # Non-regression hard gates against historical best (or Arm A)
    if arm_b["textbox_overlap_pairs"] > baseline_ref["textbox_overlap_pairs"]:
        failures.append(f"textbox_overlaps_regressed:{baseline_ref['textbox_overlap_pairs']}->{arm_b['textbox_overlap_pairs']}")
    if arm_b["drawio_total_warnings"] > baseline_ref["drawio_total_warnings"]:
        failures.append(f"drawio_warnings_regressed:{baseline_ref['drawio_total_warnings']}->{arm_b['drawio_total_warnings']}")
    # Anchor confirmed AWS depth to factual source arm_a (anti-Goodhart): do not reward prior runs that leaked unconfirmed keywords without [TBC].
    if arm_b["confirmed_pillar_depth_score"] < arm_a["confirmed_pillar_depth_score"] - 0.5:
        failures.append(f"confirmed_aws_depth_regressed:{arm_a['confirmed_pillar_depth_score']}->{arm_b['confirmed_pillar_depth_score']}")
    if arm_b["action_title_pass_pct"] < baseline_ref["action_title_pass_pct"] - 2.0:
        failures.append(f"action_title_regressed:{baseline_ref['action_title_pass_pct']}->{arm_b['action_title_pass_pct']}")

    improvements: list[str] = []
    if arm_b["textbox_overlap_pairs"] < baseline_ref["textbox_overlap_pairs"]:
        improvements.append("textbox_overlap_pairs")
    if arm_b["drawio_total_warnings"] < baseline_ref["drawio_total_warnings"]:
        improvements.append("drawio_total_warnings")
    if arm_b["action_title_pass_pct"] > baseline_ref["action_title_pass_pct"]:
        improvements.append("action_title_pass_pct")
    if arm_b["slide_craft_avg_split"] > baseline_ref["slide_craft_avg_split"]:
        improvements.append("slide_craft_avg_split")
    if arm_b["confirmed_pillar_depth_score"] > baseline_ref["confirmed_pillar_depth_score"]:
        improvements.append("confirmed_pillar_depth_score")
    if arm_b["tbc_gap_pillars_flagged"] > baseline_ref.get("tbc_gap_pillars_flagged", 0):
        improvements.append("tbc_gap_pillars_flagged")
    if arm_b.get("tbc_gap_total_signals", 0) > baseline_ref.get("tbc_gap_total_signals", 0):
        improvements.append("tbc_gap_total_signals")

    if failures:
        verdict = "REJECT"
    elif improvements:
        verdict = "PROMOTE"
    else:
        verdict = "HOLD"

    return {
        "verdict": verdict,
        "compared_against": "historical_best" if historical_best is not None else "arm_a_baseline",
        "gate_failures": failures,
        "improvements": improvements,
    }


def _append_jsonl(path: Path, record: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, ensure_ascii=False) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description="Offline anonymized ca-ts regression gate.")
    parser.add_argument("--arm-a-dir", required=True, type=Path)
    parser.add_argument("--arm-b-dir", required=True, type=Path)
    parser.add_argument("--xagent-dir", default=Path(r"C:\Users\lilin\xagent"), type=Path)
    parser.add_argument("--cats-dir", default=None, type=Path)
    parser.add_argument("--state-dir", required=True, type=Path)
    parser.add_argument("--candidate-id", default="candidate")
    parser.add_argument("--update-best", action="store_true")
    args = parser.parse_args()

    aws_calc = _load_mod("ga_gate_aws", args.xagent_dir / "experts" / "aws_cloud_architecture" / "calculators.py")
    slide_calc = _load_mod("ga_gate_slide", args.xagent_dir / "experts" / "consulting_slide_craft" / "calculators.py")

    arm_a = evaluate_arm(args.arm_a_dir, aws_calc, slide_calc, args.cats_dir)
    arm_b = evaluate_arm(args.arm_b_dir, aws_calc, slide_calc, args.cats_dir)

    best_path = args.state_dir / "historical_best.json"
    hist_best = json.loads(best_path.read_text(encoding="utf-8")) if best_path.is_file() else None
    gate = evaluate_gate(arm_a, arm_b, hist_best)

    ts = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    record = {
        "recorded_at": ts,
        "candidate_id": args.candidate_id,
        "verdict": gate["verdict"],
        "compared_against": gate["compared_against"],
        "gate_failures": gate["gate_failures"],
        "improvements": gate["improvements"],
        "arm_a": _strip_internal_tokens(arm_a),
        "arm_b": _strip_internal_tokens(arm_b),
    }

    if args.update_best:
        args.state_dir.mkdir(parents=True, exist_ok=True)
        if gate["verdict"] == "PROMOTE":
            tmp_best = best_path.with_suffix(".json.tmp")
            tmp_best.write_text(json.dumps(_strip_internal_tokens(arm_b), indent=2, ensure_ascii=False), encoding="utf-8")
            tmp_best.replace(best_path)
            _append_jsonl(args.state_dir / "promotion_history.jsonl", record)
        elif gate["verdict"] == "REJECT":
            _append_jsonl(args.state_dir / "refuted_hypotheses.jsonl", record)

    print(json.dumps(record, indent=2, ensure_ascii=False))
    return 0 if gate["verdict"] in ("PROMOTE", "HOLD") else 2


if __name__ == "__main__":
    raise SystemExit(main())
