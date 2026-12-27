// Zero-dependency, EDR-safe Node.js ESM worker for Machine B (`Z:\ca-ts`).
// Zero inbound ports: polls `<runnerRoot>/inbox/*.json` and writes atomic `<runnerRoot>/outbox/*.result.json`.
// Enforces a strict fail-closed action allowlist; never accepts arbitrary shell commands.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const ALLOWLISTED_ACTIONS = new Set(["health", "test", "run_deck"]);
const ALLOWED_RUN_DECK_FLAGS = new Set([
  "--template",
  "--out-dir",
  "--sources-dir",
  "--tree-json",
  "--classify-json",
  "--page-kinds-json",
  "--mode",
  "--gap-style",
  "--max-reuse",
  "--limit",
]);
const SHELL_META_RE = /[;|&`$><]/;
const REDACT_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._\-+/=]{12,}/gi,
  /\bsk-[A-Za-z0-9_\-]{16,}\b/g,
  /(api[_-]?key["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
];

function parseCliArgs(argv) {
  let runnerRoot = ".runner";
  let repoRoot = process.cwd();
  let once = false;
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--repo" && argv[i + 1]) {
      repoRoot = argv[++i];
    } else if (a === "--once") {
      once = true;
    } else if (!a.startsWith("--")) {
      runnerRoot = a;
    }
  }
  return {
    runnerRoot: path.resolve(runnerRoot),
    repoRoot: path.resolve(repoRoot),
    once,
  };
}

function redactSecrets(text) {
  let out = String(text ?? "");
  for (const re of REDACT_PATTERNS) {
    out = out.replace(re, (_m, g1) => (typeof g1 === "string" && g1.toLowerCase().includes("api") ? `${g1}[REDACTED]` : "[REDACTED]"));
  }
  return out;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function writeAtomic(targetPath, obj) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  fs.renameSync(tmp, targetPath);
}

function hasPathTraversal(val) {
  const norm = String(val ?? "").replace(/\\/g, "/");
  return norm.split("/").includes("..");
}

function validateRunDeckArgs(rawArgs, forcedOutDir) {
  if (!Array.isArray(rawArgs)) return { ok: false, error: "args must be an array" };
  const out = [];
  for (let i = 0; i < rawArgs.length; i++) {
    const flag = String(rawArgs[i] ?? "");
    if (!ALLOWED_RUN_DECK_FLAGS.has(flag)) {
      return { ok: false, error: `disallowed flag: ${flag}` };
    }
    if (i + 1 >= rawArgs.length) {
      return { ok: false, error: `missing value for flag: ${flag}` };
    }
    const val = String(rawArgs[++i] ?? "");
    if (SHELL_META_RE.test(val)) {
      return { ok: false, error: `shell metacharacter rejected in ${flag}` };
    }
    if (hasPathTraversal(val)) {
      return { ok: false, error: `path traversal rejected in ${flag}` };
    }
    if (flag === "--out-dir") {
      // Force all outputs under <runnerRoot>/artifacts/<job_id>.
      continue;
    }
    if (flag === "--mode" && !["mock", "ica"].includes(val)) {
      return { ok: false, error: `invalid --mode: ${val}` };
    }
    if (flag === "--gap-style" && !["subtle", "clear", "legacy"].includes(val)) {
      return { ok: false, error: `invalid --gap-style: ${val}` };
    }
    out.push(flag, val);
  }
  out.push("--out-dir", forcedOutDir);
  return { ok: true, args: out };
}

function collectArtifactHashes(artifactDir, extraPaths) {
  const hashes = {};
  if (fs.existsSync(artifactDir)) {
    for (const entry of fs.readdirSync(artifactDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const abs = path.join(artifactDir, entry.name);
      hashes[entry.name] = sha256File(abs);
    }
  }
  for (const rel of extraPaths || []) {
    const abs = path.resolve(rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const dest = path.join(artifactDir, path.basename(abs));
      fs.mkdirSync(artifactDir, { recursive: true });
      if (path.resolve(abs) !== path.resolve(dest)) {
        fs.copyFileSync(abs, dest);
      }
      hashes[path.basename(abs)] = sha256File(dest);
    }
  }
  return hashes;
}

function currentGitBranch(repoRoot) {
  const r = spawnSync("git", ["-c", "safe.directory=*", "-C", repoRoot, "rev-parse", "--abbrev-ref", "HEAD"], {
    encoding: "utf8",
    timeout: 5000,
    windowsHide: true,
  });
  return r.status === 0 ? (r.stdout || "").trim() : "unknown";
}

function main() {
  const { runnerRoot, repoRoot, once } = parseCliArgs(process.argv);
  const inbox = path.join(runnerRoot, "inbox");
  const outbox = path.join(runnerRoot, "outbox");
  const doneDir = path.join(runnerRoot, "processed");
  const artifactsRoot = path.join(runnerRoot, "artifacts");
  const heartbeatPath = path.join(runnerRoot, "heartbeat.json");
  const POLL_MS = Number(process.env.GA_RUNNER_POLL_MS || 2000);
  const startedAt = new Date().toISOString();

  for (const d of [inbox, outbox, doneDir, artifactsRoot]) {
    fs.mkdirSync(d, { recursive: true });
  }

  function writeHeartbeat() {
    writeAtomic(heartbeatPath, {
      host: os.hostname(),
      pid: process.pid,
      repo_root: repoRoot,
      started_at_utc: startedAt,
      last_tick_utc: new Date().toISOString(),
      allowlisted_actions: [...ALLOWLISTED_ACTIONS],
    });
  }

  function rejectJob(spec, jobId, reason) {
    return {
      job_id: jobId,
      exit_code: -2,
      rejected_by_allowlist: true,
      stdout_tail: "",
      stderr_tail: redactSecrets(reason).slice(-2000),
      artifact_sha256: {},
      action: spec?.action ?? null,
    };
  }

  function processJob(fileName) {
    const fullPath = path.join(inbox, fileName);
    const spec = JSON.parse(fs.readFileSync(fullPath, "utf8"));
    const jobId = String(spec.job_id || path.basename(fileName, ".json")).replace(/[^A-Za-z0-9_.\-]/g, "_");
    const action = typeof spec.action === "string" ? spec.action : "";
    const timeoutMs = Math.max(1000, Math.min(3600, Number(spec.timeout_secs || 120)) * 1000);
    const artifactDir = path.join(artifactsRoot, jobId);

    // Fail-closed: reject unknown actions or raw command execution requests.
    if (!ALLOWLISTED_ACTIONS.has(action) || spec.command !== undefined) {
      const result = rejectJob(spec, jobId, `allowlist denied action='${action}' command_present=${spec.command !== undefined}`);
      writeAtomic(path.join(outbox, `${jobId}.result.json`), result);
      fs.renameSync(fullPath, path.join(doneDir, fileName));
      return;
    }

    let result;
    if (action === "health") {
      const payload = {
        node_version: process.version,
        hostname: os.hostname(),
        repo_root: repoRoot,
        git_branch: currentGitBranch(repoRoot),
        models_json_exists: fs.existsSync(path.join(repoRoot, "config", "agent", "models.json")),
        cred_script_exists: fs.existsSync(path.join(repoRoot, "src", "secrets", "cred.ps1")),
        allowlisted_actions: [...ALLOWLISTED_ACTIONS],
      };
      result = {
        job_id: jobId,
        exit_code: 0,
        rejected_by_allowlist: false,
        stdout_tail: JSON.stringify(payload),
        stderr_tail: "",
        artifact_sha256: {},
      };
    } else if (action === "test") {
      const res = spawnSync(process.execPath, ["scripts/run_tests.mjs"], {
        cwd: repoRoot,
        encoding: "utf8",
        timeout: timeoutMs,
        windowsHide: true,
      });
      result = {
        job_id: jobId,
        exit_code: typeof res.status === "number" ? res.status : -1,
        rejected_by_allowlist: false,
        stdout_tail: redactSecrets(res.stdout || "").slice(-2000),
        stderr_tail: redactSecrets(res.stderr || "").slice(-2000),
        artifact_sha256: collectArtifactHashes(artifactDir, spec.artifacts),
      };
    } else if (action === "run_deck") {
      fs.mkdirSync(artifactDir, { recursive: true });
      const check = validateRunDeckArgs(spec.args || [], artifactDir);
      if (!check.ok) {
        result = rejectJob(spec, jobId, check.error);
      } else {
        const res = spawnSync(process.execPath, ["--import", "tsx", "src/cli/run_deck.ts", ...check.args], {
          cwd: repoRoot,
          encoding: "utf8",
          timeout: timeoutMs,
          windowsHide: true,
        });
        result = {
          job_id: jobId,
          exit_code: typeof res.status === "number" ? res.status : -1,
          rejected_by_allowlist: false,
          stdout_tail: redactSecrets(res.stdout || "").slice(-2000),
          stderr_tail: redactSecrets(res.stderr || "").slice(-2000),
          artifact_sha256: collectArtifactHashes(artifactDir, spec.artifacts),
        };
      }
    }

    writeAtomic(path.join(outbox, `${jobId}.result.json`), result);
    fs.renameSync(fullPath, path.join(doneDir, fileName));
  }

  function tick() {
    writeHeartbeat();
    const files = fs.readdirSync(inbox).filter((f) => f.endsWith(".json")).sort();
    for (const f of files) {
      try {
        processJob(f);
      } catch (err) {
        console.error(`runner job error (${f}):`, redactSecrets(err?.message || String(err)));
      }
    }
  }

  tick();
  if (once) return;
  console.log(`machine_b_runner watching ${inbox} (repo=${repoRoot}, poll=${POLL_MS}ms, zero inbound ports)`);
  setInterval(tick, POLL_MS);
}

main();
