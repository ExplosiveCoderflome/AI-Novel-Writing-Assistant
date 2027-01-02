# GeneralAgent (Always-On v2.18.1) — Requirements Specification

> Status: **Active (`v2.18.1`, `2027-01-02`)** | Companion Docs: [`design.md`](../design.md) · [`docs/testing.md`](./testing.md) · [`docs/deployment.md`](./deployment.md) · [`docs/wiki/features.md`](./wiki/features.md)

## 1. System Purpose & Scope

GeneralAgent is a local Windows **Always-On Recursive Self-Improvement (RSI) Assistant** designed to execute autonomous, verifiable, privacy-preserving engineering and knowledge tasks on **Machine A** (`i9-14900KF`, `64 GB RAM`, `RTX 4090 24 GB`).

- **In Scope (Active `v2.18.1`)**: Always-on daemon/tray control plane, privacy-stripped online relay with local refusal fallback, hybrid capability routing and static 4-tool MCP gateway, multi-step missions and recipes, Aegis host/AI security shield, dual-tier Windows sandboxes, `GAIPV2` encrypted IP bundles, generic offline `SkillOpt` optimization, `SkillHone` lifecycle history, `AblationPruner` rule pruning, and read-only federation with `xagent`, `SkillMarts`, `OntologyAgent`, and `my-agent-brain`.
- **Legacy Preserved Read-Only**: The previous novel/drama platform (`v0.5.5`) remains untouched in `client/`, `server/`, `desktop/`, and `shared/` (tag `archive/legacy-novel-v0.5.5-baseline`, README archived at [`README.legacy-novel.md`](../README.legacy-novel.md)).

## 2. Control Surfaces & Users

| Surface | Endpoint / Binary | Primary User | Role |
| :--- | :--- | :--- | :--- |
| Win32 Native Tray | `ga-tray.exe` | Owner | Startup `.lnk` autostart, process supervision, `.lkg.exe` rollback, `Ctrl+Alt+Shift+H` kill switch |
| Web Control Room | `http://127.0.0.1:18790` | Owner | Status, features, jobs, missions, security, GPU, brain review, quarantine |
| Native CLI | `ga-cli.exe` | Owner / Scripts | `status`, `attach`, `steer`, `halt`, `trace`, `verify-log`, `do`, `missions`, `recipes`, `mcp`, `evolve` |
| Telegram Gateway | `ga-gateway.exe` | Owner (allowlist) | Async 1-tap decision cards, `/do`, `/missions`, `/jobs`, `/features`, `/brain`, `/cancel` |
| MCP Gateway | `ga-daemon.exe mcp-gateway` | Coding Agents | Static 4-tool stdio gateway (`listChanged: false`) with policy enforcement and `ctx://` spilling |

## 3. Fail-Closed Constitutional Requirements

All three requirements are enforced deterministically in `crates/ga-core/src/constitution/` outside all LLMs. Timeout, parser failure, or ambiguity defaults to **block**.

| ID | Requirement | Deterministic Enforcement |
| :--- | :--- | :--- |
| `FR-SEC-01` | **Zero Deletion** | Append-only history (`archived` / `superseded` / `refuted_hypothesis`). No physical deletion of logs, skills, preferences, failed trajectories, or DB rows. Destructive maintenance requires verified external backup + explicit owner approval. |
| `FR-SEC-02` | **Zero Payment / Finance Isolation** | Physically block payment, transfer, checkout, trading, wallet, billing, and money-moving commands/domains. |
| `FR-SEC-03` | **Read-Only Social & Email Drafter** | Observe social feeds and read/draft email only. `DraftOnlyMailbox` omits `Send()` at compile time. The owner is the sole authorized push recipient. |

## 4. Functional Requirements Matrix (`FR-01`–`FR-10`)

