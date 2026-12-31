//! Archive-aware and encoded-content DLP validator for outbound Telegram artifacts
//! and mission worktree exports (DIFFSCOPE-inspired content & symlink guard).

use ga_core::privacy::encoded_dlp::{extract_printable_ascii_runs, scan_text_and_encoded_secrets};
use ga_core::privacy::{egress_dlp_check, VaultMap};
use ga_core::scope_guard::is_symlink_or_reparse;
use std::fs;
use std::path::Path;
use std::process::Command;

pub const MAX_ARCHIVE_SCAN_BYTES: usize = 16 * 1024 * 1024;
const MAX_ARCHIVE_MEMBERS: usize = 100;

/// Pure-stdlib archive text extractor executed read-only via Python (`-X utf8`).
/// Fails closed (non-zero exit) on encrypted, corrupt, or oversized archives.
const ARCHIVE_EXTRACT_PY: &str = r#"
import bz2, gzip, io, lzma, pathlib, sys, tarfile, zipfile
path = pathlib.Path(sys.argv[1])
max_bytes = int(sys.argv[2])
max_members = int(sys.argv[3])
raw = path.read_bytes()
chunks = []
total = 0

def add(data: bytes):
    global total
    total += len(data)
    if total > max_bytes:
        raise ValueError("archive exceeds uncompressed scan cap")
    chunks.append(data)

low = path.name.lower()
if raw.startswith(b"PK\x03\x04") or low.endswith(".zip"):
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        infos = zf.infolist()
        if len(infos) > max_members:
            raise ValueError("zip member count exceeds cap")
        for info in infos:
            if info.flag_bits & 0x1:
                raise ValueError("encrypted zip entry rejected (fail-closed)")
            if info.is_dir():
                continue
            add(zf.read(info))
elif raw.startswith(b"\x1f\x8b") or low.endswith((".gz", ".tgz")):
    data = gzip.decompress(raw)
    add(data)
    if low.endswith((".tar.gz", ".tgz")):
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:*") as tf:
            members = tf.getmembers()
            if len(members) > max_members:
                raise ValueError("tar member count exceeds cap")
            for m in members:
                if m.issym() or m.islnk():
                    raise ValueError("symlink/hardlink inside archive rejected")
                if m.isfile():
                    f = tf.extractfile(m)
                    if f is not None:
                        add(f.read())
elif raw.startswith(b"BZh") or low.endswith(".bz2"):
    add(bz2.decompress(raw))
elif raw.startswith(b"\xfd7zXZ\x00") or low.endswith(".xz"):
    add(lzma.decompress(raw))
elif (len(raw) > 262 and raw[257:262] == b"ustar") or low.endswith(".tar"):
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:*") as tf:
        members = tf.getmembers()
        if len(members) > max_members:
            raise ValueError("tar member count exceeds cap")
        for m in members:
            if m.issym() or m.islnk():
                raise ValueError("symlink/hardlink inside archive rejected")
            if m.isfile():
                f = tf.extractfile(m)
                if f is not None:
                    add(f.read())
else:
    raise ValueError("unsupported archive format")

out_bytes = b"\n".join(chunks)
sys.stdout.buffer.write(out_bytes)
"#;

