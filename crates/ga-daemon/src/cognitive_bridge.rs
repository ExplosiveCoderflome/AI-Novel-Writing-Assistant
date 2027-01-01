//! Read-only bridge mounting `C:\Users\lilin\xagent\experts` cognitive reflexes.
//! Strictly zero writes (uses `PYTHONDONTWRITEBYTECODE=1`, scrubbed env, `CREATE_NO_WINDOW`).

use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const DEFAULT_XAGENT_ROOT: &str = r"C:\Users\lilin\xagent";
const DEFAULT_EXPERTS_DIR: &str = r"C:\Users\lilin\xagent\experts";

const COGNITIVE_RUNNER_PY: &str = r#"
import importlib.util, json, sys, os

def load_mod(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

payload = json.loads(sys.stdin.read() or "{}")
exp_dir = payload["expert_dir"]
text = str(payload.get("text") or "")
mode = str(payload.get("mode") or "auto")
sys.path.insert(0, exp_dir)

calc_path = os.path.join(exp_dir, "calculators.py")
inv_path = os.path.join(exp_dir, "invariants.py")
pack_path = os.path.join(exp_dir, "expert_pack.json")
manifest_path = os.path.join(exp_dir, "manifest.json")

calc = load_mod("ga_cog_calc", calc_path)
inv = load_mod("ga_cog_inv", inv_path) if os.path.isfile(inv_path) else None

pack = {}
if os.path.isfile(pack_path):
    with open(pack_path, "r", encoding="utf-8") as f:
        pack = json.load(f)
manifest = {}
if os.path.isfile(manifest_path):
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)

analysis = calc.run_all(text, mode) if hasattr(calc, "run_all") else {}
inv_errs = []
if inv is not None and hasattr(inv, "check_calculator_invariants"):
    for k, v in (analysis.items() if isinstance(analysis, dict) else []):
        if isinstance(v, dict):
            fn = str(v.get("analyzer") or k)
            errs = inv.check_calculator_invariants(text, v, fn)
            if errs:
                inv_errs.extend(errs)

oob = pack.get("out_of_scope_boundaries") or []
if inv is not None and hasattr(inv, "check_retrieval_invariants"):
    r_errs = inv.check_retrieval_invariants(manifest, {"out_of_scope_boundaries": oob})
    if r_errs:
        inv_errs.extend(r_errs)

out = {
    "expert_id": manifest.get("expert_id") or os.path.basename(exp_dir),
    "title": manifest.get("title") or "",
    "domain": manifest.get("domain") or "",
    "invariant_ok": len(inv_errs) == 0,
    "invariant_errors": inv_errs,
    "analysis": analysis,
    "out_of_scope_boundaries": oob[:6],
}
sys.stdout.write(json.dumps(out, ensure_ascii=False))
"#;

pub fn resolve_xagent_root() -> PathBuf {
    env::var("GA_XAGENT_ROOT")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_XAGENT_ROOT))
}

pub fn resolve_experts_dir() -> PathBuf {
    env::var("GA_XAGENT_EXPERTS_DIR")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_EXPERTS_DIR))
}

fn validate_expert_id(raw: &str) -> Result<String, String> {
    let id = raw.trim();
    if id.is_empty() || id.len() > 64 || id.starts_with('_') {
        return Err("invalid expert_id".into());
    }
    if !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err("expert_id must contain only [A-Za-z0-9_-]".into());
    }
    Ok(id.to_string())
}

pub fn list_cognitive_experts(dir: &Path) -> Vec<Value> {
    let Ok(rd) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let name = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if name.starts_with('_') || name.starts_with('.') {
            continue;
        }
        let manifest_path = p.join("manifest.json");
        if !manifest_path.is_file() || !p.join("calculators.py").is_file() {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&manifest_path) else {
            continue;
        };
        let Ok(m) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let books_count = m
            .get("source_books")
            .and_then(|v| v.as_array())
            .map(|a| a.len())
            .unwrap_or(0);
        let anti_forget = m
            .get("last_fold_in")
            .and_then(|lf| lf.get("anti_forgetting_check"))
            .cloned()
            .unwrap_or(Value::Null);
        out.push(json!({
            "expert_id": m.get("expert_id").and_then(|v| v.as_str()).unwrap_or(name),
            "title": m.get("title").and_then(|v| v.as_str()).unwrap_or(name),
            "domain": m.get("domain").and_then(|v| v.as_str()).unwrap_or(""),
            "kind": "cognitive",
            "read_only": true,
            "books_count": books_count,
            "has_invariants": p.join("invariants.py").is_file(),
            "counts": m.get("counts").cloned().unwrap_or_else(|| json!({})),
            "anti_forgetting_check": anti_forget,
        }));
    }
    out.sort_by(|a, b| {
        a["expert_id"]
            .as_str()
            .unwrap_or("")
            .cmp(b["expert_id"].as_str().unwrap_or(""))
    });
    out
}

