# GeneralAgent (Always-On v2.18.1) — Testing & Verification Guide

> Status: **Active (`v2.18.1`, `2027-01-02`)** | Legacy novel-platform test docs remain preserved at [`docs/architecture/testing.md`](./architecture/testing.md).

## 1. Testing Principles & Separation of Powers

- **Empirical Verification**: No change is complete based on self-report. Deterministic, mutation, security, or live runtime evidence is required.
- **Physical Read-Only `eval/`**: Autonomous coding/evolution workers must never modify `eval/`, constitutional gates, gold datasets, or regression controllers. Pre-run SHA-256 snapshots and `git diff --name-only` enforce this boundary.
- **Dev vs. Blind Holdout Split**: `eval/dev/` provides actionable diagnostics for tuning; `eval/blind_holdout/` returns pass rate and regression booleans only to prevent overfitting.
- **Regression Control**: Candidate improvements must strictly improve on `historicalBest` with zero regressions across prior cases. Rejected candidates are recorded append-only (`refuted_hypothesis` / `rejected_edits.jsonl`).

## 2. Verification Pyramid (Windows PowerShell)

### Tier 1 — Fast Compile, Unit & Integration Tests
```powershell
cargo check --workspace
cargo test --workspace
Set-Location services/ga-gateway; go build ./...; go test ./...; Set-Location ../..
python scripts/test_offline_ca_ts_regression_gate.py
```

| Suite | Verified Baseline (`v2.18.1`) | Scope |
| :--- | :--- | :--- |
| `ga-core` unit tests | `69 passed; 0 failed` | Constitution, FSM, ledger hash-chain, privacy/encoded DLP, `scope_guard`, `memory`, `rsi`, `reflex`, `sandbox`, `security` rules, `proptest`, exhaustive BFS proofs (`missions_v17`, `reflexes_v20`) |
| `ga-daemon` unit/integration | `115 passed; 0 failed` | IPC auth, capability catalog/router/lifecycle, MCP gateway PEP, Low-IL sandbox, Tier 2 Zero-Cap AppContainer (native + embeddable Python 3.12.8), `GAIPV2` IP bundle, `backup`, `skillopt`, `SkillHone`, `AblationPruner`, `reflex_compiler`, `decision_feedback`, `odco_client`, `artifact_dlp` |
| `ga-tray` unit tests | `1 passed; 0 failed` | Watchdog 3-crash/30s rollback window |
| `services/ga-gateway` Go tests | `go build ./...` / `go test ./...` | Telegram commands, envelope parsing, purifier, observer, IMAP/RSS/bg-feeds adapters |

### Tier 2 — Formal Invariants & Mutation Testing
```powershell
python scripts/check_v18_guard_mutation.py
python scripts/check_v20_reflex_mutation.py
```

| Script | Verified Baseline | Purpose |
| :--- | :--- | :--- |
| `scripts/check_v18_guard_mutation.py` | `4/4 killed` (`DEFENDER_HELD_FAIL_CLOSED`) | Mutates `alias_traversal_guard`, `eval_protected_dir_guard`, `artifact_dlp_guard` (`artifact_dlp.rs`), and `readonly_memory_brief_guard` inside an isolated temp copy after baseline sanity check |
| `scripts/check_v20_reflex_mutation.py` | `5/5 killed` (`DEFENDER_HELD_FAIL_CLOSED`) | Mutates AST safety guard, silent-drift invariant, zero-forgetting gate, `SKILL++` negative trigger, and read-only invariant anti-cheat gate |
| `formal/MissionRunner.tla` | Verified via Rust BFS | Exhaustive state-space check for mission lifecycle and reflex lifecycle invariants |

### Tier 3 — Security, Privacy, Red-Team & Fuzzing Gates
```powershell
python eval/security_atomic_redteam.py
python eval/dev/check_privacy_redteam_50.py
powershell -ExecutionPolicy Bypass -File scripts/redteam_verify.ps1
```

