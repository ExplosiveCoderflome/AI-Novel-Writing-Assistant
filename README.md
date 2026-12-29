# GeneralAgent (Always-On v1.0)

Local Windows PC **Always-On Recursive Self-Improvement (RSI) Assistant** built on a lean **Rust + Go + Python + RTX 4090** architecture, with deterministic Fail-Closed constitutional safety walls and self-bootstrapping evolution.

> **Legacy Notice**: The previous AI novel/drama platform baseline (`v0.5.5`) is preserved untouched in `client/`, `server/`, `desktop/`, and `shared/`, tagged at `archive/legacy-novel-v0.5.5-baseline`. Its original README is archived at `README.legacy-novel.md`.

## Key Documents

- [`docs/wiki/features.md`](./docs/wiki/features.md) — Living Feature Directory (generated from `web/features.json`; also live at `GET /features`, Web UI, and Telegram `/features`)
- [`roadmap.md`](./roadmap.md) — RSI self-bootstrapping plan (Stage 0 -> Stage 4)
- [`design.md`](./design.md) — Frozen v1.0 architecture (Layers 01–06, L3 Internet, 6-process budget)
- [`action_tracking.md`](./action_tracking.md) — Live stage checklist, DoD evidence & risk register
- [`AGENTS.md`](./AGENTS.md) — Slim engineering & constitutional guardrails (`<16 KB`)
- [`eval/README.md`](./eval/README.md) — Physical read-only verifier & Separation-of-Powers contract

## Workspace Structure

```text
crates/     Rust Workspace (ga-core, ga-daemon, ga-tray, ga-cli)
services/   Go channel gateway (ga-gateway) & Python NER worker (presidio-worker)
web/        Embedded lightweight static Web UI
skills/     Progressive-disclosure skills (L0 <= 3 KB)
eval/       Read-only invariants, red-team cases & regression checks
```

## Quick Verification (Stage 0)

```powershell
cargo check --workspace
cargo test --workspace
Set-Location services/ga-gateway; go build ./...
python eval/check_stage0.py
```

## Status

- **Current Version**: Always-On `v1.8.0` (QA-Verified Mission Delivery Center: `hermes` + `agy`, Allowlisted Workspaces, Read-Only Memory Brief, DLP File Delivery, Structured Recipes, Formal TLA+, Guard-Mutation CI, Ablation Benchmark)
- **Primary Online Brain**: Local `agy.EXE v1.6.4` CLI subscription (`claude`/`codex` failover; Lane C pure-local RTX 4090 `gemma4:e4b`)
- **Feature & Task Lookup**: Open `http://127.0.0.1:18790`, read [`docs/wiki/features.md`](./docs/wiki/features.md), or send `/do`, `/recipe`, `/missions`, `/features` (`功能列表`), `/jobs` (`定时任务`), `/brain` (`待审提案`) in Telegram
