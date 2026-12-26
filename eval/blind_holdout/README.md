# eval/blind_holdout/ — Blind Regression Holdout Set

Strictly hidden from all optimization and evolution workers (**Upgrade 6A**).

- Workers and AutoFA **MUST NOT** read task prompts, fixtures, or detailed failure logs from `eval/blind_holdout/`.
- The regression controller returns **only** aggregate pass rate and a boolean `has_regression` signal to prevent GEPA-style sample overfitting.
- Workers MUST NEVER modify files inside `eval/blind_holdout/`.
