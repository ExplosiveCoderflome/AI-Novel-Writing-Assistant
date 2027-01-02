# GeneralAgent — Canonical Architecture Baseline

> Single in-repo reference consolidated from the earlier session artifact `general-agent-architecture.md` (v1.1) and updated through **`v2.18.1`** (`2027-01-02`). Canonical entry docs: [`docs/requirements.md`](../requirements.md) · [`design.md`](../../design.md) · [`docs/testing.md`](../testing.md) · [`docs/deployment.md`](../deployment.md).
> Detailed stage & release notes live in:
> - [features.md](./features.md) — Living Feature Directory (generated from `web/features.json`)
> - [stage1-runtime-contracts.md](./stage1-runtime-contracts.md)
> - [stage2-privacy-gateway-odco.md](./stage2-privacy-gateway-odco.md)
> - [stage3-missions-runtime.md](./stage3-missions-runtime.md)
> - [stage4-rsi-flywheel.md](./stage4-rsi-flywheel.md)
> - [v1.1-always-on-pillars.md](./v1.1-always-on-pillars.md)
> - [v1.2-xagent-hardening.md](./v1.2-xagent-hardening.md)
> - [v1.3-context-runtime-plan.md](./v1.3-context-runtime-plan.md)
> - [v1.4-knowledge-rsi-plan.md](./v1.4-knowledge-rsi-plan.md)
> - [v1.5-aegis-security-plan.md](./v1.5-aegis-security-plan.md)

## 1. Core Axioms, Three Constitutional Walls & Attention Economics

### Core Axioms
- **Evidence-First**: No completion claim is accepted on model self-report; invariants and artifacts require deterministic or visual verification.
- **Knowledge-to-Action**: Knowledge bases exist to drive grounded local execution, not sit as passive archives.
- **Deterministic Boundaries**: Keep safety, permissions, and state integrity in deterministic code outside LLMs.

### Three Fail-Closed Constitutional Walls (Enforced in `crates/ga-core`)
1. **Zero Deletion (Append-Only + Lesson Learned)**: Never physically delete historical data, logs, skills, preferences, failed trajectories, or DB records. Obsolete entries are marked `archived`/`superseded` with lineage preserved.
2. **Zero Payment / Finance Isolation**: Block all payment, transfer, checkout, trading, wallet, billing, and money-moving operations (fail-closed on timeout/error/ambiguity).
3. **Read-Only Social Observer & Email Drafter**: Observe social feeds and read/draft email only. Never send external emails or post/comment/like/message third parties. The owner is the sole authorized push recipient.

### Attention Economics (`A = T + O`)
- Own engineering-optimal decisions (`O`) autonomously and document the rationale; escalate only high-leverage target/taste/risk decisions (`T`) via plain-language Telegram 1-tap cards.
- Interruption threshold: decision value + waiting cost must outweigh human flow-recovery cost.

## 2. Hardware & Node Topology
- **Machine A (Primary Always-On Host & Local Eval Center)**: Intel Core i9-14900KF, 63.8 GB RAM, NVIDIA GeForce RTX 4090 (24 GB VRAM). Runs local Ollama pool (`gemma4:e4b`, `nimble-v3:9b-q8_0`, `embeddinggemma-2:latest`, `ovisocr3:latest`), `presidio-worker`, `ga-daemon`, `ga-gateway`, `ga-tray`, and encrypted Google Drive cold backup target.
- **Machine B (Remote VPN Execution Node — `Z:\ca-ts`)**: Deferred from core Stage 0–3; decoupled via atomic `.runner/` queue (`scripts/machine_b_runner.mjs`). Calls enterprise `ica` model inside VPN and writes immutable evidence bundles back for Machine A local verification.

## 3. Six-Layer Main Architecture + L3 Internet Base

