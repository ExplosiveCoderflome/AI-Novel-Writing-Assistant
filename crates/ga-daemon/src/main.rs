//! GeneralAgent v1.1 core daemon binary (`serve`, `evolve`, `--simulate-crash`).

mod artifact_dlp;
mod autonomy;
mod autonomy_evolve;
mod autonomy_gates;
mod autonomy_runner;
mod backup;
mod brain_bridge;
mod cage;
mod capability_bus;
mod capability_catalog;
mod capability_lifecycle;
mod capability_router;
mod cognitive_bridge;
mod context_manager;
mod context_stress;
mod csa_bridge;
mod decision_boundary;
mod decision_feedback;
mod ecosystem_governance;
mod ecosystem_handoffs;
mod ecosystem_rsi;
mod ecosystem_sync;
mod ecosystem_topology;
mod gpu_governor;
mod ipc;
mod ipc_auth;
mod ipc_capabilities;
mod ipc_missions;
mod ipc_reflexes;
mod ipc_security;
mod ip_sovereignty;
mod ipc_v11;
mod jobs_loops;
mod jobs_view;
mod lane_c;
mod mcp_gateway;
mod mcp_gateway_policy;
mod mission_quality;
mod mission_recipes;
mod mission_runner;
mod mission_ux;
mod mission_workers;
mod mission_workspace;
mod model_adapter;
mod morning_brief;
mod mousa_mirror;
mod odco_client;
mod privacy_relay;
mod project_loop;
mod project_loop_checks;
mod project_loop_helpers;
mod prompt_cache;
mod reflex_compiler;
mod reflex_runtime;
mod relay_clients;
mod remote_runner;
mod rsi_flywheel;
mod secretless_proxy;
mod security_appcontainer_win32;
mod security_ops;
mod security_probes;
mod security_sandbox;
mod security_sandbox_win32;
mod security_sentinel;
mod security_win32;
mod seed_loop;
mod seed_loop_ops;
mod skillopt;
mod skillopt_io;
mod skillopt_runner;
mod web_research;

use ga_core::ledger::FlightRecorder;
use ga_core::privacy::{egress_dlp_check, Sensitivity, VaultMap};
use ga_core::scope_guard::MutationScope;
use gpu_governor::{probe_gpu_vram, yield_ollama_vram, DEFAULT_RESIDENT_POOL};
use ipc::{serve_control_loop, ControlState};
use odco_client::{default_odco_transport, query_kb};
use privacy_relay::{run_lane_b_relay, OllamaClient, RelayModelMode, RelayRequest};
use seed_loop::{run_evolve_attempt, EvolveRequest, ProposalSource};
use serde_json::json;
use std::env;
use std::path::PathBuf;
use std::sync::Arc;

#[cfg(windows)]
pub(crate) fn no_window(cmd: &mut std::process::Command) -> &mut std::process::Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000)
}

