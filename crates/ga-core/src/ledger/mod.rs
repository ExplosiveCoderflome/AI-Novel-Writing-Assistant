//! Append-only SHA-256 hash-chained Flight Recorder and tamper verifier.

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use thiserror::Error;

pub const GENESIS_PREV_HASH: &str =
    "0000000000000000000000000000000000000000000000000000000000000000";

#[derive(Debug, Error)]
pub enum LedgerError {
    #[error("I/O error on flight recorder: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("corrupted JSON line at line {line}: {detail}")]
    MalformedLine { line: usize, detail: String },
    #[error("sequence mismatch at line {line}: expected {expected}, found {found}")]
    SequenceMismatch {
        line: usize,
        expected: u64,
        found: u64,
    },
    #[error("prev_hash broken at seq {seq}: expected {expected}, found {found}")]
    BrokenPrevHash {
        seq: u64,
        expected: String,
        found: String,
    },
    #[error("entry_hash tamper detected at seq {seq}: expected {expected}, found {found}")]
    TamperedEntryHash {
        seq: u64,
        expected: String,
        found: String,
    },
}

/// Single immutable record in the flight recorder JSONL chain.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LedgerEntry {
    pub seq: u64,
    pub timestamp_utc: String,
    pub correlation_id: String,
    pub event_type: String,
    pub actor: String,
    pub payload: Value,
    pub prev_hash: String,
    pub entry_hash: String,
}

/// Summary produced by [`verify_chain`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChainVerification {
    pub entries: u64,
    pub head_hash: String,
}

fn compute_entry_hash(
    seq: u64,
    timestamp_utc: &str,
    correlation_id: &str,
    event_type: &str,
    actor: &str,
    payload: &Value,
    prev_hash: &str,
) -> Result<String, serde_json::Error> {
    let payload_str = serde_json::to_string(payload)?;
    let mut hasher = Sha256::new();
    hasher.update(seq.to_string().as_bytes());
    hasher.update(b"\n");
    hasher.update(timestamp_utc.as_bytes());
    hasher.update(b"\n");
    hasher.update(correlation_id.as_bytes());
    hasher.update(b"\n");
    hasher.update(event_type.as_bytes());
    hasher.update(b"\n");
    hasher.update(actor.as_bytes());
    hasher.update(b"\n");
    hasher.update(payload_str.as_bytes());
    hasher.update(b"\n");
    hasher.update(prev_hash.as_bytes());
    Ok(hex::encode(hasher.finalize()))
}

/// Append-only JSONL flight recorder with fsync durability.
pub struct FlightRecorder {
    path: PathBuf,
    next_seq: u64,
    prev_hash: String,
}

