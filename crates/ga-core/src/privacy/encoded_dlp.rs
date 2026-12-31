//! Single-layer encoded and escaped secret detection (DIFFSCOPE-inspired DLP hardening).
//!
//! Pure Rust stdlib implementation (zero extra crate dependencies):
//! - Raw deterministic secret spans + explicit markers
//! - JSON string unescaping (`\"`, `\/`, `\\`, `\n`, `\r`, `\t`, `\uXXXX`)
//! - Single-layer standard and URL-safe Base64 run decoding
//! - Printable ASCII extraction for binary blobs

use super::scanner::scan_deterministic_secret_spans;

const EXPLICIT_MARKERS: &[&str] = &[
    "sk-proj-",
    "ghp_",
    "gho_",
    "akia",
    "aiza",
    "xoxb-",
    "-----begin private key-----",
    "-----begin openssh private key-----",
    "-----begin rsa private key-----",
];

fn b64_val(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' | b'-' => Some(62),
        b'/' | b'_' => Some(63),
        _ => None,
    }
}

/// Decode a single standard or URL-safe Base64 string (with or without `=` padding).
pub fn decode_base64_str(raw: &str) -> Option<Vec<u8>> {
    let trimmed = raw.trim().trim_end_matches('=');
    if trimmed.len() < 4 || trimmed.len() % 4 == 1 {
        return None;
    }
    let bytes = trimmed.as_bytes();
    let mut out = Vec::with_capacity((bytes.len() * 3) / 4);
    let mut i = 0;
    while i < bytes.len() {
        let a = b64_val(bytes[i])?;
        let b = b64_val(*bytes.get(i + 1)?)?;
        out.push((a << 2) | (b >> 4));
        if let Some(&c_byte) = bytes.get(i + 2) {
            let c = b64_val(c_byte)?;
            out.push((b << 4) | (c >> 2));
            if let Some(&d_byte) = bytes.get(i + 3) {
                let d = b64_val(d_byte)?;
                out.push((c << 6) | d);
            }
        }
        i += 4;
    }
    Some(out)
}

/// Unescape common JSON string escape sequences (including `\uXXXX`).
pub fn unescape_json_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '\\' && i + 1 < chars.len() {
            match chars[i + 1] {
                '"' => { out.push('"'); i += 2; continue; }
                '\\' => { out.push('\\'); i += 2; continue; }
                '/' => { out.push('/'); i += 2; continue; }
                'n' => { out.push('\n'); i += 2; continue; }
                'r' => { out.push('\r'); i += 2; continue; }
                't' => { out.push('\t'); i += 2; continue; }
                'u' if i + 5 < chars.len() => {
                    let hex_str: String = chars[i + 2..i + 6].iter().collect();
                    if let Ok(code) = u32::from_str_radix(&hex_str, 16) {
                        if let Some(ch) = char::from_u32(code) {
                            out.push(ch);
                            i += 6;
                            continue;
                        }
                    }
                }
                _ => {}
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn scan_plain_layer(text: &str, extra_secrets: &[&str]) -> Option<&'static str> {
    if !scan_deterministic_secret_spans(text).is_empty() {
        return Some("secret_span");
    }
    let lc = text.to_ascii_lowercase();
    for m in EXPLICIT_MARKERS {
        if lc.contains(m) {
            return Some("explicit_secret_marker");
        }
    }
    for s in extra_secrets {
        if !s.is_empty() && text.contains(s) {
            return Some("bound_secret");
        }
    }
    None
}

fn is_b64_body_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'-' | b'_')
}

/// Extract contiguous printable ASCII runs from arbitrary binary blobs for DLP scanning.
pub fn extract_printable_ascii_runs(bytes: &[u8], min_len: usize) -> String {
    let mut out = String::new();
    let mut run = Vec::new();
    for &b in bytes {
        if (0x20..=0x7e).contains(&b) || b == b'\n' || b == b'\r' || b == b'\t' {
            run.push(b);
        } else {
            if run.len() >= min_len {
                if !out.is_empty() {
                    out.push('\n');
                }
                out.push_str(&String::from_utf8_lossy(&run));
            }
            run.clear();
        }
    }
    if run.len() >= min_len {
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(&String::from_utf8_lossy(&run));
    }
    out
}

