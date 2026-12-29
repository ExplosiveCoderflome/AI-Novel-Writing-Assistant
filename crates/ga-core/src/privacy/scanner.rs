//! Deterministic secret, credential, and regional PII span scanner.
//!
//! Extracted from `privacy/mod.rs` to keep both files well under 600 LOC.
//! Zero-regex linear passes for predictable latency and zero ReDoS risk.

use std::collections::BTreeSet;

const TOKEN_PREFIXES: &[(&str, usize)] = &[
    ("sk-", 18),
    ("ghp_", 20),
    ("gho_", 20),
    ("AKIA", 20),
    ("AIza", 24),
    ("xoxb-", 18),
    ("xoxp-", 18),
    ("glpat-", 18),
    ("npm_", 18),
];

const CONN_SCHEMES: &[&str] = &[
    "postgres://",
    "postgresql://",
    "mysql://",
    "mongodb://",
    "mongodb+srv://",
    "redis://",
    "rediss://",
];

const KV_SECRET_KEYS: &[&str] = &[
    "password=",
    "passwd=",
    "secret=",
    "api_key=",
    "apikey=",
    "access_token=",
    "auth_token=",
    "token=",
    "client_secret=",
    "password:",
    "secret:",
    "api_key:",
];

/// Return sorted, deduplicated byte ranges `(start, end)` for all deterministic secret/PII hits.
pub fn scan_deterministic_secret_spans(text: &str) -> Vec<(usize, usize)> {
    let mut spans = BTreeSet::new();
    scan_pem_blocks(text, &mut spans);
    scan_token_prefixes(text, &mut spans);
    scan_jwts(text, &mut spans);
    scan_auth_headers(text, &mut spans);
    scan_connection_strings(text, &mut spans);
    scan_kv_secrets(text, &mut spans);
    scan_emails(text, &mut spans);
    scan_ipv4_and_phones(text, &mut spans);
    scan_intl_phones(text, &mut spans);
    scan_credit_cards_and_iban(text, &mut spans);
    scan_windows_and_unc_paths(text, &mut spans);
    spans.into_iter().collect()
}

fn scan_pem_blocks(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let mut off = 0;
    while let Some(rel) = text[off..].find("-----BEGIN ") {
        let start = off + rel;
        if let Some(hdr_end) = text[start..].find("PRIVATE KEY-----") {
            let body_off = start + hdr_end + "PRIVATE KEY-----".len();
            if let Some(end_rel) = text[body_off..].find("-----END ") {
                let end_start = body_off + end_rel;
                if let Some(tail) = text[end_start..].find("-----") {
                    let after_dash = end_start + tail + 5;
                    if let Some(close) = text[after_dash..].find("-----") {
                        let end = after_dash + close + 5;
                        out.insert((start, end));
                        off = end;
                        continue;
                    }
                }
            } else {
                // Unclosed private key header still fails closed up to end of text.
                out.insert((start, text.len()));
                return;
            }
        }
        off = start + 11;
    }
}

fn scan_token_prefixes(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let bytes = text.as_bytes();
    for &(prefix, min_len) in TOKEN_PREFIXES {
        let mut offset = 0;
        while let Some(rel) = text[offset..].find(prefix) {
            let start = offset + rel;
            let mut end = start + prefix.len();
            while end < bytes.len()
                && (bytes[end].is_ascii_alphanumeric()
                    || matches!(bytes[end], b'_' | b'-' | b'.'))
            {
                end += 1;
            }
            while end > start && bytes[end - 1] == b'.' {
                end -= 1;
            }
            if end - start >= min_len {
                out.insert((start, end));
            }
            offset = end.max(start + 1);
        }
    }
}

fn scan_jwts(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let bytes = text.as_bytes();
    let mut off = 0;
    while let Some(rel) = text[off..].find("eyJ") {
        let start = off + rel;
        let mut end = start;
        while end < bytes.len()
            && (bytes[end].is_ascii_alphanumeric() || matches!(bytes[end], b'_' | b'-' | b'.'))
        {
            end += 1;
        }
        let cand = &text[start..end];
        let parts: Vec<&str> = cand.split('.').collect();
        if parts.len() == 3 && parts[0].len() >= 8 && parts[1].len() >= 8 && parts[2].len() >= 8 {
            out.insert((start, end));
        }
        off = end.max(start + 3);
    }
}

fn next_boundary(text: &str, pos: usize) -> usize {
    if pos >= text.len() {
        return text.len();
    }
    let mut i = pos;
    while i < text.len() && !text.is_char_boundary(i) {
        i += 1;
    }
    i
}

fn step_char(text: &str, pos: usize) -> usize {
    if pos >= text.len() {
        return text.len();
    }
    let p = next_boundary(text, pos);
    p + text[p..].chars().next().map(|c| c.len_utf8()).unwrap_or(1)
}

