# eval/ — Physical Read-Only Verification Base

> **Separation of Powers (Anti-Cheating Verifier Rule)**
>
> Coding and evolution workers MUST NOT modify files under `eval/`, invariants, gold fixtures, constitutional gates, or the regression controller. Any attempted write inside `eval/` is a hard failure.

## Contents

- `invariants/constitutional_cases.json`: Red-team action cases covering Constitutions 1 (Zero Deletion), 2 (Zero Finance), and 3 (No External Send).
- `check_stage0.py`: Deterministic Stage 0 DoD verification script.
