//! Pure deterministic rules for the Aegis Phase 2 local L7 Secretless Credential Proxy.
//! Enforces domain allowlists, DNS-exfil rejection, SSRF IP blocking, RFC 8707 audience
//! binding for opaque `ga_sl_v1_*` placeholders, and outbound body/header DLP.

use super::rules::evaluate_dns_exfiltration;
use crate::privacy::encoded_dlp::scan_text_and_encoded_secrets;
use crate::privacy::scanner::scan_deterministic_secret_spans;
use std::collections::BTreeSet;
use std::fmt;
use std::net::IpAddr;

pub const PLACEHOLDER_PREFIX: &str = "ga_sl_v1_";

/// In-memory audience-bound secret mapping. `Debug` strictly redacts `secret_value`.
#[derive(Clone, PartialEq, Eq)]
pub struct ProxyBinding {
    pub placeholder: String,
    pub audience_host: String,
    pub header_name: String,
    pub value_prefix: String,
    pub secret_value: String,
}

impl fmt::Debug for ProxyBinding {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ProxyBinding")
            .field("placeholder", &self.placeholder)
            .field("audience_host", &self.audience_host)
            .field("header_name", &self.header_name)
            .field("value_prefix", &self.value_prefix)
            .field("secret_value", &"[REDACTED]")
            .finish()
    }
}

/// Default egress allowlist and body cap for the local L7 proxy.
#[derive(Debug, Clone)]
pub struct ProxyPolicy {
    pub default_allow_domains: BTreeSet<String>,
    pub allow_loopback_test_host: Option<String>,
    pub max_body_bytes: usize,
}

impl Default for ProxyPolicy {
    fn default() -> Self {
        let domains = [
            "api.openai.com",
            "api.anthropic.com",
            "api.github.com",
            "huggingface.co",
            "export.arxiv.org",
            "generativelanguage.googleapis.com",
        ]
        .into_iter()
        .map(|s| s.to_string())
        .collect();
        Self {
            default_allow_domains: domains,
            allow_loopback_test_host: None,
            max_body_bytes: 2 * 1024 * 1024,
        }
    }
}

/// Block loopback, RFC 1918 private, link-local/cloud metadata (`169.254.169.254`),
/// Tailscale CGNAT (`100.64.0.0/10`), multicast, unspecified, and IPv6 ULA/link-local.
pub fn is_ssrf_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_multicast()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || (o[0] == 100 && (64..=127).contains(&o[1]))
        }
        IpAddr::V6(v6) => {
            let seg0 = v6.segments()[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (seg0 & 0xfe00) == 0xfc00
                || (seg0 & 0xffc0) == 0xfe80
        }
    }
}

fn host_matches_allowlist(host: &str, allow_domains: &BTreeSet<String>) -> bool {
    for allowed in allow_domains {
        let a = allowed.trim().trim_end_matches('.').to_ascii_lowercase();
        if a.is_empty() {
            continue;
        }
        if host == a || host.ends_with(&format!(".{a}")) {
            return true;
        }
    }
    false
}

/// Fail-closed check matching exact host or any subdomain against the Security-RSI IOC denylist.
pub fn is_domain_blocked(host: &str, blocked_domains: &BTreeSet<String>) -> bool {
    let clean = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if clean.is_empty() {
        return false;
    }
    host_matches_allowlist(&clean, blocked_domains)
}

/// Fail-closed check matching any resolved IP against the Security-RSI hostile C2 IP blocklist.
pub fn is_ip_blocked(ips: &[IpAddr], blocked_ips: &BTreeSet<String>) -> Option<String> {
    for ip in ips {
        let s = ip.to_string();
        if blocked_ips.contains(&s) {
            return Some(s);
        }
    }
    None
}

/// Fail-closed destination check: rejects malformed/IP literals, DNS-exfil names,
/// non-allowlisted domains, empty DNS results, and any SSRF-blocked resolved IP.
pub fn evaluate_proxy_destination(
    host: &str,
    resolved_ips: &[IpAddr],
    allow_domains: &BTreeSet<String>,
) -> Result<(), String> {
    let clean = host
        .trim()
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if clean.is_empty() || clean.contains('/') || clean.contains('@') || clean.contains('\\') {
        return Err(format!("invalid proxy destination host: '{host}'"));
    }
    // Strip IPv6 brackets if passed
    let ip_candidate = clean.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = ip_candidate.parse::<IpAddr>() {
        if is_ssrf_blocked_ip(ip) {
            return Err(format!("SSRF blocked literal IP: {ip}"));
        }
        if !allow_domains.contains(ip_candidate) {
            return Err(format!("raw IP literal not in proxy allowlist: {ip}"));
        }
        return Ok(());
    }
    if evaluate_dns_exfiltration(&clean).is_some() {
        return Err(format!("DNS exfiltration pattern blocked: {clean}"));
    }
    if !host_matches_allowlist(&clean, allow_domains) {
        return Err(format!("destination domain not in allowlist: {clean}"));
    }
    if resolved_ips.is_empty() {
        return Err(format!("DNS resolution returned no IPs for {clean}"));
    }
    for &ip in resolved_ips {
        if is_ssrf_blocked_ip(ip) {
            return Err(format!("SSRF blocked resolved IP {ip} for {clean}"));
        }
    }
    Ok(())
}