fn scan_auth_headers(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let lc = text.to_ascii_lowercase();
    let bytes = text.as_bytes();
    for marker in ["bearer ", "basic "] {
        let mut off = 0;
        while off < lc.len() {
            let Some(rel) = lc[off..].find(marker) else {
                break;
            };
            let val_start = off + rel + marker.len();
            let mut end = val_start;
            while end < bytes.len()
                && (bytes[end].is_ascii_alphanumeric()
                    || matches!(bytes[end], b'_' | b'-' | b'.' | b'=' | b'+' | b'/'))
            {
                end += 1;
            }
            if end - val_start >= 10 {
                out.insert((val_start, end));
            }
            off = if end > val_start {
                next_boundary(text, end)
            } else {
                step_char(text, val_start)
            };
        }
    }
}

fn scan_connection_strings(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let lc = text.to_ascii_lowercase();
    let bytes = text.as_bytes();
    for scheme in CONN_SCHEMES {
        let mut off = 0;
        while let Some(rel) = lc[off..].find(scheme) {
            let start = off + rel;
            let mut end = start + scheme.len();
            while end < bytes.len()
                && !bytes[end].is_ascii_whitespace()
                && !matches!(bytes[end], b'"' | b'\'' | b')' | b'>' | b',' | b';')
            {
                end += 1;
            }
            let slice = &text[start..end];
            if slice.contains('@') && slice.contains(':') {
                out.insert((start, end));
            }
            off = end.max(start + 1);
        }
    }
}

fn scan_kv_secrets(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let lc = text.to_ascii_lowercase();
    let bytes = text.as_bytes();
    for key in KV_SECRET_KEYS {
        let mut off = 0;
        while let Some(rel) = lc[off..].find(key) {
            let mut val_start = off + rel + key.len();
            while val_start < bytes.len()
                && matches!(bytes[val_start], b' ' | b'"' | b'\'')
            {
                val_start += 1;
            }
            let mut val_end = val_start;
            while val_end < bytes.len()
                && !bytes[val_end].is_ascii_whitespace()
                && !matches!(bytes[val_end], b'"' | b'\'' | b',' | b';' | b')' | b'}')
            {
                val_end += 1;
            }
            let val = &text[val_start..val_end];
            let val_lc = val.to_ascii_lowercase();
            let is_placeholder = val.starts_with('«')
                || val_lc == "none"
                || val_lc == "null"
                || val_lc == "redacted"
                || val_lc.starts_with("<redacted");
            if val.len() >= 6 && !is_placeholder {
                out.insert((val_start, val_end));
            }
            off = val_end.max(val_start + 1);
        }
    }
}

fn scan_emails(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let bytes = text.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        if b == b'@' {
            let mut l = i;
            while l > 0 && is_email_local(bytes[l - 1]) {
                l -= 1;
            }
            let mut r = i + 1;
            while r < bytes.len() && is_email_domain(bytes[r]) {
                r += 1;
            }
            while r > i + 1 && bytes[r - 1] == b'.' {
                r -= 1;
            }
            if l < i && r > i + 3 && text[i + 1..r].contains('.') {
                out.insert((l, r));
            }
        }
    }
}

fn scan_ipv4_and_phones(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            let start = i;
            while i < bytes.len()
                && (bytes[i].is_ascii_digit() || matches!(bytes[i], b'.' | b'/'))
            {
                i += 1;
            }
            let token = text[start..i].trim_end_matches(|c| c == '.' || c == '/');
            let real_end = start + token.len();
            if is_ipv4_or_cidr(token) {
                out.insert((start, real_end));
            } else if token.len() == 11
                && token.starts_with('1')
                && token.bytes().all(|c| c.is_ascii_digit())
            {
                out.insert((start, real_end));
            } else if token.len() == 18 && token[..17].bytes().all(|c| c.is_ascii_digit()) {
                out.insert((start, real_end));
            } else if token.len() == 17
                && token.bytes().all(|c| c.is_ascii_digit())
                && real_end < bytes.len()
                && matches!(bytes[real_end], b'X' | b'x')
            {
                out.insert((start, real_end + 1));
            }
        } else {
            i += 1;
        }
    }
}

fn scan_intl_phones(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'+' && i + 1 < bytes.len() && bytes[i + 1].is_ascii_digit() {
            let start = i;
            i += 1;
            let mut digits = 0usize;
            while i < bytes.len()
                && (bytes[i].is_ascii_digit() || matches!(bytes[i], b'-' | b' '))
            {
                if bytes[i].is_ascii_digit() {
                    digits += 1;
                }
                i += 1;
            }
            let mut end = i;
            while end > start && matches!(bytes[end - 1], b' ' | b'-') {
                end -= 1;
            }
            if (10..=15).contains(&digits) {
                out.insert((start, end));
            }
        } else {
            i += 1;
        }
    }
}

