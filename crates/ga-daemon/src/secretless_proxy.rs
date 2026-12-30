//! Local L7 Secretless Credential Proxy & Egress Firewall (`127.0.0.1:18793`).
//! Supports:
//!   1. `METHOD /gw/<upstream_host>/<path>` reverse credential gateway (verified HTTPS via ureq)
//!   2. `CONNECT <host>:<port>` forward tunnel egress firewall (allowlist + DNS-exfil + SSRF guard)
//!   3. `METHOD http://<host>/<path>` forward HTTP egress firewall
//! Zero raw secrets are ever returned to callers or written to disk.

use crate::ipc::ControlState;
use chrono::Utc;
use ga_core::ledger::FlightRecorder;
use ga_core::security::{
    apply_audience_bound_secrets, check_outbound_body_dlp, evaluate_proxy_destination,
    is_domain_blocked, is_ip_blocked, scrub_secret_echo, ProxyBinding, ProxyPolicy,
    PLACEHOLDER_PREFIX,
};
use rand::RngCore;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::env;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::Arc;
use std::time::Duration;

pub const DEFAULT_PROXY_LISTEN: &str = "127.0.0.1:18793";

pub struct SecretlessProxyState {
    pub listen_addr: String,
    pub allow_domains: BTreeSet<String>,
    pub blocked_domains: BTreeSet<String>,
    pub blocked_ips: BTreeSet<String>,
    pub bindings: Vec<ProxyBinding>,
    pub allowed_count: u64,
    pub blocked_count: u64,
    pub substitutions_count: u64,
    pub recent_events: Vec<Value>,
}

impl Default for SecretlessProxyState {
    fn default() -> Self {
        let pol = ProxyPolicy::default();
        Self {
            listen_addr: DEFAULT_PROXY_LISTEN.to_string(),
            allow_domains: pol.default_allow_domains,
            blocked_domains: BTreeSet::new(),
            blocked_ips: BTreeSet::new(),
            bindings: Vec::new(),
            allowed_count: 0,
            blocked_count: 0,
            substitutions_count: 0,
            recent_events: Vec::new(),
        }
    }
}

fn push_event(state: &Arc<ControlState>, allowed: bool, mode: &str, host: &str, reason: &str) {
    let ev = json!({
        "ts_utc": Utc::now().to_rfc3339(),
        "allowed": allowed,
        "mode": mode,
        "host": host,
        "reason": reason,
    });
    if let Ok(mut px) = state.secretless_proxy.lock() {
        if allowed {
            px.allowed_count += 1;
        } else {
            px.blocked_count += 1;
        }
        px.recent_events.push(ev.clone());
        if px.recent_events.len() > 40 {
            let drop_n = px.recent_events.len() - 40;
            px.recent_events.drain(0..drop_n);
        }
    }
    if !allowed {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut rec) = FlightRecorder::open(&state.ledger_path) {
            let _ = rec.append(host, "proxy_blocked", "secretless_proxy", ev);
        }
    }
}

fn resolve_ips(host: &str, port: u16) -> Vec<IpAddr> {
    if let Ok(ip) = host.trim_start_matches('[').trim_end_matches(']').parse::<IpAddr>() {
        return vec![ip];
    }
    (host, port)
        .to_socket_addrs()
        .map(|iter| iter.map(|sa| sa.ip()).collect())
        .unwrap_or_default()
}

fn write_http_resp(stream: &mut TcpStream, status: u16, reason: &str, content_type: &str, body: &[u8]) {
    let hdr = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(hdr.as_bytes());
    let _ = stream.write_all(body);
}

fn write_http_err(stream: &mut TcpStream, status: u16, msg: &str) {
    let body = serde_json::to_vec(&json!({"error": msg})).unwrap_or_default();
    let reason = if status == 403 { "Forbidden" } else { "Bad Gateway" };
    write_http_resp(stream, status, reason, "application/json; charset=utf-8", &body);
}