### Layer 01 — Entry & Interaction Protocol
- **Dual-mode control**: Synchronous local Control Room (`http://127.0.0.1:18790`), `ga-cli.exe`, and Win32 native tray (`ga-tray.exe`, global hotkey `Ctrl+Alt+Shift+H`, Startup `.lnk`); asynchronous Telegram bot (`@winnerineast_bot`) with owner-only allowlist, `InlineKeyboardMarkup` 1-tap approvals, and plain-Chinese replies.
- **Command vs. Untrusted Observation isolation**: External feeds/emails are purified (`purify.go`), tagged `tainted=true`, and injection-flagged items are quarantined in `quarantine_observations.jsonl` (excluded from `/brief`).
- **Local Control-Plane Auth (v1.2 / v1.2.1)**: `.ga-data/control.token` enforces loopback `Host`, same-origin `Origin`, and constant-time `X-GA-Token` across all daemon mutating/read endpoints and gateway routes (`GET /brief`, `GET /observations`, and all `POST` endpoints).
- **Tamper-Evident Flight Recorder & Encrypted Cold Backup**: Append-only SHA-256 hash-chained `flight_recorder.jsonl` verified via `ga-cli.exe verify-log`; scheduled `zstd` + `AES-256-GCM` `.gabak` archives uploaded to Google Drive with strict exclusion of `control.token`, `backup.key`, `approval_hmac.key`, `vault_map*`, and `corp_terms.local.txt`.

### Layer 02 — Memory & Federated Knowledge Base
- **Embedded Hot Memory (`memory.sqlite`)**: `prefs`, `lessons` (with `hit_count` and duplicate consolidation), and lossless `raw_turns`. Anti-bloat bypass prevents trivial greetings from polluting memory.
- **Local FTS5 KB Index (`kb_index.sqlite`)**: Incrementally indexes `C:\Users\lilin\xagent\kb` (4,799 docs verified live), combined with optional `embeddinggemma-2:latest` RRF hybrid re-ranking.
- **Federated KB Bridge (`odco_client.rs`)**: Read-only adapter design compatible with `Z:\OntologyAgent` (`ACT-247/248`).
- **Hot -> Warm Lifecycle**: Nightly maintenance (`nightly-memory-maintenance`) decays stale items, consolidates duplicate lessons, and incrementally syncs `xagent`.

