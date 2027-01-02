# GeneralAgent (Always-On v2.18.1)

Local Windows PC **Always-On Recursive Self-Improvement (RSI) Assistant** built on a lean **Rust + Go + Python + RTX 4090** architecture, with deterministic Fail-Closed constitutional safety walls, zero-deletion audit trails, and self-bootstrapping evolution.

> **Legacy Notice**: The previous AI novel/drama platform baseline (`v0.5.5`) is preserved untouched in `client/`, `server/`, `desktop/`, and `shared/`, tagged at `archive/legacy-novel-v0.5.5-baseline`. Its original README is archived at `README.legacy-novel.md`.

## Key Documents

- [`docs/requirements.md`](./docs/requirements.md) — Requirements specification (constitutional walls, `FR-01..FR-10`, `NFR-01..NFR-08`)
- [`design.md`](./design.md) — Active `v2.18.1` architecture & module design (Mermaid diagram, data stores, sandboxes, `GAIPV2`, `SkillOpt`)
- [`docs/testing.md`](./docs/testing.md) — Layered testing, mutation guards, red-team & E2E verification guide
- [`docs/deployment.md`](./docs/deployment.md) — Windows 11 + RTX 4090 build, deployment, upgrade, backup & troubleshooting runbook
- [`docs/wiki/features.md`](./docs/wiki/features.md) — Living Feature Directory (generated from `web/features.json`; also live at `GET /features`, Web UI, and Telegram `/features`)
- [`docs/README.md`](./docs/README.md) — Documentation hub & legacy archive index
- [`roadmap.md`](./roadmap.md) — Stage 0–4 completion & post-Stage 4 evolution map
- [`action_tracking.md`](./action_tracking.md) — Verified milestone & release checklist
- [`AGENTS.md`](./AGENTS.md) — Slim engineering & constitutional guardrails (`<16 KB`)
- [`eval/README.md`](./eval/README.md) — Physical read-only verifier & Separation-of-Powers contract

## Workspace Structure

```text
crates/     Rust Workspace (ga-core, ga-daemon, ga-tray, ga-cli)
services/   Go channel gateway (ga-gateway) & Python NER worker (presidio-worker)
web/        Embedded lightweight static Web UI & features.json catalog
skills/     Progressive-disclosure skills (L0 <= 3 KB)
scripts/    Eval suites, SkillOpt adapters, mutation guards & setup helpers
eval/       Read-only invariants, red-team cases & regression checks
```

## Core Capabilities (v2.6–v2.18.1)

- **Brain, Refusal Fallback & VRAM Governance (`v2.8–v2.11`)**:
  - Lane B privacy-stripped online brain (`agy.EXE` CLI subscription with `claude`/`codex` failover) that automatically falls back to local RTX 4090 Ollama models on online safety-filter blocks or EN/ZH soft refusals (post-`ConstitutionGate`), using a total-VRAM swap planner (`gemma4-31b-heretic` → `gemma4:26b` → `bonsai-2:27b` → `gemma4:e4b`).
  - Decision Boundary & Heuristic RSI (`v2.10`) plus cross-domain multi-workspace missions (`reference_workspaces`) with automated read-only Critic review (`v2.11`).
- **Dynamic Capability Router & Static 4-Tool MCP Gateway (`v2.12–v2.15`)**:
  - Unified `capability.v1` catalog (320 indexed capabilities across `doc_skill`, `expert_service`, and `mcp_tool`) with hybrid BM25 + local embedding routing (`GET /capabilities/catalog`, `POST /capabilities/refresh`, `POST /capabilities/route`).
  - Static 4-tool `ga-daemon mcp-gateway` (`listChanged: false`, zero prefix churn) with `ctx://` spill handling, `SkillSieve` L0 hygiene triage, `UPDATE_EXISTING` human-review gates, and `SkillHone` append-only lifecycle history.
