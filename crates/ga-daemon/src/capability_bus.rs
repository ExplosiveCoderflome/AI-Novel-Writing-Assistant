//! Mission 3.3 Capability Bus:
//! - `ContextModeSandbox`: SQLite FTS5 tool output sandbox (`> 4 KB` returns compact summary + `ctx://` BM25 handle, Upgrade 2D)
//! - Windows driverless ephemeral `mcp call` (`64 MiB` byte cap, zero Linux FUSE, Upgrade 5E)

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;
use thiserror::Error;

pub const INLINE_OUTPUT_CAP_BYTES: usize = 4_096;
pub const MCP_RESPONSE_CAP_BYTES: usize = 64 * 1024 * 1024; // 64 MiB budget (Upgrade 5E)

#[derive(Debug, Error)]
pub enum BusError {
    #[error("MCP output exceeded 64 MiB budget ({0} bytes)")]
    OutputTooLarge(usize),
    #[error("SQLite FTS5 error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("transport error: {0}")]
    Transport(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SandboxedOutput {
    pub inlined: bool,
    pub handle: Option<String>,
    pub raw_bytes: usize,
    pub content: String,
}

/// SQLite FTS5 tool output sandbox preventing huge tool payloads from bloating context (Upgrade 2D).
pub struct ContextModeSandbox {
    conn: Connection,
}

impl ContextModeSandbox {
    pub fn open(data_dir: &Path) -> Result<Self, BusError> {
        fs::create_dir_all(data_dir)?;
        let conn = Connection::open(data_dir.join("context_mode.sqlite"))?;
        conn.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS tool_outputs USING fts5(handle, tool_name, body);",
        )?;
        Ok(Self { conn })
    }

    pub fn ingest_tool_output(
        &self,
        tool_name: &str,
        raw_output: &str,
    ) -> Result<SandboxedOutput, BusError> {
        let len = raw_output.len();
        if len <= INLINE_OUTPUT_CAP_BYTES {
            return Ok(SandboxedOutput {
                inlined: true,
                handle: None,
                raw_bytes: len,
                content: raw_output.to_string(),
            });
        }
        let handle = format!("ctx://{}", uuid::Uuid::new_v4().simple());
        self.conn.execute(
            "INSERT INTO tool_outputs (handle, tool_name, body) VALUES (?1, ?2, ?3)",
            params![handle, tool_name, raw_output],
        )?;
        let summary: String = raw_output.chars().take(480).collect();
        Ok(SandboxedOutput {
            inlined: false,
            handle: Some(handle.clone()),
            raw_bytes: len,
            content: format!("[SANDBOXED {len}B -> {handle}]\n{summary}…"),
        })
    }

    #[allow(dead_code)]
    pub fn query_handle(&self, query: &str, limit: usize) -> Result<Vec<(String, String)>, BusError> {
        let mut stmt = self.conn.prepare(
            "SELECT handle, snippet(tool_outputs, 2, '[', ']', '...', 16)
             FROM tool_outputs WHERE tool_outputs MATCH ?1 ORDER BY rank LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![query, limit.max(1) as i64], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }
}

/// Ephemeral Windows driverless MCP call (`64 MiB` byte cap, zero Linux FUSE, Upgrade 5E).
/// Spawns stdio command OR posts HTTP JSON-RPC lazily and tears down immediately.
pub fn invoke_mcp_ephemeral(
    target: &str,
    tool_name: &str,
    args_json: &str,
    data_dir: &Path,
) -> Result<SandboxedOutput, BusError> {
    let args: Value = serde_json::from_str(args_json).unwrap_or_else(|_| json!({}));
    let rpc_body = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": tool_name, "arguments": args }
    });

    let raw_response = if target.starts_with("http://") || target.starts_with("https://") {
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(30))
            .build();
        let resp = agent
            .post(target)
            .send_json(rpc_body)
            .map_err(|e| BusError::Transport(e.to_string()))?;
        let mut buf = Vec::new();
        resp.into_reader()
            .take((MCP_RESPONSE_CAP_BYTES + 1) as u64)
            .read_to_end(&mut buf)?;
        if buf.len() > MCP_RESPONSE_CAP_BYTES {
            return Err(BusError::OutputTooLarge(buf.len()));
        }
        String::from_utf8_lossy(&buf).to_string()
    } else {
        let parts: Vec<&str> = target.split_whitespace().collect();
        let Some((bin, bin_args)) = parts.split_first() else {
            return Err(BusError::Transport("empty MCP target".into()));
        };
        let mut child = Command::new(bin)
            .args(bin_args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| BusError::Transport(e.to_string()))?;
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| BusError::Transport("missing stdin".into()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| BusError::Transport("missing stdout".into()))?;
        writeln!(
            stdin,
            "{}",
            json!({"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"ga-cli","version":"0.1.0"}}})
        )?;
        writeln!(stdin, "{rpc_body}")?;
        stdin.flush()?;
        drop(stdin);

        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let mut total = 0usize;
        let mut matched = String::new();
        while reader.read_line(&mut line)? > 0 {
            total += line.len();
            if total > MCP_RESPONSE_CAP_BYTES {
                let _ = child.kill();
                let _ = child.wait();
                return Err(BusError::OutputTooLarge(total));
            }
            if let Ok(v) = serde_json::from_str::<Value>(line.trim()) {
                if v.get("id").and_then(|x| x.as_u64()) == Some(1) {
                    matched = line.trim().to_string();
                    break;
                }
            }
            line.clear();
        }
        let _ = child.kill();
        let _ = child.wait();
        matched
    };

    let sandbox = ContextModeSandbox::open(data_dir)?;
    sandbox.ingest_tool_output(tool_name, &raw_response)
}

/// 3-tier Progressive Disclosure loader (`L0 Metadata <= 3 KB -> L1 Instructions -> L2 Resources`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillDescriptor {
    pub name: String,
    pub summary: String,
    pub entry: String,
}