impl FlightRecorder {
    /// Open (or create) a flight recorder file, verifying any existing chain first.
    pub fn open(path: impl Into<PathBuf>) -> Result<Self, LedgerError> {
        let path = path.into();
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        let (next_seq, prev_hash) = if path.exists() {
            let v = verify_chain(&path)?;
            (v.entries, v.head_hash)
        } else {
            File::create(&path)?;
            (0, GENESIS_PREV_HASH.to_string())
        };
        Ok(Self {
            path,
            next_seq,
            prev_hash,
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn next_seq(&self) -> u64 {
        self.next_seq
    }

    pub fn head_hash(&self) -> &str {
        &self.prev_hash
    }

    /// Append one hash-chained event and fsync to disk.
    pub fn append(
        &mut self,
        correlation_id: &str,
        event_type: &str,
        actor: &str,
        payload: Value,
    ) -> Result<LedgerEntry, LedgerError> {
        let seq = self.next_seq;
        let timestamp_utc = Utc::now().to_rfc3339();
        let entry_hash = compute_entry_hash(
            seq,
            &timestamp_utc,
            correlation_id,
            event_type,
            actor,
            &payload,
            &self.prev_hash,
        )?;
        let entry = LedgerEntry {
            seq,
            timestamp_utc,
            correlation_id: correlation_id.to_string(),
            event_type: event_type.to_string(),
            actor: actor.to_string(),
            payload,
            prev_hash: self.prev_hash.clone(),
            entry_hash: entry_hash.clone(),
        };
        let line = serde_json::to_string(&entry)?;
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)?;
        writeln!(file, "{line}")?;
        file.sync_data()?;

        self.next_seq += 1;
        self.prev_hash = entry_hash;
        Ok(entry)
    }

    /// Flush the underlying file descriptor to ensure OS buffers are persisted.
    pub fn flush(&self) -> Result<(), LedgerError> {
        if self.path.exists() {
            let file = OpenOptions::new().read(true).write(true).open(&self.path)?;
            file.sync_data()?;
        }
        Ok(())
    }

    /// Read the most recent `limit` entries from the ledger.
    pub fn tail(path: &Path, limit: usize) -> Result<Vec<LedgerEntry>, LedgerError> {
        if !path.exists() {
            return Ok(Vec::new());
        }
        let file = File::open(path)?;
        let reader = BufReader::new(file);
        let mut all = Vec::new();
        for (idx, line_res) in reader.lines().enumerate() {
            let line = line_res?;
            if line.trim().is_empty() {
                continue;
            }
            let entry: LedgerEntry =
                serde_json::from_str(&line).map_err(|e| LedgerError::MalformedLine {
                    line: idx + 1,
                    detail: e.to_string(),
                })?;
            all.push(entry);
        }
        let start = all.len().saturating_sub(limit);
        Ok(all.split_off(start))
    }
}

/// Verify strict monotonic sequence numbers, `prev_hash` linkage, and SHA-256 digests.
pub fn verify_chain(path: &Path) -> Result<ChainVerification, LedgerError> {
    let file = File::open(path)?;
    let reader = BufReader::new(file);
    let mut expected_seq = 0u64;
    let mut expected_prev = GENESIS_PREV_HASH.to_string();

    for (idx, line_res) in reader.lines().enumerate() {
        let line = line_res?;
        if line.trim().is_empty() {
            continue;
        }
        let entry: LedgerEntry =
            serde_json::from_str(&line).map_err(|e| LedgerError::MalformedLine {
                line: idx + 1,
                detail: e.to_string(),
            })?;
        if entry.seq != expected_seq {
            return Err(LedgerError::SequenceMismatch {
                line: idx + 1,
                expected: expected_seq,
                found: entry.seq,
            });
        }
        if entry.prev_hash != expected_prev {
            return Err(LedgerError::BrokenPrevHash {
                seq: entry.seq,
                expected: expected_prev,
                found: entry.prev_hash,
            });
        }
        let recomputed = compute_entry_hash(
            entry.seq,
            &entry.timestamp_utc,
            &entry.correlation_id,
            &entry.event_type,
            &entry.actor,
            &entry.payload,
            &entry.prev_hash,
        )?;
        if entry.entry_hash != recomputed {
            return Err(LedgerError::TamperedEntryHash {
                seq: entry.seq,
                expected: recomputed,
                found: entry.entry_hash,
            });
        }
        expected_prev = entry.entry_hash;
        expected_seq += 1;
    }

    Ok(ChainVerification {
        entries: expected_seq,
        head_hash: expected_prev,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_ledger_path(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ga_ledger_test_{}_{}",
            label,
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir.join("flight_recorder.jsonl")
    }

    #[test]
    fn append_verify_and_reopen_continues_chain() {
        let path = temp_ledger_path("ok");
        let mut rec = FlightRecorder::open(&path).unwrap();
        let e0 = rec
            .append("c1", "boot", "daemon", json!({"ok": true}))
            .unwrap();
        let e1 = rec
            .append("c2", "eval", "worker", json!({"score": 0.75}))
            .unwrap();
        assert_eq!(e0.seq, 0);
        assert_eq!(e1.prev_hash, e0.entry_hash);

        drop(rec);
        let mut rec2 = FlightRecorder::open(&path).unwrap();
        assert_eq!(rec2.next_seq(), 2);
        let e2 = rec2
            .append("c3", "promote", "seed", json!({"delta": 0.25}))
            .unwrap();
        assert_eq!(e2.seq, 2);

        let v = verify_chain(&path).unwrap();
        assert_eq!(v.entries, 3);
        assert_eq!(v.head_hash, e2.entry_hash);
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn detects_one_byte_tamper_and_deleted_line() {
        let path = temp_ledger_path("tamper");
        let mut rec = FlightRecorder::open(&path).unwrap();
        rec.append("c1", "a", "ga", json!({"v": 1})).unwrap();
        rec.append("c2", "b", "ga", json!({"v": 2})).unwrap();
        rec.append("c3", "c", "ga", json!({"v": 3})).unwrap();

        let original = fs::read_to_string(&path).unwrap();
        let tampered = original.replacen("\"v\":2", "\"v\":9", 1);
        let tamper_path = path.with_file_name("tampered.jsonl");
        fs::write(&tamper_path, tampered).unwrap();
        assert!(matches!(
            verify_chain(&tamper_path),
            Err(LedgerError::TamperedEntryHash { seq: 1, .. })
        ));

        let mut lines: Vec<&str> = original.lines().collect();
        lines.remove(1);
        let del_path = path.with_file_name("deleted.jsonl");
        fs::write(&del_path, lines.join("\n") + "\n").unwrap();
        assert!(matches!(
            verify_chain(&del_path),
            Err(LedgerError::SequenceMismatch {
                line: 2,
                expected: 1,
                found: 2
            })
        ));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }
}
