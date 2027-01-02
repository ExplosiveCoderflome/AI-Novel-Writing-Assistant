//! Read-only federated KB client for `Z:\OntologyAgent` (`odco` MCP server).
//!
//! Security: enforces a strict read-only tool allowlist (Fail-Closed). Any write or
//! unknown MCP tool name returns `OdcoError::WriteToolBlocked`.
//! Supports both HTTP JSON-RPC 2.0 (`/api/mcp/rpc`) and stdio (`python -m adapters.mcp_server`).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Duration;
use thiserror::Error;

/// Strict read-only allowlist for `odco` MCP tools.
pub const ALLOWED_READ_ONLY_TOOLS: &[&str] = &[
    "odco_list_kbs",
    "odco_query_kb",
    "odco_read_chunk_full",
    "odco_graph_explore",
    "odco_verify_claims",
];

#[derive(Debug, Error)]
pub enum OdcoError {
    #[error("odco tool '{0}' is blocked (read-only allowlist, Fail-Closed)")]
    WriteToolBlocked(String),
    #[error("odco HTTP transport error: {0}")]
    Http(String),
    #[error("odco stdio transport error: {0}")]
    Stdio(String),
    #[error("odco JSON-RPC error: {0}")]
    Rpc(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone)]
pub enum OdcoTransport {
    HttpJsonRpc {
        rpc_url: String,
        bearer_token: Option<String>,
        timeout_secs: u64,
    },
    StdioMcp {
        python_bin: String,
        repo_root: PathBuf,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OdcoEvidenceChunk {
    pub kb_id: String,
    pub doc_id: String,
    pub chunk_id: String,
    pub locator: String,
    pub text: String,
    pub score: f64,
    pub studio_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OdcoQueryResult {
    pub query: String,
    pub retrieval_mode: String,
    pub web_studio_url: String,
    pub evidence_chunks: Vec<OdcoEvidenceChunk>,
}

/// Fail-Closed guard verifying `tool_name` belongs to `ALLOWED_READ_ONLY_TOOLS`.
pub fn ensure_read_only_tool(tool_name: &str) -> Result<(), OdcoError> {
    if ALLOWED_READ_ONLY_TOOLS.contains(&tool_name) {
        Ok(())
    } else {
        Err(OdcoError::WriteToolBlocked(tool_name.to_string()))
    }
}

/// Call an allowlisted read-only tool on the federated `odco` MCP server.
pub fn call_odco_tool(
    transport: &OdcoTransport,
    tool_name: &str,
    arguments: Value,
) -> Result<Value, OdcoError> {
    ensure_read_only_tool(tool_name)?;
    let rpc_body = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": tool_name,
            "arguments": arguments
        }
    });

    match transport {
        OdcoTransport::HttpJsonRpc {
            rpc_url,
            bearer_token,
            timeout_secs,
        } => {
            let agent = ureq::AgentBuilder::new()
                .timeout(Duration::from_secs(*timeout_secs))
                .build();
            let mut req = agent.post(rpc_url);
            if let Some(tok) = bearer_token.as_deref() {
                if !tok.trim().is_empty() {
                    req = req.set("Authorization", &format!("Bearer {tok}"));
                }
            }
            let resp = req
                .send_json(rpc_body)
                .map_err(|e| OdcoError::Http(e.to_string()))?;
            let val: Value = resp
                .into_json()
                .map_err(|e| OdcoError::Http(e.to_string()))?;
            extract_tool_payload(val)
        }
        OdcoTransport::StdioMcp {
            python_bin,
            repo_root,
        } => {
            let mut child = Command::new(python_bin)
                .current_dir(repo_root)
                .args(["-m", "adapters.mcp_server"])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .map_err(|e| OdcoError::Stdio(e.to_string()))?;

            let mut stdin = child
                .stdin
                .take()
                .ok_or_else(|| OdcoError::Stdio("missing child stdin".into()))?;
            let stdout = child
                .stdout
                .take()
                .ok_or_else(|| OdcoError::Stdio("missing child stdout".into()))?;

            let init_msg = json!({
                "jsonrpc": "2.0",
                "id": 0,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": { "name": "generalagent", "version": "0.1.0" }
                }
            });
            writeln!(stdin, "{init_msg}")?;
            writeln!(stdin, "{rpc_body}")?;
            stdin.flush()?;
            drop(stdin);

            let reader = BufReader::new(stdout);
            let mut found = None;
            for line_res in reader.lines() {
                let line = line_res?;
                let trimmed = line.trim();
                if !trimmed.starts_with('{') {
                    continue;
                }
                if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                    if val.get("id").and_then(|v| v.as_u64()) == Some(1) {
                        found = Some(val);
                        break;
                    }
                }
            }
            let _ = child.kill();
            let _ = child.wait();
            let rpc_resp = found
                .ok_or_else(|| OdcoError::Stdio("no JSON-RPC response for id=1".into()))?;
            extract_tool_payload(rpc_resp)
        }
    }
}

fn extract_tool_payload(rpc_resp: Value) -> Result<Value, OdcoError> {
    if let Some(err) = rpc_resp.get("error") {
        return Err(OdcoError::Rpc(err.to_string()));
    }
    let result = rpc_resp
        .get("result")
        .cloned()
        .ok_or_else(|| OdcoError::Rpc("missing result field".into()))?;
    // Standard MCP tools/call wraps JSON inside result.content[0].text.
    if let Some(text) = result
        .get("content")
        .and_then(|c| c.as_array())
        .and_then(|a| a.first())
        .and_then(|item| item.get("text"))
        .and_then(|t| t.as_str())
    {
        if let Ok(parsed) = serde_json::from_str::<Value>(text) {
            return Ok(parsed);
        }
    }
    Ok(result)
}

