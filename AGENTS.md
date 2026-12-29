# GeneralAgent Always-On v1.0 — Agent Engineering Rules

> Legacy novel-platform rules are archived verbatim at `docs/wiki/legacy/AGENTS.legacy-novel.md`. This file is intentionally kept under 16 KB to prevent SessionStart truncation.

## 1. Three Fail-Closed Constitutional Walls (Highest Priority)

All three rules MUST be enforced in deterministic code outside LLMs (`crates/ga-core`). Any timeout, parser failure, or ambiguity defaults to **block** (Fail-Closed).

1. **Zero Deletion (Append-Only + Lesson Learned)**: Never physically delete historical data, logs, skills, preferences, failed trajectories, or DB records. Mark obsolete entries `archived` or `superseded` with lineage preserved. Before any destructive maintenance requested explicitly by the user, require a verified external backup (path, size, SHA-256) and explicit user approval.
2. **Zero Payment / Finance Isolation**: Physically block all payment, transfer, checkout, trading, wallet, billing, and money-moving operations.
3. **Read-Only Social Observer & Email Drafter**: Observe social feeds and read/draft public email only. Never send external emails, post, comment, like, or message third parties. The only authorized active push recipient is the owner.

## 2. Attention Economics & Decision Ownership (`core-08`)

- Optimize `A = T + O`: own engineering-optimal decisions (`O`) autonomously and document the rationale; escalate only high-leverage `T` decisions where guessing risks physical, privacy, or goal failure.
- Sandbox-isolated reversible experiments run silently without nagging confirmation prompts.

## 3. AI-First & Anti-Cheating Verifier Rules

- Use AI structured understanding for intent, planning, routing, and tool selection. Reserve fixed code rules strictly for input validation, safety/constitutional guards, and deterministic post-processing/verification.
- **Separation of Powers (`eval/` Physical Read-Only)**: Coding/evolution workers MUST NEVER modify `eval/`, invariants, gold datasets, constitutional gates, or the regression controller. Any attempt is a hard failure.
- **Regression Control**: Candidate improvements must strictly improve on `historicalBest` with zero regressions on prior tasks. Record rejected attempts as `refuted_hypothesis` (never delete).

## 4. Repository Layout & Architecture Boundaries

- Keep legacy novel-platform directories (`client/`, `server/`, `desktop/`, `shared/`) read-only archived in place. Do not delete or rewrite them during the Always-On refactor.
- New Always-On v1.0 layout:
  - `crates/ga-core/`: Pure deterministic state machine, constitutional gates, hash-chained flight recorder, 4-dim snapshots, AC/DLP.
  - `crates/ga-daemon/`: Single-binary core daemon (event loop, leases, scheduler, `agy.EXE` CLI adapter, Meta-Harness seed, embedded `web/`).
  - `crates/ga-tray/`: Lightweight Win32 native tray (watchdog, `.lkg.exe` rollback, `<10ms` kill switch, foreground telemetry, `.lnk` autostart).
  - `crates/ga-cli/`: Native CLI (`status`, `attach`, `steer`, `halt`, `trace`, `evolve`).
  - `services/ga-gateway/`: Go single-binary external channel gateway (Telegram first; WA/WeChat/IMAP later).
  - `services/presidio-worker/`: Thin Python local NER worker (future Rust ONNX merge target).
  - `web/`, `skills/`, `eval/`: Embedded static Web UI, progressive-disclosure skills (`L0 <= 3 KB`), read-only verifier suites.
- Keep individual source files around ~600 lines (hard cap 700 lines before splitting along domain boundaries).

## 5. Stage 3 Brain, Privacy & Local Hardware Contracts

- **Primary Online Brain**: Reuse local `agy.EXE v1.6.4` CLI subscription (`--print --model --effort --output-format json|stream-json --json-schema --print-timeout`) with `claude.exe` / `codex.exe` CLI and optional direct API as structured failover.
- **Privacy Relay**: Never send raw secrets, `corp_confidential` data, or unredacted private screenshots to online models or Google Drive. `VaultMap` stays strictly on local encrypted storage.
- **Machine B (`Z:\ca-ts`)**: Deferred from Stage 0–3. Keep `.runner/` queue adapter interface decoupled without blocking Machine A.

## 6. Branch, Commit, Wiki & Verification Discipline

- **Branch Flow**: `feat/*` -> targeted verification -> `beta` integration -> `main` release. Never commit refactor work directly on `main`. Never push to a remote unless explicitly asked.
- **Phase Commits**: Commit locally after each verified stage/module using UTF-8 temp file `git commit -F <file>` on Windows PowerShell.
- **Wiki & Release Notes**: Update `docs/wiki/` when durable architecture/runtime rules change. Skip user-facing `docs/releases/release-notes.md` for purely internal refactors and state so explicitly.
- **Feature Catalog**: Update `web/features.json` and run `python scripts/sync_feature_catalog.py --write` whenever user-visible features, commands, endpoints, or scheduled targets change.
- **Verification Reuse**: Prefer targeted checks (`cargo check`, `cargo test`, `go build`, `eval/` checks). Leave visual/manual UI acceptance to the user.
- **Language**: Write all source code, comments, and technical documentation in English; communicate in the user's preferred chat language.