| ID | Requirement Summary | Primary Modules | Key Interfaces |
| :--- | :--- | :--- | :--- |
| `FR-01` | Three-lane privacy cognitive relay (`Lane A` public, `Lane B` Presidio+AC+`VaultMap`+DLP -> `agy.EXE`/`claude`/`codex` -> local restore, `Lane C` local-only RTX 4090) with online refusal auto-fallback and total-VRAM 4090 swap governor | `privacy_relay.rs`, `gpu_governor.rs`, `model_adapter.rs`, `services/presidio-worker/` | `POST /relay`, `GET /gpu`, `POST /telemetry/mode`, `ga-daemon gpu-yield` |
| `FR-02` | Embedded hot memory (`memory.sqlite`), incremental local FTS5 KB (`kb_index.sqlite`), `Mousa` scrubbed Markdown session mirror, and read-only `odco` federated KB bridge | `ga-core/src/memory/`, `mousa_mirror.rs`, `odco_client.rs` | `ga-cli kb-query`, `ga-cli kb-index`, `ga-cli memory` |
| `FR-03` | Unified `capability.v1` catalog (indexing `SkillMarts` `doc_skill`, `xagent` `expert_service`, and `mcp_tool`), hybrid BM25 + local embedding intent routing, and static 4-tool MCP gateway (`listChanged: false`, `ctx://` spill) | `capability_catalog.rs`, `capability_router.rs`, `mcp_gateway.rs`, `mcp_gateway_policy.rs` | `GET /capabilities/catalog`, `POST /capabilities/refresh`, `POST /capabilities/route`, `GET /capabilities/gateway/tools`, `ga-daemon mcp-gateway` |
| `FR-04` | Capability lifecycle triage: `SkillSieve` L0 hygiene (hidden Unicode, stuffing, copyleft, redlines, ungrounded redirects, withdrawn denylist), `UPDATE_EXISTING` drift/WARN human-review gate, and append-only `SkillHone` `decision_history.jsonl` | `capability_lifecycle.rs` | `POST /capabilities/intake/submit`, `POST /capabilities/lifecycle/audit`, `GET /capabilities/lifecycle/history` |
| `FR-05` | Multi-step missions (`hermes`, `agy`, `local-4090`), reusable recipes, persistent project delivery loop, read-only `reference_workspaces` mounting (max 8), credential-only deliverable audit, and optional read-only Critic review | `mission_runner.rs`, `mission_workspace.rs`, `mission_quality.rs`, `mission_recipes.rs`, `project_loop.rs` | `GET /missions`, `POST /missions/run`, `POST /missions/cancel`, `GET /recipes`, `POST /recipes/run`, `GET /workspaces`, `POST /projects/step` |
| `FR-06` | Aegis host & AI security shield, L7 Secretless Credential Proxy (`127.0.0.1:18793`), DIFFSCOPE symlink/reparse-point & encoded/archive DLP, and dual-tier Windows sandboxes (Tier 1 Low-IL `CreateProcessAsUserW` + Tier 2 Zero-Cap AppContainer with read-only embeddable Python 3.12) | `security_sentinel.rs`, `secretless_proxy.rs`, `artifact_dlp.rs`, `security_sandbox.rs`, `security_sandbox_win32.rs`, `security_appcontainer_win32.rs` | `GET /security/status`, `POST /security/scan`, `POST /security/proxy/bind`, `POST /security/sandbox/run` |
| `FR-07` | 4-pillar Skill/MCP/IP sovereignty: LF-normalized `SKILL.md` SHA-256 pinning (`ERR_SKILL_TAMPER_DETECTED`), SQLite durable cross-restart NOCA HMAC anti-replay (`ERR_APPROVAL_TOKEN_REPLAYED`), `env_clear()` + `HardenedJob` warm child isolation, and `GAIPV2` encrypted off-site IP bundles with `${HOME}` rebinding | `capability_catalog.rs`, `mcp_gateway_policy.rs`, `ip_sovereignty.rs`, `backup.rs` | `POST /capabilities/gateway/mint-approval`, `ga-daemon ip-bundle`, `ip-verify`, `ip-restore`, `backup`, `backup-verify` |
| `FR-08` | Generic offline text-space `SkillOpt` optimizer with locked Honesty Gate sections, cosine/linear textual LR budgets, cross-run `SkillHone` Rejected-Edit Buffer injection, Coach `meta_skill.md`, held-out `gate_no_regression`, and `ga_core::rsi::AblationPruner` rule-level LOO soft-archiving | `skillopt.rs`, `skillopt_runner.rs`, `skillopt_io.rs`, `ga-core/src/rsi/` | `ga-daemon skillopt`, `skillopt-ablate`, `skillopt-status`, `POST /capabilities/skillopt/run`, `POST /capabilities/skillopt/ablate`, `GET /capabilities/skillopt/history` |
| `FR-09` | Deterministic Reflex Compiler (5-gate promotion + silent-drift heal), Decision Boundary & Heuristic RSI, Knowledge-RSI curator, Morning Briefing, and Stage 4 RSI flywheel metrics | `reflex_compiler.rs`, `reflex_runtime.rs`, `decision_boundary.rs`, `decision_feedback.rs`, `rsi_flywheel.rs`, `morning_brief.rs` | `GET /reflexes`, `POST /reflexes/compile`, `POST /reflexes/heal`, `GET /rsi`, `ga-cli rsi-report` |
| `FR-10` | Loose-coupled bridges to `my-agent-brain` (proposal review + isolated KB namespace), `CyberSecurityAgent`, `xagent`, and decoupled optional Machine B (`Z:\ca-ts`) `.runner/` queue | `brain_bridge.rs`, `csa_bridge.rs`, `cognitive_bridge.rs`, `remote_runner.rs` | `GET /experts`, `POST /experts/gateway`, `GET /security/csa/status`, `POST /security/csa/audit` |

