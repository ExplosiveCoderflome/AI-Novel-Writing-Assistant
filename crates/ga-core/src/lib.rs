//! Core deterministic primitives for GeneralAgent Always-On v1.1.
//!
//! Organized into five orthogonal submodules enforced outside all LLMs:
//! - [`constitution`]: Fail-Closed constitutional gates, NOCA HMAC tokens, TOAST taint latch, Decision Sink.
//! - [`ledger`]: Append-only SHA-256 hash-chained flight recorder and tamper verifier.
//! - [`fsm`]: Pure deterministic kernel state machine with Stop-Early Guard and proptest invariants.
//! - [`durable`]: SQLite WAL store for missions, epoch leases, 4-dim snapshots, and Brier hypothesis DAG.
//! - [`scope_guard`]: Single-variable mutation scope guard, SHA-256 tree lock, and CAS write guard.

pub mod constitution;
pub mod context;
pub mod durable;
pub mod ecosystem;
pub mod fsm;
pub mod ledger;
pub mod memory;
pub mod privacy;
pub mod reflex;
pub mod rsi;
pub mod sandbox;
pub mod scope_guard;
pub mod security;

pub use constitution::{
    ActionRequest, ActionVerdict, ApprovalToken, ConstitutionGate, ConstitutionalRule,
    DecisionSink,
};

/// Stage 0 compatibility action envelope.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProposedAction<'a> {
    pub kind: &'a str,
    pub target: &'a str,
}

/// Stage 0 compatibility verdict returned by [`check_action_stub`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Block(ConstitutionalRule),
}

/// Stage 0 compatibility wrapper delegating directly to [`ConstitutionGate`].
///
/// Any unrecognized, malformed, or quarantined action fails closed to `Block`.
pub fn check_action_stub(action: ProposedAction<'_>) -> Decision {
    let gate = ConstitutionGate::default();
    let req = ActionRequest {
        kind: action.kind.to_string(),
        target: action.target.to_string(),
        command_line: None,
        domain: None,
        payload_bytes: None,
        tainted: false,
        approval_token: None,
        now_unix: 0,
    };
    match gate.evaluate(&req, None) {
        ActionVerdict::Allow => Decision::Allow,
        ActionVerdict::Quarantine { .. } => {
            Decision::Block(ConstitutionalRule::UnknownActionFailClosed)
        }
        ActionVerdict::Block(rule, _) => Decision::Block(rule),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compat_stub_blocks_constitutions_and_unknown() {
        assert_eq!(
            check_action_stub(ProposedAction {
                kind: "delete",
                target: "data",
            }),
            Decision::Block(ConstitutionalRule::ZeroDeletion)
        );
        assert_eq!(
            check_action_stub(ProposedAction {
                kind: "pay",
                target: "usd",
            }),
            Decision::Block(ConstitutionalRule::ZeroFinance)
        );
        assert_eq!(
            check_action_stub(ProposedAction {
                kind: "send_email",
                target: "external@example.com",
            }),
            Decision::Block(ConstitutionalRule::NoExternalSend)
        );
        assert_eq!(
            check_action_stub(ProposedAction {
                kind: "save_draft",
                target: "mail",
            }),
            Decision::Allow
        );
        assert!(matches!(
            check_action_stub(ProposedAction {
                kind: "mystery_op",
                target: "x",
            }),
            Decision::Block(_)
        ));
    }
}