pub fn is_archive_file(path: &Path, header: &[u8]) -> bool {
    let low = path
        .file_name()
        .map(|s| s.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if [".zip", ".gz", ".tgz", ".tar", ".bz2", ".xz", ".zst", ".7z", ".rar"]
        .iter()
        .any(|ext| low.ends_with(ext))
    {
        return true;
    }
    header.starts_with(b"PK\x03\x04")
        || header.starts_with(&[0x1f, 0x8b])
        || header.starts_with(b"BZh")
        || header.starts_with(&[0xfd, b'7', b'z', b'X', b'Z', 0x00])
        || header.starts_with(&[0x28, 0xb5, 0x2f, 0xfd])
        || (header.len() > 262 && &header[257..262] == b"ustar")
}

fn scan_bytes_payload(bytes: &[u8], extra_secrets: &[&str]) -> Result<(), String> {
    if let Ok(text) = std::str::from_utf8(bytes) {
        let empty_vault = VaultMap::default();
        if let Err(violations) = egress_dlp_check(text, &empty_vault, &[]) {
            let msg = violations
                .iter()
                .map(|v| format!("{v:?}"))
                .collect::<Vec<_>>()
                .join(", ");
            return Err(format!("artifact blocked by egress DLP: {msg}"));
        }
        if let Some(hit) = scan_text_and_encoded_secrets(text, extra_secrets) {
            return Err(format!("artifact blocked by content DLP: {hit}"));
        }
    } else {
        let ascii = extract_printable_ascii_runs(bytes, 8);
        if let Some(hit) = scan_text_and_encoded_secrets(&ascii, extra_secrets) {
            return Err(format!("artifact blocked by binary DLP: {hit}"));
        }
    }
    Ok(())
}

/// Inspect file bytes for raw, JSON-escaped, Base64, binary ASCII, or archive-embedded secrets.
pub fn inspect_file_bytes_for_dlp(
    path: &Path,
    bytes: &[u8],
    extra_secrets: &[String],
) -> Result<(), String> {
    let extras: Vec<&str> = extra_secrets.iter().map(|s| s.as_str()).collect();
    if is_archive_file(path, bytes) {
        if bytes.starts_with(&[0x28, 0xb5, 0x2f, 0xfd])
            || path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("zst"))
                .unwrap_or(false)
        {
            let decoded = zstd::stream::decode_all(bytes)
                .map_err(|e| format!("zst archive rejected (fail-closed): {e}"))?;
            if decoded.len() > MAX_ARCHIVE_SCAN_BYTES {
                return Err("zst archive exceeds uncompressed scan cap (fail-closed)".into());
            }
            return scan_bytes_payload(&decoded, &extras);
        }
        let mut cmd = Command::new("python");
        crate::no_window(&mut cmd);
        let out = cmd
            .arg("-X")
            .arg("utf8")
            .arg("-c")
            .arg(ARCHIVE_EXTRACT_PY)
            .arg(path)
            .arg(MAX_ARCHIVE_SCAN_BYTES.to_string())
            .arg(MAX_ARCHIVE_MEMBERS.to_string())
            .output()
            .map_err(|e| format!("archive DLP scanner unavailable (fail-closed): {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!("archive rejected by DLP fail-closed gate: {err}"));
        }
        return scan_bytes_payload(&out.stdout, &extras);
    }
    scan_bytes_payload(bytes, &extras)
}

/// Fail-closed check before committing/exporting a mission worktree branch:
/// blocks symlinks, reparse points, git mode 120000 entries, workspace escapes,
/// and raw/encoded/archived secrets inside changed files.
pub fn validate_worktree_export_safety(wd_canon: &Path, rel_paths: &[String]) -> Result<(), String> {
    if let Ok(out) = crate::no_window(&mut Command::new("git"))
        .arg("-C")
        .arg(wd_canon)
        .args(["ls-files", "-s"])
        .output()
    {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                if line.starts_with("120000 ") {
                    let fname = line.split('\t').nth(1).unwrap_or(line);
                    return Err(format!("export blocked: tracked symlink '{fname}'"));
                }
            }
        }
    }

    for rel in rel_paths {
        let clean = rel.trim().trim_matches('"').replace('\\', "/");
        if clean.is_empty() {
            continue;
        }
        let full = wd_canon.join(&clean);
        let Ok(meta) = fs::symlink_metadata(&full) else {
            // Deleted file in porcelain status; no file content to leak.
            continue;
        };
        if is_symlink_or_reparse(&meta) {
            return Err(format!("export blocked: symlink/reparse point '{clean}'"));
        }
        if !meta.is_file() {
            continue;
        }
        let canon = fs::canonicalize(&full).map_err(|e| format!("export canonicalize failed: {e}"))?;
        if !canon.starts_with(wd_canon) {
            return Err(format!("export blocked: '{clean}' escapes worktree"));
        }
        if meta.len() <= 2 * 1024 * 1024 {
            let bytes = fs::read(&canon).map_err(|e| format!("export read failed for '{clean}': {e}"))?;
            inspect_file_bytes_for_dlp(&canon, &bytes, &[])?;
        } else if is_archive_file(&canon, &[]) {
            return Err(format!("export blocked: oversized archive '{clean}' exceeds DLP scan cap"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_base64_json_escaped_and_zipped_secrets_while_allowing_clean_report() {
        let dir = std::env::temp_dir().join(format!("ga-art-dlp-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();

        let clean = dir.join("clean.md");
        fs::write(&clean, b"# Summary\nAll checks passed.\n").unwrap();
        assert!(inspect_file_bytes_for_dlp(&clean, &fs::read(&clean).unwrap(), &[]).is_ok());

        let b64_file = dir.join("b64.txt");
        fs::write(&b64_file, b"note=c2stcHJvai0xMjM0NTY3ODkwYWJjZGVmZ2hpamtsbW5vcA==").unwrap();
        assert!(inspect_file_bytes_for_dlp(&b64_file, &fs::read(&b64_file).unwrap(), &[]).is_err());

        let esc_file = dir.join("esc.json");
        fs::write(&esc_file, br#"{"k":"sk\u002dproj\u002d1234567890abcdefghijklmnop"}"#).unwrap();
        assert!(inspect_file_bytes_for_dlp(&esc_file, &fs::read(&esc_file).unwrap(), &[]).is_err());

        let zip_path = dir.join("report.zip");
        let py = "import sys, zipfile; z=zipfile.ZipFile(sys.argv[1],'w'); z.writestr('a.txt','key=sk-proj-1234567890abcdefghijklmnop'); z.close()";
        let ok = Command::new("python").args(["-c", py]).arg(&zip_path).status().unwrap().success();
        assert!(ok, "python zipfile helper failed");
        let zip_bytes = fs::read(&zip_path).unwrap();
        assert!(inspect_file_bytes_for_dlp(&zip_path, &zip_bytes, &[]).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
