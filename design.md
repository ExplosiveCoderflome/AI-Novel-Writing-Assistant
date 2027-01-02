# GeneralAgent (Always-On v2.18.1) — Architecture & Design Specification

> Status: **Active (`v2.18.1`, `2027-01-02`)** | Branch: `main` | Companion Docs: [`docs/requirements.md`](./docs/requirements.md) · [`docs/testing.md`](./docs/testing.md) · [`docs/deployment.md`](./docs/deployment.md) · [`docs/architecture/ecosystem-rsi-design.md`](./docs/architecture/ecosystem-rsi-design.md) · [`docs/wiki/architecture-baseline.md`](./docs/wiki/architecture-baseline.md)

## 1. Mission & Core Axioms

GeneralAgent is a local Windows **Always-On Recursive Self-Improvement (RSI) Assistant** running on **Machine A** (`i9-14900KF`, `64 GB RAM`, `RTX 4090 24 GB`).

- **Empirical Truth**: Deterministic checks, sandboxes, and visual/structural audits supersede LLM self-reports.
- **Actionable Knowledge**: Indexed knowledge and skills drive bounded local actions under strict isolation.
- **Fail-Closed Safety**: Timeouts, parser errors, and ambiguous inputs default to **block** outside all LLMs.

## 2. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Surfaces["Control Surfaces (Owner & Clients)"]
        TRAY["ga-tray.exe (Win32, .lkg.exe rollback, kill switch)"]
        WEB["Web Control Room (127.0.0.1:18790)"]
        CLI["ga-cli.exe"]
        TG["Telegram Bot (@winnerineast_bot)"]
        AGENT["Coding Agents (stdio MCP)"]
    end

    subgraph GW["Go Channel Gateway (:18792)"]
        PURIFY["purify.go + DraftOnlyMailbox"]
    end

    subgraph DAEMON["ga-daemon.exe (:18790) — Core Runtime"]
        AUTH["ipc_auth.rs (X-GA-Token, Host/Origin)"]
        CONST["ga-core: ConstitutionGate, FSM, Ledger, ScopeGuard"]
        RELAY["privacy_relay.rs + gpu_governor.rs"]
        CAP["capability_catalog + router + lifecycle (SkillSieve / SkillHone)"]
        MCPG["mcp_gateway.rs (4 static tools, ctx:// spill, SQLite NOCA)"]
        MSN["mission_runner + workspace + quality + recipes + project_loop"]
        SEC["security_sentinel + secretless_proxy (:18793) + artifact_dlp"]
        SBX["Tier 1 Low-IL + Tier 2 Zero-Cap AppContainer (embed Python)"]
        OPT["skillopt + skillopt_runner + skillopt_io (AblationPruner)"]
        RSI["reflex_compiler + decision_boundary + rsi_flywheel"]
    end

    subgraph LOCAL["Local Compute & Storage"]
        OLLAMA["Ollama (:11434) RTX 4090 Pool"]
        PRES["presidio-worker (:18791) CPU NER"]
        DB["SQLite WAL: control / memory / kb_index / context_mode"]
        LOG["flight_recorder.jsonl (SHA-256 hash chain)"]
        IP["backup.rs (.gabak) & ip_sovereignty.rs (GAIPV2)"]
    end

    subgraph EXT["External / Read-Only Bridges"]
        FRONT["agy.EXE / claude.exe / codex.exe"]
        SM["SkillMarts (RO, SHA-256 pinned)"]
        XA["xagent (RO experts & calculators)"]
        BRAIN["my-agent-brain (bridge)"]
        ODCO["OntologyAgent (RO odco)"]
    end

    TRAY --> DAEMON
    TRAY --> GW
    TRAY --> PRES
    WEB --> AUTH
    CLI --> AUTH
    TG --> PURIFY --> AUTH
    AGENT --> MCPG
    AUTH --> CONST
    CONST --> RELAY --> PRES
    RELAY --> OLLAMA
    RELAY --> FRONT
    CONST --> CAP --> SM
    CAP --> XA
    MCPG --> SBX
    MSN --> SBX
    SEC --> SBX
    OPT --> OLLAMA
    OPT --> XA
    RSI --> DB
    CONST --> DB
    CONST --> LOG
    DAEMON --> IP
    DAEMON --> BRAIN
    DAEMON --> ODCO
