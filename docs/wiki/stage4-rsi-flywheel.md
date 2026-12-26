# Stage 4 Runtime Contracts — Core RSI Flywheel & Optional Plugins

> Verified empirically on `feat/always-on-agent-v1` (2026-12-26, Machine A).

## 1. Core RSI Engine (`crates/ga-core/src/rsi/mod.rs`)

Pure deterministic Rust module (zero I/O) providing:
- **`AutoFaClusterer`**: clusters recurring failure signatures and distills checkers obeying `SpaceXAI Lint > Docs` (`LintHook > EvalGate > SkillRule`).
- **`BrierBrake` (Upgrade `6B`)**: halts hill-climbing when `>= 2` high-confidence (`>= 0.75`) failures occur or `mean_brier > 0.35` (`n >= 4`), forcing AutoFA re-attribution.
- **`RrsiRegularizer` & `NavRsiPareto`**: penalizes LOC bloat (`0.0005/LOC`) and latency tax (`0.0002/ms`), requiring non-dominated 4-dim Pareto strict promotion (`quality`, `safety`, `speed_score`, `simplicity_score`) with zero regression.
- **`ExplorationAllocator` (Upgrade `6C`)**: reserves every 8th cycle (`12.5%`, inside `10–15%`) for fair Baseline vs Ablation exploration.
- **`AblationPruner` (`RSI-H5`)**: flags components with `marginal_gain <= 0.0` as `ArchiveCandidate` (never physically deleted).
- **`JudgeHierarchy` (Upgrade `6D`)**: requires `>= 1` passing `DeterministicCode` vote; any deterministic failure or human veto blocks promotion.
- **`HarnessWeaverCadence`**: dual-timescale scope selection halted immediately when `BrierBrake` trips.

## 2. Daemon & CLI Surface (`crates/ga-daemon/src/rsi_flywheel.rs`)

- `GET /rsi` on `127.0.0.1:18790`
- `ga-cli rsi-report [--data-dir <dir>]`
- `ga-daemon rsi-verify-flywheel [--data-dir <dir>]` (deterministic 5-round SQLite WAL + SHA-256 FlightRecorder proof)

## 3. Optional Opt-In Plugins (Explicitly Deferred Until User Activation)

1. `services/ga-gateway` expansion: WhatsApp (`whatsmeow`), WeChat, and IMAP read-only draft-only mail (never compile `send()`).
2. `presidio-worker` Rust `ort` ONNX merge into `ga-daemon.exe` (6 → 5 resident processes).
3. Remote Node Machine B (`Z:\ca-ts`, `\\IBM-69VX8J4\dev`) ~150-line `scripts/runner.mjs` activation after explicit host permission.
4. Target A L4 self-edits on `ga-daemon` source inside isolated worktrees after `>= 2` weeks of unattended soak (keeping `eval/`, `constitution/`, `scope_guard/`, and `ledger/` permanently immutable).