## 5. Non-Functional Requirements & Hard Budgets

| ID | Requirement | Target / Hard Bound | Verification Anchor |
| :--- | :--- | :--- | :--- |
| `NFR-01` | Emergency stop latency | `/halt` < 10 ms (zero LLM); mission cancel <= 250 ms | Stage 1 runtime guard check + `ipc.rs` |
| `NFR-02` | RTX 4090 VRAM envelope | Resident pool < 22 GB / 24 GB; automatic eviction & ladder step-down on refusal fallback | `GET /gpu`, `gpu_governor.rs` |
| `NFR-03` | Privacy leakage | `0` outbound leaks on 50-case red-team; `>= 99%` local VaultMap restore; non-loopback Ollama blocked | `eval/dev/check_privacy_redteam_50.py` |
| `NFR-04` | Control-plane authentication | Loopback `Host`, same-origin `Origin`, constant-time `X-GA-Token` on all mutating & private read endpoints | `ipc_auth.rs`, `scripts/redteam_verify.ps1` |
| `NFR-05` | Verifier separation of powers | `eval/` is physically read-only to all autonomous workers; SHA-256 + `git diff` dual lock | `scope_guard/`, `eval/README.md` |
| `NFR-06` | Cryptography & secrets hygiene | `GAIPV2`: `PBKDF2-HMAC-SHA256` (600,000 iters) + `zstd` + `AES-256-GCM`; passphrases strictly via env vars (never CLI argv) | `ip_sovereignty.rs`, `eval_security_ip_sovereignty.py` |
| `NFR-07` | Module maintainability | Source files target <= 600 lines (hard cap 700 lines before domain split) | `AGENTS.md` |
| `NFR-08` | Windows runtime hygiene | Background daemons detached via `Win32_Process.Create`; child processes use `CREATE_NO_WINDOW`; UTF-8 without BOM | `ga-tray/src/`, `main.rs::no_window` |

## 6. Deployment Status Matrix

| Status | Components |
| :--- | :--- |
| **Active (`v2.18.1`)** | All `FR-SEC-01..03`, `FR-01..FR-10`, Tier 2 AppContainer embeddable Python 3.12.8, `GAIPV2` off-site bundle export, `SkillMarts` 318 active capabilities (2 withdrawn) |
| **Standby (Opt-In Config)** | IMAP read-only/draft-only (`GA_IMAP_*`), custom RSS (`GA_FEED_URLS`), WeChat MP (`bg-feeds login wechat-mp`), optional Trivy CLI, future Rust `ort` ONNX NER merge (6 -> 5 procs) |
| **Deferred / External** | Machine B (`Z:\ca-ts`) optional VPN execution node; `xagent` / `my-agent-brain` live source repos (external, never mutated automatically by `GeneralAgent`) |
| **Out-of-Scope** | Autonomous payments/trades, sending external emails/DMs/social posts, cloud-only mandatory inference, modifying `eval/` automatically |