```

## 3. Six-Layer Core + L3 Internet Base

| Layer | Responsibility | Key Mechanisms (`v2.18.1`) |
| :--- | :--- | :--- |
| **L1 Ingress & Protocol** | Sync/async control with strict authentication | `ga-tray.exe`, `ga-cli.exe`, embedded `web/`, `ga-gateway.exe` (`:18792`); `X-GA-Token` + Host/Origin check; `purify.go` taint latch; SHA-256 hash-chained `flight_recorder.jsonl`; `<10 ms` zero-LLM `/halt`; daily `.gabak` cold backup + `GAIPV2` off-site IP bundles |
| **L2 Memory & Knowledge** | Embedded hot memory + federated KB | `memory.sqlite` (`prefs`, `lessons`, `raw_turns`), `kb_index.sqlite` FTS5 + `embeddinggemma-2` RRF hybrid re-ranking, `mousa_mirror.rs` scrubbed Markdown mirror, read-only `odco_client.rs` bridge (`Z:\OntologyAgent`) |
| **L3 Model & Privacy Relay** | Three-lane routing + VRAM-aware fallback | `Lane A` public fast path; `Lane B` Presidio CPU NER + Rust AC + Pass-2 sweep + encrypted `VaultMap` + Fail-Closed Egress DLP -> `agy.EXE` (`claude`/`codex` failover) -> local restore; `Lane C` local-only RTX 4090. Automatic refusal fallback planner (`gemma4-31b-heretic` -> `gemma4:26b` -> `bonsai-2:27b` -> `gemma4:e4b`) using total VRAM (`nvidia-smi` minus desktop overhead) |
| **L4 Harness, Capability Bus & Verifier** | Intent routing, sandboxing, and anti-cheating gates | Unified `capability.v1` catalog (318 active caps after 2 withdrawals) + hybrid BM25/embedding router; static 4-tool `ga-daemon mcp-gateway` (`listChanged: false`, `ctx://` spill); `SkillSieve` L0 + `UPDATE_EXISTING` + `SkillHone`; LF `SKILL.md` SHA-256 pinning; DIFFSCOPE symlink & encoded/archive DLP (`artifact_dlp.rs`); Tier 1 Low-IL & Tier 2 Zero-Cap AppContainer sandboxes |
| **L5 Control Plane & Resilience** | Durable 7x24 execution on Windows | Pure FSM microkernel (`ga-core/src/fsm/`), SQLite WAL leases, `event_inbox`, `mission_runner` + `mission_recipes` + `project_loop` (`reference_workspaces` RO mounts), `formal/MissionRunner.tla` + exhaustive BFS tests, 3s SMB timeouts, `CREATE_NO_WINDOW`, 3-crash/30s `.lkg.exe` rollback |
| **L6 RSI & SkillOpt Engine** | Bounded self-improvement under hard eval gates | `rsi_flywheel.rs` (`AutoFaClusterer`, `BrierBrake`, `RrsiRegularizer`, `NavRsiPareto`, `AblationPruner`), `reflex_compiler.rs` (5-gate promotion + silent-drift heal), `decision_boundary.rs` / `decision_feedback.rs`, generic offline `SkillOpt` (`skillopt.rs`, `skillopt_runner.rs`, `skillopt_io.rs`) |
| **L3 External Internet** | Read-only truth & asset supply | `bg-feeds.exe` (X observer), standby RSS/IMAP (`DraftOnlyMailbox` with no `Send()`), `web_research.rs` (5-tier ladder, CAPTCHA hard stop, `JevGPT` citation extraction) |
| **Machine B (Optional)** | Deferred VPN execution node (`Z:\ca-ts`) | Atomic `.runner/` queue (`remote_runner.rs`) + zero-dep Node template; never auto-mutated |

## 4. Workspace & Crate Module Map

