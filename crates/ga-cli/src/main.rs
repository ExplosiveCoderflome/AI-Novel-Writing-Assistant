//! Native CLI for GeneralAgent v1.1 (`status`, `attach`, `steer`, `halt`, `trace`, `verify-log`, `evolve`).

use ga_core::ledger::{verify_chain, FlightRecorder};
use std::env;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::Command;
use std::time::{Duration, Instant};

const DEFAULT_ADDR: &str = "127.0.0.1:18790";

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let cmd = args.first().map(|s| s.as_str()).unwrap_or("status");
    let rest = if args.is_empty() { &[][..] } else { &args[1..] };

    match cmd {
        "status" => cmd_status(rest),
        "attach" => cmd_attach(rest),
        "steer" => cmd_steer(rest),
        "halt" => cmd_halt(rest),
        "trace" => cmd_trace(rest),
        "verify-log" => cmd_verify_log(rest),
        "evolve" => cmd_evolve(rest),
        "kb-query" => cmd_daemon_passthrough("kb-query", rest),
        "relay" => cmd_daemon_passthrough("relay", rest),
        "mcp" => cmd_mcp(rest),
        "rsi-report" => cmd_daemon_passthrough("rsi-report", rest),
        "kb-index" => cmd_daemon_passthrough("kb-index", rest),
        "memory-seed" => cmd_daemon_passthrough("memory-seed", rest),
        "backup" => cmd_daemon_passthrough("backup", rest),
        "backup-verify" => cmd_daemon_passthrough("backup-verify", rest),
        "memory" => cmd_http_get("/memory/profile", rest),
        "autonomy" => cmd_http_get("/autonomy", rest),
        "features" => cmd_http_get("/features", rest),
        "jobs" => cmd_jobs(rest),
        "brain" => cmd_http_get("/brain/status", rest),
        "missions" => cmd_missions(rest),
        "recipes" => cmd_http_get("/recipes", rest),
        "workspaces" => cmd_http_get("/workspaces", rest),
        "mission-diff" => cmd_mission_diff(rest),
        "mission-export" => cmd_mission_export(rest),
        "recipe-schedule" => cmd_recipe_schedule(rest),
        "recipe-unschedule" => cmd_recipe_unschedule(rest),
        "do" => cmd_do(rest),
        "--help" | "-h" | "help" => print_usage(),
        other => {
            eprintln!("unknown subcommand: {other}");
            print_usage();
            std::process::exit(2);
        }
    }
}

fn flag_value(args: &[String], flag: &str) -> Option<String> {
    let mut i = 0;
    while i < args.len() {
        if args[i] == flag {
            return args.get(i + 1).cloned();
        }
        if let Some(rest) = args[i].strip_prefix(&format!("{flag}=")) {
            return Some(rest.to_string());
        }
        i += 1;
    }
    None
}

fn load_control_token() -> String {
    let candidates = [
        PathBuf::from(".ga-data").join("control.token"),
        env::current_exe()
            .ok()
            .and_then(|p| p.parent().and_then(|d| d.parent()).and_then(|d| d.parent()).map(|r| r.join(".ga-data").join("control.token")))
            .unwrap_or_default(),
    ];
    for p in candidates {
        if p.is_file() {
            if let Ok(raw) = std::fs::read_to_string(p) {
                let t = raw.trim().to_string();
                if !t.is_empty() {
                    return t;
                }
            }
        }
    }
    String::new()
}

fn http_request(addr: &str, method: &str, path: &str, body: Option<&str>) -> Result<String, String> {
    let sock: SocketAddr = addr
        .parse()
        .map_err(|e| format!("invalid address '{addr}': {e}"))?;
    let mut stream = TcpStream::connect_timeout(&sock, Duration::from_secs(2))
        .map_err(|e| format!("connect {addr} failed: {e}"))?;
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));

    let payload = body.unwrap_or("");
    let tok = load_control_token();
    let tok_hdr = if tok.is_empty() {
        String::new()
    } else {
        format!("X-GA-Token: {tok}\r\n")
    };
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\n{tok_hdr}Content-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("write failed: {e}"))?;
    let mut resp = String::new();
    stream
        .read_to_string(&mut resp)
        .map_err(|e| format!("read failed: {e}"))?;
    if let Some((_, body_part)) = resp.split_once("\r\n\r\n") {
        Ok(body_part.to_string())
    } else {
        Ok(resp)
    }
}

