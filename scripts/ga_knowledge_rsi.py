#!/usr/bin/env python3
"""Weekly Knowledge-RSI engine (v1.4 Gear 5):
1. Aggregates 3 feedback signals:
   - Implicit retrieval utility (`kb_index.sqlite`: `recall_hits`, `admitted_hits`)
   - Explicit owner 1-Tap votes (`.ga-data/curator_feedback.jsonl`)
   - Cross-source convergence (`web_intel_raw.json` shared arXiv/GitHub references)
2. Verifies read-only classifier gold regression (`eval/check_kb_classifier.py`).
3. Generates a Weekly Living Synthesis under `C:\\Users\\lilin\\xagent\\kb\\Synthesis\\`
   (outside `kb/Categories/` so `build_kb.py` preserves it across rebuilds).
4. Archives `curator_policy.json` snapshot under `data/policy_history/` before emitting tuning hints.
"""

from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
from typing import Any
from urllib.request import Request, urlopen

ARXIV_ID_RE = re.compile(r"\b(\d{4}\.\d{4,5})\b")


def read_kb_utility(kb_db: Path) -> dict[str, Any]:
    if not kb_db.is_file():
        return {"available": False, "total_recall_hits": 0, "total_admitted_hits": 0, "top_recalled": []}
    try:
        conn = sqlite3.connect(str(kb_db))
        cols = {r[1] for r in conn.execute("PRAGMA table_info(kb_docs)").fetchall()}
        if "recall_hits" not in cols:
            conn.close()
            return {"available": False, "total_recall_hits": 0, "total_admitted_hits": 0, "top_recalled": []}
        totals = conn.execute(
            "SELECT COALESCE(SUM(recall_hits),0), COALESCE(SUM(admitted_hits),0) FROM kb_docs"
        ).fetchone()
        top_rows = conn.execute(
            "SELECT rel_path, title, category, recall_hits, admitted_hits FROM kb_docs "
            "WHERE recall_hits > 0 ORDER BY admitted_hits DESC, recall_hits DESC LIMIT 10"
        ).fetchall()
        conn.close()
        return {
            "available": True,
            "total_recall_hits": int(totals[0] or 0),
            "total_admitted_hits": int(totals[1] or 0),
            "top_recalled": [
                {
                    "rel_path": r[0],
                    "title": r[1],
                    "category": r[2],
                    "recall_hits": int(r[3]),
                    "admitted_hits": int(r[4]),
                }
                for r in top_rows
            ],
        }
    except Exception as exc:
        return {"available": False, "error": str(exc), "total_recall_hits": 0, "top_recalled": []}


def read_owner_feedback(fb_path: Path) -> dict[str, Any]:
    up = 0
    down = 0
    overrides = 0
    if fb_path.is_file():
        for line in fb_path.read_text(encoding="utf-8", errors="replace").splitlines():
            if not line.strip():
                continue
            try:
                ev = json.loads(line)
                vote = str(ev.get("vote") or "").lower()
                if vote == "up":
                    up += 1
                elif vote == "down":
                    down += 1
                if ev.get("override_category"):
                    overrides += 1
            except Exception:
                continue
    return {"up": up, "down": down, "overrides": overrides}