| Path | Count | Key Submodules |
| :--- | :---: | :--- |
| `crates/ga-core/src/` | 25 `.rs` | `constitution/`, `durable/` (`gates`, `job_runs`, `missions_v17`, `reflexes_v20`), `fsm/`, `ledger/`, `memory/` (`kb_index`, `lessons`), `privacy/` (`cache`, `encoded_dlp`, `ner_slot`, `scanner`), `rsi/`, `sandbox/`, `scope_guard/`, `security/` (`proxy_rules`, `rules`), `context.rs`, `reflex.rs` |
| `crates/ga-daemon/src/` | 67 `.rs` | **IPC**: `ipc*.rs` (`auth`, `capabilities`, `missions`, `reflexes`, `security`, `v11`) · **Relay/GPU**: `privacy_relay`, `model_adapter`, `gpu_governor`, `relay_clients`, `lane_c` · **Capabilities/MCP**: `capability_catalog`, `capability_router`, `capability_lifecycle`, `capability_bus`, `mcp_gateway`, `mcp_gateway_policy` · **Missions**: `mission_runner`, `mission_workspace`, `mission_quality`, `mission_recipes`, `mission_ux`, `mission_workers`, `project_loop` · **Security/Sandbox**: `security_sentinel`, `security_ops`, `security_probes`, `security_sandbox`, `security_sandbox_win32`, `security_appcontainer_win32`, `secretless_proxy`, `artifact_dlp` · **IP/Backup**: `ip_sovereignty`, `backup` · **SkillOpt/RSI**: `skillopt`, `skillopt_runner`, `skillopt_io`, `skillopt_tests`, `reflex_compiler`, `reflex_runtime`, `decision_boundary`, `decision_feedback`, `rsi_flywheel`, `seed_loop` · **Bridges**: `brain_bridge`, `csa_bridge`, `cognitive_bridge`, `odco_client`, `mousa_mirror`, `remote_runner`, `morning_brief`, `web_research` |
| `crates/ga-tray/src/` | 5 `.rs` | `main.rs`, `autostart.rs`, `supervisor.rs`, `tray_icon.rs`, `watchdog.rs` |
| `crates/ga-cli/src/` | 1 `.rs` | `main.rs` (`status`, `attach`, `steer`, `halt`, `trace`, `verify-log`, `evolve`, `mcp`, `do`, `missions`, `recipes`, `workspaces`, `jobs`, `features`, `brain`, `backup*`, `kb-*`) |
| `services/ga-gateway/` | Go | `cmd/ga-gateway/main.go`, `internal/channels/` (`bgfeeds_observer`, `feed_observer`, `imap_readonly`, `observer`, `purify`), `internal/envelope/`, `internal/telegram/` (`commands_*`, `mission_intent`) |
| `services/presidio-worker/` | Python | CPU-only local NER service (`127.0.0.1:18791`, 0 GB VRAM) |

## 5. Key Data Stores & Artifacts (`.ga-data/`)

| File / Directory | Purpose | Retention Policy |
| :--- | :--- | :--- |
| `control.sqlite` | Jobs, leases, gates, `mission_runs`, `mission_recipes`, `consumed_approval_nonces` (SQLite NOCA anti-replay), `schema_migrations` | Append-only lineage (WAL) |
| `memory.sqlite` | Hot memory (`prefs`, `lessons`, `raw_turns`, `thread_id` turns) | Soft decay (`Hot -> Warm`) |
| `kb_index.sqlite` | Incremental FTS5 index over `xagent/kb` and isolated `brain/` namespace | Incremental sync, soft archive |
| `context_mode.sqlite` | `ctx://` FTS5 spill store for oversized (`>4 KB`) tool/MCP outputs | Bounded local store |
| `flight_recorder.jsonl` | SHA-256 hash-chained audit ledger (`ga-cli verify-log`) | Append-only (Zero Deletion) |
| `capabilities/` | `capability.v1.json` (pinned LF `SKILL.md` SHA-256), `embeddings_cache.json`, `decision_history.jsonl`, `intake/` | Append-only history |
| `skillopt/runs/<run_id>/` | `config.json`, `seed_skill.md`, `best_skill.md`, `meta_skill.md`, `history.jsonl`, `rejected_edits.jsonl`, `archived_rules.jsonl`, `ablation_audit.json`, `report.md` | Append-only run artifacts |
| `ip_bundles/` | `GAIPV2` encrypted `.gaip` archives + `.manifest.json` | Encrypted off-site export |
| `runtimes/python-embed/` | Standalone Python 3.12.8 (`*S-1-15-2-1:(OI)(CI)(RX)`) for Tier 2 AppContainer | Read-only runtime |

## 6. Key Subsystem Designs

### Dual-Tier Windows Sandboxing
- **Tier 1 (`security_sandbox_win32.rs`)**: Non-admin `CreateRestrictedToken(DISABLE_MAX_PRIVILEGE | LUA_TOKEN)` + Low-IL `S-1-16-4096` + `CreateProcessAsUserW(CREATE_SUSPENDED)` + `HardenedJob` before `ResumeThread`. Enforces No-Write-Up and ephemeral scratch writes; explicitly declares `read_isolation: false` and `kernel_network_isolation: false`.
- **Tier 2 (`security_appcontainer_win32.rs`)**: Dynamic `userenv.dll` ephemeral AppContainer profile with **zero capabilities** (`SECURITY_CAPABILITIES` count=0), `HardenedJob` attachment, `LOCALAPPDATA=C:\Windows\Temp` (avoids leaking `USERPROFILE`), kernel-verified `TokenIsAppContainer == 1`, and automatic profile deletion on drop. Supports both native Windows binaries and self-hosted read-only embeddable Python 3.12.8.