fn cmd_status(args: &[String]) {
    let addr = flag_value(args, "--addr").unwrap_or_else(|| DEFAULT_ADDR.into());
    match http_request(&addr, "GET", "/status", None) {
        Ok(body) => println!("{body}"),
        Err(e) => {
            eprintln!("status failed: {e}");
            std::process::exit(1);
        }
    }
}

fn cmd_attach(args: &[String]) {
    let addr = flag_value(args, "--addr").unwrap_or_else(|| DEFAULT_ADDR.into());
    let once = args.iter().any(|a| a == "--once");
    let poll_ms: u64 = flag_value(args, "--poll-ms")
        .and_then(|s| s.parse().ok())
        .unwrap_or(500);
    let mut last_len = 0usize;
    loop {
        match http_request(&addr, "GET", "/trace?limit=20", None) {
            Ok(body) => {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
                    if let Some(arr) = val.get("entries").and_then(|v| v.as_array()) {
                        if arr.len() != last_len || once {
                            for e in arr {
                                println!("{}", e);
                            }
                            last_len = arr.len();
                        }
                    }
                } else {
                    println!("{body}");
                }
            }
            Err(e) => {
                eprintln!("attach error: {e}");
                std::process::exit(1);
            }
        }
        if once {
            break;
        }
        std::thread::sleep(Duration::from_millis(poll_ms));
    }
}

fn cmd_steer(args: &[String]) {
    let addr = flag_value(args, "--addr").unwrap_or_else(|| DEFAULT_ADDR.into());
    let message = args
        .iter()
        .find(|a| !a.starts_with("--") && *a != &addr)
        .cloned()
        .unwrap_or_default();
    if message.trim().is_empty() {
        eprintln!("usage: ga-cli steer \"<message>\" [--addr <host:port>]");
        std::process::exit(2);
    }
    let body = serde_json::json!({ "message": message }).to_string();
    match http_request(&addr, "POST", "/steer", Some(&body)) {
        Ok(resp) => println!("{resp}"),
        Err(e) => {
            eprintln!("steer failed: {e}");
            std::process::exit(1);
        }
    }
}

fn cmd_halt(args: &[String]) {
    let addr = flag_value(args, "--addr").unwrap_or_else(|| DEFAULT_ADDR.into());
    let t0 = Instant::now();
    match http_request(&addr, "POST", "/halt", None) {
        Ok(resp) => {
            let ms = t0.elapsed().as_secs_f64() * 1000.0;
            println!("HALT_OK latency_ms={ms:.3} response={resp}");
            if ms > 10.0 {
                eprintln!("WARN: halt latency {ms:.3} ms exceeded 10.0 ms target");
            }
        }
        Err(e) => {
            eprintln!("halt failed: {e}");
            std::process::exit(1);
        }
    }
}

fn cmd_trace(args: &[String]) {
    let limit = flag_value(args, "--limit").unwrap_or_else(|| "20".into());
    if let Some(dir) = flag_value(args, "--data-dir") {
        let p = PathBuf::from(dir).join("flight_recorder.jsonl");
        let n = limit.parse().unwrap_or(20);
        match FlightRecorder::tail(&p, n) {
            Ok(entries) => {
                println!("{}", serde_json::to_string_pretty(&entries).unwrap_or_default());
                return;
            }
            Err(e) => {
                eprintln!("trace read error: {e}");
                std::process::exit(1);
            }
        }
    }
    let addr = flag_value(args, "--addr").unwrap_or_else(|| DEFAULT_ADDR.into());
    match http_request(&addr, "GET", &format!("/trace?limit={limit}"), None) {
        Ok(body) => println!("{body}"),
        Err(e) => {
            eprintln!("trace failed: {e}");
            std::process::exit(1);
        }
    }
}

fn cmd_verify_log(args: &[String]) {
    let Some(raw) = args.first() else {
        eprintln!("usage: ga-cli verify-log <flight_recorder.jsonl>");
        std::process::exit(2);
    };
    let path = PathBuf::from(raw);
    match verify_chain(&path) {
        Ok(v) => {
            println!(
                "VERIFY_OK entries={} head_hash={}",
                v.entries, v.head_hash
            );
        }
        Err(e) => {
            eprintln!("VERIFY_FAIL {e}");
            std::process::exit(1);
        }
    }
}

