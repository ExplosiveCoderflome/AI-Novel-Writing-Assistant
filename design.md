# GeneralAgent v1.0 — Architecture & Design Index

> Status: **v1.0 Architecture Freeze (2026-12-26)** | Branch: `feat/always-on-agent-v1`

## 1. Mission & Axioms

Refactor GeneralAgent into a local Windows PC **Always-On RSI Assistant** optimized for **Machine A** (`i9-14900KF`, `64 GB RAM`, `RTX 4090 24 GB`).

- **Empirical Truth**: Deterministic and visual verification over LLM self-reports.
- **Actionable Knowledge**: Knowledge and tool assets drive real local actions under strict isolation.
- **Relentless Completion**: Autonomous obstacle clearing and rework inside budget and constitutional walls.

## 2. Three Fail-Closed Constitutional Walls

Enforced in `crates/ga-core` outside all LLMs (timeout/fault defaults to **block**):

1. **Zero Deletion**: Append-only lineage (`archived` / `superseded`); never delete history or failed trajectories.
2. **Zero Payment / Finance**: Block all payments, transfers, trades, billing, and wallet operations.
3. **Read-Only Social & Email Draft-Only**: Observe social feeds and draft emails only (do not compile `send()`); push proactively only to the owner.

## 3. Six-Layer Core + External Backing Store

| Layer | Responsibility | Key Mechanism |
|---|---|---|
| **L1 Ingress & Protocol** | Sync SSH/`tmux` control + async RFC 822 envelopes | `ga-tray` (`~3-5 MB`), `ga-cli`, embedded `web/`, `ga-gateway` (Go); Command vs `untrusted_data` Observation split; SHA-256 hash-chained flight recorder; 20 TB Drive `zstd + AES-256-GCM` cold archive (`corp_confidential` local only); `<10 ms` zero-LLM `/halt` |
| **L2 Memory & Knowledge** | Embedded Hot Memory <-> Federated KB Agent | Process-local `Issue Spaces` / `Work Ledger` / `Self Plane` bridged to independent `Z:\OntologyAgent` (`odco` read-only `WAL=0`, single-writer `MaintenanceAgent`, 4090 exact flat scan `<500k` slices, bitemporal lineage, `BenchCard`) |
| **L3 Model & Privacy Relay** | Three-lane routing without binary local/cloud split | **Lane A**: public fast-path. **Lane B**: `Presidio (CPU)` + Rust AC (`5c8e750` allowlist) -> `nimble-v3:9b` -> `gemma4:e4b` (visual summary/optional pixel redaction) -> Fail-Closed Egress DLP -> **`agy.EXE v1.6.4` CLI primary** (`claude`/`codex` failover) -> local `VaultMap` restore. **Lane C**: unredactable local-only 4090 + heavy compensating harness. Resident budget: `20.4 GB / 24 GB` VRAM |
| **L4 Harness & Verifier** | Dynamic fitness, capability supply & anti-cheating eval | `Fitness = Δpass_rate - λ·Δ(rework + context/cost) > 0`; adaptive Light/Std/Heavy armor; anti-rot (frozen prefix, 60% rule-prune+summary w/ pointers, `>4 KB` Output Shaper); Capability Bus (`CLI` primary, `mcpfs`, `SKILL.md L0<=3 KB`, Hooks) with 5 supply sources; Single-Hop Lock; Tier 0/1/2 isolation; Separation-of-Powers Verifier (`eval/` read-only + Anti-Vacuous gate) |
| **L5 Loop Control Plane** | 7x24 durable control plane & Windows runtime guards | ~400-line pure Rust `(State, Event) -> (NewState, Effects[])` + `proptest`; zero-token 5-source event loop; SQLite WAL `fsync` + epoch leases + 4-dim snapshot + 2-table hypothesis-dependency graph; `Infra Fault` vs `Cognitive Fault` triage; Stall & KV-Cache hit-rate breakers; `P0-P3` + 20-30% `P1` reserve pool; Windows telemetry governor (`Normal/Light/Stop`); SMB 3s timeout pool, 15s post-wake grace, WAL checkpoint, 3-crash `.lkg.exe` rollback |
| **L6 RSI Engine** | *The Harness Is the New Weights* | AutoFA failure clustering & checker distillation; `ReasoningBank`; dual-timescale `HarnessWeaver`; RELAI regression control (`historicalBest` strictly non-regressing); RRSI complexity regularization; NavRSI 4D Pareto; 3-tier eval pyramid; read-only constitutional/verifier/regression core |
| **L3 External Internet** | Read-through / write-through truth & asset source | 4-tier acquisition (Primary GitHub/arXiv/HF/CVE -> builder-only RSS/X read-only -> SearXNG/Crawl4AI/Jina -> `PinchTab` A11y tree, stop on CAPTCHA) + dual-zone `untrusted_data` sanitizer |
| **Remote Node (Machine B)** | **Deferred** (`\\IBM-69VX8J4\dev` -> `Z:\ca-ts`) | Preserved plug-in contract: atomic `.runner/inbox/` -> ~150-line zero-dep `scripts/runner.mjs` (EDR-safe, zero inbound ports) -> `outbox/` evidence evaluated locally on 4090 |

## 4. Machine A Resident Process Budget (6 Active / Future 5)

1. `ga-tray.exe` (Rust Win32, `~3-5 MB`) — `.lnk` autostart, watchdog, `<10 ms` kill switch, foreground telemetry.
2. `ga-daemon.exe` (Rust, `~20-40 MB`) — Loop, hot memory, routing, AC/DLP, Harness, RSI, embedded static `web/`.
3. `ga-gateway.exe` (Go, `~15-30 MB`) — Telegram / future IM & read-only feeds.
4. `ollama.exe` (C/C++, existing) — `20.4 GB` VRAM pool (`keep_alive: 0` on `Stop`).
5. `odco-kb-agent` (Python + Rust PyO3, `~200-400 MB`) — Shared federated KB (`Z:\OntologyAgent`).
6. `presidio-worker` (Python, `~300-450 MB`) — Local NER (future Rust `ort` ONNX merge reduces Machine A to **5 processes**).

Non-resident ephemeral tools (spawned on demand and terminated): `agy/claude/codex` CLIs, third-party MCPs, Docker/WSL2, headless browser, Whisper/OCR/LibreOffice, encrypted Drive uploader.