fn scan_credit_cards_and_iban(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let bytes = text.as_bytes();
    // 16-digit credit cards formatted as XXXX-XXXX-XXXX-XXXX or contiguous 16 digits.
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            let start = i;
            let mut digits = 0usize;
            while i < bytes.len()
                && (bytes[i].is_ascii_digit() || bytes[i] == b'-')
            {
                if bytes[i].is_ascii_digit() {
                    digits += 1;
                }
                i += 1;
            }
            let mut end = i;
            while end > start && bytes[end - 1] == b'-' {
                end -= 1;
            }
            if digits == 16 && (end - start == 16 || end - start == 19) {
                out.insert((start, end));
            }
        } else {
            i += 1;
        }
    }

    // IBAN (2 uppercase letters + 2 digits + 11..30 alnum chars).
    let mut j = 0;
    while j + 15 <= bytes.len() {
        if bytes[j].is_ascii_uppercase()
            && bytes[j + 1].is_ascii_uppercase()
            && bytes[j + 2].is_ascii_digit()
            && bytes[j + 3].is_ascii_digit()
            && (j == 0 || !bytes[j - 1].is_ascii_alphanumeric())
        {
            let mut end = j + 4;
            while end < bytes.len() && bytes[end].is_ascii_alphanumeric() {
                end += 1;
            }
            if (15..=34).contains(&(end - j)) {
                out.insert((j, end));
                j = end;
                continue;
            }
        }
        j += 1;
    }
}

fn scan_windows_and_unc_paths(text: &str, out: &mut BTreeSet<(usize, usize)>) {
    let lc = text.to_ascii_lowercase();
    let bytes = text.as_bytes();

    // Windows user profile paths: C:\Users\<name>\... and C:/Users/<name>/...
    for marker in [":\\users\\", ":/users/"] {
        let mut off = 0;
        while let Some(rel) = lc[off..].find(marker) {
            if rel >= 1 {
                let start = off + rel - 1;
                if bytes[start].is_ascii_alphabetic() {
                    let mut end = start + "C:\\Users\\".len();
                    while end < bytes.len()
                        && !bytes[end].is_ascii_whitespace()
                        && !matches!(bytes[end], b'"' | b'\'' | b',' | b';' | b')')
                    {
                        end += 1;
                    }
                    if end > start + 10 {
                        out.insert((start, end));
                    }
                    off = end;
                    continue;
                }
            }
            off += rel + marker.len();
        }
    }

    // Mapped corporate/network drive paths: Z:\..., Z:/..., Y:\..., Y:/...
    for prefix in ["z:\\", "z:/", "y:\\", "y:/"] {
        let mut off = 0;
        while let Some(rel) = lc[off..].find(prefix) {
            let start = off + rel;
            if start > 0 && bytes[start - 1].is_ascii_alphanumeric() {
                off = start + prefix.len();
                continue;
            }
            let mut end = start + prefix.len();
            while end < bytes.len()
                && !bytes[end].is_ascii_whitespace()
                && !matches!(bytes[end], b'"' | b'\'' | b',' | b';' | b')')
            {
                end += 1;
            }
            if end > start + prefix.len() {
                out.insert((start, end));
            }
            off = end.max(start + prefix.len());
        }
    }

    // UNC host paths: \\HOST\share...
    let mut uoff = 0;
    while let Some(rel) = text[uoff..].find("\\\\") {
        let start = uoff + rel;
        let mut end = start + 2;
        while end < bytes.len()
            && !bytes[end].is_ascii_whitespace()
            && !matches!(bytes[end], b'"' | b'\'' | b',' | b';' | b')')
        {
            end += 1;
        }
        let slice = &text[start..end];
        if slice.len() >= 6 && slice[2..].contains('\\') {
            out.insert((start, end));
        }
        uoff = end.max(start + 2);
    }
}

fn is_email_local(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'%' | b'+' | b'-')
}

fn is_email_domain(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-')
}

fn is_ipv4_or_cidr(s: &str) -> bool {
    let (ip, cidr) = match s.split_once('/') {
        Some((a, b)) => (a, Some(b)),
        None => (s, None),
    };
    let parts: Vec<&str> = ip.split('.').collect();
    if parts.len() != 4 {
        return false;
    }
    if !parts
        .iter()
        .all(|p| !p.is_empty() && p.len() <= 3 && p.parse::<u8>().is_ok())
    {
        return false;
    }
    if let Some(mask) = cidr {
        return mask.parse::<u8>().map(|m| m <= 32).unwrap_or(false);
    }
    true
}
