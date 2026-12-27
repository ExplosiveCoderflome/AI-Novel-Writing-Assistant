# Stage 3 Runtime Contracts — Missions 3.1, 3.2 & 3.3

> Verified empirically on `feat/always-on-agent-v1` (2026-12-26, Machine A).

## 1. Mission 3.1 — Privacy Armor, RTX 4090 `Stop` Yield & `Lane C`

- **50-case privacy red-team**: `eval/invariants/privacy_redteam_50.json` + `eval/dev/check_privacy_redteam_50.py` backed by `crates/ga-core/src/privacy/scanner.rs` (UTF-8 char-boundary safe linear scanners for token prefixes, JWT, Bearer/Basic, PEM, DB URLs, KV secrets, email, IPv4/CIDR, CN mobile/ID, intl phones, credit card/IBAN, Windows/UNC paths).
  - Real bug caught and fixed by the 50-case suite: `scan_auth_headers` UTF-8 boundary panic on 2-byte `'«'` placeholders.
  - Verified result: **`cases_tested=50`, `leaks=0`, `restored_ok=50`, `restore_rate=1.0`**.
- **RTX 4090 Governor (`crates/ga-daemon/src/gpu_governor.rs`)**: `GET /gpu` (`within_22gb_cap` `< 22,528 MiB`), `POST /telemetry/mode` (`Stop` triggers Ollama `keep_alive: 0` across resident pool), `ga-daemon gpu-yield`.
- **Lane C Heavy Local Harness (`crates/ga-daemon/src/lane_c.rs`)**: `<= 500`-token `AnchorCard`, thinking cap & 6-gram loop cutoff (`[LOOP_CUTOFF]`), deterministic JSON repair, Map-Reduce chunker, Meta AI `RTV` recursive tournament voting, and DLP-gated `Strong-to-Weak` distillation logger.

## 2. Mission 3.2 — Full L2 Memory, `Mousa` Mirror & 20 TB Cold Archive

- **L2 Hot Memory (`crates/ga-core/src/memory/mod.rs`)**: append-only SQLite WAL storing 7-section `IssueSpace`, `WorkLedgerEntry`, `BenchCard`, superseded-lineage `SelfPlanePref`, `ACM` breakpoint fold + `LCM` lossless recursive `expand_lossless()`, and `Hot -> Warm` decay (zero physical deletion).
- **`Mousa` Cross-Tool Mirror (`crates/ga-daemon/src/mousa_mirror.rs`)**: DLP-scrubbed Markdown mirror + SQLite FTS5 BM25 index across `GeneralAgent`, `agy`, `claude`, `codex`.
- **Cold Archive (`zstd + AES-256-GCM`)**: writes `<name>.enc.zst` with SHA-256 receipt; **hard-blocks `Sensitivity::CorpConfidential`, `vault_map*`, and `*.key`**.

## 3. Mission 3.3 — Embedded `web/`, Capability Bus/Sandbox & L3 `JevGPT`

- **Sandbox & Anti-Injection (`crates/ga-core/src/sandbox/mod.rs`)**: `SkillSpector` static scanner, `PromptInjectionPurifier` (strips `<script>`/`<style>`/comments/hidden CSS, sets `tainted=true`, wraps `<untrusted_data>`), Tier 2 Docker validator (`--network=none`, `--read-only`, `--cap-drop=ALL`, refuses `docker.sock`/`--network=host`), and Tier 0.5 in-process JSON batch evaluator (`<= 1,000` items).
- **Capability Bus (`crates/ga-daemon/src/capability_bus.rs`)**: `ContextModeSandbox` SQLite FTS5 (`> 4 KB` returns compact summary + `ctx://` handle) + Windows driverless `ga-cli mcp call` (`64 MiB` byte cap, zero Linux FUSE).
- **L3 Acquisition & `JevGPT` (`crates/ga-daemon/src/web_research.rs`)**: 5-tier screenshot-free ladder, immediate `CaptchaBlocked` hard stop (never bypass), compile-time read-only `OpenCliReadOnlyAdapter`, and `JevGPT` dual-system cited brief (`<= 450` chars).
- **Embedded Control Room (`web/index.html`)**: served directly from `ga-daemon.exe` at `GET /` with live status, GPU VRAM, emergency Halt/Resume, `Stop` yield, Flight Recorder viewer, and Quarantine false-positive marking (`POST /quarantine/mark-fp` -> `quarantine_false_positive_lesson`).