pub struct SkillLoader;

impl SkillLoader {
    pub const L0_MAX_BYTES: usize = 3_072;

    fn is_safe_segment(seg: &str) -> bool {
        !seg.trim().is_empty()
            && !seg.contains("..")
            && !seg.contains('/')
            && !seg.contains('\\')
            && !seg.contains(':')
    }

    pub fn load_l0_catalog(repo_root: &Path) -> Vec<SkillDescriptor> {
        let skills_dir = repo_root.join("skills");
        let Ok(entries) = fs::read_dir(&skills_dir) else {
            return Vec::new();
        };
        let mut dirs: Vec<_> = entries.flatten().filter(|e| e.path().is_dir()).collect();
        dirs.sort_by_key(|e| e.file_name());
        let mut out = Vec::new();
        let mut used = 0usize;
        for entry in dirs {
            let name = entry.file_name().to_string_lossy().to_string();
            let skill_md = entry.path().join("SKILL.md");
            let readme_md = entry.path().join("README.md");
            let (entry_file, doc_path) = if skill_md.is_file() {
                ("SKILL.md", skill_md)
            } else if readme_md.is_file() {
                ("README.md", readme_md)
            } else {
                continue;
            };
            let summary = fs::read_to_string(&doc_path)
                .ok()
                .and_then(|s| {
                    s.lines()
                        .map(str::trim)
                        .find(|l| !l.is_empty() && !l.starts_with("---") && !l.starts_with("name:"))
                        .map(|l| l.trim_start_matches('#').trim().chars().take(90).collect::<String>())
                })
                .unwrap_or_else(|| "local skill".into());
            let est = name.len() + summary.len() + entry_file.len() + 8;
            if used + est > Self::L0_MAX_BYTES {
                break;
            }
            used += est;
            out.push(SkillDescriptor {
                name,
                summary,
                entry: entry_file.to_string(),
            });
        }
        out
    }

    #[allow(dead_code)]
    pub fn load_l1_instructions(repo_root: &Path, skill_name: &str) -> Result<String, BusError> {
        if !Self::is_safe_segment(skill_name) {
            return Err(BusError::Transport(format!("unsafe skill name: {skill_name}")));
        }
        let base = repo_root.join("skills").join(skill_name);
        let p = if base.join("SKILL.md").is_file() {
            base.join("SKILL.md")
        } else {
            base.join("README.md")
        };
        Ok(fs::read_to_string(p)?)
    }

    #[allow(dead_code)]
    pub fn load_l2_resource(
        repo_root: &Path,
        skill_name: &str,
        rel_file: &str,
        data_dir: &Path,
    ) -> Result<SandboxedOutput, BusError> {
        if !Self::is_safe_segment(skill_name) || rel_file.contains("..") || rel_file.contains(':') || rel_file.starts_with('/') || rel_file.starts_with('\\') {
            return Err(BusError::Transport("unsafe skill resource path".into()));
        }
        let p = repo_root.join("skills").join(skill_name).join(rel_file);
        let content = fs::read_to_string(p)?;
        let sandbox = ContextModeSandbox::open(data_dir)?;
        sandbox.ingest_tool_output(&format!("skill:{skill_name}:{rel_file}"), &content)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn context_mode_inlines_small_and_sandboxes_large_outputs() {
        let dir = std::env::temp_dir().join(format!("ga_ctx_{}", uuid::Uuid::new_v4()));
        let sb = ContextModeSandbox::open(&dir).unwrap();
        let small = sb.ingest_tool_output("status", "all systems green").unwrap();
        assert!(small.inlined);
        assert!(small.handle.is_none());

        let big = format!("{} needle_marker_token {}", "chunk ".repeat(400), "tail ".repeat(400));
        assert!(big.len() > INLINE_OUTPUT_CAP_BYTES);
        let boxed = sb.ingest_tool_output("big_read", &big).unwrap();
        assert!(!boxed.inlined);
        assert!(boxed.handle.is_some());
        assert!(boxed.content.len() < 700);

        let hits = sb.query_handle("needle_marker_token", 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].0, boxed.handle.unwrap());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn skill_loader_enforces_progressive_disclosure_and_path_safety() {
        let root = std::env::temp_dir().join(format!("ga_skldr_{}", uuid::Uuid::new_v4()));
        let sdir = root.join("skills").join("alpha");
        let data = root.join("data");
        fs::create_dir_all(&sdir).unwrap();
        fs::write(sdir.join("SKILL.md"), "# Alpha Skill\nFull procedure body.\n").unwrap();
        fs::write(sdir.join("big.txt"), "data ".repeat(1200)).unwrap();

        let l0 = SkillLoader::load_l0_catalog(&root);
        assert_eq!(l0.len(), 1);
        assert_eq!(l0[0].name, "alpha");

        let l1 = SkillLoader::load_l1_instructions(&root, "alpha").unwrap();
        assert!(l1.contains("Full procedure body."));
        assert!(SkillLoader::load_l1_instructions(&root, "../secret").is_err());

        let l2 = SkillLoader::load_l2_resource(&root, "alpha", "big.txt", &data).unwrap();
        assert!(!l2.inlined);
        assert!(l2.handle.is_some());
        assert!(SkillLoader::load_l2_resource(&root, "alpha", "../../etc/passwd", &data).is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
