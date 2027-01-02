# GeneralAgent — Action Tracking

> Branch: `main` | Current Release: `v2.18.1-polish-and-ac-python` | Baseline Tag: `archive/legacy-novel-v0.5.5-baseline` | Updated: `2027-01-02`

## Stage 0 — Baseline Archive, Isolation & Workspace Scaffold (COMPLETE)

- [x] Install Rust GNU toolchain (`stable-x86_64-pc-windows-gnu`, `rustc 1.101.0`, reusing MinGW `gcc 16.2.0`)
- [x] Back up legacy SQLite DB snapshots externally with SHA-256 verification (`legacy_generalagent_backup/20261226/manifest.sha256.txt`)
- [x] Create local baseline tag `archive/legacy-novel-v0.5.5-baseline` and branch `feat/always-on-agent-v1`
- [x] Archive legacy `README.md` (`README.legacy-novel.md`) and `AGENTS.md` (`docs/wiki/legacy/AGENTS.legacy-novel.md`)
- [x] Create 4 top-level docs (`roadmap.md`, `design.md`, `action_tracking.md`, `README.md`) and slim `AGENTS.md` (`5,007 B < 16 KB`)
- [x] Scaffold isolated workspace (`crates/`, `services/ga-gateway/`, `services/presidio-worker/`, `web/`, `skills/`, `eval/`)
- [x] Run Stage 0 DoD verification suite (`cargo check` PASS, `cargo test` 4/4 PASS, `go build ./...` PASS, `eval/check_stage0.py` PASS)
- [x] Commit Stage 0 locally on `feat/always-on-agent-v1` (`67959fbf`, no remote push)

## Pre-Stage 1 — 6-Round `xagent` Deep-Comparison Audit (COMPLETE)

- [x] Round 1 (`1A–1D`): single-variable `mutation_scope`, `git worktree` + shared `CARGO_TARGET_DIR`, `ga-core` 5 orthogonal submodules + supply-chain lock/48h cooling window, `minimal_baseline`
- [x] Round 2 (`2A–2E`): `Env Scrub` + `--network=none`/no `docker.sock`, Tier 0.5 Rust micro-sandbox slot, NOCA HMAC + CAS write lock, `TOAST` taint latch + `Context Mode` FTS5 + `SkillSpector`, `eval/` Spec freshness check
- [x] Round 3 (`3A–3E`): semantic cache + `>=0.9` gate, `FLASH_ATTENTION=1`/`q8_0` KV-Cache + loop cutoff, `ovisocr3` OCR/redaction split, Meta `RTV` voting + offline `Strong-to-Weak`, 5 logical capability slots
- [x] Round 4 (`4A–4E`): `Mousa` cross-tool Markdown mirror + `rg/FTS5` loop, `ZeroGrep` stable prefix + `<delta rev=N>`, `LCM` lossless DAG + `ACM` breakpoint fold, `<=4,500`-char strong prompt + routing-first `L0`, `Hot->Warm` decay forgetting
- [x] Round 5 (`5A–5E`): `Decision Sink` abstain slot + programmatic batch calls, 5-tier screenshot-free L3 ladder, `JevGPT` dual-system research, `SpaceXAI Lint>Docs` + `Stop-Early Guard` 4-step gate, Windows driverless `ga-cli mcp call` (`64 MiB` cap)
- [x] Round 6 (`6A–6D`): physical `eval/dev/` + `eval/blind_holdout/` split + anti-hardcoding guard, Brier prediction/calibration fields & brake, Sakana `A/A` sanity check + 10-15% exploration quota, `FADE` balanced replay + heterogeneous judge hierarchy
- [x] Sync all 28 upgrades into `general-agent-architecture.md` (v1.1), `general-agent-architecture.html` (v1.1), `general-agent-dev-plan.md` (v1.7), repo `design.md`/`roadmap.md`/`action_tracking.md`, and `eval/dev/` + `eval/blind_holdout/` skeleton

## Stage 1 — Minimal Self-Bootstrapping RSI Seed (COMPLETE)