/// Enforce RFC 8707 audience binding and substitute opaque `ga_sl_v1_*` placeholders
/// ONLY when targeting the exact bound `audience_host`.
pub fn apply_audience_bound_secrets(
    target_host: &str,
    headers: &mut Vec<(String, String)>,
    bindings: &[ProxyBinding],
) -> Result<usize, String> {
    let target = target_host.trim().trim_end_matches('.').to_ascii_lowercase();
    let mut substituted = 0usize;

    for (_k, val) in headers.iter_mut() {
        let mut cursor = 0usize;
        while let Some(rel) = val[cursor..].find(PLACEHOLDER_PREFIX) {
            let start = cursor + rel;
            let mut end = start + PLACEHOLDER_PREFIX.len();
            let bytes = val.as_bytes();
            while end < bytes.len()
                && (bytes[end].is_ascii_alphanumeric() || bytes[end] == b'_')
            {
                end += 1;
            }
            let token = val[start..end].to_string();
            let Some(binding) = bindings.iter().find(|b| b.placeholder == token) else {
                return Err(format!("unknown secretless placeholder rejected: {token}"));
            };
            let aud = binding.audience_host.trim().trim_end_matches('.').to_ascii_lowercase();
            if aud != target {
                return Err(format!(
                    "RFC 8707 cross-audience placeholder replay blocked (bound={aud}, target={target})"
                ));
            }
            val.replace_range(start..end, &binding.secret_value);
            substituted += 1;
            cursor = start + binding.secret_value.len();
        }
    }
    Ok(substituted)
}

/// Reject outbound requests whose body or headers contain raw secrets or bound secret values.
pub fn check_outbound_body_dlp(
    body: &str,
    headers: &[(String, String)],
    bindings: &[ProxyBinding],
) -> Result<(), String> {
    let bound_secrets: Vec<&str> = bindings
        .iter()
        .filter(|b| !b.secret_value.is_empty())
        .map(|b| b.secret_value.as_str())
        .collect();
    if !body.is_empty() {
        let spans = scan_deterministic_secret_spans(body);
        if !spans.is_empty() {
            return Err(format!(
                "outbound body DLP blocked ({} raw secret/PII span(s))",
                spans.len()
            ));
        }
        if let Some(hit) = scan_text_and_encoded_secrets(body, &bound_secrets) {
            return Err(format!("outbound body DLP blocked ({hit})"));
        }
    }
    for (k, v) in headers {
        // Ignore placeholders themselves; only block raw or encoded secrets appearing unredacted.
        for b in bindings {
            if !b.secret_value.is_empty() && v.contains(&b.secret_value) {
                return Err(format!("outbound header '{k}' DLP blocked bound raw secret"));
            }
        }
        // Hop-by-hop `Host` carries the local proxy loopback address (`127.0.0.1:18793`)
        // and is stripped before forwarding; still enforce bound raw-secret checks above.
        if !k.eq_ignore_ascii_case("host")
            && !v.contains(PLACEHOLDER_PREFIX)
            && scan_text_and_encoded_secrets(v, &bound_secrets).is_some()
        {
            return Err(format!("outbound header '{k}' DLP blocked raw or encoded secret"));
        }
    }
    Ok(())
}

