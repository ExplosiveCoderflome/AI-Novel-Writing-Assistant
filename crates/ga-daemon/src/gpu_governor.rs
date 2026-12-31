//! RTX 4090 total-VRAM-aware model swap governor & `Stop`-mode `keep_alive: 0` yield valve.
//!
//! Accounts for real desktop GPU overhead (browsers, chat apps, IDE) by combining
//! `nvidia-smi` total usage with Ollama `/api/ps` resident model sizes, then picks
//! the strongest local model on a priority ladder that fits under the 22 GiB ceiling
//! without PCIe spillover or OOM.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::env;
use std::process::Command;
use std::time::{Duration, Instant};

pub const VRAM_CEILING_MIB: u64 = 22_528; // < 22 GiB hard ceiling on 24 GB RTX 4090
pub const DEFAULT_RESIDENT_POOL: &[&str] = &[
    "nimble-v3:9b-q8_0",
    "gemma4:e4b",
    "embeddinggemma-2:latest",
    "ovisocr3:latest",
];

#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum GpuTelemetryMode {
    Normal,
    Light,
    Stop,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GpuVramStatus {
    pub name: String,
    pub used_mib: u64,
    pub total_mib: u64,
    pub utilization_pct: u64,
    pub within_22gb_cap: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoadedOllamaModel {
    pub name: String,
    pub size_vram_mib: u64,
    pub size_total_mib: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstalledOllamaModel {
    pub name: String,
    pub disk_size_mib: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VramBudgetSnapshot {
    pub total_mib: u64,
    pub used_mib: u64,
    pub ceiling_mib: u64,
    pub ollama_vram_mib: u64,
    pub desktop_overhead_mib: u64,
    pub available_for_ollama_mib: u64,
    pub loaded_models: Vec<LoadedOllamaModel>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwapPlan {
    pub selected_model: String,
    pub estimated_mib: u64,
    pub keep_alive: String,
    pub evict_models: Vec<String>,
    pub stepped_down: bool,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YieldReport {
    pub base_url: String,
    pub unloaded_models: Vec<String>,
    pub failed_models: Vec<String>,
}

fn bytes_to_mib(bytes: u64) -> u64 {
    bytes.div_ceil(1024 * 1024)
}

fn model_name_matches(a: &str, b: &str) -> bool {
    let na = a.trim().to_ascii_lowercase();
    let nb = b.trim().to_ascii_lowercase();
    if na == nb {
        return true;
    }
    na.strip_suffix(":latest").unwrap_or(&na) == nb.strip_suffix(":latest").unwrap_or(&nb)
}

fn is_embedding_model(name: &str) -> bool {
    name.to_ascii_lowercase().contains("embed")
}

/// Priority ladder for online refusal local fallback (strongest unrestricted first).
pub fn default_refusal_ladder() -> Vec<String> {
    if let Ok(raw) = env::var("GA_LOCAL_REFUSAL_CHAIN") {
        let items: Vec<String> = raw
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .collect();
        if !items.is_empty() {
            return items;
        }
    }
    vec![
        "gemma4-31b-heretic:latest".into(),
        "gemma4:26b".into(),
        "bonsai-2:27b".into(),
        "gemma4:e4b".into(),
    ]
}

/// Parse a single `nvidia-smi --query-gpu=name,memory.used,memory.total,utilization.gpu --format=csv,noheader,nounits` line.
pub fn parse_nvidia_smi_csv(line: &str) -> Result<GpuVramStatus, String> {
    let first = line
        .lines()
        .find(|l| !l.trim().is_empty())
        .ok_or_else(|| "empty nvidia-smi output".to_string())?;
    let parts: Vec<&str> = first.split(',').map(|s| s.trim()).collect();
    if parts.len() < 4 {
        return Err(format!("malformed nvidia-smi CSV: {first}"));
    }
    let used_mib = parts[1].parse::<u64>().map_err(|e| e.to_string())?;
    let total_mib = parts[2].parse::<u64>().map_err(|e| e.to_string())?;
    let utilization_pct = parts[3].parse::<u64>().map_err(|e| e.to_string())?;
    Ok(GpuVramStatus {
        name: parts[0].to_string(),
        used_mib,
        total_mib,
        utilization_pct,
        within_22gb_cap: used_mib < VRAM_CEILING_MIB,
    })
}

/// Probe live RTX 4090 VRAM usage via `nvidia-smi`.
pub fn probe_gpu_vram() -> Result<GpuVramStatus, String> {
    let mut cmd = Command::new("nvidia-smi");
    crate::no_window(&mut cmd);
    let out = cmd
        .args([
            "--query-gpu=name,memory.used,memory.total,utilization.gpu",
            "--format=csv,noheader,nounits",
        ])
        .output()
        .map_err(|e| format!("nvidia-smi invocation failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    parse_nvidia_smi_csv(&String::from_utf8_lossy(&out.stdout))
}

/// Query currently loaded Ollama models via `GET /api/ps`.
pub fn probe_ollama_ps(base_url: &str) -> Vec<LoadedOllamaModel> {
    let clean = base_url.trim_end_matches('/');
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(4)).build();
    let Ok(resp) = agent.get(&format!("{clean}/api/ps")).call() else {
        return Vec::new();
    };
    let Ok(val) = resp.into_json::<Value>() else {
        return Vec::new();
    };
    val.get("models")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| {
                    let name = m.get("name").or_else(|| m.get("model"))?.as_str()?.to_string();
                    let size_total = bytes_to_mib(m.get("size").and_then(|v| v.as_u64()).unwrap_or(0));
                    let size_vram = bytes_to_mib(
                        m.get("size_vram")
                            .and_then(|v| v.as_u64())
                            .unwrap_or_else(|| m.get("size").and_then(|v| v.as_u64()).unwrap_or(0)),
                    );
                    Some(LoadedOllamaModel {
                        name,
                        size_vram_mib: size_vram,
                        size_total_mib: size_total,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Query installed Ollama models and disk weights via `GET /api/tags`.
pub fn probe_ollama_tags(base_url: &str) -> Vec<InstalledOllamaModel> {
    let clean = base_url.trim_end_matches('/');
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(4)).build();
    let Ok(resp) = agent.get(&format!("{clean}/api/tags")).call() else {
        return Vec::new();
    };
    let Ok(val) = resp.into_json::<Value>() else {
        return Vec::new();
    };
    val.get("models")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| {
                    let name = m.get("name").or_else(|| m.get("model"))?.as_str()?.to_string();
                    let disk_size_mib = bytes_to_mib(m.get("size").and_then(|v| v.as_u64()).unwrap_or(0));
                    Some(InstalledOllamaModel { name, disk_size_mib })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Compute total RTX 4090 VRAM budget accounting for non-Ollama desktop overhead.
pub fn compute_vram_budget(base_url: &str) -> VramBudgetSnapshot {
    let loaded_models = probe_ollama_ps(base_url);
    let ollama_vram_mib: u64 = loaded_models.iter().map(|m| m.size_vram_mib).sum();
    let (total_mib, used_mib) = match probe_gpu_vram() {
        Ok(s) => (s.total_mib, s.used_mib),
        Err(_) => (24_564, ollama_vram_mib),
    };
    let ceiling_mib = VRAM_CEILING_MIB.min(total_mib.saturating_sub(1_024));
    let desktop_overhead_mib = used_mib.saturating_sub(ollama_vram_mib);
    let available_for_ollama_mib = ceiling_mib.saturating_sub(desktop_overhead_mib);
    VramBudgetSnapshot {
        total_mib,
        used_mib,
        ceiling_mib,
        ollama_vram_mib,
        desktop_overhead_mib,
        available_for_ollama_mib,
        loaded_models,
    }
}

fn estimate_model_vram_mib(name: &str, installed: &[InstalledOllamaModel]) -> u64 {
    if let Some(m) = installed.iter().find(|i| model_name_matches(&i.name, name)) {
        if m.disk_size_mib > 0 {
            return ((m.disk_size_mib as f64) * 1.12).ceil() as u64;
        }
    }
    let lc = name.to_ascii_lowercase();
    if lc.contains("31b") || lc.contains("heretic") {
        20_500
    } else if lc.contains("26b") {
        19_200
    } else if lc.contains("e4b") {
        10_600
    } else if lc.contains("bonsai") || lc.contains("27b") {
        9_400
    } else if lc.contains("9b") {
        10_400
    } else {
        10_500
    }
}

fn choose_keep_alive(estimated_mib: u64) -> String {
    if estimated_mib >= 14_000 {
        "3m".into()
    } else {
        "15m".into()
    }
}

/// Pure deterministic planner picking the highest-priority model that fits total VRAM budget.
pub fn plan_vram_swap(
    budget: &VramBudgetSnapshot,
    installed: &[InstalledOllamaModel],
    ladder: &[String],
) -> SwapPlan {
    let candidates: Vec<(String, u64)> = ladder
        .iter()
        .filter(|name| {
            installed.is_empty() || installed.iter().any(|i| model_name_matches(&i.name, name))
        })
        .map(|name| (name.clone(), estimate_model_vram_mib(name, installed)))
        .collect();

    if candidates.is_empty() {
        let fallback = ladder.first().cloned().unwrap_or_else(|| "gemma4:e4b".into());
        let est = estimate_model_vram_vfallback(&fallback);
        return SwapPlan {
            selected_model: fallback,
            estimated_mib: est,
            keep_alive: choose_keep_alive(est),
            evict_models: Vec::new(),
            stepped_down: false,
            reason: "no_installed_filter_match_using_first".into(),
        };
    }

    for (idx, (name, est_mib)) in candidates.iter().enumerate() {
        let stepped_down = idx > 0;
        // Case 1: Already loaded in GPU memory.
        if budget.loaded_models.iter().any(|l| model_name_matches(&l.name, name)) {
            return SwapPlan {
                selected_model: name.clone(),
                estimated_mib: *est_mib,
                keep_alive: choose_keep_alive(*est_mib),
                evict_models: Vec::new(),
                stepped_down,
                reason: "already_loaded".into(),
            };
        }
        // Case 2: Fits alongside all currently resident models.
        if budget.ollama_vram_mib + *est_mib <= budget.available_for_ollama_mib {
            return SwapPlan {
                selected_model: name.clone(),
                estimated_mib: *est_mib,
                keep_alive: choose_keep_alive(*est_mib),
                evict_models: Vec::new(),
                stepped_down,
                reason: "coexists_without_evict".into(),
            };
        }
        // Case 3: Fits after evicting non-target models (evict largest non-embed first).
        if *est_mib <= budget.available_for_ollama_mib {
            let mut evictable: Vec<&LoadedOllamaModel> = budget
                .loaded_models
                .iter()
                .filter(|l| !model_name_matches(&l.name, name))
                .collect();
            evictable.sort_by_key(|m| (is_embedding_model(&m.name), std::cmp::Reverse(m.size_vram_mib)));
            let mut remaining = budget.ollama_vram_mib;
            let mut evict_models = Vec::new();
            for m in evictable {
                if remaining + *est_mib <= budget.available_for_ollama_mib {
                    break;
                }
                remaining = remaining.saturating_sub(m.size_vram_mib);
                evict_models.push(m.name.clone());
            }
            return SwapPlan {
                selected_model: name.clone(),
                estimated_mib: *est_mib,
                keep_alive: choose_keep_alive(*est_mib),
                evict_models,
                stepped_down,
                reason: if stepped_down {
                    "stepped_down_and_evicted".into()
                } else {
                    "evicted_to_fit".into()
                },
            };
        }
    }

    // Tight VRAM fallback: pick the lightest candidate and evict all other resident models.
    let (lightest, est_mib) = candidates
        .iter()
        .min_by_key(|(_, est)| *est)
        .cloned()
        .unwrap();
    let evict_models: Vec<String> = budget
        .loaded_models
        .iter()
        .filter(|l| !model_name_matches(&l.name, &lightest))
        .map(|l| l.name.clone())
        .collect();
    SwapPlan {
        selected_model: lightest,
        estimated_mib: est_mib,
        keep_alive: "3m".into(),
        evict_models,
        stepped_down: candidates.len() > 1,
        reason: "tight_vram_fallback".into(),
    }
}

fn estimate_model_vram_vfallback(name: &str) -> u64 {
    estimate_model_vram_mib(name, &[])
}

/// Plan and execute eviction (if needed) for the best fitting model on `ladder`.
pub fn prepare_vram_for_ladder(base_url: &str, ladder: &[String]) -> SwapPlan {
    let budget = compute_vram_budget(base_url);
    let installed = probe_ollama_tags(base_url);
    let plan = plan_vram_swap(&budget, &installed, ladder);
    if !plan.evict_models.is_empty() {
        let refs: Vec<&str> = plan.evict_models.iter().map(String::as_str).collect();
        let _ = yield_ollama_vram(base_url, &refs);
        let deadline = Instant::now() + Duration::from_secs(4);
        while Instant::now() < deadline {
            let still_loaded = probe_ollama_ps(base_url);
            let any_left = plan
                .evict_models
                .iter()
                .any(|e| still_loaded.iter().any(|l| model_name_matches(&l.name, e)));
            if !any_left {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    }
    plan
}

/// Plan and prepare VRAM for a preferred local model with safe lighter step-downs.
pub fn prepare_vram_for_model(base_url: &str, preferred_model: &str) -> SwapPlan {
    let mut ladder = Vec::new();
    for m in [preferred_model, "bonsai-2:27b", "gemma4:e4b"] {
        let t = m.trim();
        if !t.is_empty() && !ladder.iter().any(|x: &String| model_name_matches(x, t)) {
            ladder.push(t.to_string());
        }
    }
    prepare_vram_for_ladder(base_url, &ladder)
}

/// Unload resident Ollama models with `keep_alive: 0` when foreground `Stop` mode triggers.
/// Also evicts any currently loaded model reported by `/api/ps` (e.g. `gemma4:26b`, `31b-heretic`).
pub fn yield_ollama_vram(base_url: &str, models: &[&str]) -> YieldReport {
    let clean = base_url.trim_end_matches('/');
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(10))
        .build();
    let mut targets: BTreeSet<String> = models.iter().map(|s| (*s).to_string()).collect();
    for loaded in probe_ollama_ps(clean) {
        targets.insert(loaded.name);
    }
    let mut unloaded = Vec::new();
    let mut failed = Vec::new();

    for model in targets {
        let (endpoint, payload) = if is_embedding_model(&model) {
            (
                format!("{clean}/api/embed"),
                json!({ "model": model, "input": "", "keep_alive": 0 }),
            )
        } else {
            (
                format!("{clean}/api/generate"),
                json!({ "model": model, "prompt": "", "keep_alive": 0, "stream": false }),
            )
        };
        match agent.post(&endpoint).send_json(payload) {
            Ok(resp) if resp.status() < 300 => unloaded.push(model),
            _ => failed.push(model),
        }
    }

    YieldReport {
        base_url: clean.to_string(),
        unloaded_models: unloaded,
        failed_models: failed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_installed() -> Vec<InstalledOllamaModel> {
        vec![
            InstalledOllamaModel { name: "gemma4-31b-heretic:latest".into(), disk_size_mib: 18_200 },
            InstalledOllamaModel { name: "gemma4:26b".into(), disk_size_mib: 17_100 },
            InstalledOllamaModel { name: "bonsai-2:27b".into(), disk_size_mib: 8_100 },
            InstalledOllamaModel { name: "gemma4:e4b".into(), disk_size_mib: 9_200 },
            InstalledOllamaModel { name: "embeddinggemma-2:latest".into(), disk_size_mib: 1_250 },
        ]
    }

    #[test]
    fn parses_nvidia_smi_csv_and_checks_22gb_cap() {
        let ok = parse_nvidia_smi_csv("NVIDIA GeForce RTX 4090, 4513, 24564, 48\n").unwrap();
        assert_eq!(ok.used_mib, 4513);
        assert_eq!(ok.total_mib, 24564);
        assert!(ok.within_22gb_cap);

        let over = parse_nvidia_smi_csv("NVIDIA GeForce RTX 4090, 23000, 24564, 99").unwrap();
        assert!(!over.within_22gb_cap);
    }

    #[test]
    fn swap_planner_handles_reuse_coexist_evict_and_step_down() {
        let inst = sample_installed();
        let ladder: Vec<String> = vec![
            "gemma4-31b-heretic:latest".into(),
            "gemma4:26b".into(),
            "bonsai-2:27b".into(),
            "gemma4:e4b".into(),
        ];

        // Case 1: Already loaded -> zero eviction.
        let b_loaded = VramBudgetSnapshot {
            total_mib: 24_564,
            used_mib: 21_000,
            ceiling_mib: 22_528,
            ollama_vram_mib: 19_000,
            desktop_overhead_mib: 2_000,
            available_for_ollama_mib: 20_528,
            loaded_models: vec![LoadedOllamaModel { name: "gemma4-31b-heretic:latest".into(), size_vram_mib: 19_000, size_total_mib: 19_000 }],
        };
        let p1 = plan_vram_swap(&b_loaded, &inst, &ladder);
        assert_eq!(p1.selected_model, "gemma4-31b-heretic:latest");
        assert!(p1.evict_models.is_empty());
        assert_eq!(p1.reason, "already_loaded");

        // Case 2: Fits alongside resident embedding model -> zero eviction.
        let b_coexist = VramBudgetSnapshot {
            total_mib: 24_564,
            used_mib: 3_000,
            ceiling_mib: 22_528,
            ollama_vram_mib: 1_200,
            desktop_overhead_mib: 1_800,
            available_for_ollama_mib: 20_728,
            loaded_models: vec![LoadedOllamaModel { name: "embeddinggemma-2:latest".into(), size_vram_mib: 1_200, size_total_mib: 1_200 }],
        };
        let p2 = plan_vram_swap(&b_coexist, &inst, &vec!["gemma4:e4b".into()]);
        assert_eq!(p2.selected_model, "gemma4:e4b");
        assert!(p2.evict_models.is_empty());
        assert_eq!(p2.reason, "coexists_without_evict");

        // Case 3: Heavy model fits after evicting e4b (keeps embeddinggemma-2 if space allows).
        let b_evict = VramBudgetSnapshot {
            total_mib: 24_564,
            used_mib: 12_500,
            ceiling_mib: 22_528,
            ollama_vram_mib: 11_000,
            desktop_overhead_mib: 1_500,
            available_for_ollama_mib: 21_028,
            loaded_models: vec![
                LoadedOllamaModel { name: "embeddinggemma-2:latest".into(), size_vram_mib: 1_200, size_total_mib: 1_200 },
                LoadedOllamaModel { name: "gemma4:e4b".into(), size_vram_mib: 9_800, size_total_mib: 9_800 },
            ],
        };
        let p3 = plan_vram_swap(&b_evict, &inst, &ladder);
        assert_eq!(p3.selected_model, "gemma4-31b-heretic:latest");
        assert!(p3.evict_models.contains(&"gemma4:e4b".to_string()));
        assert_eq!(p3.keep_alive, "3m");

        // Case 4: High desktop overhead (5 GB) forces safe step-down to bonsai-2:27b.
        let b_tight = VramBudgetSnapshot {
            total_mib: 24_564,
            used_mib: 6_500,
            ceiling_mib: 22_528,
            ollama_vram_mib: 1_500,
            desktop_overhead_mib: 5_000,
            available_for_ollama_mib: 17_528,
            loaded_models: vec![LoadedOllamaModel { name: "embeddinggemma-2:latest".into(), size_vram_mib: 1_500, size_total_mib: 1_500 }],
        };
        let p4 = plan_vram_swap(&b_tight, &inst, &ladder);
        assert_eq!(p4.selected_model, "bonsai-2:27b");
        assert!(p4.stepped_down);
        assert_eq!(p4.keep_alive, "15m");
    }
}
