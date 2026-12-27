const { execFileSync } = require("node:child_process");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..", "..");
const shouldStage = process.argv.includes("--stage");
const env = {
  ...process.env,
  AI_NOVEL_RELEASE_CHANNEL: "beta",
};

try {
  if (shouldStage) {
    execFileSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", ["run", "stage:desktop"], {
      cwd: repoRoot,
      stdio: "inherit",
      shell: process.platform === "win32",
      env,
    });
  }
  execFileSync(process.execPath, [
    path.join("desktop", "scripts", "run-electron-builder.cjs"),
    "--win",
    "nsis",
    "--x64",
    "--publish",
    "always",
  ], {
    cwd: repoRoot,
    stdio: "inherit",
    env,
  });
} catch (error) {
  console.error("[publish:desktop:beta] failed.", error);
  process.exit(1);
}
