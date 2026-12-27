#!/usr/bin/env python3
"""Deterministic Tier-1 OOXML & geometry auditor for PPTX deliverables."""
from __future__ import annotations

import argparse
import json
import math
import re
import zipfile
from pathlib import Path
import xml.etree.ElementTree as ET

EMU_PER_INCH = 914400.0
SYSTEM_PH_TYPES = {"dt", "ftr", "sldNum"}
SYSTEM_NAME_RE = re.compile(r"^(page number|slide number|footer|date|date placeholder)\b", re.I)


def local_tag(tag: str) -> str:
    return tag.split("}", 1)[1] if "}" in tag else tag


def find_child(elem: ET.Element | None, name: str) -> ET.Element | None:
    if elem is None:
        return None
    for ch in elem:
        if local_tag(ch.tag) == name:
            return ch
    return None


def iter_children(elem: ET.Element, name: str):
    for ch in elem:
        if local_tag(ch.tag) == name:
            yield ch


def extract_text_from_txbody(txbody: ET.Element | None) -> tuple[str, int | None, bool]:
    if txbody is None:
        return "", None, False
    paras: list[str] = []
    first_sz: int | None = None
    has_autofit = False
    body_pr = find_child(txbody, "bodyPr")
    if body_pr is not None and find_child(body_pr, "normAutofit") is not None:
        has_autofit = True
    for p in txbody.iter():
        if local_tag(p.tag) != "p":
            continue
        runs: list[str] = []
        for ch in p.iter():
            t = local_tag(ch.tag)
            if t == "rPr" and first_sz is None and ch.attrib.get("sz"):
                try:
                    first_sz = int(ch.attrib["sz"])
                except ValueError:
                    pass
            if t == "t" and ch.text:
                runs.append(ch.text)
        joined = "".join(runs).strip()
        if joined:
            paras.append(joined)
    return "\n".join(paras), first_sz, has_autofit


def estimate_capacity(w_in: float, h_in: float, font_pt: float) -> int:
    if w_in <= 0.1 or h_in <= 0.1:
        return 1000
    usable_w = max(0.2, w_in - 0.18)
    usable_h = max(0.15, h_in - 0.12)
    char_w = max(0.05, (font_pt / 72.0) * 0.56)
    line_h = max(0.12, (font_pt / 72.0) * 1.25)
    chars_per_line = max(4, int(usable_w / char_w))
    lines = max(1, int(usable_h / line_h))
    return chars_per_line * lines


def parse_xfrm(elem: ET.Element) -> tuple[float, float, float, float] | None:
    xfrm = None
    sp_pr = find_child(elem, "spPr")
    if sp_pr is not None:
        xfrm = find_child(sp_pr, "xfrm")
    if xfrm is None:
        xfrm = find_child(elem, "xfrm")
    if xfrm is None:
        return None
    off = find_child(xfrm, "off")
    ext = find_child(xfrm, "ext")
    if off is None or ext is None:
        return None
    try:
        x = float(off.attrib.get("x", 0)) / EMU_PER_INCH
        y = float(off.attrib.get("y", 0)) / EMU_PER_INCH
        w = float(ext.attrib.get("cx", 0)) / EMU_PER_INCH
        h = float(ext.attrib.get("cy", 0)) / EMU_PER_INCH
        return x, y, w, h
    except ValueError:
        return None


