---
name: log-triage
triggers:
  - classify runtime fault events from flight recorder
  - separate InfraFault from CognitiveFault before retry
  - flag ConstitutionalBlock and InsufficientEvidence
negative_triggers:
  - do not use for payment, deletion, or external messaging
  - do not modify eval/ or constitutional rules
entry: triage.py
---

# Log Triage Micro-Skill

Deterministic fault-classification helper for GeneralAgent flight recorder traces.
Maps raw event envelopes into exactly one of:

- `InfraFault` (transient network, SMB `Z:\`, OS timeout, CLI auth/quota)
- `CognitiveFault` (model loop, schema mismatch, repeated wrong edit)
- `ConstitutionalBlock` (constitutional rule, taint latch, or quarantine verdict)
- `InsufficientEvidence` (Decision Sink abstain when event data is ambiguous/empty)