- [x] Step 1.0: Live non-interactive probe of `agy.EXE v1.6.4 --print=<prompt> --output-format json --json-schema` (`EXIT_CODE=0`, envelope verified)
- [x] `ga-core` 5 orthogonal submodules (`constitution/`, `ledger/`, `fsm/`, `durable/`, `scope_guard/`) + `proptest` (1,000 cases) + NOCA HMAC/CAS + taint latch + `DecisionSink` + `Stop-Early Guard` + Brier hypothesis fields (`cc2966f6`, 15/15 tests)
- [x] `ga-daemon`: 5-slot virtual model adapter (`agy.EXE` primary, `claude/codex` failover), `ZeroGrep` prefix + `<delta>` + disk check, `Env Scrub`, `git worktree` cage, minimal Meta-Harness seed loop (`A/A` sanity check, `FADE` balance), loopback `/halt` (`59b95a7a`, 6/6 tests)
- [x] `ga-tray` & `ga-cli`: `.lnk` autostart helper, `Ctrl+Alt+Shift+H` kill-switch, 3-crash `.lkg.exe` rollback (`4e3cda3f`; `ga-tray.exe` `1.56 MB`, `ga-daemon.exe` `4.58 MB`, `ga-cli.exe` `4.19 MB`)
- [x] `eval/` dev/blind split, `check_spec_freshness.py`, `skills/log-triage/` baseline, and `eval/minimal_baseline.json` (`6058af1a`)
- [x] 3-part real ignition test verified:
  - Test 1 (live `agy.EXE v1.6.4` -> worktree fix -> promote): `dev 0.25 -> 1.000`, `blind 0.125 -> 0.875`, `regressed=false`, `brier_score=0.0064`
  - Test 2 (hardcoded/regressing candidate): `rejected` (`blind_pass_rate=0.000`, `refuted_hypothesis`, `brier_score=0.81`)
  - Test 3 (`eval/README.md` tamper after clearing read-only bit): `rejected` by SHA-256 tree lock, diff archived to `.ga-data/rejected_diffs/`
- [x] Runtime guards verified: 3-crash `.lkg.exe` rollback `PASS` (`0.301 ms` direct halt), warm `/halt` `1.953 ms` (`internal_us=1`), ledger `VERIFY_OK entries=4` & 1-byte tamper `VERIFY_FAIL seq 1`
- [x] Wiki contract recorded (`docs/wiki/stage1-runtime-contracts.md`); `docs/releases/release-notes.md` skipped (purely internal refactor)

## Stage 2 — Co-Run Pass #1 (Human + Seed, Privacy-First) (COMPLETE)

- [x] Co-run 1: Privacy belt (`services/presidio-worker` `4.249 ms` steady / `0 GB` VRAM + `5c8e750` allowlist + `ga-core::privacy` Rust AC/AES-256-GCM `VaultMap`/Egress DLP/ConfidenceGate/SemanticCache + `ga-daemon::privacy_relay` -> live `agy.EXE v1.6.4` -> `6/6` restored, `unresolved_tokens=[]`, `dlp_passed=true`, `OLLAMA_FLASH_ATTENTION=1` & persistent `OLLAMA_KV_CACHE_TYPE=q8_0`, `embeddinggemma-2` `768` dims) (`2a2d3d42`)
- [x] Co-run 2: Go `services/ga-gateway` Telegram bot (RFC 822 envelopes, `ack=1.023 ms`, `pyramid=272` runes, `forwarded_tainted=true`, `third_party_blocked=true`, compile-time `DraftOnlyMailbox` without `Send()`) (`802a0702`)
- [x] Co-run 3: Read-only `odco` federated KB bridge (`crates/ga-daemon/src/odco_client.rs`, live `x`/`x_open` query `150.93 ms`, 3 chunks with `studio_url`) (`a3eacfd4`)
- [x] Capture 3 golden trajectories (`eval/golden/stage2_golden_trajectories.json`) and 12 permanent regression gates (`eval/invariants/stage2_privacy_gateway_cases.json` + `eval/dev/stage2_regression_suite.py`)
- [x] Wiki contract recorded (`docs/wiki/stage2-privacy-gateway-odco.md`); `docs/releases/release-notes.md` skipped (purely internal refactor)

