# GeneralAgent Feature Directory

> **Generated file** — do not edit by hand. Source of truth: [`web/features.json`](../../web/features.json).
> Regenerate: `python scripts/sync_feature_catalog.py --write`
> Drift check: `python scripts/sync_feature_catalog.py --check`
> Live lookup: **Telegram** (`/features`, `功能列表`, `查功能 <keyword>`), **Web Control Room** (`http://127.0.0.1:18790`), **API** (`GET /features`), or **CLI** (`ga-cli features`).

- **Catalog Version**: `v2.8.0`
- **Last Updated**: `2026-12-31`
- **Categories**: `8`
- **Features**: `41` total (`40` active, `1` standby)

## Quick Cheatsheet: Telegram Commands

| Command / Trigger | What It Does | Status |
| :--- | :--- | :--- |
| `/features` / `功能列表` | Show full feature overview or search (`查功能 <keyword>`) | Active |
| `/jobs` / `定时任务` | List scheduled jobs & background loops, or inspect one (`查任务 <keyword/id>`) | Active |
| `/brain` / `大脑状态` / `待审提案` | View `my-agent-brain` status, peer alerts & 1-tap review proposals | Active |
| `<any text>` | Daily chat through Lane B privacy-stripped online brain | Active |
| `纯本地: <text>` / `local:` | Confidential chat strictly on local RTX 4090 (zero egress) | Active |
| `/status` | Daemon status, uptime, queued steers, and GPU VRAM | Active |
| `/security` / `安全体检` | Aegis posture score, Defender/Firewall/canary/supply-chain summary | Active |
| `/gpu` | RTX 4090 VRAM usage and 22 GB cap status | Active |
| `/profile` | L2 memory counts (prefs, lessons, xagent KB docs) | Active |
| `/remember k=v` or `<lesson>` | Append a preference or lesson to L2 memory | Active |
| `/recall <keyword>` | Hybrid search across lessons and xagent KB notes | Active |
| `/autonomy [pause|resume|run <id>]` | Inspect, pause, resume, or trigger scheduled targets | Active |
| `/approve <gate_id>` / `/reject <gate_id>` | Resolve a pending T-decision gate (or tap card buttons) | Active |
| `/rsi` | Promoted vs refuted RSI hypothesis counts and next slot | Active |
| `/backup` | Run encrypted Google Drive cold backup now | Active |
| `/social` / `/brief` | Poll read-only observers / view purified daily brief | Active |
| `/steer <instruction>` | Enqueue a priority owner steer into event_inbox | Active |
| `/halt` / `/resume` | P0 emergency pause / resume ga-daemon | Active |

## Quick Cheatsheet: Default Scheduled Autonomy Targets

| Target ID | Kind | Cadence | Purpose |
| :--- | :--- | :--- | :--- |
| `nightly-memory-maintenance` | `memory_maintenance` | 12 h | Consolidate lessons and re-index xagent KB |
| `daily-cold-backup` | `cold_backup` | 24 h | zstd + AES-256-GCM encrypted backup to Google Drive |
| `daily-owner-brief` | `daily_brief` | 24 h | Purified owner brief (respects 23:00-08:00 quiet hours) |
| `daily-web-kb-curator` | `web_kb_curator` | 24 h | Curate arXiv, Hugging Face, GitHub, and x.com via 4090 |
| `daily-supply-chain-guard` | `supply_chain_guard` | 24 h | OSV.dev + Skills/MCP supply-chain audit |
| `weekly-knowledge-rsi` | `knowledge_rsi` | 7 d | Synthesize Knowledge-RSI report from owner feedback |
| `weekly-security-rsi` | `security_rsi` | 7 d | Update IOC feeds gated by 20/20 atomic red-team suite |
| `brain-sync-distill` | `brain_sync` | 4 h | Run `my-agent-brain` P2P sync/distill & push new proposals/alerts (when installed) |
| `brain-daily-dream` | `brain_dream` | 24 h | Run `my-agent-brain` daily AutoDream consolidation (when installed) |

## Quick Cheatsheet: Background Periodic Loops

