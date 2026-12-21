const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { runWindowsProcessAndWait } = require("./installerProcess.cjs");
const { waitForHealthyLaunch, seedManuscriptSentinel, verifyManuscriptSentinel } = require("./verify-desktop-launch.cjs");

const repoRoot = path.resolve(__dirname, "..", "..");
const distDir = path.join(repoRoot, "desktop", "build", "dist");
const smokeRoot = path.join(process.env.RUNNER_TEMP || require("node:os").tmpdir(), "anw-installer-smoke");
const installDir = path.join(smokeRoot, "install");
const dataDir = path.join(smokeRoot, "data");
const markerFile = path.join(dataDir, "retained-marker.txt");
const expectedExeName = "Biz Novel Studio.exe";
const desktopShortcutDir = path.join(process.env.PUBLIC || "", "Desktop");
const startMenuProgramsDir = path.join(
  process.env.ProgramData || "",
  "Microsoft",
  "Windows",
  "Start Menu",
  "Programs",
);

function findNewestMatchingFile(directory, predicate) {
  const entries = fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && predicate(entry.name))
    .map((entry) => ({
      path: path.join(directory, entry.name),
      mtimeMs: fs.statSync(path.join(directory, entry.name)).mtimeMs,
    }))
    .sort((left, right) => right.mtimeMs - left.mtimeMs);

  if (entries.length === 0) {
    throw new Error(`No matching file was found in ${directory}.`);
  }

  return entries[0].path;
}

async function waitForPath(targetPath, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(targetPath)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Timed out waiting for path ${targetPath}.`);
}

function findShortcut(directory, nameFragment) {
  if (!directory || !fs.existsSync(directory)) {
    return null;
  }

  const queue = [directory];
  while (queue.length > 0) {
    const currentDir = queue.shift();
    if (!currentDir) {
      continue;
    }

    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        queue.push(entryPath);
        continue;
      }

      if (entry.name.toLowerCase().includes(nameFragment.toLowerCase()) && entry.name.toLowerCase().endsWith(".lnk")) {
        return entryPath;
      }
    }
  }

  return null;
}

async function installSilently(installerPath) {
  // NSIS must see the previous installation and perform the upgrade itself.
  await runWindowsProcessAndWait(installerPath, ["/S", "/allusers", `/D=${installDir}`], {
    cwd: smokeRoot,
    env: { ...process.env, AI_NOVEL_APP_DATA_DIR: dataDir, AI_NOVEL_DESKTOP_DISABLE_UPDATER: "true" },
  });
  await waitForPath(path.join(installDir, expectedExeName), 60_000);
}

async function uninstallSilently() {
  const uninstallExecutable = findNewestMatchingFile(installDir, (name) => /^Uninstall .*\.exe$/i.test(name));
  await runWindowsProcessAndWait(uninstallExecutable, ["/S"], {
    cwd: installDir,
  });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (!fs.existsSync(path.join(installDir, expectedExeName))) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 750));
  }

  throw new Error(`Timed out waiting for uninstall to remove ${expectedExeName}.`);
}

function digest(file) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

async function main() {
  if (process.platform !== "win32" || process.env.GITHUB_ACTIONS !== "true" || process.env.RUNNER_ENVIRONMENT !== "github-hosted") {
    throw new Error("Only run NSIS upgrade checks on a disposable GitHub-hosted Windows runner.");
  }
  fs.mkdirSync(smokeRoot);
  fs.mkdirSync(dataDir);
  fs.mkdirSync(installDir, { recursive: true });
  const version = require("../package.json").version;
  const installerPath = path.join(distDir, `Biz-Novel-Studio-${version}-setup-x64.exe`);
  const baselineName = "Biz-Novel-Studio-0.9.4-setup-x64.exe";
  const baseline = path.join(smokeRoot, baselineName);
  const response = await fetch(`https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/download/v0.9.4/${baselineName}`,
    { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`Baseline installer download failed: HTTP ${response.status}`);
  await fs.promises.writeFile(baseline, response.body);
  if (digest(baseline) !== "24480cee61d4ba70a11aafbfb9c9108a759672381ec8baabaed4d7c5673a934d") {
    throw new Error("Unexpected baseline installer checksum");
  }
  const executablePath = path.join(installDir, expectedExeName);
  const launch = async (legacy = false) => {
    fs.rmSync(path.join(dataDir, "logs", "desktop-main.log"), { force: true });
    await waitForHealthyLaunch({ executablePath, dataDir, timeoutMs: 90_000, legacy });
  };
  console.log(`[verify:desktop:installer] upgrading 0.9.4 to ${version}`);
  await installSilently(baseline);
  await launch(true);
  const sentinel = seedManuscriptSentinel(dataDir);
  fs.writeFileSync(markerFile, "retain-desktop-user-data", "utf8");
  await installSilently(installerPath);
  if (digest(path.join(installDir, "resources", "app.asar")) !== digest(path.join(distDir, "win-unpacked", "resources", "app.asar"))) {
    throw new Error("Installed application does not match the candidate build");
  }
  await launch();
  verifyManuscriptSentinel(dataDir, sentinel);
  console.log("[verify:desktop:installer] upgrade, manuscript retention and continued editing passed.");
  const repair = path.join(installDir, "resources", "repair.html");
  const repairLink = path.join(startMenuProgramsDir, "Biz Novel Studio Repair.lnk");
  if (!fs.readFileSync(repair, "utf8").includes(`<span id="version">${version}</span>`) || !fs.existsSync(repairLink)) {
    throw new Error("Standalone repair page or Start menu entry is missing");
  }
  const desktopShortcut = findShortcut(desktopShortcutDir, "Biz Novel Studio");
  const startMenuShortcut = findShortcut(startMenuProgramsDir, "Biz Novel Studio");

  if (!desktopShortcut) {
    throw new Error("Desktop shortcut was not created by the NSIS installer.");
  }
  if (!startMenuShortcut) {
    throw new Error("Start menu shortcut was not created by the NSIS installer.");
  }

  await uninstallSilently();

  if (fs.existsSync(repairLink)) throw new Error("Repair shortcut remained after uninstall");
  if (!fs.existsSync(markerFile)) {
    throw new Error("Uninstall unexpectedly removed the retained user data directory.");
  }

  await installSilently(installerPath);
  if (!fs.existsSync(markerFile)) {
    throw new Error("Reinstall did not preserve the existing user data directory.");
  }

  await launch();
  verifyManuscriptSentinel(dataDir, sentinel);
  console.log(`[verify:desktop:installer] desktop shortcut: ${desktopShortcut}`);
  console.log(`[verify:desktop:installer] start menu shortcut: ${startMenuShortcut}`);
  console.log(`[verify:desktop:installer] retained data directory: ${dataDir}`);
  console.log("[verify:desktop:installer] silent install/uninstall/reinstall verification passed.");
}

main().catch((error) => {
  console.error("[verify:desktop:installer] failed.", error);
  process.exit(1);
});
