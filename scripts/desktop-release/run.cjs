const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { runReleaseChecks, writeTrustedReleaseChecks, readVersion } = require("./guard.cjs");
const { tryReuseCiPreflight } = require("./reuse-verified-checks.cjs");

const repoRoot = path.resolve(__dirname, "../..");

try {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
  const version = readVersion(repoRoot);
  const reused = tryReuseCiPreflight(repoRoot, process.env, head, version);
  if (!reused) {
    runReleaseChecks(repoRoot);
  }
  const artifactPath = writeTrustedReleaseChecks(repoRoot, process.env, head, version);
  console.log(`[desktop-release] trusted checks artifact (${reused ? "reused same-SHA preflight + desktop guards" : "full suite"}): ${artifactPath}`);
} catch (error) {
  console.error(`[desktop-release] ${error.message}`);
  process.exitCode = 1;
}
