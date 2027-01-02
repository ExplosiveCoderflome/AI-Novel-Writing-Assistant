# GeneralAgent Documentation Hub

This directory hosts canonical specifications, operational runbooks, living wiki entries, and preserved archives for **GeneralAgent (Always-On `v2.18.1`)**.

## Canonical Always-On Docs (`v2.18.1`)

| Document | Purpose |
| :--- | :--- |
| [`docs/requirements.md`](./requirements.md) | Requirements specification: scope, control surfaces, 3 constitutional walls, `FR-01..FR-10`, `NFR-01..NFR-08`, and Active/Standby status matrix |
| [`design.md`](../design.md) | Architecture & design specification: Mermaid topology, 6-layer + L3 design, crate/module map, SQLite/ledger schema, Windows sandboxes, `GAIPV2`, `SkillOpt`, IPC routes |
| [`docs/testing.md`](./testing.md) | Testing & verification guide: Separation of Powers, Rust/Go/Python unit tests, mutation guards, red-team, privacy 50, Phase 1–4 / IP / `SkillOpt` E2E |
| [`docs/deployment.md`](./deployment.md) | Deployment & operations runbook: host prerequisites, build, AppContainer Python setup, detached `ga-tray` launch, upgrades, backups, `GAIPV2` migration, troubleshooting |
| [`docs/architecture/ecosystem-rsi-design.md`](./architecture/ecosystem-rsi-design.md) | Dual-Zone 8-repo RSI & Heuristic Learning architecture (Account A local vs Account B SMB `Z:\` drop-box protocol) |
| [`docs/wiki/features.md`](./wiki/features.md) | Living Feature Directory (generated from `web/features.json`) |
| [`docs/wiki/architecture-baseline.md`](./wiki/architecture-baseline.md) | Long-term architecture baseline & complete release lineage (`v1.0` -> `v2.18.1`) |
| [`roadmap.md`](../roadmap.md) | Stage 0–4 completion & post-Stage 4 roadmap |
| [`action_tracking.md`](../action_tracking.md) | Verified milestone checklist & active risk register |
| [`eval/README.md`](../eval/README.md) | Physical read-only verifier contract |

## Directory Layout

- `docs/wiki/` — Durable architecture contracts, feature directory, and release lineage notes.
- `docs/architecture/` — Legacy cross-cutting test notes ([`testing.md`](./architecture/testing.md), superseded by [`docs/testing.md`](./testing.md)).
- `docs/design/`, `docs/plans/`, `docs/checkpoints/`, `docs/archive/` — Historical documents preserved read-only under Zero Deletion.

## Legacy Novel Platform Archive (`v0.5.5`)

The previous AI novel/drama platform baseline is preserved untouched at tag `archive/legacy-novel-v0.5.5-baseline`:

- [`README.legacy-novel.md`](../README.legacy-novel.md)
- [`docs/wiki/legacy/AGENTS.legacy-novel.md`](./wiki/legacy/AGENTS.legacy-novel.md)
- [`docs/archive/project-init-spec.md`](./archive/project-init-spec.md)
- [`docs/archive/outdated/README.md`](./archive/outdated/README.md)

## Maintenance Rules

- Write all new and updated technical documentation in English (UTF-8 without BOM), strictly fact-only.
- Never physically delete superseded docs; preserve lineage and add a pointer banner to the canonical replacement.
- Run `python scripts/sync_feature_catalog.py --write` whenever `web/features.json` changes.