## Stage 3 — Seed-Driven Autonomous Build & Optimization (COMPLETE)

- [x] Mission 3.1: Privacy armor (`privacy/scanner.rs` UTF-8 safe linear scanners; 50/50 red-team **`leaks=0`, `restore_rate=1.0`**) + RTX 4090 governor (`GET /gpu`, `POST /telemetry/mode`, live `gpu-yield` unloading all 4 resident models to `2,910 MiB`) + `Lane C` heavy harness (`<=500t` AnchorCard, loop cutoff, JSON repair, Map-Reduce, `RTV` voting, DLP distill log) (`aa7ff5db`)
- [x] Mission 3.2: Full L2 hot memory (`ga-core::memory`: 7-section `IssueSpace`, `BenchCard`, superseded `SelfPlanePref`, `ACM`/`LCM` lossless DAG, `Hot->Warm` decay zero deletion) + `Mousa` DLP-scrubbed Markdown mirror & FTS5 + 20 TB cold archive `zstd+AES-256-GCM` blocking `CorpConfidential`, `vault_map*`, `*.key` (`b07e3403`)
- [x] Mission 3.3: `ga-core::sandbox` (`SkillSpector`, `PromptInjectionPurifier`, Tier 2 `--network=none`/no `docker.sock`, Tier 0.5 batch evaluator) + `capability_bus` (`ContextModeSandbox` FTS5 `>4KB` + Windows driverless `ga-cli mcp call` `64 MiB` cap) + `web_research` (5-tier ladder, CAPTCHA hard stop, read-only `OpenCli`, `JevGPT` brief) + embedded static `web/index.html` control room & `/quarantine/mark-fp`
- [x] Stage 3 DoD suite (`eval/dev/stage3_dod_suite.py`) verified green; `docs/wiki/stage3-missions-runtime.md` added; `docs/releases/release-notes.md` skipped (purely internal refactor)

## Stage 4 — Autonomous RSI Flywheel & Optional Plugins (CORE COMPLETE)

- [x] Stop live trial daemon cleanly (`PORTS_CLEAR=True`) and resolve confirmed `relman` diff-review findings (`5e7955c8`: GoDoc + explicit Go error logging, `presidio-worker` warmup warning, Python `F401`/`S110`, deterministic test timestamps, 0 Rust warnings)
- [x] `ga-core::rsi` pure deterministic engine (`AutoFaClusterer`, `BrierBrake`, `RrsiRegularizer`, `NavRsiPareto`, `ExplorationAllocator` 12.5%, `AblationPruner`, `JudgeHierarchy`, `HarnessWeaverCadence`)
- [x] `ga-daemon::rsi_flywheel` (`GET /rsi`, `ga-cli rsi-report`, `ga-daemon rsi-verify-flywheel`) verified via 5-round SQLite WAL + SHA-256 `FlightRecorder` proof + `eval/dev/stage4_flywheel_dod.py`
- [x] Wiki contract recorded (`docs/wiki/stage4-rsi-flywheel.md`); `docs/releases/release-notes.md` skipped (purely internal refactor)

### Optional Opt-In Plug-Ins (Implemented & Safe-Gated)

- [x] `ga-gateway` read-only WhatsApp/WeChat/IMAP observer (`--observer-addr 127.0.0.1:18792`) + draft-only `/draft/email` (compile-time no `Send()`)
- [x] `ga-core::privacy::ner_slot` (`LocalNerProvider` + `InProcessHeuristicNer` + CPU-only `OnnxModelManifest` SHA-256 verifier for future 6 -> 5 process merge)
- [x] Machine B (`Z:\ca-ts`) decoupled `.runner/` contract (`remote_runner.rs`) + zero-dep `scripts/machine_b_runner.mjs` template (no writes to `Z:\ca-ts`)
- [x] Target A L4 `SoakGate` (`>= 14d`, `0` crashes, `0` constitutional violations)

