//! Local loopback authentication & anti-CSRF / anti-DNS-rebinding guard for `ga-daemon`.
//!
//! Protects `127.0.0.1:18790` (and shared with `127.0.0.1:18792`) using a 256-bit random
//! token stored strictly locally at `<data_dir>/control.token` (excluded from backups).

use rand::RngCore;
use std::fs;
use std::path::Path;

pub const CONTROL_TOKEN_FILE: &str = "control.token";

/// Load existing 64-char hex control token or create a fresh CSPRNG token in `data_dir`.
pub fn load_or_create_control_token(data_dir: &Path) -> String {
    let _ = fs::create_dir_all(data_dir);
    let path = data_dir.join(CONTROL_TOKEN_FILE);
    if let Ok(raw) = fs::read_to_string(&path) {
        let trimmed = raw.trim();
        if trimmed.len() >= 32 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
            return trimmed.to_string();
        }
    }
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    let token = hex::encode(bytes);
    let _ = fs::write(&path, &token);
    token
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn is_loopback_host(host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    h.is_empty() || h.starts_with("127.0.0.1") || h.starts_with("localhost")
}

fn is_loopback_origin(origin: &str) -> bool {
    let o = origin.trim().to_ascii_lowercase();
    o.is_empty()
        || o.starts_with("http://127.0.0.1:")
        || o == "http://127.0.0.1"
        || o.starts_with("http://localhost:")
        || o == "http://localhost"
}

/// Enforce DNS-rebinding (`Host`), anti-CSRF (`Origin`), and `X-GA-Token` authentication.
pub fn verify_request_auth(
    method: &str,
    path: &str,
    host: &str,
    origin: &str,
    token_hdr: &str,
    expected_token: &str,
) -> Result<(), (u16, &'static str)> {
    // Readiness probe remains unauthenticated on loopback.
    if method == "GET" && path == "/health" {
        return Ok(());
    }
    if !is_loopback_host(host) {
        return Err((403, "non-loopback Host header rejected"));
    }
    // Control room HTML shell & static panel script are served on loopback; token is injected into HTML.
    if method == "GET" && (path == "/" || path == "/index.html" || path == "/web/v23_panels.js") {
        return Ok(());
    }
    if !is_loopback_origin(origin) {
        return Err((403, "cross-origin request blocked"));
    }
    if expected_token.is_empty() {
        return Ok(());
    }
    if !constant_time_eq(token_hdr.trim().as_bytes(), expected_token.as_bytes()) {
        return Err((401, "missing or invalid X-GA-Token"));
    }
    Ok(())
}

/// Inject `window.__GA_TOKEN__` safely into the served Control Room HTML.
pub fn inject_token_into_html(html: &str, token: &str) -> String {
    let snippet = format!("<script>window.__GA_TOKEN__ = \"{token}\";</script>\n");
    if let Some(pos) = html.find("<script>") {
        format!("{}{snippet}{}", &html[..pos], &html[pos..])
    } else {
        format!("{snippet}{html}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_host_origin_and_token_while_allowing_health_and_root() {
        let tok = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";
        assert!(verify_request_auth("GET", "/health", "127.0.0.1:18790", "", "", tok).is_ok());
        assert!(verify_request_auth("GET", "/", "127.0.0.1:18790", "", "", tok).is_ok());
        assert!(verify_request_auth("GET", "/web/v23_panels.js", "127.0.0.1:18790", "", "", tok).is_ok());
        assert!(verify_request_auth("GET", "/web/v23_panels.js", "evil.test:18790", "", "", tok).is_err());
        assert!(verify_request_auth("POST", "/autonomy/target", "evil.test:18790", "", tok, tok).is_err());
        assert!(verify_request_auth("POST", "/autonomy/target", "127.0.0.1:18790", "https://evil.test", tok, tok).is_err());
        assert!(verify_request_auth("POST", "/autonomy/target", "127.0.0.1:18790", "", "", tok).is_err());
        assert!(verify_request_auth("POST", "/autonomy/target", "127.0.0.1:18790", "http://127.0.0.1:18790", tok, tok).is_ok());
    }
}