def overlap_ratio(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ix = max(0.0, min(ax + aw, bx + bw) - max(ax, bx))
    iy = max(0.0, min(ay + ah, by + bh) - max(ay, by))
    inter = ix * iy
    if inter <= 0:
        return 0.0
    min_area = min(aw * ah, bw * bh)
    return inter / min_area if min_area > 0 else 0.0


def inspect_pptx(pptx_path: Path) -> dict:
    with zipfile.ZipFile(pptx_path, "r") as zf:
        names = set(zf.namelist())
        has_theme = any(re.match(r"^ppt/theme/theme\d+\.xml$", n) for n in names)
        has_master = any(re.match(r"^ppt/slideMasters/slideMaster\d+\.xml$", n) for n in names)

        w_in, h_in = 10.0, 5.625
        if "ppt/presentation.xml" in names:
            pres = ET.fromstring(zf.read("ppt/presentation.xml"))
            sld_sz = find_child(pres, "sldSz")
            if sld_sz is not None:
                w_in = round(float(sld_sz.attrib.get("cx", 9144000)) / EMU_PER_INCH, 3)
                h_in = round(float(sld_sz.attrib.get("cy", 5143500)) / EMU_PER_INCH, 3)
        is_16x9 = abs((w_in / h_in) - (16.0 / 9.0)) < 0.03 if h_in > 0 else False

        slide_names = sorted(
            [n for n in names if re.match(r"^ppt/slides/slide\d+\.xml$", n)],
            key=lambda s: int(re.search(r"(\d+)\.xml$", s).group(1)),
        )

        scheme_clr_count = 0
        native_table_count = 0
        table_cell_count = 0
        table_nonempty_cells = 0
        autofit_shape_count = 0
        text_shape_count = 0
        nonempty_text_shapes = 0
        legacy_gap_count = 0
        stale_template_count = 0
        overflow_details: list[dict] = []
        overlap_details: list[dict] = []
        pages_with_content = 0

        for sname in slide_names:
            slide_num = int(re.search(r"(\d+)\.xml$", sname).group(1))
            root = ET.fromstring(zf.read(sname))
            for el in root.iter():
                if local_tag(el.tag) == "schemeClr":
                    scheme_clr_count += 1

            # Inspect tables
            slide_has_table_content = False
            for tbl in root.iter():
                if local_tag(tbl.tag) != "tbl":
                    continue
                native_table_count += 1
                for tr in iter_children(tbl, "tr"):
                    for tc in iter_children(tr, "tc"):
                        table_cell_count += 1
                        tx, _, _ = extract_text_from_txbody(find_child(tc, "txBody"))
                        if tx:
                            table_nonempty_cells += 1
                            if "to be found" not in tx.lower() and "TEMPLATE_PLACEHOLDER_" not in tx:
                                slide_has_table_content = True
                        if "to be found" in tx.lower():
                            legacy_gap_count += 1
                        if "TEMPLATE_PLACEHOLDER_" in tx:
                            stale_template_count += 1

            # Inspect shapes (including inside grpSp)
            c_sld = find_child(root, "cSld")
            sp_tree = find_child(c_sld, "spTree")
            slide_text_boxes: list[tuple[str, tuple[float, float, float, float], str]] = []
            slide_has_real_content = False

            def walk_tree(node: ET.Element, in_group: bool = False):
                nonlocal autofit_shape_count, text_shape_count, nonempty_text_shapes
                nonlocal legacy_gap_count, stale_template_count, slide_has_real_content
                for ch in node:
                    lt = local_tag(ch.tag)
                    if lt == "grpSp":
                        walk_tree(ch, True)
                        continue
                    if lt != "sp":
                        continue
                    nv = find_child(ch, "nvSpPr")
                    c_nv = find_child(nv, "cNvPr")
                    name = c_nv.attrib.get("name", "") if c_nv is not None else ""
                    nv_pr = find_child(nv, "nvPr")
                    ph = find_child(nv_pr, "ph")
                    ph_type = ph.attrib.get("type") if ph is not None else None
                    is_sys = (ph_type in SYSTEM_PH_TYPES) or bool(SYSTEM_NAME_RE.match(name.strip()))

                    txbody = find_child(ch, "txBody")
                    if txbody is None:
                        continue
                    text_shape_count += 1
                    tx, first_sz, has_af = extract_text_from_txbody(txbody)
                    if has_af:
                        autofit_shape_count += 1
                    if tx:
                        nonempty_text_shapes += 1
                        if not is_sys and "to be found" not in tx.lower() and "TEMPLATE_PLACEHOLDER_" not in tx:
                            slide_has_real_content = True
                    if "to be found" in tx.lower():
                        legacy_gap_count += 1
                    if "TEMPLATE_PLACEHOLDER_" in tx:
                        stale_template_count += 1

                    box = parse_xfrm(ch)
                    if box is None:
                        continue
                    _, _, bw, bh = box
                    font_pt = (first_sz / 100.0) if first_sz else 14.0
                    if tx and not is_sys:
                        cap = estimate_capacity(bw, bh, font_pt)
                        # Count explicit newlines as extra line cost
                        eff_len = len(tx) + tx.count("\n") * max(4, int(bw / max(0.05, (font_pt / 72.0) * 0.56)) // 2)
                        threshold = cap * (1.6 if has_af else 1.15)
                        if eff_len > threshold:
                            overflow_details.append({
                                "slide": slide_num,
                                "shape": name,
                                "chars": len(tx),
                                "eff_len": eff_len,
                                "capacity": cap,
                                "autofit": has_af,
                            })
                        if not in_group and len(tx) >= 3 and bw > 0.2 and bh > 0.2:
                            slide_text_boxes.append((name, box, tx))

            if sp_tree is not None:
                walk_tree(sp_tree, False)

            if slide_has_real_content or slide_has_table_content:
                pages_with_content += 1

            # Check pairwise overlaps among non-background sibling text shapes
            for i in range(len(slide_text_boxes)):
                n1, b1, _ = slide_text_boxes[i]
                for j in range(i + 1, len(slide_text_boxes)):
                    n2, b2, _ = slide_text_boxes[j]
                    # Skip full-slide background banners
                    if b1[2] * b1[3] > w_in * h_in * 0.8 or b2[2] * b2[3] > w_in * h_in * 0.8:
                        continue
                    ratio = overlap_ratio(b1, b2)
                    if ratio > 0.15:
                        overlap_details.append({
                            "slide": slide_num,
                            "a": n1,
                            "b": n2,
                            "overlap_ratio": round(ratio, 3),
                        })

        return {
            "path": str(pptx_path),
            "slide_count": len(slide_names),
            "pages_with_content": pages_with_content,
            "slide_width_in": w_in,
            "slide_height_in": h_in,
            "is_16x9": is_16x9,
            "has_theme_xml": has_theme,
            "master_preserved": has_master,
            "scheme_clr_count": scheme_clr_count,
            "native_table_count": native_table_count,
            "table_cell_count": table_cell_count,
            "table_nonempty_cells": table_nonempty_cells,
            "text_shape_count": text_shape_count,
            "nonempty_text_shapes": nonempty_text_shapes,
            "autofit_shape_count": autofit_shape_count,
            "text_overflow_count": len(overflow_details),
            "overflow_details": overflow_details[:10],
            "shape_overlap_count": len(overlap_details),
            "overlap_details": overlap_details[:10],
            "legacy_gap_count": legacy_gap_count,
            "stale_template_text_count": stale_template_count,
        }


def score_audit(metrics: dict, tpl_metrics: dict | None) -> dict:
    # 1. Template / theme / 16:9 fidelity (25 pts)
    f_score = 0.0
    if metrics["is_16x9"]:
        f_score += 8.0
    if metrics["has_theme_xml"]:
        f_score += 7.0
    if metrics["master_preserved"]:
        f_score += 4.0
    if metrics["scheme_clr_count"] > 0:
        if tpl_metrics and tpl_metrics["scheme_clr_count"] > 0:
            ratio = min(1.0, metrics["scheme_clr_count"] / tpl_metrics["scheme_clr_count"])
            f_score += 6.0 * ratio
        else:
            f_score += 6.0

    # 2. Native table preservation (25 pts)
    expected_tables = tpl_metrics["native_table_count"] if tpl_metrics else metrics["native_table_count"]
    if expected_tables == 0:
        t_score = 25.0
    else:
        pres_ratio = min(1.0, metrics["native_table_count"] / expected_tables)
        fill_ratio = (
            min(1.0, metrics["table_nonempty_cells"] / metrics["table_cell_count"])
            if metrics["table_cell_count"] > 0
            else 0.0
        )
        t_score = 15.0 * pres_ratio + 10.0 * fill_ratio

    # 3. Geometry hygiene (25 pts)
    g_score = 25.0
    g_score -= min(15.0, metrics["text_overflow_count"] * 3.0)
    g_score -= min(15.0, metrics["shape_overlap_count"] * 3.0)
    g_score = max(0.0, g_score)

    # 4. Completeness & zero garish/stale gaps (25 pts)
    c_score = 0.0
    if metrics["slide_count"] > 0:
        page_ratio = min(1.0, metrics["pages_with_content"] / metrics["slide_count"])
        c_score += 13.0 * page_ratio
    if metrics["legacy_gap_count"] == 0:
        c_score += 6.0
    else:
        c_score += max(0.0, 6.0 - metrics["legacy_gap_count"] * 1.5)
    if metrics["stale_template_text_count"] == 0:
        c_score += 6.0
    else:
        c_score += max(0.0, 6.0 - metrics["stale_template_text_count"] * 1.5)

    total = round(f_score + t_score + g_score + c_score, 2)
    return {
        "template_fidelity_score": round(f_score, 2),
        "table_preservation_score": round(t_score, 2),
        "geometry_hygiene_score": round(g_score, 2),
        "completeness_score": round(c_score, 2),
        "composite_structural_score": total,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Deterministic OOXML & geometry audit for PPTX")
    ap.add_argument("--pptx", required=True, help="Target PPTX file path")
    ap.add_argument("--template", help="Optional reference template PPTX path")
    ap.add_argument("--mapping", help="Optional mapping JSON path (for metadata)")
    args = ap.parse_args()

    pptx_path = Path(args.pptx).resolve()
    metrics = inspect_pptx(pptx_path)
    tpl_metrics = inspect_pptx(Path(args.template).resolve()) if args.template else None
    metrics.update(score_audit(metrics, tpl_metrics))

    if args.mapping and Path(args.mapping).is_file():
        m = json.loads(Path(args.mapping).read_text(encoding="utf-8"))
        metrics["mapping_accepted"] = len(m.get("accepted", []))
        metrics["mapping_unfilled"] = len(m.get("unfilled", []))
        metrics["mapping_rejected"] = len(m.get("rejected", []))

    print(json.dumps(metrics, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