fn scan_base64_candidates(text: &str, extra_secrets: &[&str]) -> Option<String> {
    let bytes = text.as_bytes();
    let mut i = 0;
    let mut checked = 0usize;
    while i < bytes.len() && checked < 256 {
        if !is_b64_body_char(bytes[i]) {
            i += 1;
            continue;
        }
        let start = i;
        while i < bytes.len() && is_b64_body_char(bytes[i]) {
            i += 1;
        }
        let mut pad = 0;
        while i < bytes.len() && bytes[i] == b'=' && pad < 2 {
            i += 1;
            pad += 1;
        }
        let slice = &text[start..i];
        if slice.len() >= 16 && slice.len() <= 8192 {
            checked += 1;
            if let Some(decoded) = decode_base64_str(slice) {
                let candidate = match std::str::from_utf8(&decoded) {
                    Ok(s) => s.to_string(),
                    Err(_) => {
                        let ascii_ratio = decoded
                            .iter()
                            .filter(|&&b| (0x20..=0x7e).contains(&b) || matches!(b, b'\n' | b'\r' | b'\t'))
                            .count() as f64
                            / decoded.len().max(1) as f64;
                        if ascii_ratio < 0.85 {
                            continue;
                        }
                        extract_printable_ascii_runs(&decoded, 8)
                    }
                };
                if let Some(hit) = scan_plain_layer(&candidate, extra_secrets) {
                    return Some(format!("base64_encoded_secret:{hit}"));
                }
            }
        }
    }
    None
}

/// Scan raw text, JSON-unescaped text, and single-layer Base64 runs for secrets.
/// Returns `Some(reason)` on the first secret match (fail-closed), or `None` if clean.
pub fn scan_text_and_encoded_secrets(text: &str, extra_secrets: &[&str]) -> Option<String> {
    if text.is_empty() {
        return None;
    }
    if let Some(hit) = scan_plain_layer(text, extra_secrets) {
        return Some(hit.to_string());
    }
    if text.contains("\\u") || text.contains("\\/") || text.contains("\\\"") {
        let unescaped = unescape_json_text(text);
        if unescaped != text {
            if let Some(hit) = scan_plain_layer(&unescaped, extra_secrets) {
                return Some(format!("json_escaped_secret:{hit}"));
            }
            if let Some(hit) = scan_base64_candidates(&unescaped, extra_secrets) {
                return Some(format!("json_escaped_{hit}"));
            }
        }
    }
    scan_base64_candidates(text, extra_secrets)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b64_encode(input: &[u8], url_safe: bool) -> String {
        const STD: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        const URL: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let tbl = if url_safe { URL } else { STD };
        let mut out = String::new();
        let mut i = 0;
        while i < input.len() {
            let b0 = input[i] as u32;
            let b1 = if i + 1 < input.len() { input[i + 1] as u32 } else { 0 };
            let b2 = if i + 2 < input.len() { input[i + 2] as u32 } else { 0 };
            let n = (b0 << 16) | (b1 << 8) | b2;
            out.push(tbl[((n >> 18) & 63) as usize] as char);
            out.push(tbl[((n >> 12) & 63) as usize] as char);
            if i + 1 < input.len() {
                out.push(tbl[((n >> 6) & 63) as usize] as char);
            } else if !url_safe {
                out.push('=');
            }
            if i + 2 < input.len() {
                out.push(tbl[(n & 63) as usize] as char);
            } else if !url_safe {
                out.push('=');
            }
            i += 3;
        }
        out
    }

    #[test]
    fn catches_raw_base64_and_json_escaped_secrets() {
        let fake_key = "sk-proj-1234567890abcdefghijklmnop";
        assert!(scan_text_and_encoded_secrets("all clean report text", &[]).is_none());
        assert!(scan_text_and_encoded_secrets(&format!("raw={fake_key}"), &[]).is_some());

        let std_b64 = b64_encode(fake_key.as_bytes(), false);
        assert!(
            scan_text_and_encoded_secrets(&format!("payload:{std_b64}"), &[])
                .unwrap_or_default()
                .contains("base64_encoded_secret")
        );

        let url_b64 = b64_encode(fake_key.as_bytes(), true);
        assert!(
            scan_text_and_encoded_secrets(&format!("url={url_b64}"), &[])
                .unwrap_or_default()
                .contains("base64_encoded_secret")
        );

        let json_esc = fake_key.replace('-', "\\u002d");
        assert!(
            scan_text_and_encoded_secrets(&format!("{{\"k\":\"{json_esc}\"}}"), &[])
                .unwrap_or_default()
                .contains("json_escaped_secret")
        );

        assert!(
            scan_text_and_encoded_secrets(&b64_encode(b"my-bound-canary-xyz", false), &["my-bound-canary-xyz"])
                .unwrap_or_default()
                .contains("base64_encoded_secret")
        );
    }
}
