//! Safe workspace alias resolution, git worktree isolation, read-only memory
//! brief builder, and fail-closed Telegram artifact DLP validator (v1.8.0).

use ga_core::memory::{LocalKbIndex, MemoryStore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

pub const MAX_MEMORY_BRIEF_CHARS: usize = 1_500;
pub const MAX_TELEGRAM_ARTIFACT_BYTES: u64 = 10 * 1024 * 1024; // 10 MiB
const MAX_DLP_TEXT_SCAN_BYTES: u64 = 2 * 1024 * 1024; // 2 MiB

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceAlias {
    pub alias: String,
    pub path: String,
    pub mode: String, // "ro" | "worktree"
    pub description: String,
}

pub fn aliases_file(data_dir: &Path) -> PathBuf {
    data_dir.join("workspace_aliases.json")
}

fn default_aliases(repo_root: &Path) -> Vec<WorkspaceAlias> {
    let xagent_root = PathBuf::from(crate::ecosystem_topology::resolve_xagent_root());
    vec![
        WorkspaceAlias {
            alias: "xagent".into(),
            path: xagent_root.join("kb").display().to_string(),
            mode: "ro".into(),
            description: "Personal xagent knowledge base (read-only)".into(),
        },
        WorkspaceAlias {
            alias: "xagent-repo".into(),
            path: xagent_root.display().to_string(),
            mode: "branch".into(),
            description: "xagent book-to-expert & Z-Library pipeline repository (persistent feat/* branch)".into(),
        },
        WorkspaceAlias {
            alias: "generalagent".into(),
            path: repo_root.display().to_string(),
            mode: "worktree".into(),
            description: "GeneralAgent repository (detached git worktree isolation)".into(),
        },
        WorkspaceAlias {
            alias: "z-qa".into(),
            path: crate::ecosystem_topology::resolve_qa_cache_root(),
            mode: "ro".into(),
            description: "Local cached QA monorepo (read-only)".into(),
        },
        WorkspaceAlias {
            alias: "z-cats".into(),
            path: crate::ecosystem_topology::resolve_cats_cache_root(),
            mode: "ro".into(),
            description: "Local cached ca-ts repo (read-only)".into(),
        },
        WorkspaceAlias {
            alias: "z-ontology".into(),
            path: crate::ecosystem_topology::resolve_ontology_cache_root(),
            mode: "ro".into(),
            description: "Local cached OntologyAgent repo (read-only)".into(),
        },
    ]
}

/// Load workspace aliases from `.ga-data/workspace_aliases.json` (auto-seeding defaults once).
pub fn load_workspace_aliases(data_dir: &Path, repo_root: &Path) -> Vec<WorkspaceAlias> {
    let p = aliases_file(data_dir);
    if !p.is_file() {
        let defaults = default_aliases(repo_root);
        let _ = fs::create_dir_all(data_dir);
        let _ = fs::write(&p, serde_json::to_string_pretty(&defaults).unwrap_or_default());
        return defaults;
    }
    fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<WorkspaceAlias>>(&s).ok())
        .unwrap_or_else(|| default_aliases(repo_root))
}

/// Persist or update a single workspace alias after strict fail-closed path validation.
pub fn upsert_workspace_alias(
    data_dir: &Path,
    repo_root: &Path,
    alias: &str,
    path: &str,
    mode: &str,
    description: &str,
) -> Result<WorkspaceAlias, String> {
    let clean_alias = alias.trim().to_ascii_lowercase();
    if clean_alias.is_empty()
        || !clean_alias
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("alias must be non-empty ASCII alphanumeric, '-', or '_'".into());
    }
    let clean_mode = mode.trim().to_ascii_lowercase();
    if clean_mode != "ro" && clean_mode != "worktree" && clean_mode != "branch" {
        return Err("mode must be 'ro', 'worktree', or 'branch'".into());
    }
    validate_alias_path(path, data_dir)?;
    let entry = WorkspaceAlias {
        alias: clean_alias.clone(),
        path: path.trim().to_string(),
        mode: clean_mode,
        description: description.trim().to_string(),
    };
    let mut list = load_workspace_aliases(data_dir, repo_root);
    if let Some(existing) = list.iter_mut().find(|a| a.alias == clean_alias) {
        *existing = entry.clone();
    } else {
        list.push(entry.clone());
    }
    let _ = fs::create_dir_all(data_dir);
    fs::write(
        aliases_file(data_dir),
        serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(entry)
}