fn handle_connect(mut client: TcpStream, state: &Arc<ControlState>, authority: &str) {
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (h.trim_start_matches('[').trim_end_matches(']'), p.parse::<u16>().unwrap_or(443)),
        None => (authority, 443),
    };
    let (allow, blocked, blocked_ips) = state
        .secretless_proxy
        .lock()
        .map(|p| (p.allow_domains.clone(), p.blocked_domains.clone(), p.blocked_ips.clone()))
        .unwrap_or_default();
    if is_domain_blocked(host, &blocked) {
        let reason = format!("Security-RSI IOC denylist blocked: {host}");
        push_event(state, false, "connect", host, &reason);
        write_http_err(&mut client, 403, &reason);
        return;
    }
    let ips = resolve_ips(host, port);
    if let Some(hit_ip) = is_ip_blocked(&ips, &blocked_ips) {
        let reason = format!("Security-RSI hostile C2 IP blocked: {hit_ip} ({host})");
        push_event(state, false, "connect", host, &reason);
        write_http_err(&mut client, 403, &reason);
        return;
    }
    if let Err(reason) = evaluate_proxy_destination(host, &ips, &allow) {
        push_event(state, false, "connect", host, &reason);
        write_http_err(&mut client, 403, &reason);
        return;
    }
    let upstream_addr = format!("{}:{port}", ips[0]);
    match TcpStream::connect_timeout(&upstream_addr.parse().unwrap(), Duration::from_secs(10)) {
        Ok(mut upstream) => {
            push_event(state, true, "connect", host, "allowed");
            let _ = client.write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n");
            let _ = upstream.set_read_timeout(Some(Duration::from_secs(60)));
            let _ = client.set_read_timeout(Some(Duration::from_secs(60)));
            if let (Ok(mut c_read), Ok(mut u_write)) = (client.try_clone(), upstream.try_clone()) {
                let t1 = std::thread::spawn(move || {
                    let _ = std::io::copy(&mut c_read, &mut u_write);
                });
                let _ = std::io::copy(&mut upstream, &mut client);
                let _ = t1.join();
            }
        }
        Err(e) => {
            push_event(state, false, "connect", host, &format!("upstream connect error: {e}"));
            write_http_err(&mut client, 502, "upstream connect failed");
        }
    }
}

fn handle_l7_forward(
    mut client: TcpStream,
    state: &Arc<ControlState>,
    method: &str,
    scheme: &str,
    host: &str,
    path_and_query: &str,
    mut headers: Vec<(String, String)>,
    body: &[u8],
    mode: &str,
) {
    let port: u16 = if scheme == "http" { 80 } else { 443 };
    let (allow, blocked, blocked_ips, bindings) = match state.secretless_proxy.lock() {
        Ok(px) => (
            px.allow_domains.clone(),
            px.blocked_domains.clone(),
            px.blocked_ips.clone(),
            px.bindings.clone(),
        ),
        Err(_) => {
            write_http_err(&mut client, 502, "proxy state lock error");
            return;
        }
    };
    if is_domain_blocked(host, &blocked) {
        let reason = format!("Security-RSI IOC denylist blocked: {host}");
        push_event(state, false, mode, host, &reason);
        write_http_err(&mut client, 403, &reason);
        return;
    }
    let ips = resolve_ips(host, port);
    if let Some(hit_ip) = is_ip_blocked(&ips, &blocked_ips) {
        let reason = format!("Security-RSI hostile C2 IP blocked: {hit_ip} ({host})");
        push_event(state, false, mode, host, &reason);
        write_http_err(&mut client, 403, &reason);
        return;
    }
    if let Err(reason) = evaluate_proxy_destination(host, &ips, &allow) {
        push_event(state, false, mode, host, &reason);
        write_http_err(&mut client, 403, &reason);
        return;
    }

    let body_text = String::from_utf8_lossy(body);
    if let Err(reason) = check_outbound_body_dlp(&body_text, &headers, &bindings) {
        push_event(state, false, mode, host, &reason);
        write_http_err(&mut client, 403, &reason);
        return;
    }

    match apply_audience_bound_secrets(host, &mut headers, &bindings) {
        Ok(sub_count) => {
            if sub_count > 0 {
                if let Ok(mut px) = state.secretless_proxy.lock() {
                    px.substitutions_count += sub_count as u64;
                }
            }
        }
        Err(reason) => {
            push_event(state, false, mode, host, &reason);
            write_http_err(&mut client, 403, &reason);
            return;
        }
    }

    let url = format!("{scheme}://{host}{path_and_query}");
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(30))
        .build();
    let mut req = agent.request(method, &url);
    for (k, v) in &headers {
        let kl = k.to_ascii_lowercase();
        if matches!(kl.as_str(), "host" | "connection" | "content-length" | "proxy-connection" | "transfer-encoding") {
            continue;
        }
        req = req.set(k, v);
    }

    let call_res = if body.is_empty() { req.call() } else { req.send_bytes(body) };
    match call_res {
        Ok(resp) => {
            push_event(state, true, mode, host, "forwarded");
            let status = resp.status();
            let ctype = resp.content_type().to_string();
            let text = resp.into_string().unwrap_or_default();
            let scrubbed = scrub_secret_echo(&text, &bindings);
            write_http_resp(&mut client, status, "OK", &ctype, scrubbed.as_bytes());
        }
        Err(ureq::Error::Status(code, resp)) => {
            push_event(state, true, mode, host, &format!("upstream_status_{code}"));
            let ctype = resp.content_type().to_string();
            let text = resp.into_string().unwrap_or_default();
            let scrubbed = scrub_secret_echo(&text, &bindings);
            write_http_resp(&mut client, code, "Upstream", &ctype, scrubbed.as_bytes());
        }
        Err(e) => {
            push_event(state, false, mode, host, &format!("upstream_err: {e}"));
            write_http_err(&mut client, 502, "upstream request failed");
        }
    }
}

