#!/usr/bin/env python3
"""Tier-2 & Tier-3 local RTX 4090 visual judge for PPTX decks.

Exports slides to 1920x1080 PNG via PowerPoint COM (with strict cleanup), then runs
local Ollama `ovisocr3:latest` (OCR legibility/clipping) and `gemma4:e4b` (5-dimension
consultant visual aesthetics rubric). Zero cloud egress.
"""
from __future__ import annotations

import argparse
import base64
import json
import re
import subprocess
import urllib.request
from pathlib import Path

OLLAMA_CHAT = "http://127.0.0.1:11434/api/chat"


def export_slides_com(pptx_path: Path, out_dir: Path, width: int = 1920, height: int = 1080) -> list[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("slide_*.png"):
        old.unlink()

    ps_script = f"""
$ErrorActionPreference = 'Stop'
$beforeIds = @(Get-Process -Name POWERPNT -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$ppt = $null
$pres = $null
try {{
    $ppt = New-Object -ComObject PowerPoint.Application
    $pres = $ppt.Presentations.Open('{str(pptx_path).replace("'", "''")}', -1, 0, 0)
    $count = $pres.Slides.Count
    for ($i = 1; $i -le $count; $i++) {{
        $slide = $pres.Slides.Item($i)
        $out = Join-Path '{str(out_dir).replace("'", "''")}' ('slide_' + $i.ToString('D2') + '.png')
        $slide.Export($out, 'PNG', {width}, {height})
        [System.Runtime.Interopservices.Marshal]::ReleaseComObject($slide) | Out-Null
    }}
    Write-Output "EXPORTED_SLIDES=$count"
}} finally {{
    if ($pres -ne $null) {{
        $pres.Close()
        [System.Runtime.Interopservices.Marshal]::ReleaseComObject($pres) | Out-Null
    }}
    if ($ppt -ne $null) {{
        $ppt.Quit()
        [System.Runtime.Interopservices.Marshal]::ReleaseComObject($ppt) | Out-Null
    }}
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
    Start-Sleep -Milliseconds 300
    $after = Get-Process -Name POWERPNT -ErrorAction SilentlyContinue
    foreach ($p in $after) {{
        if ($beforeIds -notcontains $p.Id) {{
            Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        }}
    }}
}}
"""
    proc = subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=120,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"PowerPoint COM export failed (rc={proc.returncode}): {proc.stderr or proc.stdout}")
    slides = sorted(out_dir.glob("slide_*.png"))
    if not slides:
        raise RuntimeError(f"No PNG slides exported. stdout={proc.stdout} stderr={proc.stderr}")
    return slides


