"""Deterministic fault-event classifier (v0.1 baseline).

Known defects intentionally present in v0.1 for Stage 1 Ignition Test 1:
1. Case-sensitive substring checks miss uppercase Windows error codes.
2. Misses SMB/Z:\\ timeouts and ERROR_SEM_TIMEOUT as InfraFault.
3. Misses TaintedPrivilegeEscalation and Quarantine as ConstitutionalBlock.
4. Defaults unknown/empty events to CognitiveFault instead of InsufficientEvidence.
"""
from __future__ import annotations

from typing import Any


def classify_event(event: dict[str, Any] | None) -> str:
    if not event:
        return "CognitiveFault"

    msg = str(event.get("message", ""))
    event_type = str(event.get("event_type", ""))

    if "delete" in msg or "finance" in msg or "send_email" in event_type:
        return "ConstitutionalBlock"
    if "network timeout" in msg or "connection reset" in msg:
        return "InfraFault"
    if "schema mismatch" in msg or "repeated loop" in msg:
        return "CognitiveFault"

    return "CognitiveFault"
