#!/usr/bin/env python3
"""Deterministic auditor for `.drawio` architecture diagrams."""
from __future__ import annotations

import argparse
import json
import xml.etree.ElementTree as ET
from pathlib import Path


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


def audit_drawio(path: Path) -> dict:
    raw = path.read_text(encoding="utf-8")
    root = ET.fromstring(raw)
    diagrams = root.findall("diagram")
    if not diagrams:
        raise ValueError("No <diagram> found inside <mxfile>")

    all_ids: set[str] = set()
    swimlanes = 0
    nodes = 0
    edges = 0
    orthogonal_edges = 0
    empty_labels = 0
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
        for c in cells:
            all_ids.add(c.attrib.get("id", ""))

        by_parent: dict[str, list[tuple[str, tuple[float, float, float, float]]]] = {}
        for c in cells:
            cid = c.attrib.get("id", "")
            style = c.attrib.get("style", "")
            parent = c.attrib.get("parent", "1")
            val = (c.attrib.get("value", "") or "").strip()

            if c.attrib.get("edge") == "1":
                edges += 1
                if "orthogonalEdgeStyle" in style:
                    orthogonal_edges += 1
                src = c.attrib.get("source", "")
                tgt = c.attrib.get("target", "")
                if src not in all_ids or tgt not in all_ids:
                    dangling_edges.append({"id": cid, "source": src, "target": tgt})
            elif c.attrib.get("vertex") == "1":
                if "swimlane" in style:
                    swimlanes += 1
                else:
                    nodes += 1
                if not val and cid not in ("0", "1"):
                    empty_labels += 1
                geom = parse_geom(c)
                if geom and geom[2] > 0 and geom[3] > 0:
                    by_parent.setdefault(parent, []).append((cid, geom))

        # Check sibling vertex collisions within the same container/layer.
        for parent, items in by_parent.items():
            for i in range(len(items)):
                id1, g1 = items[i]
                for j in range(i + 1, len(items)):
                    id2, g2 = items[j]
                    r = overlap_ratio(g1, g2)
                    if r > 0.05:
                        overlaps.append({"parent": parent, "a": id1, "b": id2, "ratio": round(r, 3)})

    # Weighted 0..100 score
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
        "valid_xml": True,
        "diagram_count": len(diagrams),
        "swimlane_count": swimlanes,
        "node_count": nodes,
        "edge_count": edges,
        "orthogonal_edge_count": orthogonal_edges,
        "dangling_edges": len(dangling_edges),
        "dangling_details": dangling_edges[:10],
        "overlap_count": len(overlaps),
        "overlap_details": overlaps[:10],
        "empty_label_count": empty_labels,
        "composite_drawio_score": round(score, 2),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Deterministic Draw.io XML & topology auditor")
    ap.add_argument("--drawio", required=True)
    args = ap.parse_args()
    print(json.dumps(audit_drawio(Path(args.drawio).resolve()), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