fn cmd_evolve(args: &[String]) {
    let mut daemon_exe = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("ga-daemon.exe")))
        .filter(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from("ga-daemon.exe"));
    if let Some(explicit) = flag_value(args, "--daemon-bin") {
        daemon_exe = PathBuf::from(explicit);
    }
    let status = Command::new(&daemon_exe)
        .arg("evolve")
        .args(args)
        .status();
    match status {
        Ok(s) => std::process::exit(s.code().unwrap_or(1)),
        Err(e) => {
            eprintln!("failed to launch {}: {e}", daemon_exe.display());
            std::process::exit(1);
        }
    }
}

fn cmd_daemon_passthrough(subcmd: &str, args: &[String]) {
    let mut daemon_exe = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("ga-daemon.exe")))
        .filter(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from("ga-daemon.exe"));
    if let Some(explicit) = flag_value(args, "--daemon-bin") {
        daemon_exe = PathBuf::from(explicit);
    }
    let status = Command::new(&daemon_exe)
        .arg(subcmd)
        .args(args)
        .status();
    match status {
        Ok(s) => std::process::exit(s.code().unwrap_or(1)),
        Err(e) => {
            eprintln!("failed to launch {}: {e}", daemon_exe.display());
            std::process::exit(1);
        }
    }
}

fn cmd_mcp(args: &[String]) {
    if args.first().map(|s| s.as_str()) != Some("call") {
        eprintln!("usage: ga-cli mcp call <target_cmd_or_url> <tool_name> [args_json]");
        std::process::exit(2);
    }
    cmd_daemon_passthrough("mcp-call", &args[1..]);
}

fn cmd_http_get(path: &str, args: &[String]) {
    let addr = flag_value(args, "--addr").unwrap_or_else(|| DEFAULT_ADDR.into());
    match http_request(&addr, "GET", path, None) {
        Ok(body) => println!("{body}"),
        Err(e) => {
            eprintln!("request {path} failed: {e}");
            std::process::exit(1);
        }
    }
}

fn cmd_jobs(args: &[String]) {
    if let Some(id) = args.iter().find(|a| !a.starts_with("--")) {
        let encoded = id.replace('&', "%26").replace('#', "%23").replace(' ', "%20");
        cmd_http_get(&format!("/jobs/detail?id={encoded}&limit=10"), args);
    } else {
        cmd_http_get("/jobs", args);
    }
}

fn cmd_missions(args: &[String]) {
    if let Some(id) = args.iter().find(|a| !a.starts_with("--")) {
        let encoded = id.replace('&', "%26").replace('#', "%23").replace(' ', "%20");
        cmd_http_get(&format!("/missions/detail?id={encoded}"), args);
    } else {
        cmd_http_get("/missions", args);
    }
}

fn cmd_do(args: &[String]) {
    let addr = flag_value(args, "--addr").unwrap_or_else(|| DEFAULT_ADDR.into());
    let worker = flag_value(args, "--worker").unwrap_or_else(|| "auto".into());
    let ws_alias = flag_value(args, "--workspace").unwrap_or_default();
    let mut prompt = String::new();
    let mut skip_next = false;
    for a in args {
        if skip_next {
            skip_next = false;
            continue;
        }
        if a == "--addr" || a == "--worker" || a == "--workspace" || a == "--timeout-secs" || a == "--max-turns" {
            skip_next = true;
            continue;
        }
        if a.starts_with("--") {
            continue;
        }
        if !prompt.is_empty() {
            prompt.push(' ');
        }
        prompt.push_str(a);
    }
    if prompt.trim().is_empty() {
        eprintln!("usage: ga-cli do \"<prompt>\" [--worker auto|hermes|agy|local-4090] [--workspace <alias>] [--addr <host:port>]");
        std::process::exit(2);
    }
    let body = serde_json::json!({
        "prompt": prompt,
        "worker": worker,
        "workspace_alias": ws_alias,
        "source": "cli"
    })
    .to_string();
    match http_request(&addr, "POST", "/missions/run", Some(&body)) {
        Ok(resp) => println!("{resp}"),
        Err(e) => {
            eprintln!("mission start failed: {e}");
            std::process::exit(1);
        }
    }
}

fn cmd_mission_diff(args: &[String]) {
    let id = args.iter().find(|a| !a.starts_with("--")).cloned().unwrap_or_default();
    if id.is_empty() {
        eprintln!("usage: ga-cli mission-diff <id> [--addr <host:port>]");
        std::process::exit(2);
    }
    let encoded = id.replace('&', "%26").replace('#', "%23").replace(' ', "%20");
    cmd_http_get(&format!("/missions/diff?id={encoded}"), args);
}