/// Execute `odco_query_kb` and parse hydrated evidence chunks + clickable `studio_url` links.
pub fn query_kb(
    transport: &OdcoTransport,
    query: &str,
    kb_id: Option<&str>,
    ontology_id: Option<&str>,
    limit: usize,
) -> Result<OdcoQueryResult, OdcoError> {
    let mut args = json!({
        "query": query,
        "limit": limit.clamp(1, 15),
    });
    if let Some(kb) = kb_id {
        args["kb_id"] = json!(kb);
    }
    if let Some(ont) = ontology_id {
        args["ontology_id"] = json!(ont);
    }
    let payload = call_odco_tool(transport, "odco_query_kb", args)?;
    parse_query_result(query, &payload)
}

pub fn parse_query_result(query: &str, payload: &Value) -> Result<OdcoQueryResult, OdcoError> {
    let retrieval_mode = payload
        .get("retrieval_mode")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();
    let web_studio_url = payload
        .get("web_studio_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let mut chunks = Vec::new();
    if let Some(arr) = payload.get("evidence_chunks").and_then(|v| v.as_array()) {
        for item in arr {
            chunks.push(OdcoEvidenceChunk {
                kb_id: item.get("kb_id").and_then(|v| v.as_str()).unwrap_or("").into(),
                doc_id: item.get("doc_id").and_then(|v| v.as_str()).unwrap_or("").into(),
                chunk_id: item.get("chunk_id").and_then(|v| v.as_str()).unwrap_or("").into(),
                locator: item.get("locator").and_then(|v| v.as_str()).unwrap_or("").into(),
                text: item
                    .get("text")
                    .or_else(|| item.get("text_content"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .into(),
                score: item.get("score").and_then(|v| v.as_f64()).unwrap_or(0.0),
                studio_url: item.get("studio_url").and_then(|v| v.as_str()).unwrap_or("").into(),
            });
        }
    }
    Ok(OdcoQueryResult {
        query: query.to_string(),
        retrieval_mode,
        web_studio_url,
        evidence_chunks: chunks,
    })
}

/// Render clickable provenance citations for human review.
#[allow(dead_code)]
pub fn format_provenance_citations(chunks: &[OdcoEvidenceChunk]) -> String {
    chunks
        .iter()
        .enumerate()
        .map(|(idx, c)| {
            format!(
                "[{}] ({} | {}) {}",
                idx + 1,
                c.kb_id,
                c.locator,
                c.studio_url
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn default_odco_transport(rpc_url: Option<String>, stdio_repo: Option<PathBuf>) -> OdcoTransport {
    if let Some(url) = rpc_url.or_else(|| std::env::var("GA_ODCO_RPC_URL").ok()) {
        return OdcoTransport::HttpJsonRpc {
            rpc_url: url,
            bearer_token: std::env::var("GA_ODCO_TOKEN").ok(),
            timeout_secs: 15,
        };
    }
    let repo_root = stdio_repo
        .or_else(|| std::env::var("GA_ODCO_REPO").ok().map(PathBuf::from))
        .unwrap_or_else(|| {
            let local_cache = PathBuf::from(crate::ecosystem_topology::resolve_ontology_cache_root());
            if local_cache.is_dir() {
                local_cache
            } else {
                crate::ecosystem_topology::default_z_share_root().join("OntologyAgent")
            }
        });
    OdcoTransport::StdioMcp {
        python_bin: "python".into(),
        repo_root,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn blocks_write_and_unknown_odco_tools() {
        assert!(ensure_read_only_tool("odco_query_kb").is_ok());
        assert!(matches!(
            ensure_read_only_tool("odco_delete_kb"),
            Err(OdcoError::WriteToolBlocked(_))
        ));
        assert!(matches!(
            ensure_read_only_tool("odco_mutate_graph"),
            Err(OdcoError::WriteToolBlocked(_))
        ));
    }

    #[test]
    fn http_jsonrpc_roundtrip_and_citation_formatting() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 4096];
                let _ = std::io::Read::read(&mut stream, &mut buf);
                let inner = json!({
                    "retrieval_mode": "bm25_only",
                    "web_studio_url": "http://127.0.0.1:8000",
                    "evidence_chunks": [{
                        "kb_id": "x",
                        "doc_id": "sha256:abc",
                        "chunk_id": "sha256:abc#line=10",
                        "locator": "line=10",
                        "text": "Harness Engineering shifts to Loop Engineering",
                        "score": 0.9,
                        "studio_url": "http://127.0.0.1:8000/?kb_id=x#reader"
                    }]
                });
                let rpc = json!({
                    "jsonrpc": "2.0",
                    "id": 1,
                    "result": { "content": [{ "type": "text", "text": inner.to_string() }] }
                })
                .to_string();
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{rpc}",
                    rpc.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let transport = OdcoTransport::HttpJsonRpc {
            rpc_url: format!("http://{addr}/api/mcp/rpc"),
            bearer_token: None,
            timeout_secs: 5,
        };
        let res = query_kb(&transport, "Harness", Some("x"), Some("x_open"), 3).unwrap();
        assert_eq!(res.evidence_chunks.len(), 1);
        assert_eq!(res.evidence_chunks[0].kb_id, "x");
        let cite = format_provenance_citations(&res.evidence_chunks);
        assert!(cite.contains("http://127.0.0.1:8000/?kb_id=x#reader"));
        let _ = handle.join();
    }
}