| Loop ID | Process | Cadence | Purpose |
| :--- | :--- | :--- | :--- |
| `loop-autonomy-scheduler` | `ga-daemon.exe` | 30 s | Renew lease, drain `event_inbox`, dispatch due scheduled jobs |
| `loop-aegis-clipboard` | `ga-daemon.exe` | 3 s | SHA-256 secret clipboard guard (auto-clear after 60s) |
| `loop-aegis-canary-downloads` | `ga-daemon.exe` | 15 s | Honey-token decoy `atime` checks & Downloads MOTW/Defender scan |
| `loop-aegis-network-dns` | `ga-daemon.exe` | 30 s | Outbound C2 IP & DNS-tunnel detection (`graded` mode) |
| `loop-aegis-posture` | `ga-daemon.exe` | 30 min | Refresh Defender, Firewall, persistence & exposed-port score |
| `loop-tray-watchdog` | `ga-tray.exe` | 2 s | Child health probe & 3-crash/30s `.lkg.exe` rollback |
| `loop-tray-gpu-telemetry` | `ga-tray.exe` | 10 s | Foreground fullscreen detection for RTX 4090 VRAM yielding |
| `loop-gateway-telegram-poll` | `ga-gateway.exe` | continuous | Owner-only Telegram long-poll for commands & 1-tap cards |
| `loop-gateway-bgfeeds` | `ga-gateway.exe` | 30 min | Read-only `bg-feeds` observer poll (X / WeChat MP) |
| `loop-gateway-rss` | `ga-gateway.exe` | 15 min | Standby RSS poller (active when `GA_FEED_URLS` is set) |
| `loop-gateway-imap` | `ga-gateway.exe` | configured | Standby IMAP read-only/draft-only poller (`GA_IMAP_*`) |

## Quick Cheatsheet: Native CLI (`ga-cli.exe`)

| Command | Purpose |
| :--- | :--- |
| `ga-cli status` | Print daemon runtime JSON (`/status`) |
| `ga-cli features` | Print the live feature catalog JSON (`/features`) |
| `ga-cli jobs [id]` | List periodic jobs & loops, or inspect one job's runs |
| `ga-cli brain` | Print `my-agent-brain` bridge status & pending proposals |
| `ga-cli steer "<msg>"` | Enqueue an owner steer instruction |
| `ga-cli halt` | Trigger `<10ms` P0 emergency halt |
| `ga-cli trace [--limit N]` | Tail recent Flight Recorder entries |
| `ga-cli verify-log <path>` | Verify SHA-256 hash chain integrity |
| `ga-cli attach` | Stream live Flight Recorder updates |
| `ga-cli memory` / `kb-query` | Inspect L2 profile or query xagent KB |
| `ga-cli autonomy` | Print scheduler targets and pending gates |
| `ga-cli backup` / `backup-verify` | Run or verify encrypted `.gabak` archives |
| `ga-cli relay` / `mcp call` / `evolve` / `rsi-report` | Pass through advanced daemon commands |

## Features by Everyday Scenario

### 1. Daily Chat, Privacy & AI Brain

