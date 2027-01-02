# GeneralAgent (Always-On v2.18.1) — Deployment & Operations Runbook

> Status: **Active (`v2.18.1`, `2027-01-02`)** | Target Host: **Machine A** (Windows 11, `i9-14900KF`, `64 GB RAM`, `RTX 4090 24 GB`)

## 1. Host Prerequisites

| Dependency | Requirement | Notes |
| :--- | :--- | :--- |
| Rust Toolchain | `stable-x86_64-pc-windows-gnu` | Reuses MinGW `gcc` (verified on `rustc 1.101.0`) |
| Go | Go 1.22+ | Builds `services/ga-gateway/ga-gateway.exe` |
| Python | Python 3.12 | Used by `presidio-worker`, eval suites, and `SkillOpt` adapters |
| Ollama | Local loopback `127.0.0.1:11434` | Set `OLLAMA_FLASH_ATTENTION=1` and `OLLAMA_KV_CACHE_TYPE=q8_0` |
| Local Models | `embeddinggemma-2:latest`, `gemma4:e4b`, `gemma4:26b`, `nimble-v3:9b-q8_0`, `ovisocr3:latest` | Optional refusal ladder head: `gemma4-31b-heretic`, `bonsai-2:27b` |
| Online CLI (Optional) | `agy.EXE` (primary), `claude.exe`, `codex.exe` | Used by Lane B privacy-stripped relay; falls back locally on refusal |

## 2. First-Time Build & Runtime Provisioning

```powershell
Set-Location c:\Users\lilin\GeneralAgent

# 1) Build Rust workspace release binaries (ga-daemon, ga-tray, ga-cli)
cargo build --release

# 2) Build Go channel gateway
Set-Location services/ga-gateway
go build -o ga-gateway.exe ./cmd/ga-gateway
Set-Location ../..

# 3) Provision read-only embeddable Python 3.12 for Tier 2 Zero-Cap AppContainer
python scripts/setup_appcontainer_python.py
```

`setup_appcontainer_python.py` downloads official Python 3.12.8 embeddable zip into `.ga-data/runtimes/python-embed/` and applies read/execute-only ACL `*S-1-15-2-1:(OI)(CI)(RX)`.

## 3. Process, Port & Secret Boundary Map

### Resident Processes (Machine A)
| Process | Address / Role | Lifecycle Owner |
| :--- | :--- | :--- |
| `ga-tray.exe` | Win32 tray, Startup `.lnk`, `Ctrl+Alt+Shift+H` kill switch, 3-crash/30s `.lkg.exe` rollback | Owner logon / WMI detach |
| `ga-daemon.exe` | `127.0.0.1:18790` (control API + embedded Web UI + `SkillOpt` + `mcp-gateway`) | Supervised by `ga-tray.exe` |
| `presidio-worker` | `127.0.0.1:18791` (CPU-only NER worker, 0 GB VRAM) | Supervised by `ga-tray.exe` |
| `ga-gateway.exe` | `127.0.0.1:18792` (Telegram bot + read-only feed/IMAP observers) | Supervised by `ga-tray.exe` |
| `secretless_proxy` | `127.0.0.1:18793` (in-process L7 credential proxy, RFC 8707 audience binding) | Embedded in `ga-daemon.exe` |
| `ollama.exe` | `127.0.0.1:11434` (RTX 4090 model pool) | Host service |

### Local Secret & Policy Files (Never Commit or Upload Plaintext)
- `.ga-data/control.token` — loopback `X-GA-Token` auth secret
- `.ga-data/approval_hmac.key` — NOCA HMAC-SHA256 signing key
- `.ga-data/backup.key` — daily `.gabak` `AES-256-GCM` key
- `.ga-data/vault_map.key` & `vault_map_*.enc` — encrypted local `VaultMap` stores
- `.ga-data/corp_terms.local.txt` — local corporate DLP term dictionary

## 4. Environment Variables

| Variable | Component | Purpose |
| :--- | :--- | :--- |
| `GA_OLLAMA_URL` | `ga-daemon` | Loopback Ollama URL (default `http://127.0.0.1:11434`; non-loopback rejected) |
| `GA_LOCAL_REFUSAL_CHAIN` | `ga-daemon` | Override local 4090 refusal fallback ladder |
| `GA_SKILLMARTS_ROOT` | `ga-daemon` | Override `SkillMarts` read-only root path |
| `GA_XAGENT_ROOT` | `ga-daemon` | Override `xagent` root path |
| `GA_TELEGRAM_BOT_TOKEN` / `TELEGRAM_BOT_TOKEN` | `ga-gateway` | Telegram bot token |
| `GA_TELEGRAM_OWNER_CHAT_ID` | `ga-gateway` | Sole authorized Telegram owner chat ID |
| `GA_BG_FEEDS_BIN` | `ga-gateway` | Optional override path for `bg-feeds.exe` |
| `GA_FEED_URLS` | `ga-gateway` | Standby comma-separated RSS feed URLs |
| `GA_IMAP_HOST`, `GA_IMAP_PORT`, `GA_IMAP_USER`, `GA_IMAP_PASS`, `GA_IMAP_MAILBOX`, `GA_IMAP_DRAFTS_FOLDER`, `GA_IMAP_POLL_SECS` | `ga-gateway` | Standby read-only/draft-only IMAP adapter |
| `GA_IP_PASSPHRASE` | `ga-daemon ip-*` | Passphrase read from env var only (never passed on CLI argv) |

