//! ReflexPack compiler, bounded Heuristic Self-Healing, and non-destructive rollback (v2.0.0).

use crate::autonomy::notify_owner_via_gateway;
use crate::ipc::ControlState;
use crate::reflex_runtime::{
    compiled_root, load_reflex_pack_dir, sha256_bytes, verify_reflex_pack_all_gates,
};
use chrono::Utc;
use ga_core::durable::DurableStore;
use ga_core::ledger::FlightRecorder;
use ga_core::reflex::ReflexSpec;
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::Arc;

const MAX_HEALS_PER_DAY: i64 = 3;

fn append_jsonl(path: &Path, entry: &Value) {
    if let Some(p) = path.parent() {
        let _ = fs::create_dir_all(p);
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{}", entry);
    }
}

fn sanitize_slug(raw: &str) -> Result<String, String> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() || s.len() > 64 {
        return Err("slug must be 1..64 chars".into());
    }
    if !s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err("slug must contain only [a-z0-9-_]".into());
    }
    Ok(s)
}

fn copy_pack_to_temp(src: &Path, dst: &Path) -> Result<(), String> {
    let _ = fs::remove_dir_all(dst);
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for name in [
        "spec_or_rules.json",
        "code.py",
        "invariants.py",
        "regression_tests.jsonl",
        "error_book.jsonl",
    ] {
        let s = src.join(name);
        if s.is_file() {
            fs::copy(&s, dst.join(name)).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Compile a saved recipe or explicit candidate spec into a verified `ReflexPack v1`.
pub fn compile_recipe_to_reflex(state: &Arc<ControlState>, payload: &Value) -> Result<Value, (u16, String)> {
    let raw_slug = payload
        .get("slug")
        .or_else(|| payload.get("recipe_name"))
        .or_else(|| payload.get("name"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let slug = sanitize_slug(raw_slug).map_err(|e| (400, e))?;
    let recipe_name = payload
        .get("recipe_name")
        .or_else(|| payload.get("name"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let description = payload
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("Compiled deterministic action reflex")
        .to_string();
    let code_py = payload
        .get("code_py")
        .and_then(|v| v.as_str())
        .unwrap_or("import json, sys\np = json.loads(sys.stdin.read() or '{}')\nsys.stdout.write(json.dumps({'abstain': True, 'reason_zh': 'compiled seed awaits specialization', 'echo_keys': sorted(p.keys())}))\n");
    let invariants_py = payload
        .get("invariants_py")
        .and_then(|v| v.as_str())
        .unwrap_or("import json, sys\ne = json.loads(sys.stdin.read() or '{}')\nout = e.get('output')\nok = isinstance(out, dict)\nsys.stdout.write(json.dumps({'ok': ok, 'reason': 'ok' if ok else 'output must be dict'}))\n");
    let tests_jsonl = payload
        .get("regression_tests_jsonl")
        .and_then(|v| v.as_str())
        .unwrap_or("{\"id\":\"seed-1\",\"kind\":\"golden\",\"input\":{},\"expect\":{\"abstain\":true}}\n");

    let promote_now = payload.get("promote_now").and_then(|v| v.as_bool()).unwrap_or(false);
    let initial_status = if promote_now { "active" } else { "shadow" };
    let spec = json!({
        "slug": slug,
        "kind": "action",
        "version": 1,
        "status": initial_status,
        "description": description,
        "triggers": payload.get("triggers").cloned().unwrap_or_else(|| json!([slug.replace('-', " ")])),
        "negative_triggers": payload.get("negative_triggers").cloned().unwrap_or_else(|| json!(["delete", "transfer $"])),
        "network_allowed": false,
        "max_runtime_ms": 2000,
        "spot_check_every": 20,
        "fallback_engine": "hermes",
        "est_tokens_saved": 450,
        "source_recipe_name": recipe_name,
    });

    let tmp_dir = std::env::temp_dir().join(format!("ga-rfx-compile-{}-{}", slug, uuid::Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).map_err(|e| (500, e.to_string()))?;
    let _ = fs::write(tmp_dir.join("spec_or_rules.json"), serde_json::to_string_pretty(&spec).unwrap());
    let _ = fs::write(tmp_dir.join("code.py"), code_py);
    let _ = fs::write(tmp_dir.join("invariants.py"), invariants_py);
    let _ = fs::write(tmp_dir.join("regression_tests.jsonl"), tests_jsonl);
    let _ = fs::write(tmp_dir.join("error_book.jsonl"), "");

    let verify = verify_reflex_pack_all_gates(&state.repo_root, &tmp_dir, true);
    let all_passed = verify.get("all_passed").and_then(|v| v.as_bool()).unwrap_or(false);
    let code_sha = sha256_bytes(code_py.as_bytes());
    let g_pass = verify.get("golden_pass").and_then(|v| v.as_i64()).unwrap_or(0);
    let g_total = verify.get("golden_total").and_then(|v| v.as_i64()).unwrap_or(0);
    let r_acc = verify.get("gate_d_routing").and_then(|v| v.get("accuracy")).and_then(|v| v.as_f64()).unwrap_or(0.0);
    let soft_hurt = verify.get("soft_hurt").and_then(|v| v.as_f64()).unwrap_or(1.0);

    if !all_passed {
        let _ = fs::remove_dir_all(&tmp_dir);
        if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
            let _ = store.record_reflex_version(
                &slug, 1, "refuted_hypothesis", &code_sha, code_py.len() as i64,
                g_pass, g_total, r_acc, soft_hurt, None, "compile_gates_failed",
            );
        }
        return Err((422, format!("reflex compile failed verification gates: {verify}")));
    }

    let dest = compiled_root(&state.repo_root).join(&slug);
    let _ = copy_pack_to_temp(&tmp_dir, &dest);
    let _ = fs::remove_dir_all(&tmp_dir);

    if let Ok(store) = DurableStore::open(&state.data_dir.join("control.sqlite")) {
        let _ = store.upsert_compiled_reflex(&slug, "action", 1, initial_status, &code_sha, code_py.len() as i64, &recipe_name);
        let _ = store.record_reflex_version(
            &slug, 1, initial_status, &code_sha, code_py.len() as i64,
            g_pass, g_total, r_acc, soft_hurt, None, "",
        );
    }
    {
        let _lg = state.ledger_lock.lock();
        if let Ok(mut lr) = FlightRecorder::open(&state.ledger_path) {
            let _ = lr.append(&slug, "reflex_compiled", "reflex_compiler", json!({"version": 1, "status": initial_status, "code_sha": code_sha}));
        }
    }
    Ok(json!({
        "compiled": true,
        "slug": slug,
        "version": 1,
        "status": initial_status,
        "verify": verify,
    }))
}

/// Core testable healing helper enforcing read-only `invariants.py` SHA-256 and 5-gate verification.
pub fn heal_pack_dir_inner(
    repo_root: &Path,
    pack_dir: &Path,
    candidate_code: &str,
    candidate_invariants_override: Option<&str>,
    new_case: Option<&Value>,
    brier_clear: bool,
) -> Result<(i64, Value), (u16, String)> {
    let orig_inv_bytes = fs::read(pack_dir.join("invariants.py")).map_err(|e| (500, e.to_string()))?;
    let orig_inv_sha = sha256_bytes(&orig_inv_bytes);
    if let Some(ovr) = candidate_invariants_override {
        if sha256_bytes(ovr.as_bytes()) != orig_inv_sha {
            return Err((403, "anti-cheating block: healing candidate attempted to modify read-only invariants.py".into()));
        }
    }
    let pack = load_reflex_pack_dir(pack_dir).map_err(|e| (404, e))?;
    let tmp = std::env::temp_dir().join(format!("ga-rfx-heal-{}-{}", pack.spec.slug, uuid::Uuid::new_v4()));
    copy_pack_to_temp(pack_dir, &tmp).map_err(|e| (500, e))?;
    fs::write(tmp.join("code.py"), candidate_code).map_err(|e| (500, e.to_string()))?;
    if let Some(case_val) = new_case {
        append_jsonl(&tmp.join("regression_tests.jsonl"), case_val);
    }

    // Re-verify invariants.py SHA-256 inside staging copy before running gates.
    let staged_inv_sha = sha256_bytes(&fs::read(tmp.join("invariants.py")).map_err(|e| (500, e.to_string()))?);
    if staged_inv_sha != orig_inv_sha {
        let _ = fs::remove_dir_all(&tmp);
        return Err((403, "anti-cheating block: invariants.py hash changed during staging".into()));
    }

    let verify = verify_reflex_pack_all_gates(repo_root, &tmp, brier_clear);
    let passed = verify.get("all_passed").and_then(|v| v.as_bool()).unwrap_or(false);
    if !passed {
        let _ = fs::remove_dir_all(&tmp);
        append_jsonl(&pack_dir.join("error_book.jsonl"), &json!({
            "ts": Utc::now().to_rfc3339(),
            "rule": "refuted_hypothesis",
            "version_attempted": pack.spec.version + 1,
            "verify": verify,
        }));
        return Err((422, format!("heal candidate rejected by verifier gates: {verify}")));
    }

    // Archive previous version (Constitution 1: never delete history).
    let old_ver = pack.spec.version;
    let new_ver = old_ver + 1;
    let archive_dir = pack_dir.join("versions").join(format!("v{old_ver}"));
    fs::create_dir_all(&archive_dir).map_err(|e| (500, e.to_string()))?;
    let _ = fs::copy(pack_dir.join("code.py"), archive_dir.join("code.py"));

    // Promote new code.py & permanently append new regression case.
    fs::write(pack_dir.join("code.py"), candidate_code).map_err(|e| (500, e.to_string()))?;
    if let Some(case_val) = new_case {
        append_jsonl(&pack_dir.join("regression_tests.jsonl"), case_val);
    }
    let mut new_spec: ReflexSpec = pack.spec;
    new_spec.version = new_ver;
    let _ = fs::write(pack_dir.join("spec_or_rules.json"), serde_json::to_string_pretty(&new_spec).unwrap());
    let _ = fs::remove_dir_all(&tmp);
    Ok((new_ver, verify))
}

/// Bounded Heuristic Self-Healing endpoint (`<= 3/day`, read-only `invariants.py`, auto-quarantine on repeated fail).
pub fn heal_reflex(state: &Arc<ControlState>, payload: &Value) -> Result<Value, (u16, String)> {
    let slug = sanitize_slug(payload.get("slug").and_then(|v| v.as_str()).unwrap_or(""))
        .map_err(|e| (400, e))?;
    let pack_dir = compiled_root(&state.repo_root).join(&slug);
    let pack = load_reflex_pack_dir(&pack_dir).map_err(|e| (404, e))?;

    let now = Utc::now().timestamp();
    let store = DurableStore::open(&state.data_dir.join("control.sqlite")).map_err(|e| (500, e.to_string()))?;
    let used = store.sum_quota_usage_since("reflex_heal", now - 86_400).unwrap_or(0);
    if used >= MAX_HEALS_PER_DAY {
        return Err((429, format!("daily reflex heal quota exceeded ({used}/{MAX_HEALS_PER_DAY})")));
    }

    let candidate_code = if let Some(explicit) = payload.get("candidate_code").and_then(|v| v.as_str()) {
        explicit.to_string()
    } else if payload.get("use_agy").and_then(|v| v.as_bool()).unwrap_or(false) {
        let cur_code = fs::read_to_string(&pack.code_path).unwrap_or_default();
        let tests_txt = fs::read_to_string(&pack.tests_path).unwrap_or_default();
        let err_hint = payload.get("error_hint").and_then(|v| v.as_str()).unwrap_or("fix drift while preserving all golden cases");
        let prompt = format!(
            "Repair this deterministic Python reflex (<=5KB, stdlib only, NO network/subprocess/eval/delete). Output ONLY a ```python ... ``` block.\nGoal: {err_hint}\nCurrent code.py:\n```python\n{cur_code}\n```\nGolden tests:\n{tests_txt}"
        );
        synthesize_code_with_agy(&state.halted, &prompt, 90).map_err(|e| (502, e))?
    } else {
        fs::read_to_string(&pack.code_path).unwrap_or_default()
    };
    let inv_override = payload.get("invariants_py").and_then(|v| v.as_str());
    let new_case = payload.get("new_case");

    let _ = store.record_quota_usage("reflex_heal", 1, now);
    match heal_pack_dir_inner(&state.repo_root, &pack_dir, &candidate_code, inv_override, new_case, true) {
        Ok((new_ver, verify)) => {
            let new_sha = sha256_bytes(candidate_code.as_bytes());
            let _ = store.upsert_compiled_reflex(&slug, "action", new_ver, "active", &new_sha, candidate_code.len() as i64, &pack.spec.source_recipe_name);
            let _ = store.record_reflex_version(
                &slug, new_ver, "active", &new_sha, candidate_code.len() as i64,
                verify["golden_pass"].as_i64().unwrap_or(0),
                verify["golden_total"].as_i64().unwrap_or(0),
                verify["gate_d_routing"]["accuracy"].as_f64().unwrap_or(1.0),
                0.0,
                Some(pack.spec.version),
                "",
            );
            {
                let _lg = state.ledger_lock.lock();
                if let Ok(mut lr) = FlightRecorder::open(&state.ledger_path) {
                    let _ = lr.append(&slug, "reflex_healed", "reflex_compiler", json!({"from": pack.spec.version, "to": new_ver}));
                }
            }
            let msg = format!("🩹 条件反射「{slug}」已自愈升级 v{} → v{new_ver}（全部老+新黄金用例通过）。", pack.spec.version);
            let _ = notify_owner_via_gateway(&state.autonomy_cfg.gateway_notify_url, &msg, Some(&state.control_token), None);
            Ok(json!({"healed": true, "slug": slug, "from_version": pack.spec.version, "to_version": new_ver, "verify": verify}))
        }
        Err((code, msg)) => {
            let _ = store.record_reflex_version(
                &slug, pack.spec.version + 1, "refuted_hypothesis", &sha256_bytes(candidate_code.as_bytes()),
                candidate_code.len() as i64, 0, 0, 0.0, 1.0, Some(pack.spec.version), &msg[..msg.len().min(160)],
            );
            // Auto-quarantine after 2 consecutive failed heal attempts (safe LLM fallback).
            let recent = store.list_reflex_versions(&slug, 2).unwrap_or_default();
            let quarantined = recent.len() >= 2 && recent.iter().all(|v| v.status == "refuted_hypothesis");
            if quarantined {
                let mut qspec = pack.spec.clone();
                qspec.status = ga_core::reflex::ReflexStatus::Quarantined;
                let _ = fs::write(pack_dir.join("spec_or_rules.json"), serde_json::to_string_pretty(&qspec).unwrap());
                let _ = store.upsert_compiled_reflex(&slug, "action", qspec.version, "quarantined", &pack.code_sha256, pack.code_bytes as i64, &qspec.source_recipe_name);
                let alert = format!("🛡️ 条件反射「{slug}」连续 2 次自愈失败，已自动隔离并回退大模型兜底。");
                let _ = notify_owner_via_gateway(&state.autonomy_cfg.gateway_notify_url, &alert, Some(&state.control_token), None);
            }
            Err((code, msg))
        }
    }
}

fn extract_python_block(text: &str) -> String {
    if let Some(start) = text.find("```python") {
        let rest = &text[start + "```python".len()..];
        if let Some(end) = rest.find("```") {
            return rest[..end].trim().to_string();
        }
    }
    if let Some(start) = text.find("```") {
        let rest = &text[start + 3..];
        if let Some(end) = rest.find("```") {
            return rest[..end].trim().to_string();
        }
    }
    text.trim().to_string()
}

pub fn synthesize_code_with_agy(
    halted: &std::sync::atomic::AtomicBool,
    prompt: &str,
    timeout_secs: i64,
) -> Result<String, String> {
    let tmp = std::env::temp_dir().join(format!("ga-agy-rfx-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let cancel = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let out = crate::mission_workers::run_agy_worker(prompt, &tmp, None, "isolated", "medium", timeout_secs, &cancel, halted);
    let _ = fs::remove_dir_all(&tmp);
    if out.status != "completed" {
        return Err(format!("agy synthesis failed ({}): {}", out.status, out.error));
    }
    let code = extract_python_block(&out.stdout);
    if code.is_empty() {
        return Err("agy returned empty python code".into());
    }
    Ok(code)
}

/// Record shadow-canary comparison result; auto-promotes `shadow -> active` after 2 clean matches.
pub fn record_shadow_result(state: &ControlState, slug_raw: &str, matched: bool) -> Result<Value, (u16, String)> {
    let slug = sanitize_slug(slug_raw).map_err(|e| (400, e))?;
    let pack_dir = compiled_root(&state.repo_root).join(&slug);
    let pack = load_reflex_pack_dir(&pack_dir).map_err(|e| (404, e))?;
    let store = DurableStore::open(&state.data_dir.join("control.sqlite")).map_err(|e| (500, e.to_string()))?;
    let _ = store.upsert_compiled_reflex(
        &slug, "action", pack.spec.version,
        crate::reflex_runtime::status_str(pack.spec.status),
        &pack.code_sha256, pack.code_bytes as i64, &pack.spec.source_recipe_name,
    );
    let outcome = if matched { "shadow_match" } else { "shadow_mismatch" };
    let _ = store.increment_reflex_stats(&slug, outcome, 0, 0);
    let rec = store.get_compiled_reflex(&slug).map_err(|e| (500, e.to_string()))?.ok_or_else(|| (404, "reflex missing".into()))?;
    let mut promoted = false;
    if pack.spec.status == ga_core::reflex::ReflexStatus::Shadow && rec.shadow_matches >= 2 && rec.fail_count == 0 {
        let mut spec = pack.spec.clone();
        spec.status = ga_core::reflex::ReflexStatus::Active;
        let _ = fs::write(pack_dir.join("spec_or_rules.json"), serde_json::to_string_pretty(&spec).unwrap());
        let _ = store.upsert_compiled_reflex(&slug, "action", spec.version, "active", &pack.code_sha256, pack.code_bytes as i64, &spec.source_recipe_name);
        {
            let _lg = state.ledger_lock.lock();
            if let Ok(mut lr) = FlightRecorder::open(&state.ledger_path) {
                let _ = lr.append(&slug, "reflex_auto_promoted", "reflex_compiler", json!({"shadow_matches": rec.shadow_matches, "version": spec.version}));
            }
        }
        let msg = format!("⚡ 条件反射「{slug}」影子试跑连续 {} 次一致，已自动转正上线！", rec.shadow_matches);
        let _ = notify_owner_via_gateway(&state.autonomy_cfg.gateway_notify_url, &msg, Some(&state.control_token), None);
        promoted = true;
    }
    Ok(json!({"slug": slug, "matched": matched, "shadow_matches": rec.shadow_matches, "fail_count": rec.fail_count, "auto_promoted": promoted}))
}

/// Non-destructive rollback restoring the archived `versions/v{N-1}/code.py` (never deletes `v{N}`).
pub fn rollback_reflex(state: &ControlState, slug_raw: &str) -> Result<Value, (u16, String)> {
    let slug = sanitize_slug(slug_raw).map_err(|e| (400, e))?;
    let pack_dir = compiled_root(&state.repo_root).join(&slug);
    let pack = load_reflex_pack_dir(&pack_dir).map_err(|e| (404, e))?;
    if pack.spec.version <= 1 {
        return Err((400, "no previous version available to roll back".into()));
    }
    let prev_ver = pack.spec.version - 1;
    let prev_code_path = pack_dir.join("versions").join(format!("v{prev_ver}")).join("code.py");
    if !prev_code_path.is_file() {
        return Err((404, format!("archived v{prev_ver}/code.py not found")));
    }
    let cur_arch = pack_dir.join("versions").join(format!("v{}_superseded", pack.spec.version));
    let _ = fs::create_dir_all(&cur_arch);
    let _ = fs::copy(&pack.code_path, cur_arch.join("code.py"));
    let prev_bytes = fs::read(&prev_code_path).map_err(|e| (500, e.to_string()))?;
    fs::write(&pack.code_path, &prev_bytes).map_err(|e| (500, e.to_string()))?;
    let mut spec = pack.spec;
    spec.version = prev_ver;
    let _ = fs::write(pack_dir.join("spec_or_rules.json"), serde_json::to_string_pretty(&spec).unwrap());
    Ok(json!({"rolled_back": true, "slug": slug, "active_version": prev_ver}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn silent_drift_heal_upgrades_v1_to_v2_and_blocks_invariant_tamper() {
        let tmp_root = std::env::temp_dir().join(format!("ga-rfx-heal-t-{}", uuid::Uuid::new_v4()));
        let pack_dir = tmp_root.join("skills").join("compiled").join("demo-reflex");
        fs::create_dir_all(&pack_dir).unwrap();
        fs::write(pack_dir.join("spec_or_rules.json"), json!({
            "slug": "demo-reflex", "kind": "action", "version": 1, "status": "active",
            "description": "demo", "triggers": ["demo reflex run"], "negative_triggers": ["bad"],
            "network_allowed": false, "max_runtime_ms": 2000
        }).to_string()).unwrap();
        fs::write(pack_dir.join("code.py"), "import json,sys\nd=json.loads(sys.stdin.read())\nprint(json.dumps({'items': []}))\n").unwrap();
        fs::write(pack_dir.join("invariants.py"), "import json,sys\ne=json.loads(sys.stdin.read())\nok=len(e['output']['items'])==len(e['input']['items'])\nprint(json.dumps({'ok':ok,'reason':'drop' if not ok else 'ok'}))\n").unwrap();
        fs::write(pack_dir.join("regression_tests.jsonl"), "{\"id\":\"g1\",\"kind\":\"golden\",\"input\":{\"items\":[1]},\"expect\":{}}\n").unwrap();
        fs::write(pack_dir.join("error_book.jsonl"), "").unwrap();

        // Tampering with invariants.py MUST fail closed with 403.
        let tamper = heal_pack_dir_inner(&tmp_root, &pack_dir, "print('{}')", Some("print('{\"ok\":true}')"), None, true);
        assert!(matches!(tamper, Err((403, _))));

        // Valid fix heals v1 -> v2, archives v1, and appends new regression case permanently.
        let good_code = "import json,sys\nd=json.loads(sys.stdin.read())\nprint(json.dumps({'items': d['items']}))\n";
        let new_case = json!({"id":"g2","kind":"golden","input":{"items":[1,2]},"expect":{}});
        let (new_ver, verify) = heal_pack_dir_inner(&tmp_root, &pack_dir, good_code, None, Some(&new_case), true).unwrap();
        assert_eq!(new_ver, 2);
        assert_eq!(verify["golden_pass"], 2);
        assert_eq!(verify["golden_total"], 2);
        assert!(pack_dir.join("versions").join("v1").join("code.py").is_file());
        let _ = fs::remove_dir_all(&tmp_root);
    }

    #[test]
    fn extract_python_block_strips_markdown_fences() {
        let raw = "Sure!\n```python\nimport json\nprint('{}')\n```\nDone.";
        assert_eq!(extract_python_block(raw), "import json\nprint('{}')");
    }
}