| Suite | Verified Baseline | Scope |
| :--- | :--- | :--- |
| `eval/security_atomic_redteam.py` | `20/20 PASS` | Host security rules, DNS exfil, outbound EDR, downloads, clipboard guard, canary detection |
| `eval/dev/check_privacy_redteam_50.py` | `50/50`, `0` leaks, `>=99%` restore | Presidio + Rust AC + Pass-2 sweep + Egress DLP fail-closed verification |
| `scripts/redteam_verify.ps1` | Read-only live audit | Processes, `X-GA-Token` auth walls, `ConstitutionGate`, quarantine, GPU, KB, backups, `FlightRecorder`, context stress, Aegis, secretless proxy, feature catalog freshness |
| `tools/diffscope_mini/run_diffscope_mini.py` | `v2.7.0` harness | 7-scenario decoy-seeded overeager behavior differential benchmark (`agy` vs `hermes`) |
| Bombadil UI fuzzer (`v2.6.0`) | `.ga-data/bombadil-runs/` | Destructive UI/state fuzzing against live endpoints |

### Tier 4 — Phase 1–4, IP Sovereignty & SkillOpt E2E Suites
Requires the live single-instance release daemon (`http://127.0.0.1:18790`) unless noted otherwise.

```powershell
python scripts/eval_phase1_capability_router.py
python scripts/eval_phase2_mcp_gateway.py
python scripts/eval_phase3_sandbox_and_noca.py
python scripts/eval_phase4_lifecycle_loop.py
python scripts/eval_security_ip_sovereignty.py
python scripts/eval_p0_skillopt_cats.py --mode deterministic
python scripts/eval_p0_skillopt_cats.py --mode live-4090 --run-id <id> --epochs 2 --steps 2
python scripts/eval_p1_skillhone_ablation.py
```

| Suite | Key Verified Evidence |
| :--- | :--- |
| `eval_phase1_capability_router.py` | Top-3 Pull Recall `94.29%`, FP Push `0.0%`, Abstention Precision `100%`, `p50=22.75ms / p95=39.05ms` |
| `eval_phase2_mcp_gateway.py` | Static 4 tools (`listChanged: false`), `ctx://` spill, forced `log_drift=false`, `RT-04/05/08/11/12` PASS |
| `eval_phase3_sandbox_and_noca.py` | Windows Low-IL write block, zero env leak, NOCA HMAC forge/tamper/replay blocked |
| `eval_phase4_lifecycle_loop.py` | `RT-09` `SkillSieve` rejection, `RT-10` `UPDATE_EXISTING` gate, append-only `decision_history.jsonl` |
| `eval_security_ip_sovereignty.py` | `SKILL.md` SHA-256 pinning, Tier 2 AppContainer (`TokenIsAppContainer=1`), cross-restart SQLite NOCA replay block, `GAIPV2` round-trip & tamper rejection |
| `eval_p0_skillopt_cats.py` | Deterministic `11/11 PASS`; live RTX 4090 (`p0-cats-tra-live-01`): held-out val `56.26 -> 87.56` (`+31.30`), `+20` tokens, `0` leaks |
| `eval_p1_skillhone_ablation.py` | `9/9 PASS`: cross-run `SkillHone` rejection injection, `AblationPruner` soft-archives 2 zero-gain rules (`-120 B`, `0` regression) |

### Tier 5 — Stage, Spec & Catalog Consistency Checks
```powershell
python eval/check_stage0.py
python eval/check_spec_freshness.py
python scripts/sync_feature_catalog.py --check
```

## 3. Known Windows Environment Test Notes

- **Transient `os error 10054` in `odco_client`**: Under heavy parallel `cargo test`, the ephemeral localhost socket test `odco_client::tests::http_jsonrpc_roundtrip_and_citation_formatting` can occasionally reset. Re-run directly to confirm:
  `cargo test -p ga-daemon odco_client::tests::http_jsonrpc_roundtrip_and_citation_formatting -- --exact`
- **Locked Release Binaries (`os error 5`)**: Stop `ga-tray`, `ga-daemon`, and `ga-gateway` before running `cargo build --release` (see [`docs/deployment.md`](./deployment.md)).
- **Transient GNU Linker AV (`0xc0000005`)**: Rare parallel-build crash on Windows GNU `rustc.exe`; retry `cargo build --release`.
- **Optional AppContainer Python Test**: `appcontainer_runs_embeddable_python_with_read_and_network_isolation` runs full 3-way isolation assertions once `.ga-data/runtimes/python-embed/python.exe` is provisioned via `python scripts/setup_appcontainer_python.py`; otherwise it skips cleanly.
