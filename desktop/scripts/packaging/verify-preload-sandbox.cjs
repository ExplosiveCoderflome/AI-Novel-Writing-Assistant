const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const builderRequire = createRequire(
  require.resolve("electron-builder/package.json", { paths: [path.resolve(__dirname, "../..")] }),
);
const asar = builderRequire("@electron/asar");

// Electron sandboxed preload only permits electron and a tiny built-in subset.
const SANDBOX_ALLOWED_PRELOAD_MODULES = new Set(["electron", "events", "timers", "url"]);

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function assertSandboxedPreloadSource(source, label = "preload.js") {
  const cleaned = stripComments(String(source));
  const requireCallPattern = /\brequire\s*\(\s*([^)]+?)\s*\)/g;
  const loadedModules = [];
  let match;
  while ((match = requireCallPattern.exec(cleaned)) !== null) {
    const rawArg = match[1].trim();
    const literalMatch = /^(['"])([^'"]+)\1$/.exec(rawArg);
    if (!literalMatch) {
      throw new Error(`Sandboxed preload ${label} contains non-literal require(${rawArg}), which cannot be verified for Electron sandbox.`);
    }
    const moduleName = literalMatch[2];
    loadedModules.push(moduleName);
    if (!SANDBOX_ALLOWED_PRELOAD_MODULES.has(moduleName)) {
      throw new Error(
        `Sandboxed preload ${label} requires disallowed module "${moduleName}". Only ${Array.from(SANDBOX_ALLOWED_PRELOAD_MODULES).join(", ")} are permitted in sandboxed preloads.`,
      );
    }
  }
  return loadedModules;
}

function verifyPackagedPreloads(archivePath, preloadEntries = ["dist/preload.js"]) {
  if (!fs.existsSync(archivePath)) {
    throw new Error(`Packaged app archive not found: ${archivePath}`);
  }
  const normalizedEntries = new Set(
    asar.listPackage(archivePath).map((entry) => entry.replace(/^[\\/]/, "").replace(/\\/g, "/")),
  );
  const inspected = [];
  for (const relativeEntry of preloadEntries) {
    const normalized = relativeEntry.replace(/^[\\/]/, "").replace(/\\/g, "/");
    if (!normalizedEntries.has(normalized)) {
      throw new Error(`Packaged app archive is missing sandboxed preload ${normalized}.`);
    }
    const buffer = asar.extractFile(archivePath, normalized.split("/").join(path.sep));
    const modules = assertSandboxedPreloadSource(buffer.toString("utf8"), `${path.basename(archivePath)}!/${normalized}`);
    inspected.push({ entry: normalized, modules });
  }
  return inspected;
}

module.exports = {
  SANDBOX_ALLOWED_PRELOAD_MODULES,
  assertSandboxedPreloadSource,
  verifyPackagedPreloads,
};
