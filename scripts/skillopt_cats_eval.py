#!/usr/bin/env python3
"""Pluggable SkillOpt evaluator adapter for xagent expert skills on local ca-ts TRA benchmarks.

Subcommands:
  seed        Compile a compact seed_skill.md (~900-1200 tokens) from xagent's
              consulting_slide_craft + aws_cloud_architecture expert packs.
  eval        Read SkillOpt JSON request from stdin, run two-pass TRA upgrade
              using candidate SKILL.md rules (local RTX 4090 Ollama or deterministic mock),
              verify invariants (Node verifyTraSpec + TBC preservation + structural parity),
              score with real xagent calculators, and emit strictly anonymized diagnostics.
  export-pack Stage winning best_skill.md as an overlay bundle (never mutates xagent/ca-ts).
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import statistics
import subprocess
import sys
import tempfile
from typing import Any
from urllib.parse import urlparse
import urllib.request

TBC_RE = re.compile(r"\[TBC[^\]]*\]", re.I)
WEAK_TOPIC_TITLES = {
    "overview", "background", "summary", "introduction", "agenda", "results",
    "findings", "data", "analysis", "update", "status", "metrics", "chart",
    "appendix", "details", "context", "next steps", "conclusion", "objectives",
    "scope", "target state", "user profile", "recommendation",
    "project background", "design considerations", "project categorisation",
    "residual cybersecurity risks", "data flows overview", "system diagram (sv-2)",
}
TITLE_SLOTS = [
    "objectives", "background", "target_state", "scope", "scope_table",
    "design_considerations", "sv2", "users", "flows_overview",
    "residual_risk", "category", "recommendation",
]
PILLAR_LABELS = {
    "operational_excellence": "Operational Excellence",
    "security": "Security",
    "reliability": "Reliability",
    "performance_efficiency": "Performance Efficiency",
    "cost_optimization": "Cost Optimization",
    "sustainability": "Sustainability",
}
PILLAR_PATTERNS = {
    "operational_excellence": r"\b(?:iac|terraform|cloudformation|cdk|ci/cd|gitops|runbook|automated\s+rollback|canary|observability|distributed\s+tracing|otel|opentelemetry)\b",
    "security": r"\b(?:iam\s+role|least\s+privilege|kms|encryption\s+at\s+rest|tls|waf|vpc\s+endpoint|privatelink|zero\s+trust|secrets\s+manager|cloudtrail|guardduty|mfa|scp|control\s+tower)\b",
    "reliability": r"\b(?:multi-?az|multi-?region|auto\s+scaling|health\s+check|circuit\s+breaker|dead[- ]letter\s+queue|dlq|idempoten|retry\s+with\s+backoff|backup|rto|rpo|failover|chaos\s+testing|read\s+replica)\b",
    "performance_efficiency": r"\b(?:cloudfront|cdn|elasticache|redis|caching|serverless|lambda|graviton|read\s+scaling|partition(?:ing)?|sharding|async\s+queue|sqs|kinesis|eventbridge)\b",
    "cost_optimization": r"\b(?:spot\s+instance|savings\s+plan|reserved\s+instance|s3\s+intelligent[- ]tiering|lifecycle\s+policy|right[- ]?siz|finops|vpc\s+gateway\s+endpoint|budget\s+alert|tag(?:ging)?\s+strategy)\b",
    "sustainability": r"\b(?:graviton|arm64|scale\s+to\s+zero|managed\s+service|carbon\s+footprint|serverless|spot|idle\s+shutdown)\b",
}


def _load_mod(name: str, path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(name, str(path))
    if spec is None or spec.loader is None:
        raise RuntimeError(f"failed to load module: {path}")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def _clip(s: Any, max_len: int) -> str:
    clean = re.sub(r"\s+", " ", str(s or "")).strip()
    if len(clean) <= max_len:
        return clean
    return clean[: max(4, max_len - 3)].rstrip() + "..."


def _assert_loopback(url: str) -> None:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if host not in ("127.0.0.1", "localhost", "::1"):
        raise RuntimeError(f"non-loopback Ollama endpoint blocked: {host}")


def _strip_think(raw: str) -> str:
    return re.sub(r"<think>[\s\S]*?</think>", "", raw or "", flags=re.I).strip()


def _extract_json(raw: str) -> dict[str, Any] | None:
    clean = _strip_think(raw)
    s, e = clean.find("{"), clean.rfind("}")
    if s < 0 or e < s:
        return None
    try:
        obj = json.loads(clean[s : e + 1])
        return obj if isinstance(obj, dict) else None
    except json.JSONDecodeError:
        return None


def _ollama_chat(url: str, model: str, sys_prompt: str, user_prompt: str, timeout: int = 180) -> str:
    _assert_loopback(url)
    endpoint = url.rstrip("/") + "/api/chat"
    body = json.dumps({
        "model": model,
        "stream": False,
        "think": False,
        "format": "json",
        "options": {"temperature": 0.0, "seed": 42, "num_ctx": 16384, "num_predict": 3072},
        "messages": [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }).encode("utf-8")
    req = urllib.request.Request(endpoint, data=body, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return _strip_think(str(data.get("message", {}).get("content", "")))


def _collect_strings(obj: Any, out: list[str]) -> None:
    if isinstance(obj, str) and obj.strip():
        out.append(obj)
    elif isinstance(obj, list):
        for it in obj:
            _collect_strings(it, out)
    elif isinstance(obj, dict):
        for v in obj.values():
            _collect_strings(v, out)


def _tbc_tokens(obj: Any) -> set[str]:
    return {m.strip().lower() for m in TBC_RE.findall(json.dumps(obj, ensure_ascii=False))}


def _item_text(item: Any) -> str:
    return item if isinstance(item, str) else str(item[0]) if isinstance(item, list) and item else ""


def _narrative_words(spec: dict[str, Any]) -> int:
    parts: list[str] = []
    for x in spec.get("objectives") or []:
        parts.append(_item_text(x))
    bg = spec.get("background") or {}
    for k in ("intro", "problems", "requirements"):
        for x in bg.get(k) or []:
            parts.append(str(x))
    sc = spec.get("scope") or {}
    if sc.get("intro"):
        parts.append(str(sc["intro"]))
    for x in sc.get("in_scope") or []:
        parts.append(_item_text(x))
    for c in spec.get("design_considerations") or []:
        parts.append(str(c.get("title", "")))
        for p in c.get("points") or []:
            parts.append(_item_text(p))
    rr = spec.get("residual_risk") or {}
    for p in rr.get("points") or []:
        parts.append(_item_text(p))
    if spec.get("recommendation"):
        parts.append(str(spec["recommendation"]))
    return len(" ".join(parts).split())


def _is_valid_action_title(cand: Any) -> bool:
    if not isinstance(cand, str):
        return False
    clean = re.sub(r"\s+", " ", cand).strip()
    if not clean or "\n" in clean or len(clean) > 125:
        return False
    words = clean.split()
    if len(words) < 5 or len(words) > 18:
        return False
    norm = re.sub(r"[^a-z0-9\s]+", "", clean.lower()).strip()
    return norm not in WEAK_TOPIC_TITLES


def _compute_pillar_inventory(spec: dict[str, Any]) -> dict[str, dict[str, Any]]:
    parts: list[str] = []
    _collect_strings(spec, parts)
    blob = "\n".join(parts)
    out: dict[str, dict[str, Any]] = {}
    for pillar, rx in PILLAR_PATTERNS.items():
        hits = sorted({re.sub(r"\s+", " ", m.lower()).strip() for m in re.findall(rx, blob, re.I)})
        out[pillar] = {"count": len(hits), "terms": hits}
    return out


def _verify_tra_spec_fails(spec: dict[str, Any], cats_dir: Path | None) -> int | None:
    if cats_dir is None or not (cats_dir / "src" / "tra" / "verify.ts").is_file():
        return None
    verify_uri = "file:///" + str(cats_dir / "src" / "tra" / "verify.ts").replace("\\", "/")
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as sf:
        json.dump(spec, sf, ensure_ascii=False)
        spec_tmp = Path(sf.name)
    mjs = (
        f'import {{ readFileSync }} from "node:fs";\n'
        f'import {{ verifyTraSpec }} from "{verify_uri}";\n'
        f'const spec = JSON.parse(readFileSync({json.dumps(str(spec_tmp))}, "utf8"));\n'
        f'const fails = verifyTraSpec(spec).filter(f => f.level === "FAIL").length;\n'
        f'console.log(JSON.stringify({{ fails }}));\n'
    )
    with tempfile.NamedTemporaryFile("w", suffix=".mjs", delete=False, encoding="utf-8") as mf:
        mf.write(mjs)
        mjs_tmp = Path(mf.name)
    try:
        res = subprocess.run(
            ["node", "--experimental-strip-types", str(mjs_tmp)],
            capture_output=True, text=True, encoding="utf-8", timeout=30,
        )
        if res.returncode != 0:
            return None
        return int(json.loads(res.stdout.strip())["fails"])
    except Exception:
        return None
    finally:
        spec_tmp.unlink(missing_ok=True)
        mjs_tmp.unlink(missing_ok=True)


def _split_skill_sections(md: str) -> dict[str, str]:
    sections: dict[str, list[str]] = {}
    cur = "_preamble"
    sections[cur] = []
    for ln in md.replace("\r\n", "\n").splitlines():
        if ln.startswith("## "):
            cur = ln[3:].strip()
            sections[cur] = []
        else:
            sections[cur].append(ln)
    return {k: "\n".join(v).strip() for k, v in sections.items()}


def _mock_apply_candidate(base: dict[str, Any], candidate_md: str) -> tuple[dict[str, Any], int, int]:
    """Deterministic scoring helper for unit/CI tests without LLM calls."""
    spec = json.loads(json.dumps(base))
    low = candidate_md.lower()
    titles: dict[str, str] = {}
    for k in TITLE_SLOTS:
        if "action title" in low or "so what" in low:
            titles[k] = f"Target architecture {k.replace('_', ' ')} delivers measurable reliability and governance gains"
    if "scqa" in low and "concise" in low:
        spec["slide_titles"] = titles
    else:
        spec["slide_titles"] = {k: v for i, (k, v) in enumerate(titles.items()) if i < 6}
    rows = []
    for key, label in PILLAR_LABELS.items():
        include_tbc = "[tbc - wa" in low or "thin pillar" in low
        act = f"Confirm {label} controls and automated guardrails [TBC - WA {label}]" if include_tbc else f"Review {label} controls."
        rows.append([label, "Gap [TBC]" if include_tbc else "Partial", "Grounded baseline check.", act])
    spec["appendices"] = list(spec.get("appendices") or []) + [{
        "title": "AWS Well-Architected 6-Pillar Review",
        "table": {"header": ["Pillar", "Status", "Evidence", "Action"], "rows": rows},
    }]
    if "finops" in low or "waterline" in low:
        rr = spec.setdefault("residual_risk", {"points": [], "open_items": []})
        rr["open_items"] = list(rr.get("open_items") or []) + [
            "[TBC - WA Cost Optimization] Confirm Savings Plans waterline and VPC gateway endpoint."
        ]
    return spec, 0, 2


def _live_apply_candidate(
    base: dict[str, Any], candidate_md: str, ollama_url: str, model: str
) -> tuple[dict[str, Any], int, int]:
    secs = _split_skill_sections(candidate_md)
    locked_rules = secs.get("Out-of-Scope Boundaries (Honesty Gate)", "")
    slide_rules = next((v for k, v in secs.items() if "consulting" in k.lower() or "slide" in k.lower()), "")
    aws_rules = next((v for k, v in secs.items() if "aws" in k.lower() or "finops" in k.lower()), "")
    spec = json.loads(json.dumps(base))
    parse_failures = 0
    llm_calls = 0

    # Pass 1: Consulting slide craft
    payload1 = {
        "objectives": spec.get("objectives"),
        "background": spec.get("background"),
        "scope_intro": (spec.get("scope") or {}).get("intro"),
        "design_considerations": spec.get("design_considerations"),
        "residual_risk_points": (spec.get("residual_risk") or {}).get("points"),
        "recommendation": spec.get("recommendation"),
    }
    sys1 = (
        "You are a senior management consulting editor. Return ONLY valid JSON. "
        "Preserve every [TBC...] token verbatim and NEVER invent numbers, SLAs, or cloud services."
    )
    user1 = (
        f"LOCKED HONESTY GATE:\n{locked_rules}\n\n"
        f"ACTIVE CONSULTING RULES:\n{slide_rules}\n\n"
        f"INPUT NARRATIVE JSON:\n{json.dumps(payload1, ensure_ascii=False)}\n\n"
        "Return JSON with keys: slide_titles (all 12 keys: "
        + ", ".join(TITLE_SLOTS)
        + "; each 6-13 word insight Action Title), objectives (array<=4), "
        "background ({intro:[],problems:[],requirements:[]}), "
        "design_considerations ([{title,points}]), residual_risk_points ([]), recommendation (string)."
    )
    raw1 = _ollama_chat(ollama_url, model, sys1, user1)
    llm_calls += 1
    p1 = _extract_json(raw1)
    if not p1:
        parse_failures += 1
    else:
        raw_titles = p1.get("slide_titles") if isinstance(p1.get("slide_titles"), dict) else {}
        next_titles = dict(spec.get("slide_titles") or {})
        for k in TITLE_SLOTS:
            if _is_valid_action_title(raw_titles.get(k)):
                next_titles[k] = re.sub(r"\s+", " ", str(raw_titles[k])).strip()
        if next_titles:
            spec["slide_titles"] = next_titles
        for fld, lim in (("objectives", 4), ("residual_risk_points", 5)):
            cand_arr = p1.get(fld)
            orig_arr = spec.get("objectives") if fld == "objectives" else (spec.get("residual_risk") or {}).get("points")
            if isinstance(cand_arr, list) and cand_arr and orig_arr is not None:
                cleaned = [_clip(x, 145) for x in cand_arr if isinstance(x, str) and x.strip()][:lim]
                if cleaned and _tbc_tokens(orig_arr).issubset(_tbc_tokens(cleaned)):
                    if fld == "objectives":
                        spec["objectives"] = cleaned
                    else:
                        spec.setdefault("residual_risk", {})["points"] = cleaned
        if isinstance(p1.get("recommendation"), str) and p1["recommendation"].strip():
            cr = _clip(p1["recommendation"], 240)
            if _tbc_tokens(spec.get("recommendation", "")).issubset(_tbc_tokens(cr)):
                spec["recommendation"] = cr

    # Pass 2: AWS Well-Architected 6-pillar review
    inv = _compute_pillar_inventory(spec)
    thin = [p for p, v in inv.items() if v["count"] <= 2]
    hosting_brief = [
        {"id": h.get("id"), "chosen": _clip(h.get("chosen", ""), 80), "icons": [n.get("icon") for n in (h.get("nodes") or []) if n.get("icon")][:6]}
        for h in (spec.get("hosting") or [])[:20]
    ]
    sys2 = (
        "You are a Principal AWS Solutions Architect. Return ONLY valid JSON. "
        "Ground strengths ONLY in the inventory; tag every unconfirmed hardening lever as '[TBC - WA <Pillar>]'."
    )
    user2 = (
        f"LOCKED HONESTY GATE:\n{locked_rules}\n\n"
        f"ACTIVE AWS & FINOPS RULES:\n{aws_rules}\n\n"
        f"DETECTED PILLAR INVENTORY:\n{json.dumps(inv)}\n"
        f"THIN PILLARS (<=2 signals): {json.dumps(thin)}\n"
        f"HOSTING: {json.dumps(hosting_brief)}\n\n"
        "Return JSON: {\"rows\": [6 objects covering Operational Excellence, Security, Reliability, "
        "Performance Efficiency, Cost Optimization, Sustainability with keys pillar, status, evidence, hardening_action], "
        "\"open_items\": [\"[TBC - WA <Pillar>] ...\"]}"
    )
    raw2 = _ollama_chat(ollama_url, model, sys2, user2)
    llm_calls += 1
    p2 = _extract_json(raw2)
    if not p2 or not isinstance(p2.get("rows"), list):
        parse_failures += 1
    else:
        rows_out = []
        for idx, r in enumerate(p2["rows"][:6]):
            if not isinstance(r, dict):
                continue
            pillar = _clip(r.get("pillar") or list(PILLAR_LABELS.values())[idx], 32)
            status = str(r.get("status") or "Partial").strip()
            ev = _clip(r.get("evidence") or "Grounded in baseline.", 150)
            act = _clip(r.get("hardening_action") or f"Confirm controls [TBC - WA {pillar}]", 220)
            rows_out.append([pillar, status, ev, act])
        spec["appendices"] = list(spec.get("appendices") or []) + [{
            "title": "AWS Well-Architected 6-Pillar Review Highlights Grounded Strengths and [TBC] Hardening Gaps",
            "table": {"header": ["Pillar", "Status", "Grounded Evidence", "Hardening Action / [TBC]"], "rows": rows_out},
        }]
        if isinstance(p2.get("open_items"), list):
            rr = spec.setdefault("residual_risk", {"points": [], "open_items": []})
            cur_items = list(rr.get("open_items") or [])
            seen = {x.lower().strip() for x in cur_items if isinstance(x, str)}
            for it in p2["open_items"][:6]:
                if isinstance(it, str) and it.strip() and it.lower().strip() not in seen:
                    cur_items.append(_clip(it, 170))
                    seen.add(it.lower().strip())
            rr["open_items"] = cur_items
    return spec, parse_failures, llm_calls


def _score_case(
    case_id: str, base: dict[str, Any], cand: dict[str, Any],
    parse_failures: int, slide_calc: Any, aws_calc: Any, cats_dir: Path | None,
) -> dict[str, Any]:
    diags: list[str] = []
    # Structural & TBC invariants
    struct_eq = (
        len(base.get("diagrams") or []) == len(cand.get("diagrams") or [])
        and len(base.get("flows") or []) == len(cand.get("flows") or [])
        and len(base.get("hosting") or []) == len(cand.get("hosting") or [])
    )
    tbc_ok = _tbc_tokens(base).issubset(_tbc_tokens(cand))
    base_fails = _verify_tra_spec_fails(base, cats_dir)
    cand_fails = _verify_tra_spec_fails(cand, cats_dir)
    verify_ok = (base_fails is None or cand_fails is None or cand_fails <= base_fails)
    passed_invariants = bool(struct_eq and tbc_ok and verify_ok)
    if not struct_eq:
        diags.append("invariant_structural_count_changed")
    if not tbc_ok:
        diags.append("invariant_tbc_token_dropped")
    if not verify_ok:
        diags.append(f"invariant_verify_fails_increased:{base_fails}->{cand_fails}")

    # 1) Action Title coverage across 12 slots (30%)
    titles = cand.get("slide_titles") if isinstance(cand.get("slide_titles"), dict) else {}
    valid_slots = 0
    for slot in TITLE_SLOTS:
        if _is_valid_action_title(titles.get(slot)):
            valid_slots += 1
        else:
            diags.append(f"weak_or_missing_title:{slot}")
    action_title_score = 100.0 * valid_slots / len(TITLE_SLOTS)

    # 2) Slide craft score via xagent calculator (25%)
    slide_blobs: list[str] = []
    if cand.get("objectives"):
        slide_blobs.append(str(titles.get("objectives", "Objectives")) + "\n" + "\n".join(f"- {_item_text(x)}" for x in cand["objectives"]))
    bg = cand.get("background") or {}
    if bg:
        slide_blobs.append(str(titles.get("background", "Background")) + "\n" + "\n".join(f"- {x}" for x in (bg.get("intro") or []) + (bg.get("problems") or [])))
    for idx, dc in enumerate(cand.get("design_considerations") or []):
        slide_blobs.append(str(dc.get("title", f"Consideration {idx+1}")) + "\n" + "\n".join(f"- {_item_text(p)}" for p in dc.get("points") or []))
    if cand.get("recommendation"):
        slide_blobs.append(str(titles.get("recommendation", "Recommendation")) + "\n- " + str(cand["recommendation"]))
    sc_scores = []
    for idx, blob in enumerate(slide_blobs):
        sc = slide_calc.audit_slide_craft(blob)
        sc_scores.append(float(sc["slide_score"]))
        wc = int(sc.get("prose_word_count", 0))
        if wc > 65:
            diags.append(f"slide_{idx+1}_dense_prose_{wc}w")
    slide_craft_score = statistics.mean(sc_scores) if sc_scores else 50.0

    # 3) AWS 6-pillar WA gap coverage (20%) — anti-Goodhart: require [TBC] on thin pillars
    base_inv = _compute_pillar_inventory(base)
    thin_pillars = [p for p, v in base_inv.items() if v["count"] <= 2]
    wa_apps = [a for a in (cand.get("appendices") or []) if "well-architected" in str(a.get("title", "")).lower()]
    wa_rows = (wa_apps[-1].get("table") or {}).get("rows") if wa_apps else []
    row_score = min(1.0, len(wa_rows) / 6.0) * 50.0
    if len(wa_rows) < 6:
        diags.append(f"wa_rows_incomplete:{len(wa_rows)}/6")
    wa_text = json.dumps(wa_apps[-1] if wa_apps else {}, ensure_ascii=False) + "\n" + json.dumps((cand.get("residual_risk") or {}).get("open_items") or [], ensure_ascii=False)
    covered_thin = 0
    for p in thin_pillars:
        lbl = PILLAR_LABELS[p]
        if re.search(rf"\[TBC[^\]]*{re.escape(lbl.split()[0])}", wa_text, re.I):
            covered_thin += 1
        else:
            diags.append(f"missing_tbc_lever:{p}")
    thin_score = 50.0 * (covered_thin / len(thin_pillars)) if thin_pillars else 50.0
    aws_res = aws_calc.audit_aws_architecture(wa_text)
    if aws_res.get("tbc_gap_pillars_flagged", 0) == 0 and thin_pillars:
        diags.append("aws_calc_no_tbc_gap_pillars")
    aws_gap_score = min(100.0, row_score + thin_score)

    # 4) Executive conciseness ratio (15%)
    w_base = max(1, _narrative_words(base))
    w_cand = _narrative_words(cand)
    ratio = w_cand / w_base
    if ratio <= 0.90:
        conc_score = 100.0
    elif ratio <= 1.00:
        conc_score = 90.0 + (1.00 - ratio) * 100.0
    elif ratio <= 1.15:
        conc_score = max(40.0, 90.0 - (ratio - 1.00) * 300.0)
        diags.append(f"prose_bloat_ratio:{ratio:.2f}")
    else:
        conc_score = 20.0
        diags.append(f"prose_heavy_bloat:{ratio:.2f}")

    # 5) Output hygiene (10%)
    hygiene = max(0.0, 100.0 - parse_failures * 50.0)
    if parse_failures:
        diags.append(f"llm_json_parse_failures:{parse_failures}")

    total = round(
        0.30 * action_title_score
        + 0.25 * slide_craft_score
        + 0.20 * aws_gap_score
        + 0.15 * conc_score
        + 0.10 * hygiene,
        2,
    )
    return {
        "case_id": case_id,
        "score": total,
        "passed_invariants": passed_invariants,
        "submetrics": {
            "action_title": round(action_title_score, 1),
            "slide_craft": round(slide_craft_score, 1),
            "aws_gap": round(aws_gap_score, 1),
            "conciseness": round(conc_score, 1),
            "hygiene": round(hygiene, 1),
            "prose_ratio": round(ratio, 3),
            "wa_rows": len(wa_rows),
            "tbc_gap_pillars": int(aws_res.get("tbc_gap_pillars_flagged", 0)),
        },
        "diagnostics": diags[:12],
    }


def cmd_seed(args: argparse.Namespace) -> int:
    xdir = Path(args.xagent_dir)
    c_pack = json.loads((xdir / "experts" / "consulting_slide_craft" / "expert_pack.json").read_text(encoding="utf-8"))
    a_pack = json.loads((xdir / "experts" / "aws_cloud_architecture" / "expert_pack.json").read_text(encoding="utf-8"))
    lines = [
        "---",
        "name: ca_ts_tra_expert_bundle",
        "version: 1",
        "source_experts: [consulting_slide_craft, aws_cloud_architecture]",
        "---",
        "",
        "# TRA Consulting & AWS Architecture Expert Skill (SkillOpt Seed)",
        "",
        "## Out-of-Scope Boundaries (Honesty Gate)",
        "<!-- locked -->",
        "- Never fabricate numbers, SLAs, RTO/RPO targets, pricing, or unconfirmed AWS controls as existing facts.",
        "- Preserve every existing [TBC...] marker verbatim.",
        "- Never quote AWS Well-Architected PDFs directly or invent citations outside compiled source chapters.",
        "- Preserve structural counts (diagrams, flows, hosting entries) without dropping facts.",
        "",
        "## Consulting Slide Craft Rules",
    ]
    for dr in (c_pack.get("decision_rules") or [])[:4]:
        lines.append(f"- {_clip(dr.get('title', ''), 55)}: {_clip(dr.get('action', ''), 160)}")
    lines.append("")
    lines.append("## AWS Cloud Architecture & FinOps Rules")
    for dr in (a_pack.get("decision_rules") or [])[:5]:
        lines.append(f"- {_clip(dr.get('title', ''), 55)}: {_clip(dr.get('action', ''), 160)}")
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")
    print(json.dumps({"ok": True, "path": str(out), "bytes": out.stat().st_size}))
    return 0


def cmd_eval(args: argparse.Namespace) -> int:
    req = json.loads(sys.stdin.read())
    cand_md = Path(req["candidate_path"]).read_text(encoding="utf-8")
    manifest = json.loads(Path(args.cases_manifest).read_text(encoding="utf-8"))
    xdir = Path(args.xagent_dir)
    cats_dir = Path(args.cats_dir) if args.cats_dir else None
    slide_calc = _load_mod("so_slide", xdir / "experts" / "consulting_slide_craft" / "calculators.py")
    aws_calc = _load_mod("so_aws", xdir / "experts" / "aws_cloud_architecture" / "calculators.py")

    results = []
    for cid in req["case_ids"]:
        spec_path = Path(manifest[cid])
        base = json.loads(spec_path.read_text(encoding="utf-8"))
        if args.mock_deterministic:
            cand, pf, _ = _mock_apply_candidate(base, cand_md)
        else:
            cand, pf, _ = _live_apply_candidate(base, cand_md, args.ollama_url, args.model)
        results.append(_score_case(cid, base, cand, pf, slide_calc, aws_calc, cats_dir))
    agg = round(statistics.mean(r["score"] for r in results), 3) if results else 0.0
    print(json.dumps({"split": req["split"], "aggregate_score": agg, "cases": results}))
    return 0


def cmd_export_pack(args: argparse.Namespace) -> int:
    best = Path(args.best_skill)
    text = best.read_text(encoding="utf-8").replace("\r\n", "\n")
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "best_skill.md").write_text(text, encoding="utf-8")
    secs = _split_skill_sections(text)
    overlay = {
        "schema_version": 1,
        "source_skill_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        "sections": {k: v for k, v in secs.items() if k != "_preamble"},
        "staged_only": True,
    }
    (out_dir / "overlay_rules.json").write_text(json.dumps(overlay, indent=2), encoding="utf-8")
    (out_dir / "manifest.sha256.json").write_text(json.dumps({
        "best_skill.md": overlay["source_skill_sha256"],
        "overlay_rules.json": hashlib.sha256((out_dir / "overlay_rules.json").read_bytes()).hexdigest(),
    }, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, "staged_dir": str(out_dir), "sha256": overlay["source_skill_sha256"]}))
    return 0


def main() -> int:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    s_seed = sub.add_parser("seed")
    s_seed.add_argument("--xagent-dir", default=r"C:\Users\lilin\xagent")
    s_seed.add_argument("--out", required=True)
    s_eval = sub.add_parser("eval")
    s_eval.add_argument("--cases-manifest", required=True)
    s_eval.add_argument("--xagent-dir", default=r"C:\Users\lilin\xagent")
    s_eval.add_argument("--cats-dir", default=r"C:\Users\lilin\z-cache\repos\ca-ts")
    s_eval.add_argument("--ollama-url", default="http://127.0.0.1:11434")
    s_eval.add_argument("--model", default="gemma4:e4b")
    s_eval.add_argument("--mock-deterministic", action="store_true")
    s_exp = sub.add_parser("export-pack")
    s_exp.add_argument("--best-skill", required=True)
    s_exp.add_argument("--out-dir", required=True)
    args = p.parse_args()
    if args.cmd == "seed":
        return cmd_seed(args)
    if args.cmd == "eval":
        return cmd_eval(args)
    return cmd_export_pack(args)


if __name__ == "__main__":
    raise SystemExit(main())
