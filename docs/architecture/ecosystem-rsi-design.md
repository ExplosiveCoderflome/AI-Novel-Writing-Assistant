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
| `skillmarts` | `remote_share_owned` | Account B | `corp_isolated` | `proposal_only` | Dynamic capability registry (`reviews.json`, `withdrawn.json`) |
| `ontologyagent` | `remote_share_owned` | Account B | `corp_isolated` | `proposal_only` | Federated schema/ontology layer (`odco`) |
| `ca-ts` | `remote_share_owned` | Account B | `corp_isolated` | `proposal_only` | Real-world delivery workbench & held-out `verifyTraSpec` benchmark oracle |
| `qa` | `remote_share_owned` | Account B | `corp_isolated` | `monotonic_proposal_only` | Independent verifier (`testagent` + `relman`); monotonic tightening only |

## 4. Dual-Zone Split-Ownership Protocol (Account A vs Account B)

Because Machine A (Account A) has read-write SMB access to Machine B's repositories on `Z:\` (Account B), naive automation risks wrong-account commits, SMB `.git` index corruption, dirty-tree overwrites, and weakened `QA` gates. Six deterministic invariants in `crates/ga-core/src/ecosystem/mod.rs` prevent this:

1. **Zero-Git-On-Z**: Machine A is deterministically blocked from running mutating `git` commands (`commit`, `push`, `fetch`, `pull`, `checkout`, `switch`, `worktree`, `reset`, `merge`, `rebase`, `cherry-pick`, `tag`, `config`, `remote`, `add`, `rm`, `mv`, `stash`, `gc`, `clean`, `am`, `apply`, and destructive `branch -d/-D/-m/-M/--delete/--move`) targeting `Z:\`, `z-cache\repos\*`, or any `remote_share_owned` path — including via `-C <path>` flags. Read-only git (`status`, `rev-parse`, `log`, `diff`, `show`, `ls-files`, `branch --show-current`) remains permitted.
2. **DropBox-Only Write Fence**: Under any `remote_share_owned` share root, Machine A may write **only** inside:
   - `<remote_share_root>\.ga-proposals\`
   - `<remote_share_root>\.runner\inbox\`
   Path traversal (`..`) and direct writes to source, `registry/`, or `.git/` are rejected fail-closed.
3. **Atomic Proposal Bundle (`.ga-proposals/<proposal_id>/`)**:
   Machine A runs heavy RTX 4090 / sandbox experiments against an isolated copy of `<z_cache_root>\repos\<repo>`, then writes an atomic `.tmp -> rename` bundle:
   - `manifest.json`: `proposal_id`, `repo_id`, `base_head_sha`, `created_at_utc`, `source_zone` (`account_a`), `target_zone` (`account_b`), `summary`, `file_digests` (`rel_path`, `pre_sha256`, `post_sha256`), `bundle_sha256`.
   - `changes.patch`: clean unified git diff (no secrets, DLP-checked).
   - `APPLY_CHECKLIST.md`: human-readable review brief (DLP-checked).
   - `verify_cmd.txt`: single-line deterministic check to run on Machine B before acceptance.
   - Canonical `bundle_sha256`: `SHA-256("changes.patch\n" + raw_patch + "\nAPPLY_CHECKLIST.md\n" + raw_checklist + "\nverify_cmd.txt\n" + raw_verify)`.
4. **Laptop-Side Account B Review & Apply (`scripts/apply_ga_proposal.ps1`)**:
   On Machine B, the owner reviews, verifies `bundle_sha256`, checks clean git status and `base_head_sha` CAS (falling back to drift detection via `git apply --check --3way` without overwriting), applies onto branch `feat/rsi-<proposal_id>` under **Account B's Git identity**, executes `verify_cmd.txt`, and writes `decision.json` (`status`: `merged` | `rejected` | `superseded_drift`, `reviewer_reason`, `merged_commit_sha`, `decided_at_utc`, `account_zone`: `account_b`). Never auto-pushes.
5. **Heuristic Feedback Loop**:
   Machine A collects `decision.json` via `collect_remote_decisions` (read-only 3s SMB timeout guard), appends deduplicated lineage to `.ga-data/rsi_remote_decisions.jsonl` (Zero Deletion), and feeds `rejected` / `superseded_drift` reasons directly into `SkillHone` (`decision_history.jsonl`) so future proposals learn from Account B review decisions.
6. **QA Monotonic Tightening & Privacy Firewall**:
   - `qa` patches are scanned by `check_monotonic_qa_patch` and blocked if they delete files or remove net `#[test]` / `def test_` / `assert` / `check_` checks.
   - `egress_dlp_check` runs on every proposal checklist and summary; raw client/entity identifiers from `corp_isolated` repos must never enter `personal_ip` repos.

## 5. Four-Phase Rollout Roadmap

- **Phase 1 (Implemented)**: Formal design doc, `ga-core::ecosystem` deterministic guards (tests split to `tests.rs`), `ga-daemon::ecosystem_topology` loader/stager/collector, elimination of hardcoded `Users\lilin` paths, IPC routes (`GET /ecosystem/topology`, `POST /ecosystem/decisions/collect`), `scripts/apply_ga_proposal.ps1`, and `scripts/eval_phase1_ecosystem_rsi.py`.
- **Phase 2 (Implemented)**: Cross-repo `HeuristicCard` append-only bus (`rsi_heuristics.jsonl` + DLP + `AutoFaClusterer`), read-only *GraphMeta* handoff contract audit across all 6 declared edges (`POST /ecosystem/handoffs/audit`), live drop-box staging route (`POST /ecosystem/proposals/stage`), `GET/POST /ecosystem/heuristics`, scheduled `ecosystem-rsi-sync` job (`4h`), isolated Account B watcher (`scripts/machine_b_proposal_watcher.ps1` using temp `git worktree` without touching `main`), and `scripts/eval_phase2_ecosystem_rsi.py`.
- **Phase 3**: *Ruler-SI* noise-calibrated early stopping in `skillopt_runner` and `seed_loop`, plus per-repo 4-week SRE error budget enforcement.
- **Phase 4**: Wire `qa` (`testagent`/`relman`) and `cybersecurityagent` read-only judge verdicts into slow-loop `JudgeHierarchy`, plus ecosystem-wide weekly `AblationPruner` sweeps.
