#!/usr/bin/env python3
"""Deterministic auditor for `.drawio` architecture diagrams."""
from __future__ import annotations

import argparse
import json
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path

PNG_SIG = b"\x89PNG\r\n\x1a\n"
PNG_IEND = b"\x00\x00\x00\x00IEND\xaeB`\x82"
DRAWIO_BIN = Path(r"C:\Program Files\draw.io\draw.io.exe")
NON_VPC_ICON_TOKENS = (
    "resIcon=mxgraph.aws4.s3;",
    "mxgraph.aws4.bucket;",
    "resIcon=mxgraph.aws4.s3_vectors;",
    "resIcon=mxgraph.aws4.dynamodb;",
    "resIcon=mxgraph.aws4.key_management_service;",
    "resIcon=mxgraph.aws4.secrets_manager;",
    "resIcon=mxgraph.aws4.cloudwatch_2;",
    "resIcon=mxgraph.aws4.cloudfront;",
    "resIcon=mxgraph.aws4.waf;",
    "mxgraph.aws4.users;",
    "mxgraph.aws4.user;",
    "mxgraph.aws4.client;",
    "Entra_Identity.svg",
    "resIcon=mxgraph.aws4.bedrock;",
    "resIcon=mxgraph.aws4.bedrock_agentcore;",
)


def parse_geom(cell: ET.Element) -> tuple[float, float, float, float] | None:
    geom = cell.find("mxGeometry")
    if geom is None:
        return None
    try:
        x = float(geom.attrib.get("x", 0))
        y = float(geom.attrib.get("y", 0))
        w = float(geom.attrib.get("width", 0))
        h = float(geom.attrib.get("height", 0))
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


def verify_png_exports(drawio_path: Path, diagram_count: int, png_dir: Path) -> tuple[int, list[str]]:
    if not DRAWIO_BIN.is_file():
        return 0, ["draw.io.exe not installed"]
    png_dir.mkdir(parents=True, exist_ok=True)
    ok = 0
    errors: list[str] = []
    for idx in range(diagram_count):
        out_png = png_dir / f"audit-page-{idx + 1:02d}.png"
        proc = subprocess.run(
            [str(DRAWIO_BIN), "-x", "-f", "png", "-p", str(idx + 1), "-s", "2", "-o", str(out_png), str(drawio_path)],
            capture_output=True,
            timeout=60,
        )
        if proc.returncode == 0 and out_png.is_file():
            raw = out_png.read_bytes()
            if len(raw) >= 20 and raw[:8] == PNG_SIG and raw[-12:] == PNG_IEND:
                ok += 1
                continue
        errors.append(f"page {idx} export failed (rc={proc.returncode})")
    return ok, errors