### `GAIPV2` Encrypted IP Sovereignty Format (`ip_sovereignty.rs`)
- Wire format: `PBKDF2-HMAC-SHA256` (`600,000` iterations, RFC 6070 verified) -> `zstd` compression -> `AES-256-GCM` AEAD.
- Privacy fence: scans `corp_terms.local.txt` + secret DLP, strips `corp_internal` entries from `capability.v1.json`, denylists `vault_map*`, `*.key`, `*.pem`, `control.token`, `Z:\`, `SkillMarts`, `ca-ts`, and `book_vault`.
- Cross-machine reuse: relativizes `workspace_aliases.json` to `${HOME}` (`workspace_aliases.template.json`), includes `BOOTSTRAP_README.md`, and safely rebinds JSON-escaped paths on `ip-restore`.

### Generic Offline `SkillOpt` Engine (`skillopt.rs`, `skillopt_runner.rs`, `skillopt_io.rs`)
- Parses `SKILL.md` into addressable rules `[R01]..[Rnn]` while locking Honesty Gate / `Out-of-Scope` / `<!-- locked -->` sections as immutable.
- Runs `Rollout -> Reflect (cross-run SkillHone Rejected-Edit Buffer + Coach meta_skill.md) -> Bounded Edit (cosine/linear/constant LR + SkillSieve hygiene + byte/token caps) -> Train Prefilter -> Held-Out gate_no_regression -> LOO Edit Ablation (AblationPruner) -> Slow Epoch Update`.
- CLI: `ga-daemon skillopt`, `skillopt-ablate`, `skillopt-status`. HTTP: `POST /capabilities/skillopt/run`, `POST /capabilities/skillopt/ablate`, `GET /capabilities/skillopt/history`.

## 7. Machine A Resident Process Budget

6 active processes (`ga-tray.exe`, `ga-daemon.exe`, `ga-gateway.exe`, `presidio-worker`, host `ollama.exe`, optional `odco-kb-agent`). Future Rust `ort` ONNX NER merge slot (`ga-core/src/privacy/ner_slot.rs`) targets 5 processes.

## 8. Primary HTTP IPC Route Groups (`127.0.0.1:18790`)

- **Core (`ipc.rs`)**: `GET /health`, `GET /status`, `POST /halt`, `POST /resume`, `POST /steer`, `GET /trace`, `GET /rsi`, `GET /gpu`, `POST /telemetry/mode`, `POST /relay`, `GET /quarantine`, `POST /quarantine/mark-fp`.
- **Capabilities & SkillOpt (`ipc_capabilities.rs`)**: `GET /capabilities/catalog`, `POST /capabilities/refresh`, `POST /capabilities/route`, `GET /capabilities/gateway/tools`, `POST /capabilities/gateway/mint-approval`, `POST /capabilities/intake/submit`, `POST /capabilities/lifecycle/audit`, `GET /capabilities/lifecycle/history`, `POST /capabilities/skillopt/run`, `POST /capabilities/skillopt/ablate`, `GET /capabilities/skillopt/history`.
- **Missions & Recipes (`ipc_missions.rs`)**: `GET /missions`, `GET /missions/detail`, `POST /missions/run|cancel|classify|confirm|retry|deliver|export-branch`, `GET /missions/diff`, `GET /recipes`, `POST /recipes/save|run|schedule|unschedule`, `GET /projects/status`, `POST /projects/step|cancel`, `GET|POST /workspaces`.
- **Reflexes & Experts (`ipc_reflexes.rs`)**: `GET /reflexes`, `POST /reflexes/shadow-check|verify|run|compile|heal|rollback`, `GET /experts`, `POST /experts/run|gateway|books/preview`.
- **Security (`ipc_security.rs`)**: `GET /security/status`, `POST /security/scan|action|scan-file|eval-atomic`, `GET /security/proxy/status`, `POST /security/proxy/bind`, `POST /security/sandbox/run`, `GET /security/supply-chain/status`, `POST /security/supply-chain/scan`, `POST /security/rsi/run`, `GET /security/csa/status`, `POST /security/csa/audit`.
