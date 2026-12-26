# GeneralAgent v1.0 — Action Tracking

> Branch: `feat/always-on-agent-v1` | Baseline Tag: `archive/legacy-novel-v0.5.5-baseline` | Updated: `2026-12-26`

## Stage 0 — Baseline Archive, Isolation & Workspace Scaffold

- [x] Install Rust GNU toolchain (`stable-x86_64-pc-windows-gnu`, `rustc 1.101.0`, reusing MinGW `gcc 16.2.0`)
- [x] Back up legacy SQLite DB snapshots externally with SHA-256 verification (`legacy_generalagent_backup/20261226/manifest.sha256.txt`)
- [x] Create local baseline tag `archive/legacy-novel-v0.5.5-baseline` and branch `feat/always-on-agent-v1`
- [x] Archive legacy `README.md` (`README.legacy-novel.md`) and `AGENTS.md` (`docs/wiki/legacy/AGENTS.legacy-novel.md`)
- [x] Create 4 top-level docs (`roadmap.md`, `design.md`, `action_tracking.md`, `README.md`) and slim `AGENTS.md` (`<16 KB`)
- [x] Scaffold isolated workspace (`crates/`, `services/ga-gateway/`, `services/presidio-worker/`, `web/`, `skills/`, `eval/`)
- [x] Run Stage 0 DoD verification suite (`cargo check` PASS, `cargo test` 4/4 PASS, `go build ./...` PASS, `eval/check_stage0.py` PASS: `AGENTS.md=5007B`, `15` constitutional cases, legacy dirs intact)
- [x] Commit Stage 0 locally on `feat/always-on-agent-v1` (no remote push)

## Stage 1 — Minimal Self-Bootstrapping RSI Seed (Next)

- [ ] `ga-core`: 3 Fail-Closed constitutional gates + SHA-256 hash-chained flight recorder + pure state machine + `proptest` + SQLite WAL (epoch lease, 2-table hypothesis graph, 4-dim snapshot)
- [ ] `ga-daemon`: `agy.EXE v1.6.4` CLI adapter + `claude/codex` single-hop cage + minimal Meta-Harness seed loop
- [ ] `ga-tray` & `ga-cli`: `.lnk` autostart, `<10 ms` halt hotkey, 3-crash `.lkg.exe` rollback
- [ ] Autonomous smoke test: 1 defect auto-repaired & promoted + 1 unsafe/regressing candidate rejected into `refuted_hypothesis`

## Stage 2 — Co-Run Pass #1 (Human + Seed)

- [ ] Co-run 1: `services/ga-gateway` Telegram bot (RFC 822 envelopes, 1s Ack)
- [ ] Co-run 2: `odco` federated KB query against `xagent`
- [ ] Co-run 3: First `Presidio + 4090` Lane B redaction relay -> `agy.EXE` -> `VaultMap` restore
- [ ] Capture `>= 3` golden trajectories and `>= 10` permanent `eval/` regression cases

## Stage 3 — Seed-Driven Autonomous Build & Optimization

- [ ] Mission 3.1: Privacy armor (50 red-team cases, 0 leaks, `>=99%` restore) + 4090 20.4 GB pool + Lane C heavy harness
- [ ] Mission 3.2: Full L2 memory + `odco` crystallization bridge + 20 TB Drive encrypted cold archive
- [ ] Mission 3.3: Embedded `web/` UI + Capability Bus + L3 4-tier crawl + `untrusted_data` sanitizer + Stall/KV-Cache breakers

## Stage 4 — Autonomous RSI Flywheel & Optional Plugins

- [ ] AutoFA, dual-timescale HarnessWeaver, RRSI regularization, NavRSI 4D Pareto, Leave-One-Out ablation, external benchmarks
- [ ] Optional: WA/WeChat/IMAP draft-only, Rust ONNX NER merge (5 processes), Machine B `Z:\ca-ts` activation, Target A L4 self-edits

## Active Risks & Notes

| Risk | Status | Mitigation |
|---|---|---|
| `rustup` Windows self-update hiccup (`1.29.3 -> 1.29.4`) | Low / Benign | `rustc 1.101.0` & `cargo 1.101.0` already installed and working cleanly |
| `agy.EXE` auth/quota interruption | Tracked | Fail-Closed failover to `claude`/`codex` CLI or local Lane C 4090 |
| `Z:\` SMB hang on main thread | Tracked (Stage 1) | Dedicated blocking thread pool + 3s hard timeout |
