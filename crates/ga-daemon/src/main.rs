//! GeneralAgent v1.1 core daemon binary (`serve`, `evolve`, `--simulate-crash`).

mod cage;
mod ipc;
mod model_adapter;
mod prompt_cache;
mod seed_loop;

use ga_core::ledger::FlightRecorder;
use ga_core::scope_guard::MutationScope;
use ipc::{serve_control_loop, ControlState};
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

    let state = Arc::new(ControlState::new(&data_dir));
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
