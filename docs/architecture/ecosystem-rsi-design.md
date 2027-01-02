# Ecosystem Dual-Zone RSI & Heuristic Learning Architecture (`v1.0`)

> Status: **Active Phase 1 Design (`2027-01-02`)** | Companion Docs: [`design.md`](../../design.md) · [`docs/requirements.md`](../requirements.md) · [`docs/testing.md`](../testing.md) · [`docs/deployment.md`](../deployment.md)

## 1. Strategic Framing

`GeneralAgent` is not a standalone single-repo utility. It operates as the **control plane and Meta-Harness RSI engine** across an **8-repository ecosystem** governed by two hard realities:

1. **Two Windows Machines, Two GitHub Accounts**:
   - **Zone A (`local_owned`, Machine A, GitHub Account A)**: `generalagent`, `xagent`, `my-agent-brain`, `cybersecurityagent`.
   - **Zone B (`remote_share_owned`, Machine B laptop via read-write SMB `Z:\`, GitHub Account B, local offline mirror `<home>\z-cache\repos\*`)**: `skillmarts`, `ontologyagent`, `ca-ts`, `qa`.
2. **Continuous Recursive Self-Improvement (RSI) & Heuristic Learning**:
   All 8 repositories participate in a closed cybernetic loop — contributing failure traces, evaluation oracles, schemas, or domain expertise, and receiving bounded, verified improvement proposals back without weakening safety, confidentiality, or account separation.

## 2. Five Grounding Axioms (from `xagent` KB & Compiled Experts)

| # | Axiom | Grounding Source (`xagent`) | Ecosystem RSI Mechanism |
| :--- | :--- | :--- | :--- |
| 1 | **Context as Topology (One Schema, Three Jobs)** | *Context as Topology* (`arXiv:2603.27116`, *FORGE*), *EvoOntology*, *Unity Ontology* | Single `.ga-data/ecosystem_topology.v1.json` serves simultaneously as (a) navigation index, (b) agent edit-boundary mold, and (c) fail-closed validation contract — eliminating hidden hardcoded paths across crates. |
| 2 | **Metamorphic Handoff Gate** | *GraphMeta* (`arXiv:2612.51150`) | Validate cross-repo handoff edges (`xagent -> generalagent/ca-ts`, `skillmarts -> generalagent`, `ontologyagent -> generalagent`) with schema checks and equivalent-rewrite replays to catch silent drift before downstream regressions propagate. |
| 3 | **Held-Out Lift, Noise-Calibrated Budgets & Regularization** | *RSIBench* (`arXiv:2612.41450`), *Ruler-SI* (`arXiv:2612.43788`), *RRSI* (`arXiv:2609.24972`), *NavRSI*, *Proteus* | Disallow `AutoWorktree` for any repo lacking an independent `heldout_eval_cmd`. Use noise-aware early stopping and 4-dim Pareto (`quality`, `safety`, `speed`, `simplicity`) with bloat penalties. |
| 4 | **Heuristic Learning = Memory-Guided Search + Pruning** | *Meta-Harness* (`arXiv:2603.28052`), *RSI Is Scaling Search*, *HarnessEvolve*, *SkillGLoW* | Record rejected edits and laptop reviewer feedback into `SkillHone` (`decision_history.jsonl`) and `rsi_remote_decisions.jsonl` so subsequent proposals never repeat failed patterns. Run periodic LOO `AblationPruner` soft-archiving (Zero Deletion). |
| 5 | **Cybernetics, Error Budgets & Separation of Powers** | *Harness Engineering Is Cybernetics*, `sre_google` (`MM-SRW-02`, `DR-SRW-02`), `harari_info_networks` (`DR-NEX-03/05/06`), `rule_of_law_governance` (`MM-ROLJ-03`) | Enforce per-repo 4-week error budgets with `BrierBrake` freeze triggers, independent read-only judges (`qa`, `cybersecurityagent`), and one-way DLP sovereignty from `corp_isolated` to `personal_ip`. |

## 3. Eight-Repository Cybernetic Role Matrix

| `repo_id` | Ownership Zone | GitHub Account | Trust Zone | Mutation Policy | Cybernetic Role |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `generalagent` | `local_owned` | Account A | `personal_ip` | `auto_worktree` | Control plane, Meta-Harness seed, `SkillOpt`, `BrierBrake`, `FlightRecorder` |
| `xagent` | `local_owned` | Account A | `personal_ip` | `auto_worktree` | Knowledge corpus (4,799+ docs) & compiled expert services (`book_experts_mcp`) |
| `my-agent-brain` | `local_owned` | Account A | `personal_ip` | `proposal_only` | Cross-machine behavioral heuristic memory & `SkillOpt-Sleep` replay gate |
| `cybersecurityagent` | `local_owned` | Account A | `personal_ip` | `read_only_judge` | Independent adversarial security red-team judge (veto authority) |
| `skillmarts` | `remote_share_owned` | Account B | `corp_isolated` | `direct_sync_on_clean_tree` | Dynamic capability registry (`reviews.json`, `withdrawn.json`) |
| `ontologyagent` | `remote_share_owned` | Account B | `corp_isolated` | `direct_sync_on_clean_tree` | Federated schema/ontology layer (`odco`) |
| `ca-ts` | `remote_share_owned` | Account B | `corp_isolated` | `direct_sync_on_clean_tree` | Real-world delivery workbench & held-out `verifyTraSpec` benchmark oracle |
| `qa` | `remote_share_owned` | Account B | `corp_isolated` | `monotonic_proposal_only` | Independent verifier (`testagent` + `relman`); monotonic tightening only |

## 4. Simplified Dual-Zone Protocol (Direct-Sync + Laptop Claude Code Review)

Because the laptop already hosts full Git repositories reviewed natively in Claude Code under **Account B**, the primary workflow requires **zero extra scripts or watchers on the laptop**:

1. **Zero-Git-On-Z**: Machine A never executes mutating `git` commands (`commit`, `push`, `fetch`, `pull`, `checkout`, `reset`, `branch -d/-D/-m`, etc.) against `Z:\`, `z-cache\repos\*`, or any `remote_share_owned` path — including via `-C <path>` flags. Read-only `git status/rev-parse/diff` remains permitted.
2. **SafeDirectSync + Clean-File WIP Protection (`POST /ecosystem/sync/push`)**:
   - Machine A validates verified files via `check_safe_direct_sync_path` (blocks `..`, `.git/`, `.env*`, `*.key`, `*.pem`, `control.token`, `vault_map*`, `eval/`, and bare share roots), runs `egress_dlp_check`, and checks `check_monotonic_qa_patch` for `qa`.
   - Before writing any file, Machine A runs read-only `git -C <target_root> status --porcelain -- <rel_path>`. If any target file has uncommitted edits on the laptop, the entire sync aborts fail-closed (`dirty_wip_protected`).
   - Verified files are written atomically (`.ga_tmp -> rename`) straight to `Z:\<repo>\<rel_path>` and recorded in `.ga-data/rsi_sync_ledger.jsonl` (`sync_id`, `base_head_sha`, `pre_sha256`, `synced_sha256`).
3. **Native Laptop Review (Zero New Tools)**:
   On the laptop, open the repo in Claude Code, review `git diff`, and either commit as-is, tweak & commit under Account B, or revert (`git checkout -- .`).
4. **Automatic Git-Diff Heuristic Feedback (`POST /ecosystem/sync/observe` & 4h `ecosystem-rsi-sync`)**:
   After `sync_z_cache.ps1` refreshes `z-cache\repos\*`, Machine A automatically compares each pending `SyncLedgerEntry` against the mirror's read-only git history and classifies it:
   - **`accepted_exact`**: committed verbatim under Account B.
   - **`accepted_with_human_edits`**: user tweaked files before committing -> captures DLP-checked `git diff` excerpt and automatically emits a `HeuristicCard` into `rsi_heuristics.jsonl`.
   - **`rejected_reverted`**: user discarded/reverted changes -> automatically records `REMOTE_REVERTED` into `SkillHone` (`decision_history.jsonl`).
5. **Legacy Optional Drop-Box Scripts (Archived, Zero Deletion)**:
   The earlier `.ga-proposals/` drop-box protocol (`ecosystem_topology::stage_remote_proposal`, `scripts/apply_ga_proposal.ps1`, `scripts/machine_b_proposal_watcher.ps1`) remains preserved read-only for optional formal proposal staging when direct sync is undesirable.

## 5. Four-Phase Rollout Roadmap

- **Phase 1 (Implemented)**: Formal design doc, `ga-core::ecosystem` deterministic guards (tests split to `tests.rs`), `ga-daemon::ecosystem_topology` loader/stager/collector, elimination of hardcoded `Users\lilin` paths, IPC routes (`GET /ecosystem/topology`, `POST /ecosystem/decisions/collect`), `scripts/apply_ga_proposal.ps1`, and `scripts/eval_phase1_ecosystem_rsi.py`.
- **Phase 2 (Implemented)**: Cross-repo `HeuristicCard` append-only bus (`rsi_heuristics.jsonl` + DLP + `AutoFaClusterer`), read-only *GraphMeta* handoff contract audit across all 6 declared edges (`POST /ecosystem/handoffs/audit`), live drop-box staging route (`POST /ecosystem/proposals/stage`), `GET/POST /ecosystem/heuristics`, scheduled `ecosystem-rsi-sync` job (`4h`), isolated Account B watcher (`scripts/machine_b_proposal_watcher.ps1` using temp `git worktree` without touching `main`), and `scripts/eval_phase2_ecosystem_rsi.py`.
- **Phase 3 (Implemented)**: *Ruler-SI* noise-calibrated early stopping (`crates/ga-core/src/rsi/ruler_si.rs` wired into `skillopt_io.rs` & `skillopt_runner.rs`) and per-repo 4-week rolling SRE Error Budget circuit breaker (`crates/ga-core/src/ecosystem/budget.rs`, `DR-SRW-02` >20% single-incident freeze + `BrierBrake`, `GET /ecosystem/budgets`, `POST /ecosystem/budgets/record`).
- **Phase 4 (Implemented)**: Independent `QA` + `CSA` + `HumanSpotCheck` veto `JudgeHierarchy` (`POST /ecosystem/judge/evaluate`, DLP + `SkillSpector` + QA monotonicity), weekly ecosystem-wide Zero-Deletion `AblationPruner` sweep (`POST /ecosystem/ablation/sweep`, scheduled job `ecosystem-weekly-ablation`), and `scripts/eval_phase3_4_ecosystem_rsi.py`.