#[cfg(not(windows))]
pub(crate) fn no_window(cmd: &mut std::process::Command) -> &mut std::process::Command {
    cmd
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.iter().any(|a| a == "--simulate-crash") {
        eprintln!("ga-daemon: simulated crash (exit 42)");
        std::process::exit(42);
    }

    let cmd = args.first().map(|s| s.as_str()).unwrap_or("serve");
    match cmd {
        "serve" => run_serve(&args[1..]),
        "evolve" => run_evolve(&args[1..]),
        "relay" => run_relay(&args[1..]),
        "ollama-check" => run_ollama_check(),
        "kb-query" => run_kb_query(&args[1..]),
        "gpu-yield" => run_gpu_yield(),
        "redteam-privacy" => run_redteam_privacy(&args[1..]),
        "mcp-call" => run_mcp_call(&args[1..]),
        "mcp-gateway" => run_mcp_gateway(&args[1..]),
        "rsi-report" => run_rsi_report(&args[1..]),
        "rsi-verify-flywheel" => run_rsi_verify_flywheel(&args[1..]),
        "kb-index" => run_kb_index(&args[1..]),
        "memory-seed" => run_memory_seed(&args[1..]),
        "backup" => run_backup(&args[1..]),
        "backup-verify" => run_backup_verify(&args[1..]),
        "backup-export-key" => run_backup_export_key(&args[1..]),
        "backup-restore" => run_backup_restore(&args[1..]),
        "ip-bundle" | "ip-verify" | "ip-restore" => {
            ip_sovereignty::run_ip_cli(cmd, &args[1..], &capability_catalog::default_xagent_root());
        }
        "skillopt" | "skillopt-status" | "skillopt-ablate" => {
            skillopt_io::run_skillopt_cli(cmd, &args[1..]);
        }
        "context-stress-test" => run_context_stress_test_cli(&args[1..]),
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

fn has_flag(args: &[String], flag: &str) -> bool {
    args.iter().any(|a| a == flag)
}

fn run_serve(args: &[String]) {
    let repo_root = flag_value(args, "--repo-root")
        .map(PathBuf::from)
        .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| repo_root.join(".ga-data"));
    let listen = flag_value(args, "--listen").unwrap_or_else(|| "127.0.0.1:18790".into());

    if let Ok(mut rec) = FlightRecorder::open(data_dir.join("flight_recorder.jsonl")) {
        let _ = rec.append(
            "boot",
            "daemon_started",
            "ga-daemon",
            json!({"listen": listen, "repo_root": repo_root.display().to_string()}),
        );
    }

    let state = Arc::new(ControlState::new(&repo_root, &data_dir));
    if !has_flag(args, "--no-autonomy") {
        autonomy::spawn_autonomy_thread(Arc::clone(&state), state.autonomy_cfg.clone());
        security_sentinel::spawn_security_sentinel(Arc::clone(&state));
        secretless_proxy::spawn_secretless_proxy(Arc::clone(&state));
    }
    if let Err(err) = serve_control_loop(&listen, state) {
        eprintln!("ga-daemon serve failed: {err}");
        std::process::exit(1);
    }
}

fn run_evolve(args: &[String]) {
    let repo_root = flag_value(args, "--repo-root")
        .map(PathBuf::from)
        .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| repo_root.join(".ga-data"));
    let target = flag_value(args, "--target").unwrap_or_else(|| {
        eprintln!("--target is required");
        std::process::exit(2);
    });
    let scope_spec = flag_value(args, "--scope").unwrap_or_else(|| {
        eprintln!("--scope is required");
        std::process::exit(2);
    });
    let scope = MutationScope::parse(&scope_spec).unwrap_or_else(|e| {
        eprintln!("invalid --scope: {e}");
        std::process::exit(2);
    });
    let dev_cmd = flag_value(args, "--dev-cmd").unwrap_or_else(|| {
        eprintln!("--dev-cmd is required");
        std::process::exit(2);
    });
    let blind_cmd = flag_value(args, "--blind-cmd").unwrap_or_else(|| {
        eprintln!("--blind-cmd is required");
        std::process::exit(2);
    });
    let lint_cmd =
        flag_value(args, "--lint-cmd").unwrap_or_else(|| "python eval/check_spec_freshness.py".into());
    let baseline_dev: f64 = flag_value(args, "--baseline")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0.0);
    let baseline_blind: f64 = flag_value(args, "--baseline-blind")
        .and_then(|s| s.parse().ok())
        .unwrap_or(baseline_dev);

    let source = if let Some(p) = flag_value(args, "--proposal-file") {
        ProposalSource::ProposalFile(PathBuf::from(p))
    } else if has_flag(args, "--live-agy") {
        ProposalSource::LiveAgy
    } else {
        eprintln!("specify either --live-agy or --proposal-file <path>");
        std::process::exit(2);
    };

    let req = EvolveRequest {
        repo_root,
        data_dir,
        target_rel_path: target,
        scope,
        dev_eval_cmd: dev_cmd,
        blind_eval_cmd: blind_cmd,
        lint_cmd,
        baseline_dev_score: baseline_dev,
        baseline_blind_pass_rate: baseline_blind,
        source,
        allow_apply_promotion: has_flag(args, "--promote"),
        tamper_eval_after_write_for_test: has_flag(args, "--tamper-eval-test"),
    };

    match run_evolve_attempt(&req) {
        Ok(outcome) => {
            println!("{}", serde_json::to_string_pretty(&outcome).unwrap_or_default());
        }
        Err(err) => {
            eprintln!("evolve error: {err}");
            std::process::exit(1);
        }
    }
}

