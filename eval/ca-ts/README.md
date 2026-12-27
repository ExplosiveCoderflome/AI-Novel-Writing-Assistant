# `eval/ca-ts/` — Immutable Verification Tower & 4090 Visual Judge

This directory is part of the read-only verifier plane for Target B (`ca-ts`). Evolution/coding workers MUST NOT modify these files during automated RSI runs.

## 3-Tier Verification Hierarchy

1. **Tier 1 — Deterministic OOXML & Geometry Audit (`ooxml_audit.py`)**
   - Pure ZIP/XML structural checks requiring zero LLM calls or external software.
   - Verifies slide count, 16:9 canvas dimensions (`13.333" x 7.5"`), `ppt/theme/theme1.xml` preservation, `schemeClr` usage, native `<a:tbl>` preservation and populated cell count, `<a:normAutofit>` presence, estimated text overflow count, sibling text-shape bounding-box overlap count, legacy `"to be found"` gap count, and unreplaced `TEMPLATE_PLACEHOLDER_*` marker count.
   - Produces a `0..100` `composite_structural_score`:
     - **25 pts**: Template/theme/16:9 fidelity
     - **25 pts**: Native OOXML table preservation & cell population
     - **25 pts**: Geometry hygiene (zero severe overflow, zero sibling overlap)
     - **25 pts**: Content completeness & zero stale/legacy gap markers

2. **Tier 2 — Headless Rendering & Local RTX 4090 OCR Audit (`visual_judge_4090.py`)**
   - Exports each slide to `1920x1080` PNG via local Windows PowerPoint COM (`POWERPNT.EXE`) under strict `try/finally` process cleanup.
   - Runs local Ollama `ovisocr3:latest` (`0` cloud egress) on each rendered slide PNG to verify legibility and flag clipped/garbled/overlapping text.

3. **Tier 3 — Local RTX 4090 Visual Aesthetics Judge (`visual_judge_4090.py`)**
   - Runs local Ollama `gemma4:e4b` (`format: "json"`, `0` cloud egress) scoring 5 consulting-grade dimensions (`1..5` each, normalized to `0..100`):
     - `visual_hierarchy`
     - `layout_balance`
     - `text_fit_no_clipping`
     - `table_and_structure_clarity`
     - `executive_readiness`
   - Unloads models cleanly (`keep_alive: 0`) upon completion and writes `visual_scorecard.json`.

## Synthetic Benchmark (`build_synthetic_benchmark.mjs`)

Generates a 100% synthetic, non-confidential 5-slide corporate consulting benchmark:
- `template_corp_16x9.pptx`: Authentic 16:9 corporate template with `theme1.xml`, Slide Master/Layout, `schemeClr` styling, placeholders (`dt`, `ftr`, `sldNum`), native `<a:tbl>` 5x4 table, horizontal phase bars, grouped `p:grpSp` architecture layers, and connector arrows.
- `sources/`: Coherent synthetic enterprise cloud-platform corpus (`prd.txt`, `architecture.drawio`, `kpi_metrics.xlsx`, `governance.txt`) with zero client or confidential data.

## Usage

```powershell
node eval/ca-ts/build_synthetic_benchmark.mjs --out-dir .ga-data/ca_ts_eval/benchmark
python eval/ca-ts/ooxml_audit.py --pptx <deck.pptx> --template <template.pptx>
python eval/ca-ts/visual_judge_4090.py --pptx <deck.pptx> --out-dir <out_dir>
```