def compute_convergence(web_items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_arxiv: dict[str, list[str]] = {}
    for it in web_items:
        blob = f"{it.get('url') or ''} {it.get('text') or ''}"
        for aid in set(ARXIV_ID_RE.findall(blob)):
            by_arxiv.setdefault(aid, []).append(str(it.get("platform") or "unknown"))
    converged = []
    for aid, plats in by_arxiv.items():
        uniq = sorted(set(plats))
        if len(uniq) >= 2:
            converged.append({"arxiv_id": aid, "platforms": uniq})
    return converged


def synthesize_with_ollama(items: list[dict[str, Any]], ollama_url: str, model: str) -> str | None:
    if not items:
        return None
    bullets = []
    for it in items[:12]:
        bullets.append(f"- [{it.get('platform')}] {it.get('title')} ({it.get('url')})")
    prompt = (
        "请根据本周新增的高质量论文与开源项目清单，写一份简洁的中文《周度知识活综述》（<=400字），"
        "包含：1) 3个核心技术趋势；2) 最值得跟进的3项；3) 建议下周加强搜索的2个关键词。\n"
        "只引用下面清单里真实存在的标题，绝不编造链接或数值。\n\n"
        + "\n".join(bullets)
    )
    body = json.dumps({
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "stream": False,
        "think": False,
        "options": {"temperature": 0.2, "num_predict": 450},
    }).encode("utf-8")
    try:
        req = Request(
            f"{ollama_url.rstrip('/')}/api/chat",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(req, timeout=60) as resp:
            outer = json.loads(resp.read().decode("utf-8", errors="replace"))
        txt = str((outer.get("message") or {}).get("content") or "").strip()
        return txt if txt else None
    except Exception:
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description="Run weekly Knowledge-RSI synthesis and policy audit.")
    parser.add_argument("--xagent-root", type=Path, default=Path(r"C:\Users\lilin\xagent"))
    parser.add_argument("--data-dir", type=Path, default=Path(r"c:\Users\lilin\GeneralAgent\.ga-data"))
    parser.add_argument("--repo-root", type=Path, default=Path(r"c:\Users\lilin\GeneralAgent"))
    parser.add_argument("--no-ollama", action="store_true")
    args = parser.parse_args()

    xagent_data = args.xagent_root / "data"
    raw_web = xagent_data / "web_intel_raw.json"
    web_items: list[dict[str, Any]] = []
    if raw_web.is_file():
        web_items = json.loads(raw_web.read_text(encoding="utf-8")).get("items") or []

    # 1. Gather 3 feedback signals
    utility = read_kb_utility(args.data_dir / "kb_index.sqlite")
    owner_fb = read_owner_feedback(args.data_dir / "curator_feedback.jsonl")
    converged = compute_convergence(web_items)

    # 2. Classifier gold regression gate
    gold_script = args.repo_root / "eval" / "check_kb_classifier.py"
    gold_ok = False
    gold_report: dict[str, Any] = {}
    if gold_script.is_file():
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", str(gold_script)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
        )
        gold_ok = proc.returncode == 0
        try:
            gold_report = json.loads(proc.stdout.strip())
        except Exception:
            gold_report = {"raw": proc.stdout[:200]}

    # 3. Archive current policy snapshot (Zero Deletion)
    policy_path = xagent_data / "curator_policy.json"
    policy: dict[str, Any] = {}
    archived_policy = None
    if policy_path.is_file():
        policy = json.loads(policy_path.read_text(encoding="utf-8"))
        hist_dir = xagent_data / "policy_history"
        hist_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%SZ")
        dst = hist_dir / f"curator_policy_{stamp}.json"
        shutil.copy2(policy_path, dst)
        archived_policy = str(dst)

    # 4. Generate Weekly Living Synthesis outside kb/Categories/
    now = datetime.now(timezone.utc)
    week_tag = now.strftime("%G-W%V")
    synth_dir = args.xagent_root / "kb" / "Synthesis"
    synth_dir.mkdir(parents=True, exist_ok=True)
    synth_path = synth_dir / f"{week_tag}_Weekly_Synthesis.md"

    plat_counts = Counter(str(it.get("platform") or "unknown") for it in web_items)
    recent_items = list(reversed(web_items[-18:]))
    ld = policy.get("local_distill") or {}
    ai_summary = None
    if not args.no_ollama:
        ai_summary = synthesize_with_ollama(
            recent_items,
            str(ld.get("ollama_url") or "http://127.0.0.1:11434"),
            str(ld.get("model") or "gemma4:e4b"),
        )

    rej_path = xagent_data / "curator_rejected_log.jsonl"
    rej_count = 0
    if rej_path.is_file():
        rej_count = sum(1 for ln in rej_path.read_text(encoding="utf-8").splitlines() if ln.strip())

    lines = [
        "---",
        f'id: "synthesis_{week_tag}"',
        'platform: "synthesis"',
        f'created: "{now.strftime("%Y-%m-%d")}"',
        'category: "Synthesis"',
        "tags:",
        '  - "knowledge-rsi"',
        '  - "weekly-synthesis"',
        "---",
        "",
        f"# 周度知识活综述（{week_tag}）",
        "",
        "> [!info] Knowledge-RSI 三路信号快照",
        f"> - **累计策展条目**：{len(web_items)}（{dict(plat_counts)}）",
        f"> - **负样本 / 低相关拦截**：{rej_count} 条（详见 `data/curator_rejected_log.jsonl`）",
        f"> - **检索效用**：`recall_hits={utility.get('total_recall_hits', 0)}` | `admitted_hits={utility.get('total_admitted_hits', 0)}`",
        f"> - **人工 1-Tap 反馈**：`up={owner_fb['up']}` | `down={owner_fb['down']}` | `overrides={owner_fb['overrides']}`",
        f"> - **跨源共振（>=2 平台）**：{len(converged)} 篇",
        f"> - **分类器金标回归**：{'PASS' if gold_ok else 'FAIL'}（{gold_report.get('passed', '?')}/{gold_report.get('total', '?')}）",
        "",
    ]
    if ai_summary:
        lines.extend(["## 本地 RTX 4090 趋势综述", "", ai_summary, ""])
    lines.extend(["## 本周精选清单", ""])
    for it in recent_items[:12]:
        lines.append(f"- **[{it.get('platform')}]** [{it.get('title')}]({it.get('url')})")
    if converged:
        lines.extend(["", "## 跨源共振条目", ""])
        for c in converged:
            lines.append(f"- `arXiv:{c['arxiv_id']}` — 出现平台：{', '.join(c['platforms'])}")
    lines.append("")
    synth_path.write_text("\n".join(lines), encoding="utf-8", newline="\n")

    # 5. Compute safe policy recommendation (exploration_ratio >= 0.15)
    recs = []
    if owner_fb["down"] > owner_fb["up"] + 2:
        recs.append("raise min_relevance_score by +1 (downvotes exceeded upvotes)")
    if rej_count >= 5:
        recs.append("review top repeated terms in curator_rejected_log.jsonl for negative_terms")
    if not recs:
        recs.append("policy healthy; keep exploration_ratio=0.15")

    report = {
        "ok": gold_ok,
        "week_tag": week_tag,
        "synthesis_path": str(synth_path),
        "archived_policy": archived_policy,
        "curated_total": len(web_items),
        "rejected_logged": rej_count,
        "utility": utility,
        "owner_feedback": owner_fb,
        "converged_count": len(converged),
        "classifier_gold": gold_report,
        "recommendations": recs,
        "exploration_ratio_floor": max(0.15, float(policy.get("exploration_ratio") or 0.15)),
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
