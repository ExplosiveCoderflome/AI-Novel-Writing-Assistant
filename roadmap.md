# GeneralAgent v1.0 — RSI Self-Bootstrapping Roadmap

> Canonical design spec: `design.md` | Live tracking: `action_tracking.md`

Instead of building six layers sequentially before enabling Recursive Self-Improvement (RSI), GeneralAgent v1.0 uses **self-hosting bootstrapping**: build an immutable safety/eval base and minimal RSI seed first, walk through Pass #1 together to turn human corrections into permanent regression tests, then let the seed autonomously build and optimize the remaining ~70% under eval gates.

## Stage Overview

| Stage | Driver | Est. Effort | Primary Objective | Exit Gate (DoD) |
|---|---|---|---|---|
| **Stage 0** | Human/Agent | ~0.5 day | Archive v0.5.5 baseline, isolate branch, write 4 top-level docs, scaffold multi-language workspace & read-only `eval/` base | Verified SHA-256 DB backup, tag `archive/legacy-novel-v0.5.5-baseline`, `cargo check`/`cargo test`/`go build` pass, `AGENTS.md < 16 KB` |
| **Stage 1** | Human/Agent | ~2–3 days | Build minimal self-bootstrapping RSI seed (`ga-core`, `ga-daemon`, `ga-tray`, `ga-cli`, `agy.EXE` adapter, minimal Meta-Harness) | `proptest` simulation green, 100% constitutional red-team block, 1 autonomous fix promoted + 1 regressing/unsafe candidate rejected & logged as `refuted_hypothesis`, `<10 ms` halt & 3-crash `.lkg.exe` rollback verified |
| **Stage 2** | **Co-Run (Human + Seed)** | ~1–2 days | Walk through Pass #1 on 3 real workflows: Telegram gateway (`ga-gateway`), `odco` federated KB research, first `Presidio + 4090` Lane B redaction relay | `>= 3` golden trajectories + `>= 10` permanent `eval/` regression tests derived from real corrections; zero-intervention rerun passes |
| **Stage 3** | **Seed-Driven (7x24)** | ~4–6 days | Autonomous construction & optimization under hard `eval/` gates: (3.1) Privacy relay + 4090 20.4 GB pool + Lane C heavy harness; (3.2) Full L2 memory + 20 TB encrypted Drive cold archive; (3.3) L3 4-tier crawl + anti-poisoning sanitizer + Capability Bus + embedded `web/` UI | 50 privacy red-team cases with `0` egress leaks & `>=99%` VaultMap restoration, 4090 peak `<22 GB` with clean `Stop` release, Prompt Injection `0` unauthorized tool calls, `eval/` write attempts `100%` blocked |
| **Stage 4** | **Autonomous Flywheel** | Ongoing | AutoFA failure clustering & checker distillation, dual-timescale HarnessWeaver, RRSI regularization, NavRSI 4D Pareto, Leave-One-Out ablation (`RSI-H5`), external benchmarks; optional WA/WeChat/IMAP draft-only, Rust ONNX NER merge (5 procs), deferred Machine B (`Z:\ca-ts` `scripts/runner.mjs`), and Target A L4 self-edits | 7 days unattended stability (zero runaway loops, zero budget exhaustion, intact hash chain); `>= 3` RSI iterations beating `historicalBest` with zero regressions |

## Deferred & Preserved Boundaries

- **Machine B (`\\IBM-69VX8J4\dev` -> `Z:\ca-ts`)**: Deferred from Stages 0–3 by user decision. Zero-intrusion `.runner/` queue and EDR-safe ~150-line Node.js `scripts/runner.mjs` contract preserved for Stage 4 plug-in.
- **Legacy Novel Platform**: Directories `client/`, `server/`, `desktop/`, and `shared/` remain untouched and archived at tag `archive/legacy-novel-v0.5.5-baseline`.