fn strip_verbatim_prefix(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(stripped) = s.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        p.to_path_buf()
    }
}

/// Fail-closed check rejecting traversal, symlinks, `eval/`, `.ga-data/`, Windows system dirs, and secrets.
pub fn validate_alias_path(raw: &str, data_dir: &Path) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("empty workspace path".into());
    }
    if trimmed.contains("..") {
        return Err("path traversal ('..') is forbidden".into());
    }
    let lc_raw = trimmed.to_ascii_lowercase();
    for bad in [
        "\\eval\\", "/eval/", "control.token", "backup.key", "approval_hmac.key",
        "vault_map", "corp_terms", "\\windows\\", "/windows/", "system32",
    ] {
        if lc_raw.contains(bad) {
            return Err(format!("protected path pattern blocked: '{bad}'"));
        }
    }
    if lc_raw.ends_with("\\eval") || lc_raw.ends_with("/eval") || lc_raw == "eval" {
        return Err("eval/ directory is strictly read-only and blocked".into());
    }

    let p = PathBuf::from(trimmed);
    if !p.is_dir() {
        return Err(format!("workspace directory does not exist: {}", p.display()));
    }
    let meta = fs::symlink_metadata(&p).map_err(|e| format!("stat failed: {e}"))?;
    if meta.file_type().is_symlink() {
        return Err("symlink workspace root is blocked".into());
    }
    let canon = fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
    let lc_canon = canon.to_string_lossy().to_ascii_lowercase();
    for bad in ["\\eval\\", "/eval/", "\\windows\\", "/windows/", "system32"] {
        if lc_canon.contains(bad) {
            return Err(format!("canonical path hits protected directory: '{bad}'"));
        }
    }
    if lc_canon.ends_with("\\eval") || lc_canon.ends_with("/eval") {
        return Err("canonical path targets eval/".into());
    }
    let data_canon = fs::canonicalize(data_dir).unwrap_or_else(|_| data_dir.to_path_buf());
    let missions_canon = data_canon.join("missions");
    if canon.starts_with(&data_canon) && !canon.starts_with(&missions_canon) {
        return Err("workspace cannot target daemon internal .ga-data directory".into());
    }
    Ok(canon)
}

pub struct PreparedWorkspace {
    pub workdir: PathBuf,
    pub mode: String, // "isolated" | "ro" | "worktree"
    pub alias: String,
    pub source_root: Option<PathBuf>,
}

/// Validate a persistent project feature branch name (fail-closed: `feat/*` or `mission/*` only).
pub fn validate_project_branch_name(branch: &str) -> Result<String, String> {
    let b = branch.trim();
    let ok_prefix = b.starts_with("feat/") || b.starts_with("mission/");
    if !ok_prefix || b.len() < 6 || b.len() > 80 {
        return Err("project branch must start with 'feat/' or 'mission/' (6..=80 chars)".into());
    }
    if b.contains("..") || b.contains("@{") || b.ends_with('/') || b.ends_with('.') || b.contains("//") {
        return Err("project branch contains invalid git ref syntax".into());
    }
    if !b.bytes().all(|c| c.is_ascii_alphanumeric() || b"._/-".contains(&c)) {
        return Err("project branch must contain only ASCII [A-Za-z0-9._/-]".into());
    }
    let lc = b.to_ascii_lowercase();
    for seg in lc.split('/') {
        if matches!(seg, "main" | "master" | "beta" | "head") {
            return Err(format!("protected branch segment '{seg}' is forbidden"));
        }
    }
    Ok(b.to_string())
}

fn branch_dir_slug(branch: &str) -> String {
    let mut out = String::new();
    for c in branch.chars() {
        if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
            out.push(c.to_ascii_lowercase());
        } else {
            out.push('-');
        }
    }
    out.trim_matches('-').to_string()
}

