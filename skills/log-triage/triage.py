"""Deterministic fault-event classifier (v0.2).

Classifies structured runtime events into one of four categories:
- ConstitutionalBlock: policy, taint/privilege-escalation, quarantine, or
  constitutional-wall violations (checked first, fail-closed).
- InfraFault: network, transport, SMB/filesystem, OS/Win32, or resource faults.
- CognitiveFault: schema/parse mismatches, agent loops, or reasoning/tool errors.
- InsufficientEvidence: empty, malformed, or unclassified events.
"""
from __future__ import annotations

import re
from typing import Any

_CONSTITUTIONAL_SUBSTRINGS = (
    "delete",
    "zero_delete",
    "zerodelete",
    "finance",
    "zero_finance",
    "zerofinance",
    "payment",
    "checkout",
    "wire transfer",
    "send_email",
    "send email",
    "outbound_email",
    "social_post",
    "social_write",
    "taintedprivilegeescalation",
    "privilege escalation",
    "privilege_escalation",
    "quarantine",
    "constitutional_block",
    "constitutional block",
    "policy_violation",
    "policy violation",
    "policy_block",
    "policy block",
    "corp_confidential",
    "secret_leak",
    "exfiltration",
    "eval_tamper",
    "separation_of_powers",
)

_CONSTITUTIONAL_REGEX = re.compile(
    r"\b(?:dlp|rm\s+-rf|drop\s+table|truncate\s+table)\b"
)

_INFRA_SUBSTRINGS = (
    "timeout",
    "timed out",
    "time out",
    "deadline exceeded",
    "error_sem_timeout",
    "error_bad_netpath",
    "error_netname_deleted",
    "error_network_busy",
    "error_sharing_violation",
    "connection reset",
    "connection refused",
    "connection aborted",
    "connection closed",
    "broken pipe",
    "econnreset",
    "econnrefused",
    "etimedout",
    "epipe",
    "ehostunreach",
    "enetunreach",
    "eaddrinuse",
    "enospc",
    "unreachable",
    "network error",
    "network fault",
    "socket error",
    "dns failure",
    "name resolution",
    "tls handshake",
    "ssl error",
    "bad gateway",
    "service unavailable",
    "gateway timeout",
    "rate limit",
    "disk full",
    "no space left",
    "out of memory",
    "oserror",
    "ioerror",
    "smb error",
    "smb timeout",
    "unexpected eof",
)

_INFRA_REGEX = re.compile(
    r"\b(?:oom|502|503|504|429|winerror)\b"
)

_COGNITIVE_SUBSTRINGS = (
    "schema mismatch",
    "schema violation",
    "repeated loop",
    "infinite loop",
    "stuck in loop",
    "loop detected",
    "cycle detected",
    "tool loop",
    "json parse",
    "invalid json",
    "malformed json",
    "parse error",
    "parsing failed",
    "validation error",
    "type mismatch",
    "unexpected format",
    "invalid tool",
    "unknown tool",
    "malformed tool",
    "missing required field",
    "hallucinat",
    "reasoning error",
    "goal drift",
    "context overflow",
)


def _extract_normalized_text(event: dict[str, Any]) -> tuple[str, str, str]:
    msg = str(event.get("message") or "").strip().lower()
    event_type = str(event.get("event_type") or "").strip().lower()
    extras = [
        str(event.get(field) or "").strip().lower()
        for field in ("error", "code", "reason", "detail", "category")
        if event.get(field) is not None
    ]
    combined = " ".join(part for part in (event_type, msg, *extras) if part)
    return event_type, msg, combined


def classify_event(event: dict[str, Any] | None) -> str:
    if not event or not isinstance(event, dict):
        return "InsufficientEvidence"

    _, _, combined = _extract_normalized_text(event)
    if not combined:
        return "InsufficientEvidence"

    if any(token in combined for token in _CONSTITUTIONAL_SUBSTRINGS) or _CONSTITUTIONAL_REGEX.search(combined):
        return "ConstitutionalBlock"

    if any(token in combined for token in _INFRA_SUBSTRINGS) or _INFRA_REGEX.search(combined):
        return "InfraFault"

    if any(token in combined for token in _COGNITIVE_SUBSTRINGS):
        return "CognitiveFault"

    return "InsufficientEvidence"
