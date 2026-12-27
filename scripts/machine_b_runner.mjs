// Zero-dependency, EDR-safe Node.js ESM worker template for Machine B (`Z:\ca-ts`).
// Zero inbound ports: polls `.runner/inbox/*.json` and writes atomic `.runner/outbox/*.result.json`.
// Deploy ONLY after explicit host approval on IBM-69VX8J4.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const runnerRoot = path.resolve(process.argv[2] || ".runner");
const inbox = path.join(runnerRoot, "inbox");
const outbox = path.join(runnerRoot, "outbox");
const doneDir = path.join(runnerRoot, "processed");
const POLL_MS = Number(process.env.GA_RUNNER_POLL_MS || 2000);

fs.mkdirSync(inbox, { recursive: true });
fs.mkdirSync(outbox, { recursive: true });
fs.mkdirSync(doneDir, { recursive: true });

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function writeAtomic(targetPath, obj) {
  const tmp = `${targetPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  fs.renameSync(tmp, targetPath);
}

function processJob(fileName) {
  const fullPath = path.join(inbox, fileName);
  const spec = JSON.parse(fs.readFileSync(fullPath, "utf8"));
  const res = spawnSync(spec.command, spec.args || [], {
    encoding: "utf8",
    timeout: Math.max(1000, (spec.timeout_secs || 60) * 1000),
    windowsHide: true,
  });
  const artifactHashes = {};
  for (const rel of spec.artifacts || []) {
    const abs = path.resolve(rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      artifactHashes[path.basename(abs)] = sha256File(abs);
    }
  }
  const result = {
    job_id: spec.job_id,
    exit_code: typeof res.status === "number" ? res.status : -1,
    stdout_tail: (res.stdout || "").slice(-2000),
    stderr_tail: (res.stderr || "").slice(-2000),
    artifact_sha256: artifactHashes,
  };
  writeAtomic(path.join(outbox, `${spec.job_id}.result.json`), result);
  fs.renameSync(fullPath, path.join(doneDir, fileName));
}

function tick() {
  const files = fs.readdirSync(inbox).filter((f) => f.endsWith(".json")).sort();
  for (const f of files) {
    try {
      processJob(f);
    } catch (err) {
      console.error(`runner job error (${f}):`, err.message);
    }
  }
}

console.log(`machine_b_runner watching ${inbox} (poll=${POLL_MS}ms, zero inbound ports)`);
setInterval(tick, POLL_MS);