fn run_python_script_with_timeout(
    args: &[&str],
    stdin_bytes: Option<&[u8]>,
    timeout: Duration,
    label: &str,
) -> Result<(String, String, bool, u64), (u16, String)> {
    let py = env::var("GA_PYTHON_BIN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "python".into());
    let mut cmd = Command::new(py);
    crate::no_window(&mut cmd);
    const KEEP: &[&str] = &[
        "PATH",
        "SYSTEMROOT",
        "SYSTEMDRIVE",
        "WINDIR",
        "TEMP",
        "TMP",
        "PROGRAMFILES",
        "USERPROFILE",
        "LOCALAPPDATA",
    ];
    let safe_env: Vec<(String, String)> = KEEP
        .iter()
        .filter_map(|k| env::var(k).ok().map(|v| ((*k).to_string(), v)))
        .collect();
    cmd.args(args)
        .env_clear()
        .envs(safe_env)
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONDONTWRITEBYTECODE", "1")
        .stdin(if stdin_bytes.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let t0 = Instant::now();
    let mut child = cmd.spawn().map_err(|e| (500, format!("spawn python failed: {e}")))?;
    if let Some(bytes) = stdin_bytes {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(bytes);
        }
    }

    loop {
        match child.try_wait() {
            Ok(Some(st)) => {
                let mut so = String::new();
                let mut se = String::new();
                if let Some(mut r) = child.stdout.take() {
                    let _ = r.read_to_string(&mut so);
                }
                if let Some(mut r) = child.stderr.take() {
                    let _ = r.read_to_string(&mut se);
                }
                return Ok((so, se, st.success(), t0.elapsed().as_millis() as u64));
            }
            Ok(None) => {
                if t0.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err((504, format!("{label} timed out after {}s", timeout.as_secs())));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(e) => {
                let _ = child.kill();
                return Err((500, format!("wait failed: {e}")));
            }
        }
    }
}

pub fn run_cognitive_expert(
    dir: &Path,
    expert_id_raw: &str,
    text: &str,
    mode: &str,
) -> Result<Value, (u16, String)> {
    let expert_id = validate_expert_id(expert_id_raw).map_err(|e| (400, e))?;
    let exp_dir = dir.join(&expert_id);
    if !exp_dir.is_dir() || !exp_dir.join("calculators.py").is_file() {
        return Err((404, format!("cognitive expert not found: {expert_id}")));
    }
    let dir_canon = fs::canonicalize(dir).map_err(|e| (500, e.to_string()))?;
    let exp_canon = fs::canonicalize(&exp_dir).map_err(|e| (500, e.to_string()))?;
    if !exp_canon.starts_with(&dir_canon) {
        return Err((403, "expert directory escaped root boundary".into()));
    }

    let payload = json!({
        "expert_dir": exp_canon.display().to_string(),
        "text": text,
        "mode": if mode.trim().is_empty() { "auto" } else { mode.trim() },
    })
    .to_string();
    let (stdout, stderr, success, latency_ms) = run_python_script_with_timeout(
        &["-I", "-X", "utf8", "-c", COGNITIVE_RUNNER_PY],
        Some(payload.as_bytes()),
        Duration::from_secs(5),
        "cognitive expert",
    )?;
    if !success {
        return Err((
            500,
            format!("expert execution failed: {}", stderr.trim().chars().take(240).collect::<String>()),
        ));
    }
    let mut parsed: Value = serde_json::from_str(stdout.trim())
        .map_err(|e| (500, format!("invalid JSON from cognitive expert: {e}")))?;
    parsed["kind"] = json!("cognitive");
    parsed["read_only"] = json!(true);
    parsed["latency_ms"] = json!(latency_ms);
    if parsed.get("invariant_ok").and_then(|v| v.as_bool()) == Some(false) {
        return Err((422, format!("cognitive expert invariant failure: {parsed}")));
    }
    Ok(parsed)
}

/// Allowlisted wrapper around `xagent/scripts/book_experts_mcp.py --cli xagent_gateway`.
/// Restricts `export_ca` writes strictly under `safe_export_root/<module>`.
pub fn call_xagent_gateway(
    xagent_root: &Path,
    action_raw: &str,
    payload: &Value,
    safe_export_root: &Path,
) -> Result<Value, (u16, String)> {
    const ALLOWED_ACTIONS: &[&str] = &["route", "diagnose", "review", "playbook", "vs_kb", "export_ca"];
    let action = action_raw.trim().to_ascii_lowercase();
    if !ALLOWED_ACTIONS.contains(&action.as_str()) {
        return Err((400, format!("disallowed gateway action: {action}")));
    }

    let mut args_obj = serde_json::Map::new();
    args_obj.insert("action".into(), json!(action));

    let module_opt = payload
        .get("module")
        .or_else(|| payload.get("expert_id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let validated_module = if let Some(m) = module_opt {
        Some(validate_expert_id(m).map_err(|e| (400, e))?)
    } else if action != "route" {
        return Err((400, format!("module is required for gateway action '{action}'")));
    } else {
        None
    };
    if let Some(ref m) = validated_module {
        args_obj.insert("module".into(), json!(m));
    }

    for key in &["query", "text", "artifact_type"] {
        if let Some(s) = payload.get(*key).and_then(|v| v.as_str()) {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                args_obj.insert((*key).to_string(), json!(trimmed));
            }
        }
    }
    if let Some(k) = payload.get("top_k").and_then(|v| v.as_u64()) {
        args_obj.insert("top_k".into(), json!(k.clamp(1, 20)));
    }
    if action == "export_ca" {
        let m = validated_module.as_deref().unwrap_or("default");
        let export_dir = safe_export_root.join(m);
        fs::create_dir_all(&export_dir)
            .map_err(|e| (500, format!("failed to prepare export dir: {e}")))?;
        let base_canon = fs::canonicalize(safe_export_root).map_err(|e| (500, e.to_string()))?;
        let dir_canon = fs::canonicalize(&export_dir).map_err(|e| (500, e.to_string()))?;
        if !dir_canon.starts_with(&base_canon) {
            return Err((403, "export directory escaped safe root".into()));
        }
        args_obj.insert("output_dir".into(), json!(dir_canon.display().to_string()));
    }

    let script = xagent_root.join("scripts").join("book_experts_mcp.py");
    if !script.is_file() {
        return Err((404, format!("xagent gateway script not found: {}", script.display())));
    }
    let script_str = script.display().to_string();
    let json_arg = Value::Object(args_obj).to_string();
    let (stdout, stderr, success, latency_ms) = run_python_script_with_timeout(
        &["-X", "utf8", &script_str, "--cli", "xagent_gateway", &json_arg],
        None,
        Duration::from_secs(15),
        "xagent gateway",
    )?;
    if !success {
        return Err((
            500,
            format!("xagent gateway failed: {}", stderr.trim().chars().take(240).collect::<String>()),
        ));
    }
    let mut parsed: Value = serde_json::from_str(stdout.trim())
        .map_err(|e| (500, format!("invalid JSON from xagent gateway: {e}")))?;
    parsed["read_only"] = json!(action != "export_ca");
    parsed["latency_ms"] = json!(latency_ms);
    Ok(parsed)
}

/// Strictly dry-run Z-Library book quality & timeliness preview (never downloads).
pub fn preview_zlibrary_acquire(
    xagent_root: &Path,
    query_raw: &str,
    domain_profile_raw: &str,
    max_books_raw: u32,
    min_quality_score_raw: u32,
) -> Result<Value, (u16, String)> {
    let query = query_raw.trim();
    if query.len() < 2 || query.len() > 200 {
        return Err((400, "query must be 2..=200 characters".into()));
    }
    const ALLOWED_PROFILES: &[&str] = &["auto", "fast_tech", "evergreen", "balanced"];
    let profile = if domain_profile_raw.trim().is_empty() {
        "auto".to_string()
    } else {
        domain_profile_raw.trim().to_ascii_lowercase()
    };
    if !ALLOWED_PROFILES.contains(&profile.as_str()) {
        return Err((400, format!("invalid domain_profile: {profile}")));
    }
    let max_books = max_books_raw.clamp(1, 5).to_string();
    let min_score = min_quality_score_raw.clamp(0, 100).to_string();

    let script = xagent_root.join("scripts").join("zlibrary_bridge.py");
    if !script.is_file() {
        return Err((404, format!("zlibrary bridge script not found: {}", script.display())));
    }
    let script_str = script.display().to_string();
    let (stdout, stderr, success, latency_ms) = run_python_script_with_timeout(
        &[
            "-X",
            "utf8",
            &script_str,
            "--auto-acquire",
            "--dry-run",
            "--query",
            query,
            "--domain-profile",
            &profile,
            "--max-books",
            &max_books,
            "--min-quality-score",
            &min_score,
        ],
        None,
        Duration::from_secs(25),
        "zlibrary preview",
    )?;
    if let Ok(mut parsed) = serde_json::from_str::<Value>(stdout.trim()) {
        parsed["dry_run"] = json!(true);
        parsed["cdp_available"] = json!(success);
        parsed["latency_ms"] = json!(latency_ms);
        return Ok(parsed);
    }
    if !success {
        return Err((
            503,
            format!("zlibrary preview unavailable: {}", stderr.trim().chars().take(240).collect::<String>()),
        ));
    }
    Err((500, "invalid JSON from zlibrary preview".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_and_private_expert_ids() {
        let dir = Path::new(DEFAULT_EXPERTS_DIR);
        assert!(matches!(run_cognitive_expert(dir, "../eval", "hi", "auto"), Err((400, _))));
        assert!(matches!(run_cognitive_expert(dir, "_router", "hi", "auto"), Err((400, _))));
    }

    #[test]
    fn mounts_and_runs_sre_google_read_only_when_present() {
        let dir = resolve_experts_dir();
        if !dir.join("sre_google").join("calculators.py").is_file() {
            return;
        }
        let list = list_cognitive_experts(&dir);
        assert!(list.iter().any(|e| e["expert_id"] == "sre_google"));
        let res = run_cognitive_expert(
            &dir,
            "sre_google",
            "The careless engineer forgot to check config. SLO 99.9% error rate 1.44%.",
            "auto",
        )
        .unwrap();
        assert_eq!(res["invariant_ok"], true);
        assert_eq!(res["read_only"], true);
        let br = res["analysis"]["slo_burn_rate"]["burn_rate"].as_f64().unwrap();
        assert!((br - 14.4).abs() < 0.01);
        assert_eq!(res["analysis"]["slo_burn_rate"]["alert_severity"], "page_critical_2pct_1h");
        assert!(!res["out_of_scope_boundaries"].as_array().unwrap().is_empty());
    }

    #[test]
    fn rejects_disallowed_gateway_actions_and_bad_module() {
        let root = resolve_xagent_root();
        let exp = std::env::temp_dir().join("ga_test_exports");
        assert!(matches!(call_xagent_gateway(&root, "delete_all", &json!({}), &exp), Err((400, _))));
        assert!(matches!(call_xagent_gateway(&root, "diagnose", &json!({}), &exp), Err((400, _))));
        assert!(matches!(call_xagent_gateway(&root, "diagnose", &json!({"module": "../etc"}), &exp), Err((400, _))));
    }

    #[test]
    fn rejects_invalid_zlibrary_preview_args() {
        let root = resolve_xagent_root();
        assert!(matches!(preview_zlibrary_acquire(&root, "a", "auto", 2, 50), Err((400, _))));
        assert!(matches!(preview_zlibrary_acquire(&root, "AWS FinOps", "bogus", 2, 50), Err((400, _))));
    }

    #[test]
    fn calls_xagent_gateway_route_when_present() {
        let root = resolve_xagent_root();
        if !root.join("scripts").join("book_experts_mcp.py").is_file() {
            return;
        }
        let exp = std::env::temp_dir().join("ga_test_exports");
        let res = call_xagent_gateway(
            &root,
            "route",
            &json!({"query": "AWS Multi-AZ FinOps"}),
            &exp,
        )
        .unwrap();
        assert_eq!(res["selected_module"], "aws_cloud_architecture");
        assert_eq!(res["read_only"], true);
    }
}
