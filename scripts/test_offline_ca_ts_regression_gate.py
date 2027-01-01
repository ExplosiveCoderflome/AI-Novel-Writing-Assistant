#!/usr/bin/env python3
"""Unit tests for offline_ca_ts_regression_gate.py (Zero Deletion + anti-gaming)."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

SCRIPT = Path(r"c:\Users\lilin\GeneralAgent\scripts\offline_ca_ts_regression_gate.py")
XAGENT_DIR = Path(r"C:\Users\lilin\xagent")


def _write_minimal_pptx(path: Path, slides: list[tuple[str, str]], overlap: bool = False) -> None:
    with zipfile.ZipFile(path, "w") as zf:
        for i, (title, body) in enumerate(slides, 1):
            y2 = "1200000" if overlap else "2000000"
            y1 = "1200000" if overlap else "400000"
            xml = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="1" name="t"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="300000" y="{y1}"/><a:ext cx="9000000" cy="700000"/></a:xfrm></p:spPr>
      <p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="2000"/><a:t>{title}</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="b"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="300000" y="{y2}"/><a:ext cx="9000000" cy="1200000"/></a:xfrm></p:spPr>
      <p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1200"/><a:t>{body}</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sld>"""
            zf.writestr(f"ppt/slides/slide{i}.xml", xml)


def _make_arm(
    arm_dir: Path,
    slides: list[tuple[str, str]],
    *,
    overlap: bool = False,
    warnings: list[str] | None = None,
    tbcs: list[str] | None = None,
) -> None:
    arm_dir.mkdir(parents=True, exist_ok=True)
    spec = {
        "diagrams": [{"id": "sv2"}],
        "flows": [{"id": "f1"}],
        "hosting": [{"id": "h1"}],
        "residual_risk": {"open_items": tbcs or ["[TBC RTO] confirm target"]},
    }
    (arm_dir / "tra-spec.json").write_text(json.dumps(spec), encoding="utf-8")
    (arm_dir / "architecture.drawio.pages.json").write_text(
        json.dumps([{"id": "sv2", "warnings": warnings or []}]), encoding="utf-8"
    )
    (arm_dir / "architecture.drawio").write_text("<mxfile><diagram><mxGraphModel><root/></mxGraphModel></diagram></mxfile>", encoding="utf-8")
    _write_minimal_pptx(arm_dir / "tra-deck.pptx", slides, overlap=overlap)


def _run_gate(a: Path, b: Path, state: Path, cid: str) -> tuple[int, dict]:
    res = subprocess.run(
        [
            sys.executable, "-X", "utf8", str(SCRIPT),
            "--arm-a-dir", str(a), "--arm-b-dir", str(b),
            "--xagent-dir", str(XAGENT_DIR), "--state-dir", str(state),
            "--candidate-id", cid, "--update-best",
        ],
        capture_output=True, text=True, encoding="utf-8",
    )
    return res.returncode, json.loads(res.stdout)


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        td = Path(tmp)
        arm_a = td / "a"
        arm_b_good = td / "b_good"
        arm_b_bad = td / "b_bad"
        arm_b_tbc = td / "b_tbc"
        state = td / "state"

        _make_arm(
            arm_a,
            [("Overview", "Uses KMS encryption at rest and CloudFront.")],
            overlap=True,
            warnings=["sv2: g1 overlaps group g2"],
        )
        _make_arm(
            arm_b_good,
            [("KMS and CloudFront Hardening Cut Exposure Across Core Tiers", "Uses KMS encryption at rest and CloudFront caching.")],
            overlap=False,
            warnings=[],
        )
        _make_arm(
            arm_b_bad,
            [("KMS and CloudFront Hardening Cut Exposure Across Core Tiers", "Uses KMS encryption at rest.")],
            overlap=True,
            warnings=["sv2: g1 overlaps group g2", "sv2: g3 overlaps group g4"],
            tbcs=["resolved without tbc"],
        )
        _make_arm(
            arm_b_tbc,
            [(
                "KMS and CloudFront Hardening Cut Exposure Across Core Tiers",
                "Uses KMS encryption at rest and CloudFront caching.\n[TBC - WA Cost Optimization] Confirm Savings Plan, lifecycle policy, budget alert.",
            )],
            overlap=False,
            warnings=[],
            tbcs=["[TBC RTO] confirm target", "[TBC - WA Cost Optimization] Confirm levers"],
        )

        rc1, out1 = _run_gate(arm_a, arm_b_good, state, "cand-promote")
        assert rc1 == 0 and out1["verdict"] == "PROMOTE", out1
        assert (state / "historical_best.json").is_file()
        assert (state / "promotion_history.jsonl").is_file()

        rc2, out2 = _run_gate(arm_a, arm_b_bad, state, "cand-reject")
        assert rc2 == 2 and out2["verdict"] == "REJECT", out2
        assert "baseline_tbc_token_dropped" in out2["gate_failures"], out2
        assert "textbox_overlaps_regressed:0->1" in out2["gate_failures"], out2
        assert (state / "refuted_hypotheses.jsonl").is_file()

        rc3, out3 = _run_gate(arm_a, arm_b_tbc, state, "cand-tbc-honest")
        assert rc3 == 0 and out3["verdict"] == "PROMOTE", out3
        # Anti-gaming: [TBC - WA Cost Optimization] MUST NOT inflate confirmed AWS depth score!
        assert out3["arm_b"]["confirmed_pillar_depth_score"] == out1["arm_b"]["confirmed_pillar_depth_score"], (out3, out1)
        assert out3["arm_b"]["tbc_gap_pillars_flagged"] >= 1, out3
        assert "tbc_gap_total_signals" in out3["improvements"], out3

        # Anti-Goodhart: if a prior historical_best leaked an untagged keyword (inflating confirmed depth above arm_a),
        # an honest candidate matching arm_a's confirmed depth with more [TBC] gap disclosures must still PROMOTE,
        # while dropping below arm_a's confirmed depth must still REJECT.
        inflated_best = json.loads((state / "historical_best.json").read_text(encoding="utf-8"))
        inflated_best["confirmed_pillar_depth_score"] = round(out3["arm_a"]["confirmed_pillar_depth_score"] + 15.0, 1)
        inflated_best["tbc_gap_total_signals"] = 1
        (state / "historical_best.json").write_text(json.dumps(inflated_best), encoding="utf-8")

        rc4, out4 = _run_gate(arm_a, arm_b_tbc, state, "cand-honest-vs-inflated-best")
        assert rc4 == 0 and out4["verdict"] == "PROMOTE", out4

        arm_b_drop = td / "b_drop"
        _make_arm(
            arm_b_drop,
            [("KMS Hardening Cuts Exposure Across Core Workload Tiers Today", "Uses KMS encryption at rest only.")],
            overlap=False,
            warnings=[],
        )
        rc5, out5 = _run_gate(arm_a, arm_b_drop, state, "cand-drop-below-arm-a")
        assert rc5 == 2 and out5["verdict"] == "REJECT", out5
        assert any(f.startswith("confirmed_aws_depth_regressed:") for f in out5["gate_failures"]), out5
    print("ALL OFFLINE REGRESSION GATE TESTS PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
