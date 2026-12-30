#!/usr/bin/env node
/**
 * Fail-closed same-SHA preflight check reuse for GitHub Actions release-checks.
 * Only reuses a passing maintainer-triggered workflow_dispatch Desktop Release
 * preflight artifact for the exact same repository, HEAD SHA, and desktop version
 * within the freshness window, and STILL runs desktop build + release guards locally.
 * On any miss or mismatch, falls back seamlessly to running full release checks.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { runReleaseChecks, writeTrustedReleaseChecks, readVersion } = require("./guard.cjs");

const repoRoot = path.resolve(__dirname, "../..");
const MAX_PREFLIGHT_REUSE_AGE_MS = 6 * 60 * 60 * 1000;
const EXPECTED_PREFLIGHT_SCHEMA = 2;

function evaluatePreflightCandidate({
  run,
  marker,
  expectedHead,
  expectedVersion,
  expectedRepo,
  nowMs = Date.now(),
  maxAgeMs = MAX_PREFLIGHT_REUSE_AGE_MS,
}) {
  if (!run || typeof run !== "object") {
    return { eligible: false, reason: "missing workflow run metadata" };
  }
  if (run.head_branch !== "beta" || run.path !== ".github/workflows/desktop-release.yml"
    || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1 || !Number.isSafeInteger(run.id) || run.id < 1) {
    return { eligible: false, reason: "unexpected preflight workflow, branch or attempt" };
  }
  if (run.event !== "workflow_dispatch") {
    return { eligible: false, reason: `unexpected event ${String(run.event)}` };
  }
  if (run.status !== "completed" || run.conclusion !== "success") {
    return { eligible: false, reason: `run status=${String(run.status)} conclusion=${String(run.conclusion)}` };
  }
  if (run.head_sha !== expectedHead) {
    return { eligible: false, reason: "head_sha mismatch" };
  }
  if (!expectedRepo || [run.repository, run.head_repository].some(repo =>
    repo?.full_name?.toLowerCase() !== expectedRepo.toLowerCase())) {
    return { eligible: false, reason: "repository mismatch" };
  }
  const completedAtMs = Date.parse(run.updated_at || "");
  const startedAtMs = Date.parse(run.run_started_at || "");
  if (!Number.isFinite(completedAtMs) || nowMs - completedAtMs > maxAgeMs || completedAtMs > nowMs || !Number.isFinite(startedAtMs)) {
    return { eligible: false, reason: "preflight run is outside the freshness window" };
  }
  if (!marker || typeof marker !== "object") {
    return { eligible: false, reason: "missing preflight marker JSON" };
  }
  if (
    marker.schema !== EXPECTED_PREFLIGHT_SCHEMA
    || marker.status !== "passed"
    || marker.repository !== expectedRepo || marker.branch !== "beta"
    || marker.runId !== String(run.id) || marker.runAttempt !== String(run.run_attempt)
    || marker.head !== expectedHead
    || marker.desktopVersion !== expectedVersion
  ) {
    return { eligible: false, reason: "preflight marker identity/version mismatch" };
  }
  const passedAtMs = Date.parse(marker.passedAt || "");
  if (!Number.isFinite(passedAtMs) || nowMs - passedAtMs > maxAgeMs || passedAtMs > completedAtMs || passedAtMs < startedAtMs) {
    return { eligible: false, reason: "preflight marker timestamp expired" };
  }
  return { eligible: true, reason: `matched workflow_dispatch run ${run.id}` };
}

function runFastDesktopGuards(root) {
  const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  for (const args of [
    ["--filter", "@ai-novel/shared", "build"],
    ["--filter", "@ai-novel/desktop", "build"],
    ["test:release-guards"],
  ]) {
    execFileSync(pnpm, args, {
      cwd: root,
      shell: process.platform === "win32",
      stdio: "inherit",
      env: process.env,
    });
  }
}

function lookupPreflight(root, env, head, version, requiredRunId) {
  if (env.AI_NOVEL_FORCE_RELEASE_CHECKS === "true") {
    console.log("[desktop-release] AI_NOVEL_FORCE_RELEASE_CHECKS=true; running full release checks.");
    return false;
  }
  if (env.GITHUB_ACTIONS !== "true" || !env.GITHUB_REPOSITORY || !env.GH_TOKEN) {
    return false;
  }

  try {
    const rawRuns = execFileSync(
      "gh",
      [
        "api",
        `repos/${env.GITHUB_REPOSITORY}/actions/workflows/desktop-release.yml/runs?head_sha=${head}&event=workflow_dispatch&status=completed&per_page=10`,
      ],
      { cwd: root, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] },
    );
    const parsedRuns = JSON.parse(rawRuns);
    const runs = Array.isArray(parsedRuns.workflow_runs) ? parsedRuns.workflow_runs : [];
    const candidateRuns = runs.filter(
      (run) => String(run.id) !== String(env.GITHUB_RUN_ID) && run.conclusion === "success" && run.head_sha === head,
    );

    for (const run of candidateRuns) {
      if (run.head_branch !== "beta" || run.path !== ".github/workflows/desktop-release.yml"
        || (requiredRunId && String(run.id) !== requiredRunId) || !Number.isSafeInteger(run.id)
        || !Number.isSafeInteger(run.run_attempt)) continue;
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-preflight-reuse-"));
      try {
        const artifactName = `desktop-preflight-${head}-${run.run_attempt}`;
        const rawArtifacts = execFileSync(
          "gh",
          ["api", `repos/${env.GITHUB_REPOSITORY}/actions/runs/${run.id}/artifacts`],
          { cwd: root, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] },
        );
        const allArtifacts = JSON.parse(rawArtifacts).artifacts || [];
        const artifacts = allArtifacts.filter(
          (item) => item.expired === false && item.name === artifactName,
        );
        if (artifacts.length !== 1) {
          continue;
        }
        execFileSync(
          "gh",
          ["run", "download", String(run.id), "--name", artifacts[0].name, "--dir", tempDir],
          { cwd: root, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] },
        );
        const markerPath = path.join(tempDir, `${encodeURIComponent(head)}.json`);
        if (!fs.existsSync(markerPath)) {
          continue;
        }
        const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
        const verdict = evaluatePreflightCandidate({
          run,
          marker,
          expectedHead: head,
          expectedVersion: version,
          expectedRepo: env.GITHUB_REPOSITORY,
        });
        if (!verdict.eligible) {
          console.log(`[desktop-release] skipping preflight run ${run.id}: ${verdict.reason}`);
          continue;
        }
        console.log(`[desktop-release] verified same-SHA preflight (${verdict.reason}).`);
        return { run, marker, artifacts: allArtifacts };
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    }
  } catch (error) {
    console.log(`[desktop-release] same-SHA preflight lookup unavailable (${error instanceof Error ? error.message : String(error)}); running full checks.`);
  }
  return false;
}

function tryReuseCiPreflight(root, env, head, version) {
  if (!lookupPreflight(root, env, head, version)) return false;
  // Lookup failures may fall back. A failing guard is always a release failure.
  runFastDesktopGuards(root);
  return true;
}

function main() {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
  const version = readVersion(repoRoot);
  const reused = tryReuseCiPreflight(repoRoot, process.env, head, version);
  if (!reused) {
    runReleaseChecks(repoRoot);
  }
  const artifactPath = writeTrustedReleaseChecks(repoRoot, process.env, head, version);
  console.log(`[desktop-release] trusted checks artifact (${reused ? "reused same-SHA preflight + desktop guards" : "full suite"}): ${artifactPath}`);
}

module.exports = {
  MAX_PREFLIGHT_REUSE_AGE_MS,
  EXPECTED_PREFLIGHT_SCHEMA,
  evaluatePreflightCandidate,
  lookupPreflight,
  tryReuseCiPreflight,
};

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[desktop-release] ${error.message}`);
    process.exitCode = 1;
  }
}