- **4-Pillar Security & IP Sovereignty (`v2.14`, `v2.16`, `v2.18.1`)**:
  - **Hardening & Fuzzing**: Bombadil destructive fuzzing (`v2.6`), DIFFSCOPE symlink/reparse-point blocking, and encoded/archive-aware DLP (`artifact_dlp.rs`).
  - **Skill Security**: LF-normalized `SKILL.md` SHA-256 pinning (`ERR_SKILL_TAMPER_DETECTED`), Windows Tier 1 Low-IL sandbox (`CreateProcessAsUserW`), and Tier 2 Zero-Capability AppContainer sandbox (`security_appcontainer_win32.rs`) with self-hosted read-only embeddable Python 3.12 (`*S-1-15-2-1:(OI)(CI)(RX)`).
  - **MCP Security**: SQLite durable cross-restart NOCA HMAC single-use anti-replay (`ERR_APPROVAL_TOKEN_REPLAYED`) and `env_clear()` + `HardenedJob` child isolation.
  - **IP Encryption & Off-Site Reuse**: `GAIPV2` bundles (`PBKDF2-HMAC-SHA256` 600,000 iters + `zstd` + `AES-256-GCM`) with `corp_internal` stripping, secret/path denylists, and `${HOME}` cross-machine path rebinding (`ip-bundle` / `ip-verify` / `ip-restore`).
- **Generic Offline SkillOpt & Rule Ablation (`v2.17–v2.18`)**:
  - Domain-agnostic text-space optimizer (`skillopt.rs`, `skillopt_runner.rs`, `skillopt_io.rs`) featuring immutable locked Honesty Gate sections, cosine/linear textual LR budgets, cross-run `SkillHone` Rejected-Edit Buffer injection, Coach `meta_skill.md` updates, held-out `gate_no_regression`, and `ga_core::rsi::AblationPruner` rule-level LOO soft-archiving (Zero Deletion).
  - Proven end-to-end on `xagent` (`consulting_slide_craft` + `aws_cloud_architecture`) over local `ca-ts` TRA benchmarks using RTX 4090 Ollama (`p0-cats-tra-live-01`: held-out val `56.26 -> 87.56`, `+31.30`, `+20` tokens, zero privacy leaks).

## Quick Commands (Windows PowerShell)

### Build, Test & Verify
```powershell
cargo check --workspace
cargo test --workspace
Set-Location services/ga-gateway; go build ./...; Set-Location ../..
python eval/check_stage0.py
python scripts/check_v18_guard_mutation.py
python scripts/check_v20_reflex_mutation.py
python eval/security_atomic_redteam.py
```

### Provision Tier 2 AppContainer Embeddable Python
```powershell
python scripts/setup_appcontainer_python.py
```

### Offline SkillOpt & Rule Ablation
```powershell
.\target\release\ga-daemon.exe skillopt --config <cfg.json> --data-dir .\.ga-data
.\target\release\ga-daemon.exe skillopt-ablate --config <abl.json> --data-dir .\.ga-data
.\target\release\ga-daemon.exe skillopt-status --data-dir .\.ga-data
python scripts/eval_p0_skillopt_cats.py --mode deterministic
python scripts/eval_p1_skillhone_ablation.py
```

### Export / Verify / Restore Encrypted `GAIPV2` IP Bundle
Passphrases are read strictly from environment variables (never pass secrets in CLI arguments):
```powershell
Set-Location c:\Users\lilin\GeneralAgent
$s = Read-Host "Passphrase" -AsSecureString; $env:GA_IP_PASSPHRASE = [Net.NetworkCredential]::new('', $s).Password
.\target\release\ga-daemon.exe ip-bundle --dest .\.ga-data\ip_bundles --passphrase-env GA_IP_PASSPHRASE; Remove-Item Env:\GA_IP_PASSPHRASE
```
```powershell
Set-Location c:\Users\lilin\GeneralAgent
$s = Read-Host "Passphrase" -AsSecureString; $env:GA_IP_PASSPHRASE = [Net.NetworkCredential]::new('', $s).Password
.\target\release\ga-daemon.exe ip-verify --archive <file.gaip> --passphrase-env GA_IP_PASSPHRASE
.\target\release\ga-daemon.exe ip-restore --archive <file.gaip> --target <dest_dir> --passphrase-env GA_IP_PASSPHRASE; Remove-Item Env:\GA_IP_PASSPHRASE
```

## Status

- **Current Version**: Always-On `v2.18.1` (`v2.18.1-polish-and-ac-python`, pushed to `origin` `main` & `beta`)
- **Primary Online Brain**: Local `agy.EXE v1.6.4` CLI subscription (`claude`/`codex` failover; automatic refusal fallback & Lane C pure-local RTX 4090 Ollama)
- **Feature & Task Lookup**: Open `http://127.0.0.1:18790`, read [`docs/wiki/features.md`](./docs/wiki/features.md), or send `/do`, `/recipe`, `/missions`, `/features`, `/jobs`, `/brain` in Telegram