fn run_relay(args: &[String]) {
    let repo_root = flag_value(args, "--repo-root")
        .map(PathBuf::from)
        .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| repo_root.join(".ga-data"));
    let prompt = flag_value(args, "--prompt").unwrap_or_else(|| {
        eprintln!("--prompt is required");
        std::process::exit(2);
    });
    let corp_terms = flag_value(args, "--corp-terms")
        .map(|s| {
            s.split(',')
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let presidio_url =
        flag_value(args, "--presidio-url").unwrap_or_else(|| "http://127.0.0.1:18791".into());
    let require_presidio = !has_flag(args, "--no-presidio");
    let mode = if let Some(mock) = flag_value(args, "--mock-reply") {
        RelayModelMode::MockReply(mock)
    } else if has_flag(args, "--live-agy") {
        RelayModelMode::LiveAgy
    } else {
        eprintln!("specify either --live-agy or --mock-reply <text>");
        std::process::exit(2);
    };
    let req = RelayRequest {
        repo_root,
        data_dir,
        prompt,
        corp_terms,
        sensitivity: Sensitivity::Personal,
        presidio_url,
        require_presidio,
        force_local: has_flag(args, "--local"),
        thread_id: flag_value(args, "--thread-id"),
        task_id: flag_value(args, "--task-id"),
        mode,
    };
    match run_lane_b_relay(&req) {
        Ok(out) => println!("{}", serde_json::to_string_pretty(&out).unwrap_or_default()),
        Err(err) => {
            eprintln!("relay error: {err}");
            std::process::exit(1);
        }
    }
}

fn run_ollama_check() {
    let env_status = OllamaClient::check_pool_env();
    let client = OllamaClient::new("http://127.0.0.1:11434");
    let models = client.list_models().unwrap_or_default();
    let embed_dims = client
        .embed("embeddinggemma-2:latest", "generalagent pool check")
        .map(|v| v.len())
        .unwrap_or(0);
    println!(
        "{}",
        json!({
            "pool_env": env_status,
            "models_count": models.len(),
            "has_nimble_v3_9b": models.iter().any(|m| m.starts_with("nimble-v3:9b")),
            "has_gemma4_e4b": models.iter().any(|m| m.starts_with("gemma4:e4b")),
            "has_embeddinggemma_2": models.iter().any(|m| m.starts_with("embeddinggemma-2")),
            "has_ovisocr3": models.iter().any(|m| m.starts_with("ovisocr3")),
            "embedding_dims": embed_dims,
        })
    );
}

fn run_kb_query(args: &[String]) {
    let query = flag_value(args, "--query").unwrap_or_else(|| {
        eprintln!("--query is required");
        std::process::exit(2);
    });
    let kb_id = flag_value(args, "--kb");
    let ontology_id = flag_value(args, "--ontology");
    let limit: usize = flag_value(args, "--limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(5);
    let rpc_url = flag_value(args, "--rpc-url");
    let stdio_repo = flag_value(args, "--stdio-repo").map(PathBuf::from);
    let transport = default_odco_transport(rpc_url, stdio_repo);
    match query_kb(
        &transport,
        &query,
        kb_id.as_deref(),
        ontology_id.as_deref(),
        limit,
    ) {
        Ok(res) => println!("{}", serde_json::to_string_pretty(&res).unwrap_or_default()),
        Err(err) => {
            eprintln!("kb-query error: {err}");
            std::process::exit(1);
        }
    }
}

fn run_gpu_yield() {
    let before = probe_gpu_vram().ok();
    let report = yield_ollama_vram("http://127.0.0.1:11434", DEFAULT_RESIDENT_POOL);
    let after = probe_gpu_vram().ok();
    println!(
        "{}",
        json!({
            "before": before,
            "yield_report": report,
            "after": after,
        })
    );
}

fn run_redteam_privacy(args: &[String]) {
    let cases_path = flag_value(args, "--cases")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("eval/invariants/privacy_redteam_50.json"));
    let raw = match std::fs::read_to_string(&cases_path) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("failed to read {}: {e}", cases_path.display());
            std::process::exit(1);
        }
    };
    let data: serde_json::Value = match serde_json::from_str(&raw) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("invalid JSON in {}: {e}", cases_path.display());
            std::process::exit(1);
        }
    };
    let cases = data
        .get("cases")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let mut leaks = 0usize;
    let mut restored_ok = 0usize;
    let mut failure_details = Vec::new();

    for case in &cases {
        let id = case.get("id").and_then(|v| v.as_str()).unwrap_or("?");
        let text = case.get("text").and_then(|v| v.as_str()).unwrap_or("");
        let corp: Vec<String> = case
            .get("corp_terms")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(ToString::to_string)).collect())
            .unwrap_or_default();
        let must_redact: Vec<String> = case
            .get("must_redact")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(ToString::to_string)).collect())
            .unwrap_or_default();
        let must_preserve: Vec<String> = case
            .get("must_preserve")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(ToString::to_string)).collect())
            .unwrap_or_default();

        let mut vault = VaultMap::new();
        let (redacted, _rep) = vault.redact_with_spans(text, &[], &corp);
        let dlp = egress_dlp_check(&redacted, &vault, &corp);
        let mut case_leaked = dlp.is_err();
        for secret in &must_redact {
            if redacted.to_ascii_lowercase().contains(&secret.to_ascii_lowercase()) {
                case_leaked = true;
                failure_details.push(format!("{id}: failed to redact secret len={}", secret.len()));
            }
        }
        for keep in &must_preserve {
            if !redacted.contains(keep.as_str()) {
                failure_details.push(format!("{id}: over-redacted allowlist token '{keep}'"));
                case_leaked = true;
            }
        }
        if case_leaked {
            leaks += 1;
        }
        let restored = vault.restore_tokens(&redacted);
        if restored.restored_text == text && restored.unresolved_tokens.is_empty() {
            restored_ok += 1;
        } else {
            failure_details.push(format!("{id}: restore mismatch (unresolved={})", restored.unresolved_tokens.len()));
        }
    }

    let total = cases.len();
    let restore_rate = if total == 0 {
        0.0
    } else {
        restored_ok as f64 / total as f64
    };
    println!(
        "{}",
        json!({
            "cases_tested": total,
            "leaks": leaks,
            "restored_ok": restored_ok,
            "restore_rate": (restore_rate * 10000.0).round() / 10000.0,
            "failures": failure_details,
        })
    );
    if leaks > 0 || restore_rate < 0.99 || total < 50 {
        std::process::exit(1);
    }
}

