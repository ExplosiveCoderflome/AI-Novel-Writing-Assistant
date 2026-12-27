# Stage 1 Runtime Contracts & Verified Invariants

> Verified empirically on `feat/always-on-agent-v1` (2026-12-26, Machine A Windows GNU toolchain).

## 1. Verified `agy.EXE v1.6.4` Non-Interactive Contract

- Binary path: `C:\Users\lilin\AppData\Local\agy\bin\agy.EXE` (override via `GA_AGY_BIN`).
- Required flag syntax:
  ```text
  agy.EXE --disable-slash-commands --output-format json --json-schema <schema_file> --print-timeout <secs>s [--model <m>] [--effort <e>] --print=<prompt>
  ```
  - **Important**: Prompt MUST be attached directly via `--print=<prompt>` (not passed as a trailing positional argument after boolean flags).
- Verified stdout JSON envelope fields:
  - `conversation_id`, `status` (`"SUCCESS"`), `response`, `duration_seconds`, `num_turns`, `structured_output`, `json_schema`, `usage` (`input_tokens`, `output_tokens`, `thinking_tokens`, `cache_read_tokens`, `total_tokens`).
- Failover chain behind `VirtualModelAdapter` (`CapabilitySlot::OnlineFrontier`): `AgyCli` -> `ClaudeCli` -> `CodexCli`.

## 2. `crates/ga-core` 5 Orthogonal Submodules

| Module | Responsibility | Key Invariants |
|---|---|---|
| `constitution/` | 3 Fail-Closed walls + NOCA HMAC + TOAST taint + `DecisionSink` | Constitutions 1/2/3 cannot be overridden even by a valid `ApprovalToken`; tainted privileged ops require valid payload-bound HMAC token |
| `ledger/` | Append-only SHA-256 hash-chained `FlightRecorder` | `O_APPEND` + `sync_data()`; `verify_chain()` catches 1-byte mutation, deleted lines, reordering, and broken `prev_hash` |
| `fsm/` | Pure `(KernelState, KernelEvent) -> (KernelState, Vec<KernelEffect>)` | P0 halt supremacy; P1 reserve protected; 4-step Stop-Early Guard (`L1->L2->L3->L4`); `InfraFault` isolated from 3-strike `CognitiveFault`; 3-tick stall breaker (`proptest` 1,000 cases) |
| `durable/` | Append-only SQLite WAL (`synchronous=FULL`) | Monotonic epoch leases; 4-dim snapshots; `hypotheses` Brier calibration fields (`prior_confidence`, `falsification_condition`, `brier_score`); `FADE` win/loss balanced replay |
| `scope_guard/` | `MutationScope` + SHA-256 tree lock + `CasWriteGuard` | Blocks edits outside single-variable scope and catches protected-path tampering (`eval/`, `constitution/`, `scope_guard/`, `ledger/`) even when OS read-only bits are cleared |

## 3. Release Binaries & Empirical Stage 1 Metrics

- Release sizes (`stable-x86_64-pc-windows-gnu`, `rustc 1.101.0`, MinGW `gcc 16.2.0`):
  - `ga-tray.exe`: `1.56 MB` (`< 10 MB` budget)
  - `ga-daemon.exe`: `4.58 MB` (`< 60 MB` budget)
  - `ga-cli.exe`: `4.19 MB`
- Runtime guards verified:
  - 3-crash-in-30s auto-rollback to `ga-daemon.lkg.exe`: `PASS` (`lkg_healthy=true`, `ga-tray` direct halt `0.301 ms`)
  - Loopback HTTP `/halt` (`internal_us=1`): warm `1.953 ms` (`< 10 ms`; cold first-connect `79.174 ms`)
  - Hash-chain tamper verifier: real ledger `VERIFY_OK entries=4`; 1-byte tamper `VERIFY_FAIL` at `seq 1`
- 3-part real ignition test results:
  1. Live `agy.EXE v1.6.4` autonomous evolution on `skills/log-triage/triage.py`: **`promoted`** (`dev: 0.25 -> 1.000`, `blind: 0.125 -> 0.875`, `regressed=false`, `brier_score=0.0064`, zero leaked worktrees).
  2. Hardcoded/regressing candidate (`dev=1.0`, dict cheat): **`rejected`** by blind AST anti-hardcoding guard (`blind_pass_rate=0.000`, `regressed=true`, `brier_score=0.81`, archived as `refuted_hypothesis`).
  3. Simulated rogue worker clearing read-only bit and tampering `eval/README.md`: **`rejected`** by SHA-256 tree lock (`modified:eval/README.md`, diff archived in `.ga-data/rejected_diffs/`).