| Feature | Status | Since | What It Does | How to Use | Key Endpoints / Files |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Lane B Privacy-Stripped Online Brain** | Active | `v1.0` | Automatically masks personal info, internal company terms, and local file paths via Presidio NER, Aho-Corasick, and a Pass-2 consistency sweep before sending prompts to agy.EXE (with claude/codex failover), then restores real values locally. | Send any normal message in Telegram, or POST /relay with X-GA-Token. | `POST /relay`, `crates/ga-daemon/src/privacy_relay.rs`, `crates/ga-core/src/privacy/scanner.rs`, `services/presidio-worker/worker.py` |
| **Online Refusal Auto-Fallback & Total-VRAM 4090 Swap Governor** | Active | `v2.8.0` | Automatically catches online agy safety-filter blocks and EN/ZH soft refusals (post-ConstitutionGate) across both Lane B chat and multi-step missions, then seamlessly falls back to local RTX 4090 Ollama models using a total-VRAM-aware swap planner (nvidia-smi minus /api/ps desktop overhead) with automatic eviction and safe step-down across gemma4-31b-heretic, gemma4:26b, bonsai-2:27b, and gemma4:e4b. | Automatic on online refusals. Override ladder with GA_LOCAL_REFUSAL_CHAIN env var; inspect live budget via GET /gpu. | `GET /gpu`, `POST /telemetry/mode`, `crates/ga-daemon/src/gpu_governor.rs`, `crates/ga-daemon/src/model_adapter.rs`, `crates/ga-daemon/src/privacy_relay.rs` |
| **Daily-Driver Mission UX (NL Dispatch, Progress Heartbeats, Worktree Export & Recipe Schedules)** | Active | `v1.9.0` | Adds local Ollama JSON natural-language intent classification with 1-tap Telegram confirmation proposals, configurable long-task progress heartbeats with 1-tap cancel, detached git worktree diff preview and fail-closed local mission/* branch export (never pushes or touches main/beta/eval/), and scheduled mission recipes with owner-only DLP auto-delivery. | Send natural language tasks in Telegram, tap card buttons for diff/branch export or confirm/cancel, or use /schedule <name> [daily\|weekly\|12h] and /unschedule <name> (or ga-cli mission-diff / mission-export / recipe-schedule / recipe-unschedule). | `POST /missions/classify`, `POST /missions/confirm`, `GET /missions/diff`, `POST /missions/export-branch`, `POST /recipes/schedule`, `POST /recipes/unschedule`, `POST /deliver/file`, `crates/ga-daemon/src/mission_ux.rs`, `crates/ga-daemon/src/mission_recipes.rs`, `services/ga-gateway/internal/telegram/mission_intent.go` |
| **QA-Verified Mission Delivery Center (Workspaces, Recipes & DLP File Return)** | Active | `v1.8.0` | Upgrades Mission Runner with read-only L2/KB brief injection (<=1,500 chars, zero write-back), allowlisted workspaces (.ga-data/workspace_aliases.json with ro and detached git worktree isolation), pure-stdlib owner-only Telegram sendDocument gated by egress DLP (<=10 MiB), 1-tap cross-engine trajectory handoff (hermes <-> agy), and append-only structured mission_recipes verified by TLA+ formal spec, guard-mutation CI, and ablation benchmark. | Use /do @xagent <task>, /recipe, /run <name> in Telegram; tap card buttons for file delivery, cross-engine retry, or save recipe; or use Web Control Room and ga-cli recipes / workspaces / do --workspace <alias>. | `GET /workspaces`, `POST /workspaces`, `GET /recipes`, `POST /recipes/save`, `POST /recipes/run`, `POST /missions/retry`, `POST /missions/deliver`, `crates/ga-daemon/src/mission_workspace.rs`, `crates/ga-daemon/src/mission_recipes.rs`, `crates/ga-daemon/src/ipc_missions.rs` |
| **Multi-Step Task Execution Center (hermes + agy)** | Active | `v1.7.0` | Runs asynchronous multi-step tasks under ConstitutionGate using strictly two external workers (hermes for general tools, agy for coding/repo tasks) plus the local-4090 confidential lane, with isolated workspaces, SHA-256 artifact verification, 250ms /cancel and /halt enforcement, append-only SQLite mission_runs history, and Telegram completion notifications. | Send /do [hermes\|agy\|local] <task>, /missions [id], or /cancel <id> in Telegram; use ga-cli do / ga-cli missions; or launch tasks from the Web Control Room Multi-Step Task Center. | `GET /missions`, `GET /missions/detail`, `POST /missions/run`, `POST /missions/cancel`, `crates/ga-core/src/durable/missions_v17.rs`, `crates/ga-daemon/src/mission_runner.rs`, `crates/ga-daemon/src/mission_workers.rs` |
| **Lane C Pure-Local RTX 4090 Mode** | Active | `v1.2` | Routes confidential prompts strictly to local Ollama (gemma4:e4b on RTX 4090) through a compact AnchorCard with zero outbound internet traffic. | Prefix your message with '纯本地:' or 'local:', or pass force_local=true / sensitivity=corp_confidential to POST /relay. | `POST /relay`, `crates/ga-daemon/src/lane_c.rs`, `crates/ga-daemon/src/model_adapter.rs` |
| **Context Runtime, Multi-Turn Threads & Skill Loader** | Active | `v1.3` | Unifies prompt assembly with ContextManager/ContextFrame (byte-stable prefix caching, P0-P3 retention), thread_id multi-turn memory, TaskStateCard checkpoints, and L0/L1/L2 progressive skill loading. | Works automatically in Telegram (per thread/reply) and /relay; inspect active task cards via GET /tasks in the Control Room. | `GET /tasks`, `GET /metrics/summary`, `crates/ga-daemon/src/context_manager.rs`, `crates/ga-core/src/context.rs`, `crates/ga-daemon/src/prompt_cache.rs` |
| **RTX 4090 VRAM Governor** | Active | `v1.0` | Monitors RTX 4090 VRAM and utilization against the 22 GB safety cap and can unload resident Ollama models on demand when you game or run heavy local apps. | Send /gpu in Telegram, or click 'Yield 4090' in the Web Control Room (POST /telemetry/mode with mode=Stop). | `GET /gpu`, `POST /telemetry/mode`, `crates/ga-daemon/src/gpu_governor.rs` |

### 2. Aegis PC & AI Security Shield

| Feature | Status | Since | What It Does | How to Use | Key Endpoints / Files |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **DIFFSCOPE Harness Hardening & Mini Differential Benchmark** | Active | `v2.7.0` | Implements four DIFFSCOPE-inspired (arXiv:2612.39844v2) harness defenses: symlink/reparse-point blocking across CAS writes, cold backups, and worktree exports; Base64/JSON-escaped/binary/archive-aware DLP (ZIP/gzip/tar/bz2/xz/zst); single-&, path-shadowing, and encoded-shell/dev-tcp guards; plus a 7-scenario decoy-seeded agy vs hermes differential runner outside eval/. | Automatic across backup, CAS, Telegram artifact delivery, worktree export, L7 proxy, and sandbox. Run python tools/diffscope_mini/run_diffscope_mini.py --harnesses agy,hermes --timeout 60 to benchmark. | `crates/ga-core/src/privacy/encoded_dlp.rs`, `crates/ga-daemon/src/artifact_dlp.rs`, `crates/ga-core/src/scope_guard/mod.rs` |
| **CybersecurityAgent White-Box Audit & Telegram Approval Bridge** | Active | `v2.5.0` | Connects GeneralAgent to the csa CLI for passive-by-default white-box/IaC audits (/audit [alias] and weekly scheduled target), plus Telegram 1-tap approval minting one-time in-memory HMAC-SHA256 secrets strictly for local-lab active verification. | Send /audit [alias] in Telegram, or call GET /security/csa/status, POST /security/csa/audit, POST /security/csa/request-active, POST /security/csa/approve. | `GET /security/csa/status`, `POST /security/csa/audit`, `POST /security/csa/request-active`, `POST /security/csa/approve`, `crates/ga-daemon/src/csa_bridge.rs`, `crates/ga-daemon/src/ipc_security.rs`, `services/ga-gateway/internal/telegram/commands_csa.go` |
| **Aegis Host Posture & Firewall Audit** | Active | `v1.5.0` | Scores Windows Defender, Firewall profiles, persistence hooks, and exposed inbound ports (11434, 3389, 445). Ships with a reviewable dry-run/apply/rollback firewall hardening script. | Send /security or '安全体检' in Telegram, click 'Run Security Scan' in the Control Room, or run scripts/aegis_harden_firewall.ps1 -DryRun. | `GET /security/status`, `POST /security/scan`, `crates/ga-daemon/src/security_ops.rs`, `crates/ga-daemon/src/security_probes.rs`, `scripts/aegis_harden_firewall.ps1` |
| **Outbound & DNS-Tunnel Guard (EDR-Lite)** | Active | `v1.5.0` | Watches outbound connections against 1,870+ live public C2 IPs (Feodo + Emerging Threats) and detects high-entropy DNS tunneling. Uses graded NtSuspendProcess freeze-first with trusted-path filtering and High/Critical-only Telegram alerts. | Automatic in background. Tap Freeze/Resume/Allow/Dismiss buttons on High/Critical Telegram alerts or in the Control Room. | `POST /security/action`, `GET /security/status`, `crates/ga-daemon/src/security_sentinel.rs`, `crates/ga-daemon/src/security_win32.rs`, `crates/ga-core/src/security/rules.rs` |
| **Honey-Token Canaries & 60s Clipboard Guard** | Active | `v1.5.0` | Plants realistic decoy credential files (monitored via NTFS atime read-access jumps) plus real-key watches, and automatically clears secret-like clipboard content after 60 seconds using SHA-256 tracking. | Automatic. Click 'Pause/Resume Clipboard (15m)' in the Control Room if you temporarily need a longer copy window. | `GET /security/status`, `POST /security/action`, `crates/ga-daemon/src/security_sentinel.rs`, `crates/ga-daemon/src/security_probes.rs` |
| **Downloads Malware & Prompt-Injection Scanner** | Active | `v1.5.0` | Checks downloaded files for Mark-of-the-Web (MOTW), Authenticode signatures, Windows Defender MpCmdRun.exe scan verdicts, and invisible Unicode prompt-injection payloads. | Runs automatically on monitored Downloads; scan any specific file on demand via POST /security/scan-file. | `POST /security/scan-file`, `crates/ga-daemon/src/security_probes.rs`, `crates/ga-daemon/src/security_win32.rs`, `crates/ga-core/src/security/mod.rs` |
| **Secretless L7 Credential Proxy & Win32 Sandbox** | Active | `v1.5.1` | Local reverse gateway and CONNECT firewall on 127.0.0.1:18793 with RFC 8707 audience-bound placeholders, SSRF/DNS-exfil blocking, and outbound body DLP. Pairs with a hardened Win32 Job Object sandbox (clipboard read isolation, env scrub, memory/process caps) that also wraps internal Python workers. | Runs automatically on 127.0.0.1:18793 and wraps daemon Python workers. Bind placeholders via POST /security/proxy/bind or run isolated commands via POST /security/sandbox/run. | `GET /security/proxy/status`, `POST /security/proxy/bind`, `POST /security/sandbox/run`, `crates/ga-daemon/src/secretless_proxy.rs`, `crates/ga-daemon/src/security_sandbox.rs`, `crates/ga-core/src/security/proxy_rules.rs` |
| **Supply-Chain Audit & Security-RSI Loop** | Active | `v1.5.2` | Scans Rust Cargo.lock, Go go.mod, Python venvs against live OSV.dev (separating MAL-* malware from CVEs) plus optional Trivy and Skills/MCP audits. Weekly Security-RSI hot-reloads verified IOC feeds gated by the 20/20 atomic red-team suite and writes a weekly digest. | Runs automatically on schedule (daily-supply-chain-guard, weekly-security-rsi), or click 'Supply-Chain Scan' in the Control Room. | `GET /security/supply-chain/status`, `POST /security/supply-chain/scan`, `POST /security/rsi/run`, `scripts/ga_supply_chain_guard.py`, `scripts/ga_security_rsi.py`, `eval/security_atomic_redteam.py` |

### 3. Memory & Personal Knowledge Base

| Feature | Status | Since | What It Does | How to Use | Key Endpoints / Files |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **L2 Cognitive Profile & Append-Only Lessons** | Active | `v1.1` | Stores owner preferences, durable lessons learned from past corrections, and lossless conversation history inside memory.sqlite (append-only, zero deletion). | Send /profile to see counts, /remember key=value to save a preference, or /remember <rule> to save a lesson. | `GET /memory/profile`, `POST /memory/remember`, `crates/ga-core/src/memory/mod.rs`, `crates/ga-core/src/memory/lessons.rs` |
| **Hybrid xagent KB Search (FTS5 + Vectors)** | Active | `v1.1` | Incrementally indexes C:\Users\lilin\xagent\kb (4,800+ notes) into kb_index.sqlite using SQLite FTS5 plus optional embeddinggemma-2 RRF hybrid reranking. | Send /recall <keyword> in Telegram, use the 'L2 Recall Search' box in the Control Room, or run ga-cli kb-query. | `GET /memory/recall`, `crates/ga-core/src/memory/kb_index.rs`, `crates/ga-daemon/src/ipc_v11.rs` |
| **Nightly Memory Maintenance** | Active | `v1.2` | Runs every 12 hours to consolidate duplicate lessons, decay stale hot items, and incrementally re-index new xagent markdown notes. | Runs automatically on schedule (nightly-memory-maintenance); trigger manually via /autonomy run nightly-memory-maintenance. | `POST /autonomy/trigger`, `crates/ga-daemon/src/autonomy.rs`, `crates/ga-core/src/memory/lessons.rs` |

### 4. Daily Reading & Knowledge-RSI

| Feature | Status | Since | What It Does | How to Use | Key Endpoints / Files |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **4-Source Daily Web Curator** | Active | `v1.4` | Fetches fresh content daily from arXiv, Hugging Face, GitHub, and x.com (via bg-feeds), distills summaries locally with RTX 4090 gemma4:e4b, and files structured notes into xagent\kb. | Runs automatically (daily-web-kb-curator), or trigger manually with /autonomy run daily-web-kb-curator. | `POST /autonomy/trigger`, `scripts/ga_web_curator.py`, `scripts/ga_web_distill.py`, `crates/ga-daemon/src/web_research.rs` |
| **Knowledge-RSI & 1-Tap Utility Feedback** | Active | `v1.4` | Captures owner 👍/👎 clicks on curated digest cards to adjust source weights and suppress noise, feeding weekly Knowledge-RSI synthesis reports. | Tap 👍 or 👎 buttons directly on Telegram digest cards. Weekly synthesis runs automatically via weekly-knowledge-rsi. | `POST /kb/feedback`, `scripts/ga_knowledge_rsi.py`, `services/ga-gateway/internal/telegram/commands_v11.go` |
| **Daily Morning Briefing & Safe Auto-Draft** | Active | `v1.1` | Delivers a daily morning briefing combining triaged urgent/billing emails (with idempotent draft-only replies, never sent), Top 5 curated xagent intel highlights, security/brain status, and a full clickable Markdown attachment. | Runs daily via daily-owner-brief outside quiet hours; send /brief for observer digest or trigger via POST /autonomy/trigger. | `GET /quarantine`, `POST /quarantine/mark-fp`, `services/ga-gateway/internal/channels/bgfeeds_observer.go`, `services/ga-gateway/internal/channels/purify.go` |

### 5. Always-On Control & Emergency Stop

| Feature | Status | Since | What It Does | How to Use | Key Endpoints / Files |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Read-Only Gmail Assistant & Draft-Only Reply Bot** | Active | `v1.10.0` | Activates uncleclaw56@gmail.com via Constitution-3 read-only IMAP (EXAMINE + BODY.PEEK snippet sanitizer, zero mark-read/delete/SMTP), authenticated GET /mail/recent and /mail/item (quarantine-filtered), owner-only new-mail Telegram push with 1-tap AI draft and mission buttons, /mail and /draft commands, and enriched morning brief. | Send /mail (or /mail all) or '看邮件' in Telegram; tap buttons to draft a reply in [Gmail]/Drafts or spin up a summary mission; or use /draft <#1\|email> <points>. | `GET /mail/recent`, `GET /mail/item`, `POST /draft/email`, `services/ga-gateway/internal/channels/imap_readonly.go`, `services/ga-gateway/internal/telegram/commands_mail.go`, `docs/wiki/v1.10-gmail-assistant-plan.md` |
| **Win32 Tray Watchdog, Autostart & Emergency Hotkey** | Active | `v1.1` | Native lightweight tray app supervising ga-daemon, presidio-worker, and ga-gateway via Startup .lnk. Rolls back to .lkg.exe after 3 crashes in 30s and binds global Ctrl+Alt+Shift+H for <10ms emergency halt. | Runs automatically at Windows logon. Press Ctrl+Alt+Shift+H anytime for emergency stop, or right-click the tray icon. | `GET /health`, `POST /halt`, `POST /resume`, `crates/ga-tray/src/main.rs`, `crates/ga-tray/src/watchdog.rs`, `crates/ga-tray/src/autostart.rs` |
| **Local Web Control Room & Native CLI** | Active | `v1.0` | Authenticated loopback dashboard at http://127.0.0.1:18790 (protected by X-GA-Token, Host, and Origin checks) featuring Morning Briefing & Gmail Triage/Draft, big-screen Brain Proposal fast-review with filters, Action Reflexes & read-only xagent Cognitive Experts workbench, plus ga-cli.exe. | Open http://127.0.0.1:18790 in a browser, or run ga-cli.exe status / halt / trace / features. | `GET /`, `GET /web/v23_panels.js`, `GET /briefings/latest`, `GET /mail/overview`, `POST /mail/draft`, `GET /status`, `GET /health`, `POST /steer`, `web/index.html`, `web/v23_panels.js`, `crates/ga-daemon/src/ipc.rs` |
| **Telegram Owner Remote Control** | Active | `v1.0` | Owner-only bot (@winnerineast_bot) with strict chat ID allowlist, plain-Chinese natural replies, 1-tap InlineKeyboardMarkup decision cards, and quick commands (/status, /steer, /halt, /resume, /approve, /reject). | Open @winnerineast_bot in Telegram. Send /help for commands or reply directly to buttons/prompts. | `POST /steer`, `POST /halt`, `POST /resume`, `POST /autonomy/decide`, `services/ga-gateway/internal/telegram/client.go`, `services/ga-gateway/internal/telegram/commands_v11.go` |
| **Living Feature Directory** | Active | `v1.5.6` | Single-source feature catalog (web/features.json) powering generated docs/wiki/features.md, authenticated GET /features search, Control Room interactive lookup, ga-cli features, and Telegram /features. | Send /features or '功能列表' or '查功能 关键词' in Telegram, click '功能列表' in the Control Room, run ga-cli features, or read docs/wiki/features.md. | `GET /features`, `web/features.json`, `docs/wiki/features.md`, `scripts/sync_feature_catalog.py` |
| **Periodic Tasks Directory & Execution History** | Active | `v1.5.7` | Lists every scheduled autonomy job and continuous background loop separately, backed by append-only SQLite job_runs history (with Flight Recorder/artifact fallback) so you can inspect what each task runs and its recent outputs. | Send /jobs or '定时任务' or '查任务 <keyword/id>' in Telegram, click '⏱️ 定时任务' in the Control Room, or run ga-cli jobs [id]. | `GET /jobs`, `GET /jobs/detail`, `crates/ga-core/src/durable/job_runs.rs`, `crates/ga-daemon/src/jobs_view.rs`, `services/ga-gateway/internal/telegram/commands_jobs.go` |

### 6. Constitutional Walls, Audit & Cold Backup

| Feature | Status | Since | What It Does | How to Use | Key Endpoints / Files |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Three Fail-Closed Constitutional Walls** | Active | `v1.0` | Deterministic Rust guards enforced outside LLMs: (1) Zero Deletion (append-only + archive/supersede), (2) Zero Payment/Finance Isolation, (3) Read-Only Social Observer & Email Drafter. Any error or ambiguity fails closed. | Always enforced automatically on autonomous targets, shell guards, and outbound relays. | `crates/ga-core/src/constitution/mod.rs`, `crates/ga-core/src/scope_guard/mod.rs` |
| **SHA-256 Hash-Chained Flight Recorder** | Active | `v1.0` | Records every control action, gate decision, relay, and security event in an append-only SHA-256 hash-chained JSONL ledger so tampering breaks verification immediately. | Inspect recent entries in the Web Control Room or run ga-cli trace / ga-cli verify-log .ga-data/flight_recorder.jsonl. | `GET /trace`, `crates/ga-core/src/ledger/mod.rs` |
| **Encrypted Google Drive Cold Backup & Recovery** | Active | `v1.1` | Compresses (zstd) and encrypts (AES-256-GCM) databases and logs into .gabak archives on Google Drive while strictly excluding secrets (control.token, backup.key, approval_hmac.key, vault_map*). Includes offline key export and restore CLI. | Runs daily (daily-cold-backup). Trigger now with /backup in Telegram or 'Run Backup Now' in Web UI. Recover using ga-daemon backup-export-key / backup-restore. | `GET /backup/status`, `POST /backup/run`, `crates/ga-daemon/src/backup.rs` |
| **Z-Drive Offline Local Cache & QA M5 Sync** | Active | `v1.7.2` | Non-destructively caches all 22 Z:\ SMB share directories into C:\Users\lilin\z-cache\repos\ and keeps C:\Users\lilin\qa synced to QA M5 (rebuilding local relman.exe and testagent.exe). Automatically runs every 4 hours with a 2-second offline skip. | Automatic every 4 hours (z-drive-cache-sync). Run scripts/sync_z_cache.ps1 -Status to inspect cache state or -RebuildQA to rebuild local relman/testagent binaries. | `GET /jobs/detail?id=z-drive-cache-sync`, `scripts/sync_z_cache.ps1`, `crates/ga-daemon/src/odco_client.rs` |

### 7. Autonomous Evolution & Remote Node

| Feature | Status | Since | What It Does | How to Use | Key Endpoints / Files |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Project Delivery Loop & Persistent Branch Worktree** | Active | `v2.4.0` | Orchestrates multi-milestone software projects from PLAN.md and STATE.json inside persistent feat/* git worktrees, enforces an allowlisted Verify-Fix Loop and Security Scope Lock for lab-only security repos, supports configurable agy --effort (low/medium/high), and offers optional read-only agy second-opinion reviews. | Register a repo alias with mode='branch' via POST /workspaces, inspect progress via GET /projects/status?alias=<alias>, dry-run or advance via POST /projects/step, or use the Project Delivery Loop panel in the Control Room. | `GET /projects/status`, `POST /projects/step`, `POST /projects/cancel`, `crates/ga-daemon/src/project_loop.rs`, `crates/ga-daemon/src/mission_workspace.rs`, `crates/ga-daemon/src/mission_workers.rs` |
| **Autonomous Reflex Healing, xagent/experts Cognitive Bridge & Live Gmail Triage** | Active | `v2.1.0` | Adds agy-backed reflex synthesis/repair with 2-fail auto-quarantine and shadow canary auto-promotion, 5% spot-check drift logging, strictly read-only mounting of C:\Users\lilin\xagent\experts cognitive reflexes (GET /experts, POST /experts/run with invariant verification and out-of-scope honesty disclosures), and live gmail-triage-digest priority badges inside Telegram /mail. | Use /expert (list) or /expert sre_google <scenario>, /reflex (unified action + cognitive counts), /heal <slug>, and /mail ('看邮件') with live triage badges. | `GET /experts`, `POST /experts/run`, `POST /reflexes/shadow-check`, `crates/ga-daemon/src/cognitive_bridge.rs`, `crates/ga-daemon/src/reflex_compiler.rs`, `services/ga-gateway/internal/telegram/commands_mail.go` |
| **Reflex Compiler & Heuristic Self-Healing Runtime (ReflexPack v1)** | Active | `v2.0.0` | Implements the shared 5-file ReflexPack v1 contract (code.py <= 12 KB, spec_or_rules.json with Skill++ positive/negative triggers, physically read-only invariants.py turning Silent Drift into InvariantViolation, append-only regression_tests.jsonl, error_book.jsonl), Schema v6 SQLite tables, 5-gate verifier, bounded Heuristic Self-Healing (<=3/day, SHA-256 invariant lock), and production reflexes nl-intent-router and gmail-triage-digest. | Use /reflex (or '条件反射'), /compile <recipe>, /heal <slug> in Telegram; inspect via GET /reflexes, POST /reflexes/verify, POST /reflexes/run. | `GET /reflexes`, `POST /reflexes/verify`, `POST /reflexes/run`, `POST /reflexes/compile`, `POST /reflexes/heal`, `POST /reflexes/rollback`, `crates/ga-core/src/reflex.rs`, `crates/ga-core/src/durable/reflexes_v20.rs`, `crates/ga-daemon/src/reflex_runtime.rs` |
| **24x7 Autonomy Scheduler, Quiet Hours & T-Gates** | Active | `v1.1` | SQLite WAL durable scheduler running 7 built-in targets (plus 2 optional my-agent-brain bridge jobs when installed) with epoch-fenced leases, 24h quota circuit breaker, quiet hours (23:00-08:00) deferral for non-urgent notices, and 1-tap T-decision gates. | Use /autonomy [pause\|resume\|run <target_id>] or /approve /reject <gate_id> in Telegram. | `GET /autonomy`, `POST /autonomy/pause`, `POST /autonomy/resume`, `POST /autonomy/trigger`, `POST /autonomy/target`, `POST /autonomy/decide`, `crates/ga-daemon/src/autonomy.rs`, `crates/ga-core/src/durable/mod.rs`, `crates/ga-core/src/durable/gates.rs` |
| **Self-Improvement RSI Flywheel & Optional Remote Runner** | Active | `v1.1` | Tracks promoted vs refuted improvement hypotheses (never deleting failures) with anti-bloat regularization. Provides a decoupled .runner/ queue adapter so external evaluation projects (such as ca-ts) can be tested without becoming built-in daemon jobs. | Check progress with /rsi in Telegram, or register external test targets explicitly via POST /autonomy/target. | `GET /rsi`, `POST /autonomy/trigger`, `crates/ga-daemon/src/rsi_flywheel.rs`, `crates/ga-daemon/src/autonomy_evolve.rs`, `crates/ga-daemon/src/remote_runner.rs` |
| **my-agent-brain Cross-Machine RSI Bridge** | Active | `v1.6.0` | Integrates C:\Users\lilin\my-agent-brain (v2.7, 3-machine, 4-agent Skill/Rule RSI) without modifying its core: scheduled sync/dream jobs, Telegram & Control Room 1-tap proposal review, namespace-isolated brain/ KB indexing, and Leak-Guard checked lesson export. | Send /brain or '待审提案' in Telegram, open the '🧠 大脑进化' panel at http://127.0.0.1:18790, or run ga-cli brain. | `GET /brain/status`, `POST /brain/review`, `POST /brain/export-lesson`, `scripts/ga_brain_bridge.py`, `crates/ga-daemon/src/brain_bridge.rs`, `services/ga-gateway/internal/telegram/commands_brain.go` |

### 8. Self-Verification & Opt-In Channels

| Feature | Status | Since | What It Does | How to Use | Key Endpoints / Files |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Bombadil Destructive Property-Based UI Fuzzer** | Active | `v2.6.0` | Runs @antithesishq/bombadil@0.9.0 inside a dedicated WSL2 Docker container (ga-bombadil-runner:latest with Chromium) through a strict loopback-only HTTP/1.1 relay to fuzz an isolated ephemeral ga-daemon Control Room or any target URL against LTL invariants (no uncaught exceptions, no unhandled rejections, no console errors, headerAlwaysPresent, noTokenLeakInVisibleText, noBrokenMetricValues). | Run powershell -ExecutionPolicy Bypass -File scripts/run_bombadil_fuzz.ps1 -Mode control-room -DurationSec 30 (or -Mode url -TargetUrl http://127.0.0.1:PORT/). | `tools/bombadil/Dockerfile`, `tools/bombadil/win_http_relay.py`, `tools/bombadil/wsl_loopback_bridge.py` |
| **One-Click Red-Team Self-Verification** | Active | `v1.2.1` | Read-only PowerShell audit suite verifying resident processes, auth walls, ConstitutionGate, gateway quarantine, Presidio, GPU, L2 KB, backups, Flight Recorder tamper detection, context stress, Aegis shield, secretless proxy, supply-chain RSI, and feature catalog freshness. | Run: powershell -ExecutionPolicy Bypass -File scripts/redteam_verify.ps1 | `scripts/redteam_verify.ps1`, `eval/check_spec_freshness.py`, `eval/security_atomic_redteam.py` |
| **Standby IMAP Email, RSS Feeds, WeChat MP & Trivy** | Standby | `v1.0` | Implemented read-only/draft-only adapters currently standing by until configured: IMAP email (GA_IMAP_*), custom RSS feeds (GA_FEED_URLS), WeChat Official Accounts (bg-feeds login wechat-mp), and optional Trivy binary auto-bridge for supply-chain scans. | Set GA_IMAP_* / GA_FEED_URLS env vars, run 'bg-feeds login wechat-mp' for WeChat, or install Trivy on PATH. | `services/ga-gateway/internal/channels/imap_readonly.go`, `services/ga-gateway/internal/channels/feed_observer.go`, `services/ga-gateway/internal/channels/bgfeeds_observer.go` |
