# GeneralAgent — Roadmap & Evolution History

> Canonical docs: [`docs/requirements.md`](./docs/requirements.md) · [`design.md`](./design.md) · [`docs/testing.md`](./docs/testing.md) · [`docs/deployment.md`](./docs/deployment.md) · [`action_tracking.md`](./action_tracking.md)

## Bootstrap Stages (Complete)

| Stage | Status | Primary Objective | Verified Outcome |
| :--- | :--- | :--- | :--- |
| **Stage 0** | **Complete** (`67959fbf`) | Archive `v0.5.5` baseline, isolate branch, scaffold workspace & read-only `eval/` base | SHA-256 DB backup, tag `archive/legacy-novel-v0.5.5-baseline`, build & `eval/check_stage0.py` green |
| **Stage 1** | **Complete** | Minimal self-bootstrapping RSI seed (`ga-core`, `ga-daemon`, `ga-tray`, `ga-cli`, `eval/dev` + `blind_holdout`) | Live `agy.EXE` ignition (`dev 0.25 -> 1.00`, `blind 0.125 -> 0.875`), `<10 ms` `/halt`, 3-crash `.lkg.exe` rollback |
| **Stage 2** | **Complete** | Co-Run Pass #1 (privacy belt first: Presidio + AC + `VaultMap` + Egress DLP, Go Telegram gateway, `odco` bridge) | 3 golden trajectories, 12 regression gates, `6/6` local restore |
| **Stage 3** | **Complete** | Seed-driven autonomous build (50-case privacy red-team, RTX 4090 governor, L2 memory, `Mousa`, cold backup, `ContextModeSandbox`, `web/`) | `0` leaks on 50 cases, `>=99%` restore, `gpu-yield` verified, Stage 3 DoD green |
| **Stage 4** | **Complete** | Autonomous RSI flywheel (`AutoFaClusterer`, `BrierBrake`, `RrsiRegularizer`, `NavRsiPareto`, `AblationPruner`) & opt-in channels | 5-round SQLite WAL + `FlightRecorder` flywheel proof, Stage 4 DoD green |

## Post-Stage 4 Evolution (`v1.2` -> `v2.18.1`)

| Release Range | Status | Milestones Delivered |
| :--- | :--- | :--- |
| **`v1.2–v1.6`** | **Complete** | `X-GA-Token` auth, `ContextManager`/`ContextFrame`, Knowledge-RSI curator, Aegis 2.0 host shield & L7 secretless proxy (`:18793`), living feature/job catalogs, `my-agent-brain` bridge |
| **`v1.7–v1.10`** | **Complete** | Multi-step mission runner (`hermes`/`agy`/`local-4090`), `Z:\` local read-cache, `MissionRunner.tla`, recipes, mutation CI (`check_v18_guard_mutation.py`), UX & Gmail plans |
| **`v2.0–v2.5`** | **Complete** | Reflex Compiler (5-gate + silent-drift heal), `xagent` fusion, Morning Briefing, Web Control Room v2.3, project delivery loop, `CyberSecurityAgent` bridge, `CREATE_NO_WINDOW` autostart |
| **`v2.6–v2.9`** | **Complete** | Bombadil destructive fuzzer, DIFFSCOPE symlink/encoded/archive DLP, online refusal auto-fallback to RTX 4090 with total-VRAM swap governor, `<think>` guard |
| **`v2.10–v2.11`** | **Complete** | Decision Boundary & Heuristic RSI, cross-domain multi-workspace missions (`reference_workspaces`) with read-only Critic review |
| **`v2.12–v2.15`** | **Complete** | `RFC-2027-CAP-001` Phases 1–4: `capability.v1` hybrid router, static 4-tool MCP gateway, Low-IL sandbox + NOCA HMAC, `SkillSieve` + `SkillHone` lifecycle loop |
| **`v2.16–v2.18.1`** | **Complete** | 4-pillar security & `GAIPV2` IP sovereignty, Tier 2 Zero-Cap AppContainer + embeddable Python 3.12.8, generic offline `SkillOpt` (`+31.30` held-out val on `ca-ts`), `SkillHone` cross-run loop + `AblationPruner` LOO pruning, `v18` mutation guard `4/4`, `SkillMarts` 39-skill triage (`318` active caps) |

## Future / Optional Track

- Rust `ort` in-process ONNX NER merge (`ga-core/src/privacy/ner_slot.rs`) to reduce resident footprint from 6 to 5 processes.
- Enable standby opt-in channels as needed: IMAP (`GA_IMAP_*`), RSS (`GA_FEED_URLS`), WeChat MP (`bg-feeds login wechat-mp`), optional Trivy binary.
- Optional plug-in of remote Machine B (`Z:\ca-ts`) VPN node via existing `.runner/` contract.
