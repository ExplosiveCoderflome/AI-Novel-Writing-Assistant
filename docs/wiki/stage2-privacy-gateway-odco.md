# Stage 2 Contracts — Privacy Belt, Telegram Gateway & `odco` Federated KB

> Verified empirically on `feat/always-on-agent-v1` (2026-12-26, Machine A).

## 1. Lane B Privacy Belt (`presidio-worker` + `ga-core::privacy` + `ga-daemon::privacy_relay`)

- **Local CPU NER worker**: `services/presidio-worker/worker.py` (isolated `uv` venv at `services/presidio-worker/.venv`, `0 GB` VRAM, loopback `127.0.0.1:18791`).
  - **Fail-Closed**: returns HTTP `503` on `/health` and `/analyze` if `presidio_analyzer` or `en_core_web_sm` fails to initialize.
  - **Inherited `OntologyAgent 5c8e750` allowlist**: exempt structural keys, `sha256:...`, `onto::...`, and public technical terms (`Rust`, `SQLite`, `RFC 822`, etc.).
  - Steady-state latency: `4.249 ms` (first-call cold: `91.704 ms`).
- **Rust kernel module**: `crates/ga-core/src/privacy/mod.rs`
  - Combines external Presidio spans + Rust Aho-Corasick (`corp_terms`) + deterministic secret/PII scanners.
  - `VaultMap` persists strictly locally using **AES-256-GCM** (`nonce[12] || ciphertext+tag`); 1-byte flip fails closed.
  - `egress_dlp_check()` blocks outbound calls if any vault plaintext, corp term, or secret pattern leaks.
  - `ConfidenceGate` (`max(p0) >= 0.90`) and `SemanticCache` (strictly `read_only && Sensitivity::Public`).
- **Ollama 4090 resident pool env**: `OLLAMA_FLASH_ATTENTION=1` and persistent user env `OLLAMA_KV_CACHE_TYPE=q8_0`; verified live `embeddinggemma-2:latest` (`768` dims), `nimble-v3:9b-q8_0`, `gemma4:e4b`, `ovisocr3:latest`.

## 2. Go Telegram Gateway (`services/ga-gateway`)

- Pure stdlib Go binary (`ga-gateway.exe`, `10.25 MB`, gitignored).
- Environment variables for live polling:
  - `GA_TELEGRAM_BOT_TOKEN` (or `TELEGRAM_BOT_TOKEN`)
  - `GA_TELEGRAM_OWNER_CHAT_ID` (numeric owner Telegram chat ID)
- Guarantees:
  - RFC 822 `Message-ID` / `In-Reply-To` / `Subject` envelopes.
  - `Command` vs `<untrusted_data>` `Observation` (`tainted=true` for non-owner or forwarded messages).
  - Constitution 3: `SendToOwner()` blocks any non-owner `chat_id`; `DraftOnlyMailbox` compiles `SaveDraft()` only (no `Send()`).
  - Empirical `--self-test` vs live `ga-daemon`: `ack_latency_ms = 1.023 ms`, `pyramid_runes = 272` (`<= 450`), `third_party_blocked = true`, `forwarded_tainted = true`.

## 3. Read-Only `odco` Federated KB Bridge (`crates/ga-daemon/src/odco_client.rs`)

- Fail-Closed allowlist: `odco_list_kbs`, `odco_query_kb`, `odco_read_chunk_full`, `odco_graph_explore`, `odco_verify_claims`. Any write or unknown tool returns `OdcoError::WriteToolBlocked`.
- Transports:
  - HTTP JSON-RPC 2.0 via `GA_ODCO_RPC_URL` + optional `GA_ODCO_TOKEN`.
  - Local stdio MCP fallback (`python -m adapters.mcp_server` in `GA_ODCO_REPO`, default `Z:\OntologyAgent`).
- Live Co-Run 3 query on `kb_id="x"` (`ontology_id="x_open"`): `150.93 ms`, 3 evidence chunks with clickable `studio_url` citations.

## 4. Stage 2 Fuel Recorded

- 3 golden trajectories: `eval/golden/stage2_golden_trajectories.json`.
- 12 permanent regression invariants: `eval/invariants/stage2_privacy_gateway_cases.json` + unattended replay runner `eval/dev/stage2_regression_suite.py`.