fn handle_client(stream: TcpStream, state: Arc<ControlState>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let Ok(cloned) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(cloned);
    let mut req_line = String::new();
    if reader.read_line(&mut req_line).unwrap_or(0) == 0 {
        return;
    }
    let parts: Vec<&str> = req_line.split_whitespace().collect();
    if parts.len() < 2 {
        return;
    }
    let method = parts[0];
    let target = parts[1];

    let mut content_length = 0usize;
    let mut headers = Vec::new();
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).unwrap_or(0);
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let kn = k.trim().to_string();
            let vn = v.trim().to_string();
            if kn.eq_ignore_ascii_case("content-length") {
                content_length = vn.parse().unwrap_or(0);
            }
            headers.push((kn, vn));
        }
    }

    let max_body = ProxyPolicy::default().max_body_bytes;
    let mut body = vec![0u8; content_length.min(max_body)];
    if !body.is_empty() {
        let _ = reader.read_exact(&mut body);
    }

    if method.eq_ignore_ascii_case("CONNECT") {
        handle_connect(stream, &state, target);
        return;
    }
    if let Some(rest) = target.strip_prefix("/gw/") {
        let (host, pq) = match rest.find('/') {
            Some(idx) => (&rest[..idx], &rest[idx..]),
            None => (rest, "/"),
        };
        handle_l7_forward(stream, &state, method, "https", host, pq, headers, &body, "gateway");
        return;
    }
    if let Some(rest) = target.strip_prefix("http://") {
        let (host_port, pq) = match rest.find('/') {
            Some(idx) => (&rest[..idx], &rest[idx..]),
            None => (rest, "/"),
        };
        let host = host_port.split(':').next().unwrap_or(host_port);
        handle_l7_forward(stream, &state, method, "http", host, pq, headers, &body, "forward_http");
        return;
    }
    let mut s = stream;
    if target == "/health" {
        let body = b"{\"status\":\"ok\",\"service\":\"secretless-proxy\"}";
        write_http_resp(&mut s, 200, "OK", "application/json", body);
    } else {
        write_http_err(&mut s, 403, "Use /gw/<host>/<path> or HTTP/HTTPS CONNECT proxy mode");
    }
}

pub fn spawn_secretless_proxy(state: Arc<ControlState>) {
    let listen = state
        .secretless_proxy
        .lock()
        .map(|p| p.listen_addr.clone())
        .unwrap_or_else(|_| DEFAULT_PROXY_LISTEN.to_string());
    std::thread::spawn(move || {
        let listener = match TcpListener::bind(&listen) {
            Ok(l) => l,
            Err(e) => {
                eprintln!("secretless-proxy bind failed on {listen}: {e}");
                return;
            }
        };
        eprintln!("secretless-proxy listening on http://{listen}");
        for stream in listener.incoming() {
            if let Ok(s) = stream {
                let st = Arc::clone(&state);
                std::thread::spawn(move || handle_client(s, st));
            }
        }
    });
}

