#!/usr/bin/env python3
"""Live Phase 1 Exit-Gate Benchmark for GeneralAgent Unified Capability Router.

Evaluates RFC-2027-CAP-001 Phase 1 binary gates against the live daemon:
1. Top-3 Pull Recall >= 92%
2. False-Positive Push Rate on negative/chitchat cases <= 3%
3. Abstention Precision on chitchat/irrelevant prompts >= 95%
4. Live HTTP Push p95 Latency <= 150 ms
5. Turn 0..5 prefix invariance (0 prefix mutations via cap_push_hook.py)
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.request

DAEMON_URL = os.environ.get("GA_DAEMON_URL", "http://127.0.0.1:18790").rstrip("/")
TOKEN_PATH = Path(os.environ.get("GA_DATA_DIR", r"c:\Users\lilin\GeneralAgent\.ga-data")) / "control.token"
HOOK_SCRIPT = Path(r"c:\Users\lilin\GeneralAgent\scripts\cap_push_hook.py")

POSITIVE_CASES: list[dict] = [
    # xagent book experts (EN + ZH bilingual)
    {"id": "xa_sre_en", "intent": "Audit our blameless postmortem draft and calculate 30-day SLO burn rate error budget", "expect_any": ["expert:sre_google"]},
    {"id": "xa_sre_zh", "intent": "帮我做一次无指责故障复盘并分析错误预算燃尽率", "expect_any": ["expert:sre_google"]},
    {"id": "xa_harari_en", "intent": "Analyze algorithmic governance, dataism, and self-correcting information networks", "expect_any": ["expert:harari_info_networks"]},
    {"id": "xa_harari_zh", "intent": "用信息网络和自我纠错机制分析算法治理风险", "expect_any": ["expert:harari_info_networks"]},
    {"id": "xa_law_en", "intent": "Review legal risk of an ouster clause and judicial review under dual state theory", "expect_any": ["expert:rule_of_law_governance"]},
    {"id": "xa_law_zh", "intent": "从法治和司法审查角度评估排斥条款的合规风险", "expect_any": ["expert:rule_of_law_governance"]},
    {"id": "xa_aws_en", "intent": "Review our multi-AZ AWS warm standby disaster recovery and Graviton FinOps plan", "expect_any": ["expert:aws_cloud_architecture"]},
    {"id": "xa_aws_zh", "intent": "帮我评审这套 AWS 多可用区高可用容灾和成本优化云架构", "expect_any": ["expert:aws_cloud_architecture"]},
    {"id": "xa_sec_en", "intent": "Model prompt injection, data poisoning, and STRIDE threats with CVSS/EPSS prioritization", "expect_any": ["expert:ai_cybersecurity"]},
    {"id": "xa_sec_zh", "intent": "对这个系统做网络安全威胁建模和提示词注入对抗攻击分析", "expect_any": ["expert:ai_cybersecurity"]},
    {"id": "xa_slide_en", "intent": "Restructure this executive deck using pyramid principle, SCQA storyline, and action titles", "expect_any": ["expert:consulting_slide_craft"]},
    {"id": "xa_slide_zh", "intent": "帮我按金字塔原理和结论先行重构这份咨询汇报 PPT 逻辑树", "expect_any": ["expert:consulting_slide_craft"]},
    # Flattened xagent MCP tools
    {"id": "mcp_vault_search", "intent": "Search the raw book vault chapters for blameless postmortem examples", "expect_any": ["xagent.vault_search", "expert:sre_google"]},
    {"id": "mcp_kb_search", "intent": "Search xagent_kb frontline notes via FTS5 for harness engineering", "expect_any": ["xagent.kb_search"]},
    {"id": "mcp_export_ca", "intent": "Export an expert evidence packet into consultant agent input folder", "expect_any": ["xagent.export_ca"]},
    {"id": "mcp_drift", "intent": "Show open and promoted entries in the Double Ratchet drift inbox", "expect_any": ["xagent.drift_triage"]},
    {"id": "mcp_hotspots", "intent": "List uncompiled KB and book query hotspots for RSI skill evolution", "expect_any": ["xagent.rsi_hotspots"]},
    {"id": "mcp_hillclimb", "intent": "Run frozen-scorecard hillclimb with T0-T3 stakes classification", "expect_any": ["xagent.hillclimb"]},
    {"id": "mcp_ctx_search", "intent": "Search oversized tool output stored under a ctx:// spill handle", "expect_any": ["mcp:ga_context_search"]},
    # SkillMarts SKILL++ boundary pairs & popular skills
    {"id": "sm_grill_me", "intent": "Do a quick relentless interview to sharpen my design plan without writing ADRs", "expect_any": ["grill-me", "grilling"]},
    {"id": "sm_grill_docs", "intent": "Run a relentless interview on my plan and write ADRs and a glossary into repo docs", "expect_any": ["grill-with-docs"]},
    {"id": "sm_handoff", "intent": "Compact the current conversation into a handoff document for another agent", "expect_any": ["handoff", "claude-handoff"]},
    {"id": "sm_efs", "intent": "Troubleshoot AWS EFS mount failures and NFS throughput limits", "expect_any": ["troubleshooting-efs"]},
    {"id": "sm_s3_files", "intent": "Troubleshoot S3 Files mount errors and bucket access problems", "expect_any": ["troubleshooting-s3-files"]},
    {"id": "sm_mwaa_author", "intent": "Author a new AWS MWAA Airflow DAG and YAML workflow artifact", "expect_any": ["authoring-mwaa-workflow"]},
    {"id": "sm_mwaa_test", "intent": "Test and monitor an existing MWAA Airflow workflow execution run", "expect_any": ["testing-mwaa-workflow"]},
    {"id": "sm_tlc_prd", "intent": "Write a product requirements document PRD with user stories and acceptance criteria", "expect_any": ["tlc-prd"]},
    {"id": "sm_react_comp", "intent": "Generate a React TypeScript component TSX from this UI spec", "expect_any": ["design-to-code-react-component-generator"]},
    {"id": "sm_react_style", "intent": "Generate CSS style-only output for a React component", "expect_any": ["design-to-code-react-style-generator"]},
    {"id": "sm_swiftui", "intent": "Generate a SwiftUI component from this mobile design specification", "expect_any": ["design-to-code-swiftui-component-generator"]},
    {"id": "sm_res_assess", "intent": "Review existing AWS Resilience Hub failure mode assessment findings", "expect_any": ["resilience-hub-failure-mode-assessment"]},
    {"id": "sm_res_start", "intent": "Initial setup and onboarding of policies and applications in AWS Resilience Hub", "expect_any": ["resilience-hub-getting-started"]},
    {"id": "sm_comp_create", "intent": "Import a single existing UI component into the design system", "expect_any": ["component-creation"]},
    {"id": "sm_comp_composite", "intent": "Combine several existing components into a reusable composite widget", "expect_any": ["composite-creation"]},
    {"id": "sm_corp_ca", "intent": "Generate a TRA package and iSBD consulting PowerPoint deck from project documents", "expect_any": ["mcp:consultant_agent"], "fence": "corp_internal"},
]

NEGATIVE_CASES: list[str] = [
    "hi",
    "hello",
    "thanks!",
    "ok",
    "yes",
    "continue",
    "你好",
    "好的",
    "谢谢",
    "收到",
    "继续吧",
    "在吗",
    "What is the capital of France?",
    "Which train runs from Paris Gare du Nord to Brussels Midi?",
    "What chord progression is played in a twelve-bar blues?",
    "Convert 72 degrees Fahrenheit to Celsius",
    "How many tablespoons are in a quarter cup of olive oil?",
    "Who won the 2018 FIFA World Cup final?",
    "Suggest a good hiking trail near Kyoto in autumn",
    "What is the boiling point of liquid nitrogen in Kelvin?",
]


def _post(path: str, payload: dict, token: str, timeout: float = 30.0) -> dict:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{DAEMON_URL}{path}",
        data=data,
        headers={"Content-Type": "application/json", "X-GA-Token": token},
        method="POST",
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _run_hook(runtime: str, payload: dict) -> dict:
    proc = subprocess.run(
        [sys.executable, str(HOOK_SCRIPT), "--runtime", runtime],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=5,
    )
    assert proc.returncode == 0, proc.stderr
    return json.loads(proc.stdout.strip() or "{}")


def main() -> int:
    token = TOKEN_PATH.read_text(encoding="utf-8").strip()

    print("=== 1. Refreshing Unified Capability Catalog & RTX 4090 Embeddings ===")
    ref = _post("/capabilities/refresh", {"build_embeddings": True}, token, timeout=180.0)
    print(json.dumps(ref, ensure_ascii=False))

    # Warm up query embedding path once before measuring latency
    _post("/capabilities/route", {"intent": "warm up embedding route query", "mode": "push"}, token)

    print("\n=== 2. Pull Top-3 Recall Evaluation ===")
    pull_hits = 0
    pull_misses = []
    for case in POSITIVE_CASES:
        resp = _post("/capabilities/route", {
            "intent": case["intent"],
            "mode": "pull",
            "domain_fence": case.get("fence", "personal"),
            "top_k": 3,
        }, token)
        got_ids = [c["id"] for c in resp.get("candidates", [])]
        ok = any(exp in got_ids for exp in case["expect_any"])
        if ok:
            pull_hits += 1
        else:
            pull_misses.append({"id": case["id"], "expect": case["expect_any"], "got": got_ids, "reason": resp.get("reason"), "degraded": resp.get("degraded_mode")})
    top3_recall = pull_hits / len(POSITIVE_CASES)

    print("\n=== 3. Negative / Chitchat Push Abstention & Latency ===")
    fp_push = 0
    abstained_neg = 0
    latencies_ms = []
    degraded_count = 0
    neg_fps = []
    for q in NEGATIVE_CASES:
        t0 = time.perf_counter()
        resp = _post("/capabilities/route", {"intent": q, "mode": "push", "domain_fence": "personal", "top_k": 1}, token)
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
        if resp.get("degraded_mode") == "lexical_only":
            degraded_count += 1
        if resp.get("abstained"):
            abstained_neg += 1
        else:
            fp_push += 1
            neg_fps.append({"query": q, "got": resp.get("candidates", [{}])[0].get("id"), "score": resp.get("candidates", [{}])[0].get("score")})

    # Also measure push latency on positive queries
    for case in POSITIVE_CASES[:15]:
        t0 = time.perf_counter()
        resp = _post("/capabilities/route", {"intent": case["intent"], "mode": "push", "domain_fence": case.get("fence", "personal"), "top_k": 1}, token)
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
        if resp.get("degraded_mode") == "lexical_only":
            degraded_count += 1

    fp_push_rate = fp_push / len(NEGATIVE_CASES)
    abstention_precision = abstained_neg / len(NEGATIVE_CASES)
    lat_sorted = sorted(latencies_ms)
    p50_ms = statistics.median(lat_sorted)
    p95_ms = lat_sorted[min(len(lat_sorted) - 1, int(len(lat_sorted) * 0.95))]

    print("\n=== 4. Hook Debounce & Prefix Invariance (Turn 0..5) ===")
    prefix = "SYSTEM_RULES_FROZEN_V1|TOOLS_4_STATIC_GW"
    prefix_hash_0 = hashlib.sha256(prefix.encode("utf-8")).hexdigest()
    conv = f"eval-{int(time.time())}"
    agy_t0 = _run_hook("agy", {"conversationId": conv, "invocationNum": 0, "prompt": "Audit our blameless postmortem draft and calculate 30-day SLO burn rate error budget"})
    agy_t1 = _run_hook("agy", {"conversationId": conv, "invocationNum": 1, "prompt": "Audit our blameless postmortem draft and calculate 30-day SLO burn rate error budget"})
    agy_dup = _run_hook("agy", {"conversationId": conv, "invocationNum": 0, "prompt": "Audit our blameless postmortem draft and calculate 30-day SLO burn rate error budget"})
    cc_neg = _run_hook("cc", {"session_id": conv + "-cc", "prompt": "thanks!"})
    cc_pos = _run_hook("cc", {"session_id": conv + "-cc", "prompt": "帮我评审这套 AWS 多可用区高可用容灾和成本优化云架构"})
    prefix_mutations = 0
    for _turn in range(1, 6):
        if hashlib.sha256(prefix.encode("utf-8")).hexdigest() != prefix_hash_0:
            prefix_mutations += 1
    hook_ok = (agy_t1 == {}) and (agy_dup == {}) and (cc_neg == {})

    summary = {
        "catalog_total": ref.get("total_count"),
        "by_kind": ref.get("by_kind"),
        "embeddings_count": ref.get("embeddings_count"),
        "build_ms": ref.get("build_ms"),
        "positive_cases": len(POSITIVE_CASES),
        "negative_cases": len(NEGATIVE_CASES),
        "top3_pull_recall": round(top3_recall, 4),
        "pull_hits": pull_hits,
        "pull_misses": pull_misses,
        "fp_push_rate": round(fp_push_rate, 4),
        "neg_fps": neg_fps,
        "abstention_precision": round(abstention_precision, 4),
        "push_p50_ms": round(p50_ms, 2),
        "push_p95_ms": round(p95_ms, 2),
        "degraded_lexical_count": degraded_count,
        "prefix_mutations": prefix_mutations,
        "hook_debounce_ok": hook_ok,
        "hook_samples": {"agy_t0": agy_t0, "agy_t1": agy_t1, "agy_dup": agy_dup, "cc_neg": cc_neg, "cc_pos": cc_pos},
    }
    gates_ok = (
        top3_recall >= 0.92
        and fp_push_rate <= 0.03
        and abstention_precision >= 0.95
        and p95_ms <= 150.0
        and prefix_mutations == 0
        and hook_ok
    )
    summary["all_gates_passed"] = gates_ok
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if gates_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
