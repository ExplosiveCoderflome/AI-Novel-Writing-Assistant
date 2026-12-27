#![allow(dead_code)]
//! Decoupled Machine B (`Z:\ca-ts`, deferred) `.runner/` queue contract.
//!
//! Uses atomic `.tmp -> rename` writes to `.runner/inbox/<job_id>.json` and
//! reads `.runner/outbox/<job_id>.result.json` via the 3s SMB timeout guard.

use crate::cage::read_remote_path_with_timeout;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum RunnerError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("remote read error: {0}")]
    Remote(String),
    #[error("artifact SHA-256 mismatch for '{name}': expected {expected}, actual {actual}")]
    HashMismatch {
        name: String,
        expected: String,
        actual: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemoteJobSpec {
    pub job_id: String,
    pub command: String,
    pub args: Vec<String>,
    pub timeout_secs: u64,
    pub created_at_utc: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemoteJobResult {
    pub job_id: String,
    pub exit_code: i32,
    pub stdout_tail: String,
    pub stderr_tail: String,
    pub artifact_sha256: BTreeMap<String, String>,
}

/// Atomically enqueue a job descriptor under `<runner_root>/inbox/<job_id>.json`.
pub fn enqueue_job(runner_root: &Path, spec: &RemoteJobSpec) -> Result<PathBuf, RunnerError> {
    let inbox = runner_root.join("inbox");
    fs::create_dir_all(&inbox)?;
    let tmp = inbox.join(format!("{}.tmp", spec.job_id));
    let final_path = inbox.join(format!("{}.json", spec.job_id));
    let body = serde_json::to_vec_pretty(spec)?;
    fs::write(&tmp, body)?;
    fs::rename(&tmp, &final_path)?;
    Ok(final_path)
}

/// Read a completed result from `<runner_root>/outbox/<job_id>.result.json`
/// with a strict 3s SMB timeout guard.
pub fn poll_result(
    runner_root: &Path,
    job_id: &str,
    timeout: Duration,
) -> Result<RemoteJobResult, RunnerError> {
    let path = runner_root.join("outbox").join(format!("{job_id}.result.json"));
    let raw = read_remote_path_with_timeout(path, timeout)
        .map_err(|e| RunnerError::Remote(e.to_string()))?;
    Ok(serde_json::from_str(&raw)?)
}

/// Verify SHA-256 digests recorded in `result.artifact_sha256` against local/copied files.
pub fn verify_result_artifacts(
    artifact_dir: &Path,
    result: &RemoteJobResult,
) -> Result<(), RunnerError> {
    for (name, expected) in &result.artifact_sha256 {
        let bytes = fs::read(artifact_dir.join(name))?;
        let actual = hex::encode(Sha256::digest(&bytes));
        if !actual.eq_ignore_ascii_case(expected) {
            return Err(RunnerError::HashMismatch {
                name: name.clone(),
                expected: expected.clone(),
                actual,
            });
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_enqueue_poll_and_artifact_sha_verify() {
        let dir = std::env::temp_dir().join(format!("ga_runner_{}", uuid::Uuid::new_v4()));
        let spec = RemoteJobSpec {
            job_id: "job-01".into(),
            command: "node".into(),
            args: vec!["--version".into()],
            timeout_secs: 30,
            created_at_utc: "2026-12-27T00:00:00Z".into(),
        };
        let queued = enqueue_job(&dir, &spec).unwrap();
        assert!(queued.is_file());
        assert!(!dir.join("inbox").join("job-01.tmp").exists());

        let art_dir = dir.join("artifacts");
        fs::create_dir_all(&art_dir).unwrap();
        let art_bytes = b"deck-output-bytes";
        fs::write(art_dir.join("out.bin"), art_bytes).unwrap();
        let digest = hex::encode(Sha256::digest(art_bytes));

        let mut map = BTreeMap::new();
        map.insert("out.bin".into(), digest);
        let result = RemoteJobResult {
            job_id: "job-01".into(),
            exit_code: 0,
            stdout_tail: "ok".into(),
            stderr_tail: "".into(),
            artifact_sha256: map,
        };
        fs::create_dir_all(dir.join("outbox")).unwrap();
        fs::write(
            dir.join("outbox").join("job-01.result.json"),
            serde_json::to_vec(&result).unwrap(),
        )
        .unwrap();

        let got = poll_result(&dir, "job-01", Duration::from_secs(3)).unwrap();
        assert_eq!(got.exit_code, 0);
        assert!(verify_result_artifacts(&art_dir, &got).is_ok());

        fs::write(art_dir.join("out.bin"), b"tampered").unwrap();
        assert!(matches!(
            verify_result_artifacts(&art_dir, &got),
            Err(RunnerError::HashMismatch { .. })
        ));
        let _ = fs::remove_dir_all(&dir);
    }
}
