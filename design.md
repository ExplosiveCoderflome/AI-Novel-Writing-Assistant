# GeneralAgent v1.1 — Architecture & Design Index

> Status: **v1.1 Architecture Freeze + 6-Round `xagent` Deep-Audit Hardening (28 Upgrades: 1A–6D, 2026-12-26)** | Branch: `feat/always-on-agent-v1`

## 1. Mission & Axioms

Refactor GeneralAgent into a local Windows PC **Always-On RSI Assistant** optimized for **Machine A** (`i9-14900KF`, `64 GB RAM`, `RTX 4090 24 GB`).

- **Empirical Truth**: Deterministic and visual verification over LLM self-reports.
- **Actionable Knowledge**: Knowledge and tool assets drive real local actions under strict isolation.
- **Relentless Completion**: Autonomous obstacle clearing and rework inside budget and constitutional walls.

## 2. Three Fail-Closed Constitutional Walls

Enforced in `crates/ga-core/src/constitution/` outside all LLMs (timeout/fault defaults to **block**):

1. **Zero Deletion**: Append-only lineage (`archived` / `superseded`); never delete history or failed trajectories.
2. **Zero Payment / Finance**: Block all payments, transfers, trades, billing, and wallet operations.
3. **Read-Only Social & Email Draft-Only**: Observe social feeds and draft emails only (do not compile `send()`); push proactively only to the owner.

## 3. Six-Layer Core + External Backing Store (with 28 `xagent` Upgrades)