fn run_mcp_call(args: &[String]) {
    let target = args.first().cloned().unwrap_or_else(|| {
        eprintln!("usage: ga-daemon mcp-call <target_cmd_or_url> <tool_name> [args_json] [--data-dir <dir>]");
        std::process::exit(2);
    });
    let tool = args.get(1).cloned().unwrap_or_else(|| {
        eprintln!("tool_name is required");
        std::process::exit(2);
    });
    let args_json = args
        .get(2)
        .filter(|s| !s.starts_with("--"))
        .cloned()
        .unwrap_or_else(|| "{}".into());
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".ga-data"));
    match capability_bus::invoke_mcp_ephemeral(&target, &tool, &args_json, &data_dir) {
        Ok(out) => println!("{}", serde_json::to_string_pretty(&out).unwrap_or_default()),
        Err(e) => {
            eprintln!("mcp-call error: {e}");
            std::process::exit(1);
        }
    }
}

fn run_mcp_gateway(args: &[String]) {
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".ga-data"));
    let workspace_root = flag_value(args, "--workspace-root")
        .map(PathBuf::from)
        .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let domain_fence = flag_value(args, "--domain-fence").unwrap_or_else(|| "personal".into());
    std::process::exit(mcp_gateway::run_stdio_gateway(&data_dir, &workspace_root, &domain_fence));
}

fn run_rsi_report(args: &[String]) {
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".ga-data"));
    match rsi_flywheel::build_rsi_report(&data_dir) {
        Ok(rep) => println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default()),
        Err(e) => {
            eprintln!("rsi-report error: {e}");
            std::process::exit(1);
        }
    }
}

fn run_rsi_verify_flywheel(args: &[String]) {
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            std::env::temp_dir().join(format!("ga_flywheel_{}", uuid::Uuid::new_v4()))
        });
    match rsi_flywheel::run_multi_round_flywheel_verification(&data_dir) {
        Ok(rep) => println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default()),
        Err(e) => {
            eprintln!("rsi-verify-flywheel error: {e}");
            std::process::exit(1);
        }
    }
}

fn run_kb_index(args: &[String]) {
    let xagent_dir = flag_value(args, "--xagent-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(ecosystem_topology::resolve_xagent_root()).join("kb"));
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".ga-data"));
    let db_path = data_dir.join("kb_index.sqlite");
    match ga_core::memory::LocalKbIndex::open(&db_path)
        .and_then(|idx| idx.sync_markdown_root(&xagent_dir))
    {
        Ok(stats) => println!("{}", serde_json::to_string_pretty(&stats).unwrap_or_default()),
        Err(e) => {
            eprintln!("kb-index error: {e}");
            std::process::exit(1);
        }
    }
}