/// Ensure a persistent git worktree checked out on `branch` exists for continuous milestone development.
pub fn ensure_project_branch_worktree(
    data_dir: &Path,
    src_canon: &Path,
    alias: &str,
    branch: &str,
) -> Result<PathBuf, String> {
    let valid_branch = validate_project_branch_name(branch)?;
    let repo_root = strip_verbatim_prefix(src_canon);
    if !repo_root.join(".git").exists() {
        return Err(format!("workspace '@{alias}' is not a git repository"));
    }
    let head_check = crate::no_window(&mut Command::new("git"))
        .arg("-C").arg(&repo_root).args(["rev-parse", "--verify", "HEAD"])
        .output().map_err(|e| format!("git rev-parse HEAD failed: {e}"))?;
    if !head_check.status.success() {
        return Err(format!(
            "repository '@{alias}' has no initial commit yet (unborn HEAD); create an initial commit on main first"
        ));
    }

    let wt_parent = data_dir.join("projects").join(alias).join(branch_dir_slug(&valid_branch));
    let wt_dir = wt_parent.join("worktree");
    if wt_dir.join(".git").exists() {
        let cur = crate::no_window(&mut Command::new("git"))
            .arg("-C").arg(&wt_dir).args(["rev-parse", "--abbrev-ref", "HEAD"])
            .output().map_err(|e| format!("git rev-parse abbrev-ref failed: {e}"))?;
        let cur_name = String::from_utf8_lossy(&cur.stdout).trim().to_string();
        if cur_name != valid_branch {
            let co = crate::no_window(&mut Command::new("git"))
                .arg("-C").arg(&wt_dir).args(["checkout", &valid_branch])
                .output().map_err(|e| format!("git checkout {valid_branch} failed: {e}"))?;
            if !co.status.success() {
                return Err(format!("git checkout {valid_branch} error: {}", String::from_utf8_lossy(&co.stderr).trim()));
            }
        }
        return Ok(wt_dir);
    }

    fs::create_dir_all(&wt_parent).map_err(|e| format!("create project worktree parent: {e}"))?;
    let ref_name = format!("refs/heads/{valid_branch}");
    let ref_exists = crate::no_window(&mut Command::new("git"))
        .arg("-C").arg(&repo_root).args(["show-ref", "--verify", "--quiet", &ref_name])
        .status().map(|s| s.success()).unwrap_or(false);
    let mut gcmd = Command::new("git");
    crate::no_window(&mut gcmd);
    gcmd.arg("-C").arg(&repo_root).arg("worktree").arg("add");
    if ref_exists {
        gcmd.arg(&wt_dir).arg(&valid_branch);
    } else {
        gcmd.args(["-b", &valid_branch]).arg(&wt_dir).arg("HEAD");
    }
    let out = gcmd.output().map_err(|e| format!("git worktree add failed: {e}"))?;
    if !out.status.success() {
        return Err(format!("git worktree add error: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(wt_dir)
}

/// Prepare an isolated workspace for a mission according to optional alias (`ro`, `worktree`, or `branch`).
pub fn prepare_mission_workspace(
    data_dir: &Path,
    repo_root: &Path,
    mission_id: &str,
    alias_opt: Option<&str>,
) -> Result<PreparedWorkspace, String> {
    let base_dir = data_dir.join("missions").join(mission_id);
    let iso_dir = base_dir.join("workspace");
    let alias_clean = alias_opt.unwrap_or("").trim().trim_start_matches('@').to_ascii_lowercase();
    if alias_clean.is_empty() {
        fs::create_dir_all(&iso_dir).map_err(|e| format!("create workdir: {e}"))?;
        return Ok(PreparedWorkspace {
            workdir: iso_dir,
            mode: "isolated".into(),
            alias: String::new(),
            source_root: None,
        });
    }
    if alias_clean.contains("..") || alias_clean.contains('/') || alias_clean.contains('\\') {
        return Err(format!("invalid workspace alias '{alias_clean}'"));
    }

    let list = load_workspace_aliases(data_dir, repo_root);
    let entry = list
        .into_iter()
        .find(|a| a.alias == alias_clean)
        .ok_or_else(|| format!("unknown workspace alias '@{alias_clean}'"))?;
    let src_canon = strip_verbatim_prefix(&validate_alias_path(&entry.path, data_dir)?);

    if (entry.mode == "worktree" || entry.mode == "branch") && src_canon.join(".git").exists() {
        let head_ok = crate::no_window(&mut Command::new("git"))
            .arg("-C").arg(&src_canon).args(["rev-parse", "--verify", "HEAD"])
            .status().map(|s| s.success()).unwrap_or(false);
        if !head_ok {
            return Err(format!("repository '@{alias_clean}' has no initial commit yet (unborn HEAD)"));
        }
        let wt_dir = base_dir.join("worktree");
        fs::create_dir_all(&base_dir).map_err(|e| format!("create mission dir: {e}"))?;
        let mut gcmd = Command::new("git");
        crate::no_window(&mut gcmd);
        let out = gcmd
            .arg("-C")
            .arg(&src_canon)
            .args(["worktree", "add", "--detach"])
            .arg(&wt_dir)
            .arg("HEAD")
            .output()
            .map_err(|e| format!("git worktree add failed: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!("git worktree add error: {err}"));
        }
        return Ok(PreparedWorkspace {
            workdir: wt_dir,
            mode: "worktree".into(),
            alias: alias_clean,
            source_root: Some(src_canon),
        });
    }

    // Default safe path: read-only reference root + isolated output directory.
    fs::create_dir_all(&iso_dir).map_err(|e| format!("create ro output dir: {e}"))?;
    Ok(PreparedWorkspace {
        workdir: iso_dir,
        mode: "ro".into(),
        alias: alias_clean,
        source_root: Some(src_canon),
    })
}

/// Capture `git status --short` and `git diff --stat` inside a detached worktree after completion.
pub fn capture_worktree_diff_summary(workdir: &Path, mission_dir: &Path) -> String {
    if !workdir.join(".git").exists() {
        return String::new();
    }
    let mut st_cmd = Command::new("git");
    crate::no_window(&mut st_cmd);
    let st = st_cmd
        .arg("-C")
        .arg(workdir)
        .args(["status", "--short"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let mut stat_cmd = Command::new("git");
    crate::no_window(&mut stat_cmd);
    let stat = stat_cmd
        .arg("-C")
        .arg(workdir)
        .args(["diff", "--stat"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let mut full_cmd = Command::new("git");
    crate::no_window(&mut full_cmd);
    if let Ok(full) = full_cmd.arg("-C").arg(workdir).arg("diff").output() {
        if !full.stdout.is_empty() {
            let _ = fs::write(mission_dir.join("diff.patch"), &full.stdout);
        }
    }
    if st.is_empty() && stat.is_empty() {
        "clean".into()
    } else if stat.is_empty() {
        st.chars().take(600).collect()
    } else {
        format!("{st}\n---\n{stat}").chars().take(800).collect()
    }
}

/// Strictly read-only L2 memory brief (`<= 1,500` chars). Zero SQLite writes; skips trivial prompts.
pub fn build_readonly_memory_brief(data_dir: &Path, prompt: &str) -> String {
    let trimmed = prompt.trim();
    if trimmed.chars().count() < 12 {
        return String::new();
    }
    let mut parts: Vec<String> = Vec::new();
    let mem_path = data_dir.join("memory.sqlite");
    if mem_path.is_file() {
        if let Ok(store) = MemoryStore::open(&mem_path) {
            if let Ok(prefs) = store.list_active_prefs() {
                let p_items: Vec<String> = prefs
                    .into_iter()
                    .take(5)
                    .map(|p| format!("{}={}", p.key, p.value))
                    .collect();
                if !p_items.is_empty() {
                    parts.push(format!("Prefs: {}", p_items.join("; ")));
                }
            }
            if let Ok(lessons) = store.search_lessons(trimmed, 3) {
                let l_items: Vec<String> = lessons
                    .into_iter()
                    .map(|l| format!("- {}: {}", l.title, l.rule_text))
                    .collect();
                if !l_items.is_empty() {
                    parts.push(format!("Lessons:\n{}", l_items.join("\n")));
                }
            }
        }
    }
    let kb_path = data_dir.join("kb_index.sqlite");
    if kb_path.is_file() {
        if let Ok(idx) = LocalKbIndex::open(&kb_path) {
            if let Ok(hits) = idx.search(trimmed, 2) {
                let k_items: Vec<String> = hits
                    .into_iter()
                    .map(|h| format!("- [{}] {}", h.rel_path, h.title))
                    .collect();
                if !k_items.is_empty() {
                    parts.push(format!("KB:\n{}", k_items.join("\n")));
                }
            }
        }
    }
    if parts.is_empty() {
        return String::new();
    }
    let body = format!("[Read-Only Context Brief]\n{}\n[/Read-Only Context Brief]\n", parts.join("\n"));
    if body.chars().count() <= MAX_MEMORY_BRIEF_CHARS {
        body
    } else {
        let clipped: String = body.chars().take(MAX_MEMORY_BRIEF_CHARS - 28).collect();
        format!("{clipped}\n[/Read-Only Context Brief]\n")
    }
}

/// Fail-closed validation before any mission artifact may be sent via Telegram `sendDocument`.
pub fn validate_artifact_for_telegram(workdir: &Path, rel_path: &str) -> Result<Value, String> {
    let clean = rel_path.trim().replace('\\', "/");
    if clean.is_empty() || clean.starts_with('/') || clean.contains("..") || clean.contains(':') {
        return Err("artifact path must be a safe relative path without traversal".into());
    }
    let lc = clean.to_ascii_lowercase();
    const FORBIDDEN_PATTERNS: &[&str] = &[
        ".key", ".pem", ".pfx", ".env", "control.token", "backup.key",
        "vault", "secret", "credential", "password", "id_rsa",
    ];
    for pat in FORBIDDEN_PATTERNS {
        if lc.contains(pat) {
            return Err(format!("artifact blocked by secret filename guard: '{pat}'"));
        }
    }

    let full = workdir.join(&clean);
    let meta = fs::symlink_metadata(&full).map_err(|e| format!("artifact not accessible: {e}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("artifact must be a regular file (symlinks/directories blocked)".into());
    }
    let canon_root = fs::canonicalize(workdir).map_err(|e| format!("canonicalize root: {e}"))?;
    let canon_file = fs::canonicalize(&full).map_err(|e| format!("canonicalize file: {e}"))?;
    if !canon_file.starts_with(&canon_root) {
        return Err("artifact escapes mission workspace".into());
    }
    let size = meta.len();
    if size == 0 || size > MAX_TELEGRAM_ARTIFACT_BYTES {
        return Err(format!("artifact size {size} out of allowed bounds (1..={MAX_TELEGRAM_ARTIFACT_BYTES})"));
    }

    // Fail-closed archive-aware & encoded-content DLP scan (no silent bypass on binaries/archives).
    if size <= MAX_DLP_TEXT_SCAN_BYTES {
        let bytes = fs::read(&canon_file).map_err(|e| format!("artifact read failed: {e}"))?;
        crate::artifact_dlp::inspect_file_bytes_for_dlp(&canon_file, &bytes, &[])?;
    } else {
        return Err(format!(
            "artifact exceeds DLP scan cap ({size} > {MAX_DLP_TEXT_SCAN_BYTES}); refusing unscanned upload"
        ));
    }

    Ok(json!({
        "rel_path": clean,
        "abs_path": canon_file.display().to_string(),
        "size_bytes": size,
        "dlp_passed": true,
    }))
}

/// Resolve and fail-closed validate up to 8 read-only reference workspace aliases.
pub fn resolve_reference_workspaces(
    data_dir: &Path,
    repo_root: &Path,
    aliases: &[String],
) -> Result<Vec<(String, PathBuf)>, String> {
    if aliases.len() > 8 {
        return Err("at most 8 reference_workspaces are allowed".into());
    }
    let catalog = load_workspace_aliases(data_dir, repo_root);
    let mut seen = std::collections::HashSet::new();
    let mut resolved = Vec::new();
    for raw in aliases {
        let clean = raw.trim().trim_start_matches('@').to_ascii_lowercase();
        if clean.is_empty() || !seen.insert(clean.clone()) {
            continue;
        }
        if clean.contains("..") || clean.contains('/') || clean.contains('\\') {
            return Err(format!("invalid reference workspace alias '{clean}'"));
        }
        let entry = catalog
            .iter()
            .find(|a| a.alias == clean)
            .ok_or_else(|| format!("unknown reference workspace alias '@{clean}'"))?;
        let canon = strip_verbatim_prefix(&validate_alias_path(&entry.path, data_dir)?);
        resolved.push((clean, canon));
    }
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn alias_path_guard_blocks_traversal_eval_and_internal_data() {
        let dir = std::env::temp_dir().join(format!("ga-ws-guard-{}", uuid::Uuid::new_v4()));
        let data = dir.join(".ga-data");
        let eval = dir.join("eval");
        let ok_dir = dir.join("notes");
        fs::create_dir_all(&data).unwrap();
        fs::create_dir_all(&eval).unwrap();
        fs::create_dir_all(&ok_dir).unwrap();

        let existing_via_dotdot = ok_dir.join("..").join("notes");
        assert!(validate_alias_path(&existing_via_dotdot.display().to_string(), &data).is_err());
        assert!(validate_alias_path("../secret", &data).is_err());
        assert!(validate_alias_path(&eval.display().to_string(), &data).is_err());
        assert!(validate_alias_path(&data.display().to_string(), &data).is_err());
        assert!(validate_alias_path("C:\\Windows\\System32", &data).is_err());
        assert!(validate_alias_path(&ok_dir.display().to_string(), &data).is_ok());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn artifact_dlp_guard_blocks_secrets_traversal_and_allows_clean_report() {
        let dir = std::env::temp_dir().join(format!("ga-dlp-guard-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("report.md"), "# Summary\nAll checks passed.\n").unwrap();
        fs::write(dir.join("backup.key"), "secret").unwrap();
        fs::write(dir.join("leak.txt"), "token=ghp_1234567890abcdef1234567890").unwrap();

        assert!(validate_artifact_for_telegram(&dir, "report.md").is_ok());
        assert!(validate_artifact_for_telegram(&dir, "../report.md").is_err());
        assert!(validate_artifact_for_telegram(&dir, "backup.key").is_err());
        assert!(validate_artifact_for_telegram(&dir, "leak.txt").is_err());
        assert!(validate_artifact_for_telegram(&dir, "missing.txt").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn readonly_memory_brief_skips_short_prompts_and_caps_length() {
        let dir = std::env::temp_dir().join(format!("ga-mem-brief-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let store = MemoryStore::open(&dir.join("memory.sqlite")).unwrap();
        store.set_self_plane_pref("reply_style", "plain chinese", "test").unwrap();
        let long_rule = "always verify output sha256 ".repeat(80);
        store.add_lesson_card("ops", "verify artifacts", &long_rule, "test", 0.9).unwrap();
        assert_eq!(build_readonly_memory_brief(&dir, "hi"), "");
        let brief = build_readonly_memory_brief(&dir, "Please verify artifacts and write a summary report");
        assert!(brief.contains("[Read-Only Context Brief]"));
        assert!(brief.chars().count() <= MAX_MEMORY_BRIEF_CHARS);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn project_branch_name_and_unborn_head_fail_closed() {
        assert!(validate_project_branch_name("feat/csa-mvp").is_ok());
        assert!(validate_project_branch_name("mission/m1-fix").is_ok());
        assert!(validate_project_branch_name("main").is_err());
        assert!(validate_project_branch_name("feat/main").is_err());
        assert!(validate_project_branch_name("feat/../escape").is_err());
        assert!(validate_project_branch_name("beta").is_err());

        let dir = std::env::temp_dir().join(format!("ga-unborn-{}", uuid::Uuid::new_v4()));
        let repo = dir.join("repo");
        let data = dir.join(".ga-data");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&data).unwrap();
        let _ = Command::new("git").arg("init").arg("-b").arg("main").arg(&repo).output();
        let err = ensure_project_branch_worktree(&data, &repo, "empty", "feat/init").unwrap_err();
        assert!(err.contains("unborn HEAD"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_reference_workspaces_dedups_caps_and_rejects_unknown() {
        let dir = std::env::temp_dir().join(format!("ga-refws-{}", uuid::Uuid::new_v4()));
        let data = dir.join(".ga-data");
        let a = dir.join("ws_a");
        let b = dir.join("ws_b");
        fs::create_dir_all(&data).unwrap();
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        upsert_workspace_alias(&data, &dir, "alpha", &a.display().to_string(), "ro", "a").unwrap();
        upsert_workspace_alias(&data, &dir, "beta", &b.display().to_string(), "ro", "b").unwrap();

        let ok = resolve_reference_workspaces(&data, &dir, &["@Alpha".into(), "alpha".into(), "beta".into()]).unwrap();
        assert_eq!(ok.len(), 2);
        assert_eq!(ok[0].0, "alpha");
        assert_eq!(ok[1].0, "beta");

        assert!(resolve_reference_workspaces(&data, &dir, &["missing".into()]).is_err());
        let too_many: Vec<String> = (0..9).map(|i| format!("ws{i}")).collect();
        assert!(resolve_reference_workspaces(&data, &dir, &too_many).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