| Layer | Responsibility | Key Mechanism (v1.1) |
|---|---|---|
| **L1 Ingress & Protocol** | Sync SSH/`tmux` control + async RFC 822 envelopes | `ga-tray` (`~3-5 MB`), `ga-cli`, embedded `web/`, `ga-gateway` (Go); Command vs `untrusted_data` Observation split; SHA-256 hash-chained flight recorder; 20 TB Drive `zstd + AES-256-GCM` cold archive (`corp_confidential` local only); `<10 ms` zero-LLM `/halt` |
| **L2 Memory & Knowledge** | Embedded Hot Memory <-> Federated KB Agent | Process-local `Issue Spaces` / `Work Ledger` / `Self Plane` bridged to independent `Z:\OntologyAgent` (`odco` read-only `WAL=0`, single-writer `MaintenanceAgent`, 4090 exact flat scan `<500k` slices, bitemporal lineage, `BenchCard`); **4A** `Mousa` cross-tool scrubbed Markdown session mirror (`agy/claude/codex/GeneralAgent`) + agentic `rg/FTS5` loop; **4E** logical forgetting (`Hot -> Warm` decay, zero deletion) |
| **L3 Model & Privacy Relay** | Three-lane routing + 5 decoupled slots | **3E** 5 logical capability slots (`DecisionRouter / DocOCR / VisualJudge / LocalHeavy / OnlineFrontier`); **3A** semantic cache (`embeddinggemma-2`, read-only non-sensitive) + `max(p0) >= 0.9` confidence gate; **5A** `Decision Sink` abstain slot (`NONE / ABSTAIN / INSUFFICIENT_EVIDENCE`). **Lane A**: public fast-path (`<=4,500`-char prompt). **Lane B**: `Presidio (CPU)` + Rust AC (`5c8e750` allowlist) -> `nimble-v3:9b` -> **3C** `ovisocr3:latest` (1.0 GB OCR/table/redaction boxes) + `gemma4:e4b` (visual aesthetics) -> Fail-Closed Egress DLP -> **`agy.EXE v1.6.4` CLI primary** (`claude`/`codex` failover) -> local `VaultMap` restore. **Lane C**: unredactable local-only 4090 + **3B** `OLLAMA_FLASH_ATTENTION=1` / `OLLAMA_KV_CACHE_TYPE=q8_0` + thinking token cap / n-gram loop cutoff + **3D** Meta AI `RTV` summary tournament voting & offline `Strong-to-Weak`. Resident pool: `20.4 GB / 24 GB` VRAM |
| **L4 Harness & Verifier** | Dynamic fitness, capability supply & anti-cheating eval | **1A** single-variable `mutation_scope` (`PromptOnly/SkillOnly/SingleModule/RoutingParam`); **1B** `git worktree` isolation (`.ga-worktrees/`, shared `CARGO_TARGET_DIR`); **1D** `minimal_baseline` control; **1C** `--locked` + `--ignore-scripts` + 48h `min-release-age=2`; **2A** `Env Scrub` + Tier 2 `--network=none` & no `docker.sock`; **2B** Tier 0.5 pure-Rust micro-sandbox slot (`Monty`/`jillclimb`); **2C** NOCA `HMAC` approval binding + `expected_sha256` CAS write check; **2D** `TOAST` taint latch + `Context Mode` SQLite/FTS5 output sandbox (`>4 KB`) + `SkillSpector` static scan; **2E** `eval/` SHA-256 + `git diff` dual lock & Spec freshness check; **4B** `ZeroGrep` byte-stable prefix + `<delta rev=N>` tail append; **4C** `LCM` lossless summary DAG + `ACM` breakpoint folding; **4D** `<=4,500`-char strong prompt + `SkillZip Pro` routing-first `L0 <= 3 KB`; **5A** programmatic batch tool calls; **5D** `SpaceXAI Lint > Docs` priority + `Stop-Early Guard` 4-step gate; **5E** Windows driverless `ga-cli mcp call` (`64 MiB` cap, no Linux FUSE) |
| **L5 Loop Control Plane** | 7x24 durable control plane & Windows runtime guards | **1C** `ga-core` split into 5 orthogonal submodules (`constitution/ ledger/ fsm/ durable/ scope_guard/`, `<600` LOC each); pure Rust `(State, Event) -> (NewState, Effects[])` + `proptest`; zero-token 5-source event loop; SQLite WAL `fsync` + epoch leases + 4-dim snapshot + 2-table hypothesis-dependency graph (**6B** `predicted_outcome / prior_confidence / falsification_condition`); `Infra Fault` vs `Cognitive Fault` triage; Stall & KV-Cache hit-rate breakers; `P0-P3` + 20-30% `P1` reserve pool; Windows telemetry governor (`Normal/Light/Stop`); SMB 3s timeout pool, 15s post-wake grace, WAL checkpoint, 3-crash `.lkg.exe` rollback |
| **L6 RSI Engine** | *The Harness Is the New Weights* | AutoFA failure clustering & checker distillation; `ReasoningBank`; dual-timescale `HarnessWeaver`; **6A** physical `eval/dev/` + `eval/blind_holdout/` split (blind returns pass rate & regression bool only) + anti-hardcoding guard; **6B** Brier calibration brake; **6C** Sakana `A/A` execution sanity check + 10-15% exploration quota (Baseline vs Ablation); **6D** `FADE` win/loss balanced replay + heterogeneous judge hierarchy (`deterministic code > heterogeneous/4090 cross-check > human spot-check`); RRSI regularization; NavRSI 4D Pareto; read-only constitutional/verifier/regression core |
| **L3 External Internet** | Read-through / write-through truth & asset source | **5B** 5-tier screenshot-free ladder (Primary GitHub/arXiv/HF/CVE -> builder-only RSS/X -> read-only `OpenCLI`, never compile write actions -> `Defuddle`/Jina/Crawl4AI -> `PinchTab` A11y tree + on-demand CDP, stop on CAPTCHA); **5C** `JevGPT` dual-system parallel research (`agy.EXE` S2 planner + local 4090 `nimble` S1 verbatim passage filter) |
| **Remote Node (Machine B)** | **Deferred** (`\\IBM-69VX8J4\dev` -> `Z:\ca-ts`) | Preserved plug-in contract: atomic `.runner/inbox/` -> ~150-line zero-dep `scripts/runner.mjs` (EDR-safe, zero inbound ports) -> `outbox/` evidence evaluated locally on 4090 |

## 4. Machine A Resident Process Budget (6 Active / Future 5)

1. `ga-tray.exe` (Rust Win32, `~3-5 MB`) — `.lnk` autostart, watchdog, `<10 ms` kill switch, foreground telemetry.
2. `ga-daemon.exe` (Rust, `~20-40 MB`) — Loop, hot memory, routing, AC/DLP, Harness, RSI, embedded static `web/`.
3. `ga-gateway.exe` (Go, `~15-30 MB`) — Telegram / future IM & read-only feeds.
4. `ollama.exe` (C/C++, existing) — `20.4 GB` VRAM pool (`FLASH_ATTENTION=1`, `q8_0` KV-Cache; `keep_alive: 0` on `Stop`).
5. `odco-kb-agent` (Python + Rust PyO3, `~200-400 MB`) — Shared federated KB (`Z:\OntologyAgent`).
6. `presidio-worker` (Python, `~300-450 MB`) — Local NER (future Rust `ort` ONNX merge reduces Machine A to **5 processes**).

Non-resident ephemeral tools (spawned on demand and terminated): `agy/claude/codex` CLIs, third-party MCPs (lazy `ga-cli mcp call`), Docker/WSL2 (`--network=none`), headless browser, Whisper/OCR/LibreOffice, encrypted Drive uploader.