/// Register an audience-bound opaque placeholder; raw secret stays strictly in memory.
pub fn bind_secret_placeholder(state: &Arc<ControlState>, payload: &Value) -> Result<Value, String> {
    let audience = payload
        .get("audience_host")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if audience.is_empty() || !audience.contains('.') {
        return Err("valid audience_host is required".into());
    }
    let header_name = payload
        .get("header_name")
        .and_then(|v| v.as_str())
        .unwrap_or("Authorization")
        .trim()
        .to_string();
    let value_prefix = payload
        .get("value_prefix")
        .and_then(|v| v.as_str())
        .unwrap_or("Bearer ")
        .to_string();
    let secret_value = if let Some(env_name) = payload.get("secret_env").and_then(|v| v.as_str()) {
        env::var(env_name).map_err(|_| format!("env var not set: {env_name}"))?
    } else if let Some(raw) = payload.get("secret_value").and_then(|v| v.as_str()) {
        raw.to_string()
    } else {
        return Err("secret_env or secret_value is required".into());
    };
    if secret_value.trim().is_empty() {
        return Err("secret value must be non-empty".into());
    }

    let mut rand_bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut rand_bytes);
    let placeholder = format!("{PLACEHOLDER_PREFIX}{}", hex::encode(rand_bytes));
    let binding = ProxyBinding {
        placeholder: placeholder.clone(),
        audience_host: audience.clone(),
        header_name: header_name.clone(),
        value_prefix,
        secret_value,
    };

    let listen = if let Ok(mut px) = state.secretless_proxy.lock() {
        px.allow_domains.insert(audience.clone());
        px.bindings.push(binding);
        px.listen_addr.clone()
    } else {
        return Err("proxy state lock failed".into());
    };

    Ok(json!({
        "ok": true,
        "placeholder": placeholder,
        "audience_host": audience,
        "header_name": header_name,
        "gateway_url": format!("http://{listen}/gw/{audience}"),
    }))
}

pub fn proxy_status_json(state: &Arc<ControlState>) -> Value {
    let Ok(px) = state.secretless_proxy.lock() else {
        return json!({"error": "proxy state lock failed"});
    };
    let audiences: BTreeSet<String> = px.bindings.iter().map(|b| b.audience_host.clone()).collect();
    json!({
        "listen_addr": px.listen_addr,
        "active_bindings_count": px.bindings.len(),
        "bound_audiences": audiences,
        "allow_domains": px.allow_domains,
        "ioc_blocked_domains_count": px.blocked_domains.len(),
        "ioc_blocked_ips_count": px.blocked_ips.len(),
        "allowed_count": px.allowed_count,
        "blocked_count": px.blocked_count,
        "substitutions_count": px.substitutions_count,
        "recent_events": px.recent_events.iter().rev().take(20).cloned().collect::<Vec<_>>(),
    })
}

fn find_existing_github_binding(state: &Arc<ControlState>) -> Option<(String, String)> {
    let px = state.secretless_proxy.lock().ok()?;
    let b = px.bindings.iter().find(|b| b.audience_host.eq_ignore_ascii_case("api.github.com"))?;
    Some((format!("http://{}/gw/api.github.com", px.listen_addr), b.placeholder.clone()))
}

/// Ensure an in-memory host-bound placeholder exists for `api.github.com` (never persisted or echoed).
pub fn ensure_github_secretless_binding(state: &Arc<ControlState>) -> Option<(String, String)> {
    if let Some(existing) = find_existing_github_binding(state) {
        return Some(existing);
    }
    let token = env::var("GITHUB_TOKEN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let mut cmd = std::process::Command::new("gh");
            crate::no_window(&mut cmd);
            let out = cmd.args(["auth", "token"]).output().ok()?;
            if !out.status.success() {
                return None;
            }
            let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if s.is_empty() { None } else { Some(s) }
        })?;
    let bound = bind_secret_placeholder(
        state,
        &json!({"audience_host": "api.github.com", "secret_value": token}),
    )
    .ok()?;
    let gw = bound.get("gateway_url").and_then(|v| v.as_str())?.to_string();
    let ph = bound.get("placeholder").and_then(|v| v.as_str())?.to_string();
    Some((gw, ph))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reuses_existing_github_secretless_binding_without_duplicating() {
        let dir = std::env::temp_dir().join(format!("ga-px-gh-{}", uuid::Uuid::new_v4()));
        let state = Arc::new(ControlState::new(&dir, &dir));
        let first = bind_secret_placeholder(
            &state,
            &json!({"audience_host": "api.github.com", "secret_value": "gho_test_dummy_123456"}),
        )
        .expect("bind");
        let ph1 = first["placeholder"].as_str().unwrap().to_string();
        let (gw, ph2) = find_existing_github_binding(&state).expect("reuse");
        assert!(gw.ends_with("/gw/api.github.com"));
        assert_eq!(ph1, ph2);
        assert_eq!(state.secretless_proxy.lock().unwrap().bindings.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