fn cmd_mission_export(args: &[String]) {
    let addr = flag_value(args, "--addr").unwrap_or_else(|| DEFAULT_ADDR.into());
    let branch = flag_value(args, "--branch");
    let mut skip_next = false;
    let mut id = String::new();
    for a in args {
        if skip_next { skip_next = false; continue; }
        if a == "--addr" || a == "--branch" { skip_next = true; continue; }
        if !a.starts_with("--") && id.is_empty() { id = a.clone(); }
    }
    if id.is_empty() {
        eprintln!("usage: ga-cli mission-export <id> [--branch mission/...] [--addr <host:port>]");
        std::process::exit(2);
    }
    let mut body = serde_json::json!({"mission_id": id});
    if let Some(b) = branch { body["branch_name"] = serde_json::json!(b); }
    match http_request(&addr, "POST", "/missions/export-branch", Some(&body.to_string())) {
        Ok(resp) => println!("{resp}"),
        Err(e) => { eprintln!("mission export failed: {e}"); std::process::exit(1); }
    }
}

fn cmd_recipe_schedule(args: &[String]) {
    let addr = flag_value(args, "--addr").unwrap_or_else(|| DEFAULT_ADDR.into());
    let cadence = flag_value(args, "--cadence").unwrap_or_else(|| "daily".into());
    let mut skip_next = false;
    let mut name = String::new();
    for a in args {
        if skip_next { skip_next = false; continue; }
        if a == "--addr" || a == "--cadence" { skip_next = true; continue; }
        if !a.starts_with("--") && name.is_empty() { name = a.clone(); }
    }
    if name.is_empty() {
        eprintln!("usage: ga-cli recipe-schedule <name> [--cadence daily|weekly|12h|hourly] [--addr <host:port>]");
        std::process::exit(2);
    }
    let body = serde_json::json!({"name": name, "cadence": cadence, "auto_deliver_artifacts": true}).to_string();
    match http_request(&addr, "POST", "/recipes/schedule", Some(&body)) {
        Ok(resp) => println!("{resp}"),
        Err(e) => { eprintln!("recipe schedule failed: {e}"); std::process::exit(1); }
    }
}

fn cmd_recipe_unschedule(args: &[String]) {
    let addr = flag_value(args, "--addr").unwrap_or_else(|| DEFAULT_ADDR.into());
    let name = args.iter().find(|a| !a.starts_with("--")).cloned().unwrap_or_default();
    if name.is_empty() {
        eprintln!("usage: ga-cli recipe-unschedule <name> [--addr <host:port>]");
        std::process::exit(2);
    }
    let body = serde_json::json!({"name": name}).to_string();
    match http_request(&addr, "POST", "/recipes/unschedule", Some(&body)) {
        Ok(resp) => println!("{resp}"),
        Err(e) => { eprintln!("recipe unschedule failed: {e}"); std::process::exit(1); }
    }
}

fn print_usage() {
    println!(
        "ga-cli v{}\n\
         Subcommands:\n\
           status [--addr 127.0.0.1:18790]\n\
           attach [--addr 127.0.0.1:18790] [--poll-ms 500] [--once]\n\
           steer \"<message>\" [--addr 127.0.0.1:18790]\n\
           halt [--addr 127.0.0.1:18790]\n\
           trace [--addr <host:port> | --data-dir <dir>] [--limit 20]\n\
           verify-log <flight_recorder.jsonl>\n\
           memory [--addr 127.0.0.1:18790] | kb-index [flags] | memory-seed [flags]\n\
           autonomy [--addr 127.0.0.1:18790]\n\
           features [--addr 127.0.0.1:18790]\n\
           jobs [<id>] [--addr 127.0.0.1:18790]\n\
           missions [<id>] [--addr 127.0.0.1:18790] | mission-diff <id> | mission-export <id> [--branch mission/...]\n\
           recipes [--addr 127.0.0.1:18790] | recipe-schedule <name> [--cadence daily|weekly|12h] | recipe-unschedule <name>\n\
           workspaces [--addr 127.0.0.1:18790]\n\
           do \"<prompt>\" [--worker auto|hermes|agy|local-4090] [--workspace <alias>]\n\
           brain [--addr 127.0.0.1:18790]\n\
           backup [flags] | backup-verify --archive <path> [flags]\n\
           evolve [ga-daemon evolve flags...]",
        env!("CARGO_PKG_VERSION")
    );
}