### Layer 03 — Model Routing & Privacy Cognitive Relay
- **Three-Lane Routing**:
  - **Lane A (Public Fast Path)**: Verified public prompts routed cleanly via `VirtualModelAdapter`.
  - **Lane B (Privacy-Stripped Relay)**: `Presidio CPU NER` + Rust Aho-Corasick (`.ga-data/corp_terms.local.txt`) + deterministic secret/path scanners (`C:/Users/...`, `Z:\`, `Z:/`, `Y:\`, `Y:/`) + **Pass-2 global vault consistency sweep (v1.2.1)** -> local encrypted `VaultMap` -> fail-closed `egress_dlp_check` -> online frontier (`agy.EXE v1.6.4` primary, `claude`/`codex` failover) -> local `VaultMap` restoration.
  - **Lane C (Local-Only Heavy Armor)**: `corp_confidential`, `force_local: true`, or `纯本地:`/`local:` prompts execute strictly on RTX 4090 `OllamaHttp` (`gemma4:e4b`) through a `<= 500`-token `AnchorCard` with zero outbound network egress.

### Layer 04 — Adaptive Harness, Capability Bus & Anti-Cheating Verifier
- `ConstitutionGate` runtime enforcement (`seed_loop::guard_shell_command` + static `POST /autonomy/target` validation).
- `SkillSpector` static scanner gating mutations to `skills/`.
- NOCA HMAC-SHA256 `ApprovalToken` (10-minute TTL + SQLite `consumed_approval_nonces` anti-replay) bound to `patch_sha256`.
- `ContextModeSandbox` pruning `> 4 KB` tool/eval outputs into SQLite FTS5 `ctx://` handles; `git worktree` isolation and `Env Scrub`.
- **v1.3 Target**: Elevate scattered context helpers into a unified `ContextManager` + `ContextFrame` + 3-tier Progressive Disclosure (`L0 -> L1 -> L2`) — see [v1.3-context-runtime-plan.md](./v1.3-context-runtime-plan.md).

### Layer 05 — Always-On Control Plane & Process Boundary
- **Pure deterministic FSM microkernel** (`crates/ga-core/src/fsm.rs`), epoch-fenced leases, and SQLite WAL persistence.
- **Persistent `event_inbox`** (`/steer` persisted and consumed asynchronously) + bounded worker pool (max 2 concurrent threads).
- **Windows resilience**: Isolated SMB timeout handling for `Z:\`, post-wake grace window, and `ga-tray.exe` watchdog with `.lkg.exe` auto-rollback (3 crashes in 30s).
- **Active Host Process Boundary on Machine A**: `ga-tray.exe` supervising `ga-daemon.exe` (`:18790`), `presidio-worker` (`:18791`), and `services\ga-gateway\ga-gateway.exe` (`:18792`), backed by existing `ollama.exe` (`:11434`).

### Layer 06 — Dual-Target RSI & Regression Control
- **Target A (GeneralAgent self-improvement)**: `seed_loop.rs` surgical search-replace `edits`, `rejected_diffs` feedback, `RrsiRegularizer` anti-bloat gate, and Brier calibration brake.
- **Target B (`Z:\ca-ts`)**: Decoupled remote runner evolution loop across PPTX, iSBD, and native TypeScript `tra-deck-generator` port.
- **Separation of powers**: Physical read-only `eval/` split (`dev/` + `blind_holdout/`), deterministic/visual evaluators, and `refuted_hypothesis` retention (zero deletion).

### L3 — Internet Research Base (Read-Only)
- Read-only `bg-feeds.exe` observer (X logged in; WeChat MP awaiting owner login and `sources.yaml`).
- Standby IMAP read-only / draft-only adapter and RSS poller (awaiting `GA_IMAP_*` / `GA_FEED_URLS`).
- `JevGPT` citation extraction and CAPTCHA hard-stop guard.

## 4. Release & Milestone Lineage
- **v1.0** — Always-On v1 architecture freeze + core Rust/Go runtime.
- **v1.1** (`80242855`) — Standalone `ga-tray.exe` hosting + `.lnk` autostart, L2 memory + `xagent` FTS5 index, autonomy scheduler, Google Drive encrypted backup.
- **v1.1.1** (`33e6c0c0`) — Hardened Win32 tray icon/menu, L2/xagent injection into `seed_loop`, real `ca_ts_evolve`/`seed_evolve` executors, `bg-feeds.exe` integration.
- **v1.1.2** (`7803a024` / `2395e5d3`) — Plain-Chinese Telegram 1-tap `InlineKeyboardMarkup` decision cards, callback audit fix, SMB boot grace period, gate dedup.
- **v1.2** (`3a36fca0`) — `xagent`-grounded deep hardening: local `X-GA-Token` auth, runtime `ConstitutionGate`, `SkillSpector`, NOCA HMAC anti-replay, `purify.go`, real RTX 4090 Lane C, hybrid RRF memory, persistent `event_inbox`, nightly maintenance, quiet hours.
- **v1.2.1** — Red-team self-verification script (`scripts/redteam_verify.ps1`, `14 PASS | 0 FAIL | 0 WARN | 0 SKIP`), gateway `GET /brief` & `/observations` token auth + Telegram header forwarding, and `VaultMap` Pass-2 global consistency sweep.
- **v1.3 (`v1.3.0-beta`, Implemented & Verified on local `beta`)** — Unified `ContextManager` + `ContextFrame` (orthogonal 2D classification, byte-stable `prefix_sha256`, per-slot redaction exemptions, KB relevance floor), `thread_id` multi-turn memory (Lane B + Lane C + Telegram), `backup-export-key` / `backup-restore --key-hex` recovery CLI, quiet-hours deferral for non-emergency `T` gates, `quota_events` circuit breaker, lease enforcement + crash recovery sweep, `RestoreSink` guard, `SkillLoader` `L0/L1/L2` progressive disclosure, active `TaskStateCard` checkpoints + 5-field `DelegationSummary`, monthly local `vault_map` archiving, `schema_migrations`, Control Room v1.3 panels (`GET /tasks`, enriched `/metrics/summary`), and `eval/context_stress_test/` (Check `10b`).
- **v1.4 (`v1.4.0-knowledge-rsi`, Verified on `main`)** — Four-source web curator (`arXiv`, `Hugging Face`, `GitHub`, `x.com` via `bg-feeds`) + 5-gear Knowledge-RSI + utility feedback loop.
- **v1.5 (`v1.5.1-aegis-phase2` on `main`; Phase 3 `v1.5.2` on `feat/v1.5-phase3-supplychain-rsi`)** — Aegis 2.0 Host & AI Security Shield complementing Windows Defender & Firewall: Phase 1 posture/exposure sentinel, userland outbound/DNS-tunnel EDR-lite with `graded` `NtSuspendProcess`, anti-ARTEX realistic canaries, 60s SHA-256 Clipboard Guard, Downloads MOTW + `MpCmdRun.exe` scan, Telegram 1-Tap `sec:*` controls, Control Room card, and reviewable `scripts/aegis_harden_firewall.ps1`; Phase 2 local L7 Secretless Credential Proxy (`127.0.0.1:18793`, RFC 8707 audience binding, SSRF/DNS-exfil firewall, body DLP) + Windows native lightweight sandbox runner (ParseGap-safe argv, env scrub, hardened Win32 Job Object with clipboard/UI isolation); Phase 3 `SupplyChainGuard` (OSV.dev + optional Trivy + Skills/MCP audit) & SafeMind-style `Security-RSI` closed-loop digest/IOC promotion (`18/18` atomic gate).
- **v1.5.3–v1.6.0** — `rusqlite 0.44.0` upgrade fixing `CVE-2026-119375`, live public C2 IP feeds (`1,870+` IPs) + NTFS `atime` honey-token monitoring + sandboxed internal Python workers, alert-storm systemic fix, Living Feature Directory (`v1.5.6`), Periodic Tasks Directory & Execution History (`v1.5.7`), decoupled `ca-ts` external fixture (`v1.5.8`), and loose-coupled `my-agent-brain` RSI bridge (`v1.6.0`: `brain-sync-distill`/`brain-daily-dream`, Telegram/Web 1-tap proposal review, namespace-isolated `brain/` KB indexing, Leak-Guard lesson export).
- **v1.7.0 (`v1.7.0-mission-runner`)** — Multi-Step Task Execution Center under GeneralAgent's Control Plane supporting strictly two external workers (`hermes` one-shot `--source tool` worker + `agy` coding worker) plus `local-4090` confidential lane, with schema v4 append-only `mission_runs`, `ConstitutionGate` fail-closed pre-flight checks, isolated workspace SHA-256 artifact diffing, 250ms `/cancel` & `/halt` enforcement, `ga-cli do`/`missions`, Telegram `/do`/`/missions`/`/cancel`, Web Control Room panel, and Check `10i`.
- **v1.7.1–v1.7.2 (`v1.7.2-z-drive-local-cache`)** — ANSI escape sanitization (`NO_COLOR=1` + `strip_ansi`) and plain-Chinese mission Telegram cards (`v1.7.1`); non-destructive offline local cache for all `Z:\` SMB repos (`C:\Users\lilin\z-cache\repos\`), local `QA` M5 upgrade (`C:\Users\lilin\qa` + `relman.exe` + `testagent.exe`), local-first `odco` MCP/daemon routing, and 4-hour `z-drive-cache-sync` scheduled job (`v1.7.2`).
- **v1.8.0 (`v1.8.0-mission-delivery`)** — QA-Verified Mission Delivery Center: `testagent.arch.toml` (`FR-DP` governance), `formal/MissionRunner.tla` + exhaustive Rust BFS invariant test, schema v5 `mission_recipes` & `mission_meta`, `mission_workspace.rs` (allowlisted `ro`/`worktree` isolation, read-only L2/KB brief `<=1,500` chars, Telegram artifact DLP `<=10 MiB`), `mission_recipes.rs` (trajectory handoff + contract verification), `ipc_missions.rs`, Telegram `sendDocument` + `msn:*` callbacks + `/recipe`/`/run`, `scripts/check_v18_guard_mutation.py`, `bench/mission_v18/` ablation benchmark, and Check `10j`.
- **v1.9.0–v1.10.0** — Mission UX polish (`v1.9`) and read-only Gmail assistant integration plan (`v1.10`).
- **v2.0.0–v2.5.1** — Deterministic Reflex Compiler with 5-gate promotion and silent-drift heal (`v2.0`), cognitive fusion with `xagent` (`v2.1`), Morning Briefing (`v2.2`), Web Control Room v2.3 (`v2.3`), persistent project delivery loop (`v2.4`), `agy`-only reviewer (`v2.4.1`), `CyberSecurityAgent` Telegram bridge (`v2.5.0`), and `CREATE_NO_WINDOW` autostart fix (`v2.5.1`).
- **v2.6.0–v2.7.0** — Bombadil destructive UI/state fuzzer (`v2.6.0-bombadil-fuzzer`) and DIFFSCOPE harness hardening (`v2.7.0-diffscope-hardening`: symlink/reparse blocking, encoded/archive DLP in `artifact_dlp.rs`, mini differential benchmark).
- **v2.8.0–v2.9.0** — Online refusal auto-fallback to local RTX 4090 with total-VRAM swap governor (`v2.8.0-refusal-fallback-vram`) and `xagent` bridge + `<think>` guard (`v2.9.0`).
- **v2.10.0–v2.11.0** — Decision Boundary & Heuristic RSI (`v2.10.0`/`v2.10.1`) and cross-domain multi-workspace missions with read-only `reference_workspaces`, credential-only deliverable audit, and automated Critic review (`v2.11.0-cross-domain-missions`).
- **v2.12.0–v2.15.0 (`RFC-2027-CAP-001` Phases 1–4)** — Unified `capability.v1` hybrid router (`v2.12.0`), static 4-tool `ga-daemon mcp-gateway` (`v2.13.0`), Windows Low-IL `CreateProcessAsUserW` sandbox + NOCA HMAC (`v2.14.0`), and `SkillSieve` L0 + `SkillHone` + `UPDATE_EXISTING` lifecycle loop (`v2.15.0`).
- **v2.16.0 (`v2.16.0-security-ip-sovereignty`)** — 4-pillar security & IP sovereignty: LF `SKILL.md` SHA-256 pinning, Tier 2 Zero-Cap AppContainer sandbox, SQLite durable cross-restart NOCA anti-replay, `WarmXagentChild` `env_clear()` + `HardenedJob`, and `GAIPV2` encrypted off-site IP bundles with `${HOME}` rebinding.
- **v2.17.0–v2.18.0** — Generic offline `SkillOpt` engine and live RTX 4090 `xagent`/`ca-ts` loop (`v2.17.0-p0-skillopt-engine`: held-out val `56.26 -> 87.56`, `+31.30`, `+20` tokens) plus P1 bidirectional `SkillHone` Rejected-Edit Buffer, `ga_core::rsi::AblationPruner` LOO rule pruning (`skillopt-ablate`), and module split (`v2.18.0-p1-skillhone-ablation`).
- **v2.18.1 (`v2.18.1-polish-and-ac-python`)** — Updated `check_v18_guard_mutation.py` (`4/4` killed) and provisioned read-only embeddable Python 3.12.8 (`*S-1-15-2-1:(OI)(CI)(RX)`) verified live inside Tier 2 Zero-Cap AppContainer; `SkillMarts` 39-skill triage completed (`37` approved, `2` withdrawn, `318` active capabilities).
