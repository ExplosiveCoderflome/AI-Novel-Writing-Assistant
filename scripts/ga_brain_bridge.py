#!/usr/bin/env python3
"""Loose-coupled bridge between GeneralAgent and C:\\Users\\lilin\\my-agent-brain.

Strictly interacts through public `brain.py` CLI and `brain_pkg` APIs (under
`BrainLock`) without modifying `my-agent-brain` source code.

Subcommands:
  status       Emit live observability status + pending decision cards JSON.
  sync         Run `brain.py sync` (or dry-run) and return merged status JSON.
  dream        Run `brain.py dream` (or dry-run) and return merged status JSON.
  review       Apply approve/reject/defer decision to a pending proposal ID or short_id.
  export-card  Validate (English + Leak Guard) and append a ledger card for win-gaming.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from typing import Any
import uuid

DEFAULT_BRAIN_ROOT = Path(r"C:\Users\lilin\my-agent-brain")
ADVISORY_ONLY_KINDS = frozenset({"narrow_violation"})
VALID_REJECT_TAGS = frozenset({"too_broad", "wrong_scope", "duplicate", "low_value", "obsolete", "unsafe"})


def short_id(proposal_id: str) -> str:
    return hashlib.sha256((proposal_id or "").encode("utf-8")).hexdigest()[:12]


def _ensure_brain_on_path(brain_root: Path) -> None:
    root_s = str(brain_root.resolve())
    if root_s not in sys.path:
        sys.path.insert(0, root_s)


def _format_proposal(card: dict[str, Any]) -> dict[str, Any]:
    pid = str(card.get("proposal_id") or "")
    kind = str(card.get("kind") or "rule")
    is_advisory = kind in ADVISORY_ONLY_KINDS
    reason = str(card.get("reason") or card.get("evidence") or "").strip()[:320]
    reason_lc = reason.lower()
    conflicting_gene_id = str(card.get("conflicting_gene_id") or "").strip()
    existing_text = str(card.get("existing_text") or "").strip()[:260] if conflicting_gene_id else ""
    sig = str(card.get("signal_strength") or "").strip()
    machine = str(card.get("machine") or "").strip()
    agent = str(card.get("agent") or "").strip()
    rationale = str(card.get("proposal_rationale") or "").strip()[:360]

    is_limit_pause = (not conflicting_gene_id) and ("exceeds limit" in reason_lc or "limit" in reason_lc)
    if is_advisory:
        kind_zh = "范围提示（仅确认知晓）"
    elif kind == "conflict" and is_limit_pause:
        kind_zh = "容量受限暂停（非规则打架）"
    elif kind == "conflict" and conflicting_gene_id:
        kind_zh = "与现有规则冲突"
    elif kind == "conflict":
        kind_zh = "待确认变更"
    else:
        kind_zh = "新规则提案"

    sig_zh_map = {
        "explicit_user_mandate": "你明确提过的要求",
        "hard_error_fix_verified": "已实测修复硬错",
    }
    sig_zh = sig_zh_map.get(sig, sig or "自动提炼")
    origin = "/".join(x for x in (machine, agent) if x)
    source_zh = f"{origin} · {sig_zh}" if origin else sig_zh

    if "active skills count" in reason_lc or "3072 byte" in reason_lc:
        why_paused_zh = f"技能数量/索引已达上限（非内容矛盾），批准前需考虑是否值得占名额或先精简旧技能（{reason[:140]}）"
    else:
        why_paused_zh = reason

    if is_advisory:
        recommendation_zh = "建议确认知晓（仅提醒，不改核心规则）"
    elif conflicting_gene_id:
        recommendation_zh = f"建议对比新旧规则再拍板（批准将影响现有规则 {conflicting_gene_id}）"
    elif sig == "explicit_user_mandate":
        recommendation_zh = "建议批准（来自你的明确要求；批准后将写入规则库并同步三机）"
    elif sig == "hard_error_fix_verified" and "exceeds limit" in reason_lc:
        recommendation_zh = "建议按近期需要批准或推迟7天（已实测修好硬错，但当前技能库已满额）"
    elif sig == "hard_error_fix_verified":
        recommendation_zh = "建议批准（已实测修复真实报错，低风险）"
    else:
        recommendation_zh = "建议按实用性拍板（批准将写入规则库，拒绝则记入负面反馈）"

    return {
        "proposal_id": pid,
        "short_id": short_id(pid),
        "kind": kind,
        "kind_zh": kind_zh,
        "title": str(card.get("title") or card.get("gene_id") or pid),
        "scope": str(card.get("scope") or "global"),
        "card_id": str(card.get("card_id") or ""),
        "incoming_text": str(card.get("incoming_text") or "")[:1200],
        "incoming_iff": str(card.get("incoming_iff") or ""),
        "reason": reason,
        "why_paused_zh": why_paused_zh,
        "proposal_rationale": rationale,
        "signal_strength": sig,
        "machine": machine,
        "agent": agent,
        "source_zh": source_zh,
        "conflicting_gene_id": conflicting_gene_id,
        "existing_text": existing_text,
        "recommendation_zh": recommendation_zh,
        "is_stale": bool(card.get("is_stale")),
        "is_advisory": is_advisory,
        "approve_action": "1" if is_advisory else "A",
    }


def _collect_status(brain_root: Path, home_dir: Path) -> dict[str, Any]:
    if not (brain_root / "brain.py").is_file():
        return {"ok": False, "available": False, "error": f"brain.py not found under {brain_root}"}
    _ensure_brain_on_path(brain_root)
    from brain_pkg.dashboard import compute_observability_status
    from brain_pkg.memory_store import load_pending_decision_cards

    st = compute_observability_status(brain_root, home_dir, check_syncthing=False)
    cards = load_pending_decision_cards(brain_root, include_deferred=False)
    proposals = [_format_proposal(c) for c in cards]
    return {
        "ok": True,
        "available": True,
        "state": st.get("state", "unknown"),
        "reason": st.get("reason", ""),
        "machine_id": st.get("machine_id", "win-gaming"),
        "role": st.get("role", "primary"),
        "manifest_version": st.get("manifest_version", 0),
        "core_hash": st.get("core_hash", ""),
        "global_rule_bytes": st.get("global_rule_bytes", 0),
        "genes_count": st.get("genes_count", 0),
        "staging_count": st.get("staging_count", 0),
        "pending_proposals": len(proposals),
        "stale_proposals": st.get("stale_proposals", 0),
        "conflicts_files": st.get("conflicts_files", 0),
        "machines": st.get("machines", []),
        "peer_alerts": st.get("peer_alerts", []),
        "last_local_age": st.get("last_local_age", ""),
        "updated_utc": st.get("updated_utc", datetime.now(timezone.utc).isoformat()),
        "proposals": proposals,
    }


def _tail_text(txt: str, limit: int = 400) -> str:
    clean = (txt or "").strip()
    if len(clean) <= limit:
        return clean
    return clean[-limit:]


def _cmd_status(args: argparse.Namespace) -> int:
    print(json.dumps(_collect_status(args.brain_root, args.home), ensure_ascii=False))
    return 0


def _cmd_sync(args: argparse.Namespace) -> int:
    root = args.brain_root.resolve()
    if not (root / "brain.py").is_file():
        print(json.dumps({"ok": False, "available": False, "error": f"brain.py not found under {root}"}))
        return 1
    if args.dry_run:
        out = _collect_status(root, args.home)
        out["dry_run"] = True
        out["exit_code"] = 0
        out["sync_tail"] = "dry_run: skipped brain.py sync"
        print(json.dumps(out, ensure_ascii=False))
        return 0

    cmd = [sys.executable, "-X", "utf8", str(root / "brain.py"), "sync", "--root", str(root)]
    if args.no_distill:
        cmd.append("--no-distill")
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(root),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=max(30, int(args.timeout)),
        )
        rc = proc.returncode
        tail = _tail_text(proc.stdout or proc.stderr)
    except subprocess.TimeoutExpired:
        rc = -1
        tail = f"timeout after {args.timeout}s"
    except Exception as exc:
        rc = -2
        tail = f"{type(exc).__name__}: {exc}"

    out = _collect_status(root, args.home)
    out["ok"] = rc == 0 and bool(out.get("ok"))
    out["exit_code"] = rc
    out["sync_tail"] = tail
    print(json.dumps(out, ensure_ascii=False))
    return 0 if rc == 0 else 1


def _cmd_dream(args: argparse.Namespace) -> int:
    root = args.brain_root.resolve()
    if not (root / "brain.py").is_file():
        print(json.dumps({"ok": False, "available": False, "error": f"brain.py not found under {root}"}))
        return 1
    cmd = [sys.executable, "-X", "utf8", str(root / "brain.py"), "dream", "--root", str(root)]
    if args.dry_run:
        cmd.append("--dry-run")
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(root),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=max(30, int(args.timeout)),
        )
        rc = proc.returncode
        tail = _tail_text(proc.stdout or proc.stderr)
    except subprocess.TimeoutExpired:
        rc = -1
        tail = f"timeout after {args.timeout}s"
    except Exception as exc:
        rc = -2
        tail = f"{type(exc).__name__}: {exc}"

    out = _collect_status(root, args.home)
    out["ok"] = rc == 0 and bool(out.get("ok"))
    out["dry_run"] = bool(args.dry_run)
    out["exit_code"] = rc
    out["dream_tail"] = tail
    print(json.dumps(out, ensure_ascii=False))
    return 0 if rc == 0 else 1


def _cmd_review(args: argparse.Namespace) -> int:
    root = args.brain_root.resolve()
    if not (root / "brain.py").is_file():
        print(json.dumps({"ok": False, "error": f"brain.py not found under {root}"}))
        return 1
    _ensure_brain_on_path(root)
    from brain_pkg.lock import BrainLock
    from brain_pkg.memory_store import load_pending_decision_cards
    from brain_pkg.review_ui import apply_review_decision
    from brain_pkg.vault import load_local_config

    decision = (args.decision or "").strip().lower()
    if decision not in ("approve", "reject", "defer"):
        print(json.dumps({"ok": False, "error": f"invalid decision: {decision}"}))
        return 2

    target_id = (args.proposal_id or "").strip()
    if not target_id:
        print(json.dumps({"ok": False, "error": "proposal_id is required"}))
        return 2

    cfg = load_local_config(args.home)
    machine_id = str(cfg.get("machine_id") or "win-gaming")
    note = (args.note or "").strip().lower()
    reject_tag = note if note in VALID_REJECT_TAGS else "too_broad"

    try:
        with BrainLock(args.home, "review", blocking=True, timeout_sec=15.0) as lock:
            if not lock.acquired:
                print(json.dumps({"ok": False, "error": "brain lock busy; retry shortly"}))
                return 1
            cards = load_pending_decision_cards(root, include_deferred=True)
            match = next(
                (
                    c for c in cards
                    if str(c.get("proposal_id") or "") == target_id
                    or short_id(str(c.get("proposal_id") or "")) == target_id
                ),
                None,
            )
            if match is None:
                print(json.dumps({"ok": False, "error": f"proposal not found: {target_id}"}))
                return 1
            pid = str(match.get("proposal_id") or "")
            kind = str(match.get("kind") or "rule")
            if decision == "approve":
                action = "1" if kind in ADVISORY_ONLY_KINDS else "A"
            elif decision == "reject":
                action = "R"
            else:
                action = "D"

            res = apply_review_decision(
                root,
                args.home,
                pid,
                action,
                reject_tag=reject_tag,
                machine_id=machine_id,
                target_os="windows",
            )
            print(json.dumps({
                "ok": True,
                "proposal_id": pid,
                "short_id": short_id(pid),
                "kind": kind,
                "decision": decision,
                "action": action,
                "result": res,
            }, ensure_ascii=False))
            return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False))
        return 1


def _slug(raw: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (raw or "").lower()).strip("-")
    return s[:40].strip("-") or "ga-lesson"


def _cmd_export_card(args: argparse.Namespace) -> int:
    root = args.brain_root.resolve()
    if not (root / "brain.py").is_file():
        print(json.dumps({"ok": False, "error": f"brain.py not found under {root}"}))
        return 1
    _ensure_brain_on_path(root)
    from brain_pkg.leak_guard import scan_non_english_text, scan_text
    from brain_pkg.vault import load_local_config

    title = (args.title or "").strip()
    rule = (args.rule or "").strip()
    scope = (args.scope or "global").strip() or "global"
    evidence = (args.evidence or "GeneralAgent owner correction").strip()
    if not title or not rule:
        print(json.dumps({"ok": False, "error": "title and rule are required"}))
        return 2

    blob = f"{title}\n{rule}\n{evidence}"
    leaks = scan_text(blob, "export-card")
    if leaks:
        print(json.dumps({
            "ok": False,
            "error": "blocked by Leak Guard",
            "findings": [str(f) for f in leaks[:5]],
        }, ensure_ascii=False))
        return 1
    non_en = scan_non_english_text(blob, "export-card")
    if non_en:
        print(json.dumps({
            "ok": False,
            "error": "blocked by English-only guard",
            "findings": [str(f) for f in non_en[:5]],
        }, ensure_ascii=False))
        return 1

    cfg = load_local_config(args.home)
    machine_id = str(cfg.get("machine_id") or "win-gaming")
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    suffix = uuid.uuid4().hex[:6]
    card_id = f"{today}-{machine_id}-ga-{suffix}"
    filename = f"{today}-ga-{suffix}-{_slug(title)}.md"
    out_path = root / "ledger" / machine_id / filename
    content = (
        f"---\n"
        f"id: {card_id}\n"
        f"machine: {machine_id}\n"
        f"agent: ga\n"
        f"scope: {scope}\n"
        f"created_utc: {datetime.now(timezone.utc).isoformat()}\n"
        f"evidence: {evidence}\n"
        f"status: pending\n"
        f"---\n\n"
        f"**{title}**: {rule}\n"
    )
    if args.dry_run:
        print(json.dumps({
            "ok": True,
            "dry_run": True,
            "card_id": card_id,
            "path": str(out_path),
        }, ensure_ascii=False))
        return 0

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("x", encoding="utf-8", newline="\n") as f:
        f.write(content)
    print(json.dumps({
        "ok": True,
        "dry_run": False,
        "card_id": card_id,
        "path": str(out_path),
    }, ensure_ascii=False))
    return 0


def main() -> int:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--brain-root", type=Path, default=DEFAULT_BRAIN_ROOT)
    common.add_argument("--home", type=Path, default=Path.home())

    parser = argparse.ArgumentParser(description="Bridge between GeneralAgent and my-agent-brain.", parents=[common])
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("status", parents=[common])

    p_sync = sub.add_parser("sync", parents=[common])
    p_sync.add_argument("--dry-run", action="store_true")
    p_sync.add_argument("--no-distill", action="store_true")
    p_sync.add_argument("--timeout", type=int, default=420)

    p_dream = sub.add_parser("dream", parents=[common])
    p_dream.add_argument("--dry-run", action="store_true")
    p_dream.add_argument("--timeout", type=int, default=180)

    p_rev = sub.add_parser("review", parents=[common])
    p_rev.add_argument("--proposal-id", required=True)
    p_rev.add_argument("--decision", required=True, choices=["approve", "reject", "defer"])
    p_rev.add_argument("--note", default="")

    p_exp = sub.add_parser("export-card", parents=[common])
    p_exp.add_argument("--title", required=True)
    p_exp.add_argument("--rule", required=True)
    p_exp.add_argument("--scope", default="global")
    p_exp.add_argument("--evidence", default="GeneralAgent owner correction")
    p_exp.add_argument("--dry-run", action="store_true")

    args = parser.parse_args()
    dispatch = {
        "status": _cmd_status,
        "sync": _cmd_sync,
        "dream": _cmd_dream,
        "review": _cmd_review,
        "export-card": _cmd_export_card,
    }
    return dispatch[args.command](args)


if __name__ == "__main__":
    raise SystemExit(main())