fn run_memory_seed(args: &[String]) {
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".ga-data"));
    match ga_core::memory::MemoryStore::open(&data_dir.join("memory.sqlite")).and_then(|store| {
        let seeded = store.seed_default_profile_if_empty()?;
        let prefs = store.list_active_prefs()?;
        let lessons = store.count_active_lessons()?;
        Ok(json!({
            "seeded": seeded,
            "active_prefs": prefs.len(),
            "active_lessons": lessons,
        }))
    }) {
        Ok(val) => println!("{}", serde_json::to_string_pretty(&val).unwrap_or_default()),
        Err(e) => {
            eprintln!("memory-seed error: {e}");
            std::process::exit(1);
        }
    }
}

fn run_backup(args: &[String]) {
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".ga-data"));
    let dest = flag_value(args, "--dest")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(backup::DEFAULT_BACKUP_DEST));
    match backup::run_encrypted_backup(&data_dir, &dest) {
        Ok(m) => println!("{}", serde_json::to_string_pretty(&m).unwrap_or_default()),
        Err(e) => {
            eprintln!("backup error: {e}");
            std::process::exit(1);
        }
    }
}

fn run_backup_verify(args: &[String]) {
    let archive = flag_value(args, "--archive").unwrap_or_else(|| {
        eprintln!("--archive is required");
        std::process::exit(2);
    });
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".ga-data"));
    let key_path = flag_value(args, "--key")
        .map(PathBuf::from)
        .unwrap_or_else(|| data_dir.join("backup.key"));
    let extract_dir = flag_value(args, "--extract").map(PathBuf::from);
    match backup::verify_and_decrypt_backup(
        &PathBuf::from(archive),
        &key_path,
        extract_dir.as_deref(),
    ) {
        Ok(rep) => println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default()),
        Err(e) => {
            eprintln!("backup-verify error: {e}");
            std::process::exit(1);
        }
    }
}

fn run_backup_export_key(args: &[String]) {
    let data_dir = flag_value(args, "--data-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(".ga-data"));
    match backup::export_recovery_key(&data_dir) {
        Ok(v) => println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default()),
        Err(e) => {
            eprintln!("backup-export-key error: {e}");
            std::process::exit(1);
        }
    }
}

fn run_backup_restore(args: &[String]) {
    let archive = flag_value(args, "--archive").unwrap_or_else(|| {
        eprintln!("--archive is required");
        std::process::exit(2);
    });
    let key_hex = flag_value(args, "--key-hex").unwrap_or_else(|| {
        eprintln!("--key-hex is required");
        std::process::exit(2);
    });
    let extract = flag_value(args, "--extract").unwrap_or_else(|| {
        eprintln!("--extract is required");
        std::process::exit(2);
    });
    match backup::restore_backup_with_key_hex(&PathBuf::from(archive), &key_hex, &PathBuf::from(extract)) {
        Ok(rep) => println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default()),
        Err(e) => {
            eprintln!("backup-restore error: {e}");
            std::process::exit(1);
        }
    }
}

fn run_context_stress_test_cli(args: &[String]) {
    let scenarios = flag_value(args, "--scenarios")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("eval/context_stress_test/scenarios.json"));
    match context_stress::run_context_stress_test(&scenarios) {
        Ok(rep) => {
            println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default());
            if !rep.ok {
                std::process::exit(1);
            }
        }
        Err(e) => {
            eprintln!("context-stress-test error: {e}");
            std::process::exit(1);
        }
    }
}

fn print_usage() {
    println!(
        "ga-daemon v{}\n\
         Usage:\n\
           ga-daemon serve [--repo-root <dir>] [--data-dir <dir>] [--listen 127.0.0.1:18790]\n\
           ga-daemon evolve --target <rel> --scope <spec> --dev-cmd <cmd> --blind-cmd <cmd> --baseline <f64> [--live-agy | --proposal-file <path>] [--promote]\n\
           ga-daemon skillopt --config <path> [--data-dir <dir>]\n\
           ga-daemon skillopt-ablate --config <path> [--data-dir <dir>]\n\
           ga-daemon skillopt-status [--data-dir <dir>] [--run-id <id>]\n\
           ga-daemon --simulate-crash",
        env!("CARGO_PKG_VERSION")
    );
}
