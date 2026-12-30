#!/usr/bin/env python3
"""Local RTX 4090 relevance judge, 5-section Chinese distiller, and policy loader
for GeneralAgent Knowledge-RSI (v1.4). Zero cloud egress; append-only reject log."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import re
from typing import Any
from urllib.request import Request, urlopen

METRIC_NUM_RE = re.compile(r"\b\d+(?:\.\d+)?\s*(?:%|x|×|ms|gb\b|tb\b|mb\b)", re.IGNORECASE)

DEFAULT_POLICY: dict[str, Any] = {
    "version": "1.0.0",
    "exploration_ratio": 0.15,
    "per_source": {"arxiv": 6, "huggingface": 6, "github": 6, "x": 6},
    "arxiv_query": '(cat:cs.AI OR cat:cs.CL OR cat:cs.SE OR cat:cs.LG) AND (all:"agent" OR all:"context engineering" OR all:"retrieval" OR all:"memory" OR all:"reasoning" OR all:"inference")',
    "github_queries": [
        '(agent OR mcp OR "context engineering" OR harness) stars:>=200',
        "(rag OR llm OR inference OR memory) stars:>=200",
    ],
    "negative_terms": [
        "fmri",
        "eeg",
        "neuroimaging",
        "clinical trial",
        "cancer",
        "tumor",
        "protein folding",
        "vehicle routing",
        "adverse drug",
        "drug event",
        "pharmacology",
        "biomedical",
        "clinical",
        "patient",
    ],
    "local_distill": {
        "enabled": True,
        "ollama_url": "http://127.0.0.1:11434",
        "model": "gemma4:e4b",
        "min_relevance_score": 6,
        "timeout_secs": 45,
    },
}


def load_policy(xagent_data: Path) -> dict[str, Any]:
    path = xagent_data / "curator_policy.json"
    if not path.is_file():
        return dict(DEFAULT_POLICY)
    try:
        loaded = json.loads(path.read_text(encoding="utf-8"))
        merged = dict(DEFAULT_POLICY)
        merged.update(loaded)
        if isinstance(loaded.get("local_distill"), dict):
            ld = dict(DEFAULT_POLICY["local_distill"])
            ld.update(loaded["local_distill"])
            merged["local_distill"] = ld
        return merged
    except Exception:
        return dict(DEFAULT_POLICY)


def check_negative_terms(title: str, text: str, policy: dict[str, Any]) -> str | None:
    blob = f"{title}\n{text}".lower()
    for term in policy.get("negative_terms") or []:
        t = str(term).strip().lower()
        if not t:
            continue
        if len(t) <= 4 and t.isascii():
            if re.search(rf"\b{re.escape(t)}\b", blob):
                return f"negative_term:{t}"
        elif t in blob:
            return f"negative_term:{t}"
    return None


def append_rejected_log(xagent_data: Path, rec: dict[str, Any], reason: str, score: int | None = None) -> None:
    path = xagent_data / "curator_rejected_log.jsonl"
    path.parent.mkdir(parents=True, exist_ok=True)
    entry = {
        "ts_utc": datetime.now(timezone.utc).isoformat(),
        "id": rec.get("id"),
        "platform": rec.get("platform"),
        "title": rec.get("title"),
        "url": rec.get("url"),
        "reason": reason,
        "relevance_score": score,
    }
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, ensure_ascii=False) + "\n")


def apply_evidence_gate(hard_metrics: str, source_blob: str) -> str:
    """Flag numeric claims in distilled metrics that are absent from the source text."""
    hm = (hard_metrics or "").strip()
    if not hm:
        return "未提供"
    src_lower = source_blob.lower().replace(",", "")
    ungrounded = []
    for m in METRIC_NUM_RE.findall(hm):
        norm = re.sub(r"\s+", "", m.lower()).replace("×", "x")
        if norm not in re.sub(r"\s+", "", src_lower).replace("×", "x"):
            # Also check raw numeric token alone (e.g. "32.4")
            num_only = re.match(r"\d+(?:\.\d+)?", norm)
            if not num_only or num_only.group(0) not in src_lower:
                ungrounded.append(m.strip())
    if ungrounded:
        return f"{hm}（注：数值 {', '.join(ungrounded[:3])} 未在原文摘要中逐字匹配，请以原文为准）"
    return hm


def distill_and_judge_local(
    title: str,
    raw_text: str,
    policy: dict[str, Any],
) -> tuple[bool, int, str, str]:
    """Run local RTX 4090 `gemma4:e4b` relevance judge + 5-section Chinese distillation.

    Returns `(accepted, score_1_to_10, reason, distilled_markdown_block)`.
    Falls back cleanly to `(True, 6, "ollama_fallback", "")` if local Ollama is unreachable.
    """
    cfg = policy.get("local_distill") or {}
    if not cfg.get("enabled", True):
        return True, 7, "distill_disabled", ""

    ollama_url = str(cfg.get("ollama_url") or "http://127.0.0.1:11434").rstrip("/")
    model = str(cfg.get("model") or "gemma4:e4b")
    min_score = int(cfg.get("min_relevance_score") or 6)
    timeout_secs = int(cfg.get("timeout_secs") or 45)

    snippet = raw_text[:2200]
    prompt = (
        "你是一个严格的技术知识库策展裁判（面向 AI Agents、Context Engineering、RAG/记忆、"
        "大模型推理部署、AI 编程工具、开源软件工程、科研效率、量化/独立开发）。\n"
        "请评估以下内容是否值得收入个人长期知识库，并用简体中文提纯为 JSON 对象。\n"
        "硬规则：绝不能编造原文没有的数值；若原文未提供实验指标，hard_metrics 填“未提供”。\n"
        "输出严格 JSON 字段：\n"
        '{"relevant": true|false, "relevance_score": 1到10整数, "reject_reason": "若不相关写简短原因否则空串", '
        '"core_pain_point": "1句话核心痛点", "key_mechanisms": "1-2句话关键机制", '
        '"hard_metrics": "原文硬指标或未提供", "limitations": "局限或边界", '
        '"generalagent_takeaway": "对本地Always-On Agent或自动化工程的借鉴点"}\n\n'
        f"标题：{title}\n正文：\n{snippet}"
    )
    body = json.dumps({
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "stream": False,
        "think": False,
        "format": "json",
        "options": {"temperature": 0.1, "num_predict": 420},
    }).encode("utf-8")

    try:
        req = Request(
            f"{ollama_url}/api/chat",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(req, timeout=timeout_secs) as resp:
            outer = json.loads(resp.read().decode("utf-8", errors="replace"))
        content = str((outer.get("message") or {}).get("content") or "").strip()
        if not content:
            return True, 6, "ollama_empty_fallback", ""
        parsed = json.loads(content)
    except Exception as exc:
        return True, 6, f"ollama_unavailable:{type(exc).__name__}", ""

    relevant = bool(parsed.get("relevant", True))
    try:
        score = max(1, min(10, int(parsed.get("relevance_score") or 6)))
    except Exception:
        score = 6
    reject_reason = str(parsed.get("reject_reason") or "").strip()

    if not relevant or score < min_score:
        return False, score, reject_reason or f"low_relevance_{score}", ""

    hard_metrics = apply_evidence_gate(str(parsed.get("hard_metrics") or "未提供"), f"{title}\n{raw_text}")
    block = (
        f"## 结构化知识提纯（本地 4090 · 相关度 {score}/10）\n\n"
        f"- **核心痛点**：{str(parsed.get('core_pain_point') or '未提炼').strip()}\n"
        f"- **关键机制**：{str(parsed.get('key_mechanisms') or '未提炼').strip()}\n"
        f"- **硬指标证据**：{hard_metrics}\n"
        f"- **局限边界**：{str(parsed.get('limitations') or '原文摘要未详述').strip()}\n"
        f"- **借鉴点**：{str(parsed.get('generalagent_takeaway') or '可供后续架构演进参考').strip()}\n\n"
        "## 原文摘要\n\n"
    )
    return True, score, "distilled_ok", block
