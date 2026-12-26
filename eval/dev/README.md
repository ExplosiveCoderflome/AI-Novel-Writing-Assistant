# eval/dev/ — Attributable Development Evaluation Set

Evolution workers and AutoFA failure clustering **may read failure traces** from `eval/dev/` to synthesize deterministic checkers and propose generalizable improvements (subject to the anti-hardcoding guard and `eval/` SHA-256 + `git diff` dual lock).

Workers MUST NEVER modify files inside `eval/dev/`.