## 5. Single-Instance Detached Launch & Zero-Lock Upgrade

Always launch **`ga-tray.exe` only** via `Win32_Process.Create` so it survives shell exit and supervises single instances of `ga-daemon.exe` and `ga-gateway.exe` without duplicates.

```powershell
# Launch detached (PowerShell 5.1/7+)
Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
  CommandLine = '"C:\Users\lilin\GeneralAgent\target\release\ga-tray.exe" --repo-root "c:\Users\lilin\GeneralAgent" --data-dir "c:\Users\lilin\GeneralAgent\.ga-data"'
}

# Verify exactly 1 instance each + daemon health
Start-Sleep -Seconds 2
Get-Process ga-tray, ga-daemon, ga-gateway | Select-Object Name, Id
$tok = (Get-Content c:\Users\lilin\GeneralAgent\.ga-data\control.token -Raw).Trim()
Invoke-RestMethod http://127.0.0.1:18790/health -Headers @{'X-GA-Token'=$tok}
```

### Zero-Lock Upgrade Procedure
1. Stop resident processes cleanly:
   `Stop-Process -Name ga-tray,ga-daemon,ga-gateway -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 600`
2. Rebuild: `cargo build --release` (and `go build` if `services/ga-gateway` changed).
3. Relaunch `ga-tray.exe` via `Win32_Process.Create` above.
4. Verify single PIDs + `/health`, then refresh the pinned capability catalog if skills/experts changed:
   ```powershell
   $tok = (Get-Content c:\Users\lilin\GeneralAgent\.ga-data\control.token -Raw).Trim()
   Invoke-RestMethod http://127.0.0.1:18790/capabilities/refresh -Method Post -Headers @{'X-GA-Token'=$tok;'Content-Type'='application/json'} -Body '{}'
   ```

## 6. Backup, Disaster Recovery & Cross-Machine IP Migration

### Daily Encrypted Cold Backup (`.gabak`)
Includes SQLite state, ledgers, `capabilities/decision_history.jsonl`, and `capabilities/intake/`; excludes all secret keys and `corp_terms.local.txt`.
```powershell
.\target\release\ga-daemon.exe backup --data-dir .\.ga-data
.\target\release\ga-daemon.exe backup-verify --archive <file.gabak> --data-dir .\.ga-data
.\target\release\ga-daemon.exe backup-export-key --data-dir .\.ga-data
.\target\release\ga-daemon.exe backup-restore --archive <file.gabak> --key-hex <hex> --target <dir>
```

### Off-Site Cross-Machine IP Bundle (`GAIPV2`)
Packages `GeneralAgent` state + `xagent` experts (excluding `book_vault`) + `my-agent-brain/core/` using `PBKDF2-HMAC-SHA256` (600,000 iters) + `zstd` + `AES-256-GCM`, strips `corp_internal` entries, and templates `${HOME}` paths for cross-machine rebinding. Store `.gaip` and passphrase separately.

```powershell
# Export
Set-Location c:\Users\lilin\GeneralAgent
$s = Read-Host "Passphrase" -AsSecureString; $env:GA_IP_PASSPHRASE = [Net.NetworkCredential]::new('', $s).Password
.\target\release\ga-daemon.exe ip-bundle --dest .\.ga-data\ip_bundles --passphrase-env GA_IP_PASSPHRASE; Remove-Item Env:\GA_IP_PASSPHRASE

# Verify & Restore on target machine
Set-Location c:\Users\lilin\GeneralAgent
$s = Read-Host "Passphrase" -AsSecureString; $env:GA_IP_PASSPHRASE = [Net.NetworkCredential]::new('', $s).Password
.\target\release\ga-daemon.exe ip-verify --archive <file.gaip> --passphrase-env GA_IP_PASSPHRASE
.\target\release\ga-daemon.exe ip-restore --archive <file.gaip> --target <dest_dir> --passphrase-env GA_IP_PASSPHRASE; Remove-Item Env:\GA_IP_PASSPHRASE
```

## 7. Operational Runbooks & Troubleshooting

| Symptom / Event | Action |
| :--- | :--- |
| Emergency stop | Press `Ctrl+Alt+Shift+H`, send `/halt` in Telegram, or run `ga-cli halt` (`<10 ms`, zero LLM). Recover with `POST /resume`. |
| Verify audit chain integrity | Run `.\target\release\ga-cli.exe verify-log` (detects 1-byte tamper or deleted line in `flight_recorder.jsonl`). |
| High RTX 4090 VRAM pressure | Check `GET /gpu` with `X-GA-Token`, or run `.\target\release\ga-daemon.exe gpu-yield` to unload resident Ollama models. |
| Duplicate `ga-gateway.exe` | Stop all `ga-tray,ga-daemon,ga-gateway` and relaunch **only** `ga-tray.exe`. |
| `Z:\` SMB stall | Use local read-cache under `C:\Users\lilin\z-cache\repos\` (synced via `z-drive-cache-sync`); daemon enforces 3s SMB timeouts. |
| `Skill` tamper block (`ERR_SKILL_TAMPER_DETECTED`) | Inspect changed `SKILL.md` before calling `POST /capabilities/refresh` to re-pin. |
| `my-agent-brain` / `xagent` sync | Laptop `ca-ts` reads `Z:\ca-ts\.runner\experts\consulting_slide_craft\`; mirror updated `expert_pack.json` without running git on `Z:\`. |