def ollama_chat_vision(model: str, prompt: str, img_path: Path | None = None, json_mode: bool = False, keep_alive: str | int = "5m", timeout: int = 120) -> str:
    msg: dict = {"role": "user", "content": prompt}
    if img_path is not None:
        b64 = base64.b64encode(img_path.read_bytes()).decode("ascii")
        msg["images"] = [b64]
    payload: dict = {
        "model": model,
        "messages": [msg],
        "stream": False,
        "keep_alive": keep_alive,
        "options": {"temperature": 0.0},
    }
    if json_mode:
        payload["format"] = "json"
    req = urllib.request.Request(
        OLLAMA_CHAT,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    return body.get("message", {}).get("content", "")


def unload_model(model: str) -> None:
    try:
        payload = {"model": model, "messages": [], "keep_alive": 0}
        req = urllib.request.Request(
            OLLAMA_CHAT,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15):
            pass
    except Exception:
        pass


def score_ocr_text(text: str) -> tuple[float, list[str]]:
    issues: list[str] = []
    low = text.lower()
    if len(text.strip()) < 15:
        issues.append("very_little_visible_text")
        return 40.0, issues
    if "to be found" in low:
        issues.append("legacy_to_be_found_visible")
    if "template_placeholder" in low:
        issues.append("stale_template_placeholder_visible")
    score = 100.0
    if "legacy_to_be_found_visible" in issues:
        score -= 35.0
    if "stale_template_placeholder_visible" in issues:
        score -= 35.0
    return max(0.0, score), issues


def parse_rubric_json(raw: str) -> dict:
    dims = [
        "visual_hierarchy",
        "layout_balance",
        "text_fit_no_clipping",
        "table_and_structure_clarity",
        "executive_readiness",
    ]
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", raw, re.S)
        data = json.loads(m.group(0)) if m else {}
    out = {}
    for d in dims:
        v = data.get(d, 3)
        try:
            num = float(v)
        except (TypeError, ValueError):
            num = 3.0
        out[d] = max(1.0, min(5.0, num))
    out["notes"] = str(data.get("notes", ""))[:240]
    return out


def select_stratified_indices(total: int, max_slides: int) -> list[int]:
    if max_slides <= 0 or total <= max_slides:
        return list(range(total))
    if max_slides == 1:
        return [0]
    chosen: list[int] = []
    for k in range(max_slides):
        idx = round(k * (total - 1) / (max_slides - 1))
        if idx not in chosen:
            chosen.append(idx)
    return sorted(chosen)


def main() -> int:
    ap = argparse.ArgumentParser(description="Local RTX 4090 visual judge for PPTX")
    ap.add_argument("--pptx", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--skip-vlm", action="store_true")
    ap.add_argument("--max-vlm-slides", type=int, default=12, help="Stratified cap for VLM judging; all PNGs are always exported")
    ap.add_argument("--ocr-model", default="ovisocr3:latest")
    ap.add_argument("--judge-model", default="gemma4:e4b")
    args = ap.parse_args()

    pptx_path = Path(args.pptx).resolve()
    out_dir = Path(args.out_dir).resolve()
    slides = export_slides_com(pptx_path, out_dir)
    eval_indices = select_stratified_indices(len(slides), args.max_vlm_slides)
    eval_slides = [slides[i] for i in eval_indices]

    scorecard: dict = {
        "pptx": str(pptx_path),
        "out_dir": str(out_dir),
        "slide_count": len(slides),
        "total_slides": len(slides),
        "vlm_evaluated_slides": len(eval_slides),
        "vlm_evaluated_indices": [i + 1 for i in eval_indices],
        "png_files": [str(p) for p in slides],
        "vlm_ran": not args.skip_vlm,
        "slides": [],
    }

    if not args.skip_vlm:
        ocr_scores: list[float] = []
        vlm_scores: list[float] = []
        ocr_prompt = "Extract all visible text from this presentation slide verbatim. Preserve line breaks."
        judge_prompt = (
            "You are a senior management consulting design partner reviewing one rendered PowerPoint slide image. "
            "Score strictly from 1 (poor/broken/unformatted) to 5 (executive client-ready) on each key. "
            "Respond ONLY with valid JSON containing keys: "
            "visual_hierarchy, layout_balance, text_fit_no_clipping, table_and_structure_clarity, executive_readiness, notes. "
            "Penalize unstyled plain white slides, raw yellow 'to be found' text, tiny/huge mismatched fonts, overlapping boxes, "
            "or flattened/missing table borders heavily."
        )
        try:
            for sp in eval_slides:
                ocr_text = ollama_chat_vision(args.ocr_model, ocr_prompt, sp, json_mode=False, keep_alive="5m")
                ocr_sc, ocr_issues = score_ocr_text(ocr_text)
                ocr_scores.append(ocr_sc)
                scorecard["slides"].append({
                    "slide": sp.name,
                    "ocr_legibility_score": round(ocr_sc, 2),
                    "ocr_issues": ocr_issues,
                    "ocr_char_count": len(ocr_text),
                })
        finally:
            unload_model(args.ocr_model)

        try:
            for idx, sp in enumerate(eval_slides):
                raw = ollama_chat_vision(args.judge_model, judge_prompt, sp, json_mode=True, keep_alive="5m")
                rubric = parse_rubric_json(raw)
                dims_avg = sum(rubric[k] for k in (
                    "visual_hierarchy",
                    "layout_balance",
                    "text_fit_no_clipping",
                    "table_and_structure_clarity",
                    "executive_readiness",
                )) / 5.0
                pct = round((dims_avg / 5.0) * 100.0, 2)
                vlm_scores.append(pct)
                scorecard["slides"][idx]["judge_rubric"] = rubric
                scorecard["slides"][idx]["judge_score_100"] = pct
        finally:
            unload_model(args.judge_model)

        scorecard["mean_ocr_legibility_score"] = round(sum(ocr_scores) / len(ocr_scores), 2)
        scorecard["mean_visual_judge_score"] = round(sum(vlm_scores) / len(vlm_scores), 2)
        scorecard["composite_visual_score"] = round(
            0.35 * scorecard["mean_ocr_legibility_score"] + 0.65 * scorecard["mean_visual_judge_score"], 2
        )

    out_json = out_dir / "visual_scorecard.json"
    out_json.write_text(json.dumps(scorecard, indent=2), encoding="utf-8")
    print(json.dumps(scorecard, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
