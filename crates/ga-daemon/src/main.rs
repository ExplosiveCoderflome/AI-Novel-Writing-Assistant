//! GeneralAgent v1.1 core daemon binary (`serve`, `evolve`, `--simulate-crash`).

mod cage;
mod ipc;
mod model_adapter;
mod odco_client;
mod privacy_relay;
mod prompt_cache;
mod seed_loop;

use ga_core::ledger::FlightRecorder;
use ga_core::privacy::Sensitivity;
use ga_core::scope_guard::MutationScope;
use ipc::{serve_control_loop, ControlState};
use odco_client::{default_odco_transport, query_kb};
use privacy_relay::{run_lane_b_relay, OllamaClient, RelayModelMode, RelayRequest};
use seed_loop::{run_evolve_attempt, EvolveRequest, ProposalSource};
use serde_json::json;
use std::env;
use std::path::PathBuf;
use std::sync::Arc;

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

fn print_usage() {
    println!(
        "ga-daemon v{}\n\
         Usage:\n\
           ga-daemon serve [--repo-root <dir>] [--data-dir <dir>] [--listen 127.0.0.1:18790]\n\
           ga-daemon evolve --target <rel> --scope <spec> --dev-cmd <cmd> --blind-cmd <cmd> --baseline <f64> [--live-agy | --proposal-file <path>] [--promote]\n\
           ga-daemon --simulate-crash",
        env!("CARGO_PKG_VERSION")
    );
}