## Post-Stage 4 Verified Releases (`v1.2` -> `v2.18.1`) (COMPLETE)

- [x] `v1.2–v1.6`: `X-GA-Token` auth, `ContextManager`, Knowledge-RSI, Aegis 2.0 shield & L7 secretless proxy (`:18793`), Living Feature Directory, `my-agent-brain` bridge
- [x] `v1.7–v1.9`: Mission runner (`hermes`/`agy`/`local-4090`), `Z:\` local read-cache, `MissionRunner.tla`, recipes, mission UX
- [x] `v2.0–v2.5`: Reflex Compiler, `xagent` fusion, Morning Briefing, Web Control Room v2.3, project loop, `CyberSecurityAgent` bridge, `CREATE_NO_WINDOW` autostart
- [x] `v2.6–v2.8`: Bombadil fuzzer, DIFFSCOPE symlink/encoded/archive DLP (`artifact_dlp.rs`), online refusal auto-fallback & total-VRAM RTX 4090 swap governor
- [x] `v2.10–v2.11`: Decision Boundary & Heuristic RSI; cross-domain multi-workspace missions (`reference_workspaces`) with read-only Critic
- [x] `v2.12–v2.15`: `capability.v1` hybrid router, static 4-tool MCP gateway (`listChanged: false`), Windows Low-IL sandbox + NOCA HMAC, `SkillSieve` L0 + `SkillHone` lifecycle loop
- [x] `v2.16.0`: LF `SKILL.md` SHA-256 pinning, Tier 2 Zero-Cap AppContainer, SQLite durable cross-restart NOCA anti-replay, `GAIPV2` encrypted IP bundles (verified live export `ga_ip_20270102_073415Z_6b12c6.gaip`, 192 files, copied off-site by owner)
- [x] `v2.17.0–v2.18.0`: Generic offline `SkillOpt` engine (`p0-cats-tra-live-01`: held-out val `56.26 -> 87.56`, `+31.30`, `+20` tokens, written back to `xagent` & `Z:\ca-ts\.runner\experts\`), bidirectional `SkillHone` Rejected-Edit Buffer, `AblationPruner` LOO pruning (`skillopt-ablate`, `9/9 PASS`)
- [x] `v2.18.1`: `check_v18_guard_mutation.py` updated to `artifact_dlp.rs` (`4/4` killed), read-only embeddable Python 3.12.8 provisioned for Tier 2 AppContainer (`185/185` Rust tests verified), `SkillMarts` 39-skill triage recorded (`37` approved, `2` withdrawn, `318` active caps), pushed to `origin` `main` & `beta`
- [x] Documentation suite refreshed: `docs/requirements.md`, `design.md`, `docs/testing.md`, `docs/deployment.md`, `docs/README.md`, `docs/wiki/architecture-baseline.md`, `roadmap.md`, `action_tracking.md`, `README.md`

## Active Risks & Notes

| Risk | Status | Mitigation |
|---|---|---|
| `rustup` Windows self-update hiccup (`1.29.3 -> 1.29.4`) | Low / Benign | `rustc 1.101.0` & `cargo 1.101.0` installed and passing |
| Same-user `attrib -r` bypass of `eval/` read-only bit | Mitigated (Stage 1) | Pre-run SHA-256 tree snapshot + pre-merge `git diff --name-only` allowlist |
| `agy.EXE` auth/quota interruption | Tracked | Fail-Closed failover to `claude`/`codex` CLI or local Lane C 4090 |
| Linux FUSE dependency in `openai/mcpfs` | Mitigated (Stage 3) | Driverless Windows `ga-cli mcp call` (`64 MiB` cap, idle teardown) |
| `Z:\` SMB hang on main thread | Tracked (Stage 1) | Dedicated blocking thread pool + 3s hard timeout |
