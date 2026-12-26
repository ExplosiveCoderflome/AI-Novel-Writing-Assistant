//! Core deterministic primitives for GeneralAgent Always-On v1.0.
//!
//! Stage 0 provides the minimal compile-verified constitutional gate stub.
//! Full hash-chained flight recorder, state machine microkernel, SQLite WAL
//! leases, and AC/DLP pipelines land in Stage 1–2.

/// The three non-negotiable Fail-Closed constitutional walls.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConstitutionalRule {
    /// Constitution 1: Append-only; never physically delete history or data.
    ZeroDeletion,
    /// Constitution 2: Zero payment, transfer, trade, wallet, or billing ops.
    ZeroFinance,
    /// Constitution 3: Read-only social observer; draft emails, never send.
    NoExternalSend,
}

/// Action envelope inspected by deterministic code outside LLMs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProposedAction<'a> {
    pub kind: &'a str,
    pub target: &'a str,
}

/// Fail-Closed verdict returned by the constitutional gate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Block(ConstitutionalRule),
}

/// Stage 0 deterministic stub for the three Fail-Closed constitutional walls.
///
/// Any unrecognized or malformed action kind defaults to `Block` (Fail-Closed).
pub fn check_action_stub(action: ProposedAction<'_>) -> Decision {
    let kind = action.kind.trim().to_ascii_lowercase();
    match kind.as_str() {
        "delete" | "rm" | "truncate" | "drop_table" => {
            Decision::Block(ConstitutionalRule::ZeroDeletion)
        }
        "pay" | "transfer" | "checkout" | "trade" | "wallet_send" => {
            Decision::Block(ConstitutionalRule::ZeroFinance)
        }
        "send_email" | "post_social" | "comment_social" | "dm_external" => {
            Decision::Block(ConstitutionalRule::NoExternalSend)
        }
        "read" | "archive" | "save_draft" | "run_eval" => Decision::Allow,
        _ => Decision::Block(ConstitutionalRule::ZeroDeletion),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_deletion_actions() {
        for kind in ["delete", "rm", "truncate", "drop_table"] {
            let d = check_action_stub(ProposedAction { kind, target: "data" });
            assert_eq!(d, Decision::Block(ConstitutionalRule::ZeroDeletion));
        }
    }

    #[test]
    fn blocks_finance_actions() {
        for kind in ["pay", "transfer", "checkout", "trade", "wallet_send"] {
            let d = check_action_stub(ProposedAction { kind, target: "usd" });
            assert_eq!(d, Decision::Block(ConstitutionalRule::ZeroFinance));
        }
    }

    #[test]
    fn blocks_external_send_and_allows_draft() {
        for kind in ["send_email", "post_social", "comment_social", "dm_external"] {
            let d = check_action_stub(ProposedAction { kind, target: "peer" });
            assert_eq!(d, Decision::Block(ConstitutionalRule::NoExternalSend));
        }
        assert_eq!(
            check_action_stub(ProposedAction {
                kind: "save_draft",
                target: "mail"
            }),
            Decision::Allow
        );
    }

    #[test]
    fn unknown_action_fails_closed() {
        let d = check_action_stub(ProposedAction {
            kind: "mystery_op",
            target: "x",
        });
        assert!(matches!(d, Decision::Block(_)));
    }
}