def audit_drawio(path: Path, profile: str = "isbd", export_png_dir: Path | None = None) -> dict:
    raw = path.read_text(encoding="utf-8")
    root = ET.fromstring(raw)
    diagrams = root.findall("diagram")
    if not diagrams:
        raise ValueError("No <diagram> found inside <mxfile>")

    all_ids: set[str] = set()
    swimlanes = 0
    nested_containers = 0
    aws_icons = 0
    nofill_aws_groups = 0
    step_badges = 0
    legends = 0
    nodes = 0
    edges = 0
    orthogonal_edges = 0
    routed_waypoint_edges = 0
    diagonal_segments = 0
    labeled_edges = 0
    empty_labels = 0
    vpc_placement_violations = 0
    dangling_edges: list[dict] = []
    overlaps: list[dict] = []

    for diag in diagrams:
        model = diag.find("mxGraphModel")
        if model is None:
            raise ValueError("Missing <mxGraphModel>")
        cells_root = model.find("root")
        if cells_root is None:
            raise ValueError("Missing <root>")
        cells = cells_root.findall("mxCell")
        container_ids: set[str] = set()
        page_ids: set[str] = set()
        for c in cells:
            cid = c.attrib.get("id", "")
            style = c.attrib.get("style", "")
            all_ids.add(cid)
            page_ids.add(cid)
            if c.attrib.get("vertex") == "1" and ("swimlane" in style or "container=1" in style or "mxgraph.aws4.group" in style):
                container_ids.add(cid)

        by_parent: dict[str, list[tuple[str, tuple[float, float, float, float]]]] = {}
        edge_ids_with_child_label: set[str] = set()
        for c in cells:
            if c.attrib.get("vertex") == "1" and c.attrib.get("connectable") == "0" and (c.attrib.get("value", "") or "").strip():
                edge_ids_with_child_label.add(c.attrib.get("parent", ""))
        for c in cells:
            cid = c.attrib.get("id", "")
            style = c.attrib.get("style", "")
            parent = c.attrib.get("parent", "1")
            val = (c.attrib.get("value", "") or "").strip()

            if c.attrib.get("edge") == "1":
                if cid.endswith("--leg_e0") or "--leg_e" in cid or "legend_e" in cid:
                    continue
                edges += 1
                if "orthogonalEdgeStyle" in style:
                    orthogonal_edges += 1
                geom = c.find("mxGeometry")
                if geom is not None:
                    arr = geom.find("Array[@as='points']")
                    if arr is not None and len(arr.findall("mxPoint")) > 0:
                        routed_waypoint_edges += 1
                if val or cid in edge_ids_with_child_label:
                    labeled_edges += 1
                src = c.attrib.get("source", "")
                tgt = c.attrib.get("target", "")
                if src not in page_ids or tgt not in page_ids:
                    dangling_edges.append({"id": cid, "source": src, "target": tgt})
            elif c.attrib.get("vertex") == "1":
                is_container = "swimlane" in style or "container=1" in style or "mxgraph.aws4.group" in style
                if is_container:
                    swimlanes += 1
                    if parent in container_ids:
                        nested_containers += 1
                    if "mxgraph.aws4.group" in style and "fillColor=none" in style:
                        nofill_aws_groups += 1
                elif "ellipse;fillColor=#0046C8" in style:
                    step_badges += 1
                elif cid.endswith("--legend") or cid.endswith("--legend_t"):
                    if cid.endswith("--legend"):
                        legends += 1
                elif "connectable" not in c.attrib and "shape=note" not in style and "text;" not in style:
                    nodes += 1
                    if "mxgraph.aws4." in style or "Entra_Identity.svg" in style:
                        aws_icons += 1
                if not val and cid not in ("0", "1") and not cid.endswith("--legend") and "fillColor=#FFFFFF;strokeColor=#232F3E;" not in style:
                    if "text;" not in style and "rounded=0;whiteSpace=wrap;html=1;" not in style:
                        empty_labels += 1
                geom = parse_geom(c)
                # Ignore overlaps for containers, labels, badges, and legend cells when checking icon collisions
                if geom and geom[2] > 0 and geom[3] > 0 and not is_container and "ellipse;" not in style and "text;" not in style and "connectable" not in c.attrib and "legend" not in cid:
                    by_parent.setdefault(parent, []).append((cid, geom))

        # Check sibling node collisions within the same container/layer.
        for parent, items in by_parent.items():
            for i in range(len(items)):
                id1, g1 = items[i]
                for j in range(i + 1, len(items)):
                    id2, g2 = items[j]
                    r = overlap_ratio(g1, g2)
                    if r > 0.15:
                        overlaps.append({"parent": parent, "a": id1, "b": id2, "ratio": round(r, 3)})

        # Check AWS placement law per diagram: non-VPC icons must never sit inside a VPC/subnet container.
        if profile == "tra":
            parent_map: dict[str, str] = {}
            vpc_ids: set[str] = set()
            for c in cells:
                cid = c.attrib.get("id", "")
                p = c.attrib.get("parent", "")
                st = c.attrib.get("style", "")
                if cid and p:
                    parent_map[cid] = p
                if (
                    "group_vpc" in st
                    or "group_private_subnet" in st
                    or "group_public_subnet" in st
                    or cid.endswith("--grp_vpc")
                    or cid.endswith("--vpc")
                    or "--sn-" in cid
                ):
                    vpc_ids.add(cid)
            for c in cells:
                if c.attrib.get("vertex") != "1":
                    continue
                st = c.attrib.get("style", "")
                if not any(tok in st for tok in NON_VPC_ICON_TOKENS):
                    continue
                cur = parent_map.get(c.attrib.get("id", ""))
                seen_anc: set[str] = set()
                while cur and cur not in seen_anc:
                    seen_anc.add(cur)
                    if cur in vpc_ids:
                        vpc_placement_violations += 1
                        break
                    cur = parent_map.get(cur)

    labeled_ratio = round(labeled_edges / edges, 3) if edges > 0 else 0.0
    png_exported = 0
    png_errors: list[str] = []
    if export_png_dir is not None:
        png_exported, png_errors = verify_png_exports(path, len(diagrams), export_png_dir)

    # Strict weighted 0..100 score
    if profile == "tra":
        score = 0.0
        if len(diagrams) >= 3:
            score += 15.0
        elif len(diagrams) == 2:
            score += 5.0
        if aws_icons >= 5:
            score += 20.0
        elif aws_icons > 0:
            score += 4.0 * aws_icons
        if nofill_aws_groups >= 3:
            score += 20.0
        elif nofill_aws_groups > 0:
            score += 6.0 * nofill_aws_groups
        if step_badges >= 3:
            score += 10.0
        elif step_badges > 0:
            score += 3.0 * step_badges
        if legends >= 1:
            score += 5.0
        if len(dangling_edges) == 0 and edges > 0:
            score += 15.0
        if len(overlaps) == 0:
            score += 10.0
        else:
            score += max(0.0, 10.0 - len(overlaps) * 3.0)
        if diagonal_segments == 0:
            score += 5.0
        if vpc_placement_violations > 0:
            score = max(0.0, score - vpc_placement_violations * 15.0)
    else:
        score = 0.0
        if swimlanes >= 2:
            score += 25.0
        elif swimlanes == 1:
            score += 12.5
        if nodes >= 3:
            score += 20.0
        elif nodes > 0:
            score += 10.0
        if len(dangling_edges) == 0 and edges > 0:
            score += 20.0
        if edges > 0:
            score += 10.0 * (orthogonal_edges / edges)
        if len(overlaps) == 0:
            score += 20.0
        else:
            score += max(0.0, 20.0 - len(overlaps) * 5.0)
        if empty_labels == 0:
            score += 5.0

    return {
        "path": str(path),
        "profile": profile,
        "valid_xml": True,
        "diagram_count": len(diagrams),
        "swimlane_count": swimlanes,
        "nested_container_count": nested_containers,
        "aws_icon_count": aws_icons,
        "nofill_aws_group_count": nofill_aws_groups,
        "step_badge_count": step_badges,
        "legend_count": legends,
        "node_count": nodes,
        "edge_count": edges,
        "orthogonal_edge_count": orthogonal_edges,
        "routed_waypoint_edges": routed_waypoint_edges,
        "diagonal_segments": diagonal_segments,
        "labeled_edge_ratio": labeled_ratio,
        "dangling_edges": len(dangling_edges),
        "dangling_details": dangling_edges[:10],
        "overlap_count": len(overlaps),
        "overlap_details": overlaps[:10],
        "vpc_placement_violations": vpc_placement_violations,
        "empty_label_count": empty_labels,
        "png_exported_count": png_exported,
        "png_export_errors": png_errors,
        "composite_drawio_score": round(score, 2),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Deterministic Draw.io XML & topology auditor")
    ap.add_argument("--drawio", required=True)
    ap.add_argument("--profile", default="isbd", choices=["isbd", "tra"])
    ap.add_argument("--export-png-dir")
    args = ap.parse_args()
    pdir = Path(args.export_png_dir).resolve() if args.export_png_dir else None
    print(json.dumps(audit_drawio(Path(args.drawio).resolve(), profile=args.profile, export_png_dir=pdir), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
