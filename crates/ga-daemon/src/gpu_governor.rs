//! RTX 4090 VRAM pool governor & `Stop`-mode `keep_alive: 0` yield valve (Mission 3.1).

use serde::{Deserialize, Serialize};
use serde_json::json;
use std::process::Command;
use std::time::Duration;

pub const VRAM_CEILING_MIB: u64 = 22_528; // < 22 GB hard ceiling on 24 GB RTX 4090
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YieldReport {
    pub base_url: String,
    pub unloaded_models: Vec<String>,
    pub failed_models: Vec<String>,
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

/// Unload resident Ollama models with `keep_alive: 0` when foreground `Stop` mode triggers.
pub fn yield_ollama_vram(base_url: &str, models: &[&str]) -> YieldReport {
    let clean = base_url.trim_end_matches('/');
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(10))
        .build();
    let mut unloaded = Vec::new();
    let mut failed = Vec::new();

    for model in models {
        let is_embed = model.to_ascii_lowercase().contains("embed");
        let (endpoint, payload) = if is_embed {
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
            Ok(resp) if resp.status() < 300 => unloaded.push((*model).to_string()),
            _ => failed.push((*model).to_string()),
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

    #[test]
    fn parses_nvidia_smi_csv_and_checks_22gb_cap() {
        let ok = parse_nvidia_smi_csv("NVIDIA GeForce RTX 4090, 4513, 24564, 48\n").unwrap();
        assert_eq!(ok.used_mib, 4513);
        assert_eq!(ok.total_mib, 24564);
        assert!(ok.within_22gb_cap);

        let over = parse_nvidia_smi_csv("NVIDIA GeForce RTX 4090, 23000, 24564, 99").unwrap();
        assert!(!over.within_22gb_cap);
    }
}