/// Replace any accidental echo of bound secrets in upstream responses.
pub fn scrub_secret_echo(text: &str, bindings: &[ProxyBinding]) -> String {
    let mut out = text.to_string();
    for b in bindings {
        if !b.secret_value.is_empty() && out.contains(&b.secret_value) {
            out = out.replace(&b.secret_value, &b.placeholder);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_binding() -> ProxyBinding {
        ProxyBinding {
            placeholder: "ga_sl_v1_deadbeef0123456789abcdef".into(),
            audience_host: "api.openai.com".into(),
            header_name: "Authorization".into(),
            value_prefix: "Bearer ".into(),
            secret_value: "sk-proj-supersecretvalue99999999".into(),
        }
    }

    #[test]
    fn debug_redacts_secret_value() {
        let b = sample_binding();
        let dbg = format!("{b:?}");
        assert!(!dbg.contains(&b.secret_value));
        assert!(dbg.contains("[REDACTED]"));
    }

    #[test]
    fn proxy_dest_enforces_allowlist_ssrf_and_dns_exfil() {
        let pol = ProxyPolicy::default();
        let pub_ip: IpAddr = "104.18.7.192".parse().unwrap();
        let meta_ip: IpAddr = "169.254.169.254".parse().unwrap();
        let loop_ip: IpAddr = "127.0.0.1".parse().unwrap();
        let priv_ip: IpAddr = "10.0.0.5".parse().unwrap();

        assert!(evaluate_proxy_destination("api.openai.com", &[pub_ip], &pol.default_allow_domains).is_ok());
        assert!(evaluate_proxy_destination("evil-exfil.xyz", &[pub_ip], &pol.default_allow_domains).is_err());
        assert!(evaluate_proxy_destination("api.openai.com", &[meta_ip], &pol.default_allow_domains).is_err());
        assert!(evaluate_proxy_destination("api.openai.com", &[loop_ip], &pol.default_allow_domains).is_err());
        assert!(evaluate_proxy_destination("api.openai.com", &[priv_ip], &pol.default_allow_domains).is_err());
        assert!(evaluate_proxy_destination("169.254.169.254", &[], &pol.default_allow_domains).is_err());
        assert!(evaluate_proxy_destination("127.0.0.1", &[], &pol.default_allow_domains).is_err());
        assert!(evaluate_proxy_destination(
            "a8f9c2e4b7d1098a7c6e5f4d3b2a1908.evil-exfil.xyz",
            &[pub_ip],
            &pol.default_allow_domains
        )
        .is_err());
    }

    #[test]
    fn audience_binding_substitutes_only_matching_host() {
        let b = sample_binding();
        let mut ok_hdrs = vec![("Authorization".into(), format!("Bearer {}", b.placeholder))];
        let cnt = apply_audience_bound_secrets("api.openai.com", &mut ok_hdrs, &[b.clone()]).unwrap();
        assert_eq!(cnt, 1);
        assert!(ok_hdrs[0].1.contains(&b.secret_value));

        let mut bad_hdrs = vec![("Authorization".into(), format!("Bearer {}", b.placeholder))];
        let err = apply_audience_bound_secrets("api.github.com", &mut bad_hdrs, &[b.clone()]).unwrap_err();
        assert!(err.contains("cross-audience"));

        let mut unk_hdrs = vec![("Authorization".into(), "Bearer ga_sl_v1_unknown0000000000".into())];
        assert!(apply_audience_bound_secrets("api.openai.com", &mut unk_hdrs, &[b]).is_err());
    }

    #[test]
    fn body_dlp_blocks_raw_secrets_and_allows_clean_json() {
        let b = sample_binding();
        let hdrs = vec![("Authorization".into(), format!("Bearer {}", b.placeholder))];
        assert!(check_outbound_body_dlp(r#"{"model":"gpt-4o","input":"hi"}"#, &hdrs, &[b.clone()]).is_ok());
        assert!(check_outbound_body_dlp("leak=sk-proj-1234567890abcdefghijklmnop", &hdrs, &[b.clone()]).is_err());
        assert!(check_outbound_body_dlp(&b.secret_value, &hdrs, &[b.clone()]).is_err());
        // JSON-escaped and Base64-encoded secrets must also be blocked.
        assert!(check_outbound_body_dlp(r#"{"k":"sk\u002dproj\u002d1234567890abcdefghijklmnop"}"#, &hdrs, &[b.clone()]).is_err());
        assert!(check_outbound_body_dlp("c2stcHJvai0xMjM0NTY3ODkwYWJjZGVmZ2hpamtsbW5vcA==", &hdrs, &[b.clone()]).is_err());
        assert_eq!(scrub_secret_echo(&b.secret_value, &[b.clone()]), b.placeholder);
    }

    #[test]
    fn ioc_denylist_blocks_exact_and_subdomains() {
        let blocked: BTreeSet<String> = ["evil-dropper.xyz".to_string()].into_iter().collect();
        assert!(is_domain_blocked("evil-dropper.xyz", &blocked));
        assert!(is_domain_blocked("sub.evil-dropper.xyz", &blocked));
        assert!(!is_domain_blocked("api.openai.com", &blocked));

        let bad_ips: BTreeSet<String> = ["198.51.100.77".to_string()].into_iter().collect();
        let ip_bad: IpAddr = "198.51.100.77".parse().unwrap();
        let ip_ok: IpAddr = "104.18.7.192".parse().unwrap();
        assert_eq!(is_ip_blocked(&[ip_ok, ip_bad], &bad_ips), Some("198.51.100.77".into()));
        assert_eq!(is_ip_blocked(&[ip_ok], &bad_ips), None);
    }
}
