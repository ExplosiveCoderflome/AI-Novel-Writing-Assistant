const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parseArgs } = require("node:util");

function resolveMacAppPath(distDir, arch, productFilename = "Biz Novel Studio") {
  const normalizedArch = String(arch || "arm64").trim().toLowerCase();
  const folderName = normalizedArch === "x64"
    ? "mac"
    : normalizedArch === "arm64"
      ? "mac-arm64"
      : normalizedArch === "universal"
        ? "mac-universal"
        : `mac-${normalizedArch}`;
  return path.join(distDir, folderName, `${productFilename}.app`);
}

function assertMacSignatureDetails(codesignOutput) {
  const output = String(codesignOutput || "");
  if (!output.trim()) {
    throw new Error("codesign -dvv returned empty output.");
  }
  if (/(?:^|[(\s,])linker-signed(?:$|[)\s,])/i.test(output)) {
    throw new Error(`macOS bundle still has a linker-only signature instead of a full bundle signature:\n${output}`);
  }
  if (/Sealed Resources\s*=\s*none/i.test(output)) {
    throw new Error(`macOS bundle signature has no sealed resources:\n${output}`);
  }
  if (!/(?:^|\r?\n)\s*(?:Signature=adhoc|Authority=)/m.test(output)) {
    throw new Error(`macOS bundle signature is missing expected Signature=adhoc or Authority header:\n${output}`);
  }
}

function assertCodeResourcesSeal(appPath) {
  const codeResourcesPath = path.join(appPath, "Contents", "_CodeSignature", "CodeResources");
  const stat = fs.statSync(codeResourcesPath, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size === 0) {
    throw new Error(`Packaged macOS bundle is missing a non-empty CodeResources seal: ${codeResourcesPath}`);
  }
  return codeResourcesPath;
}

function runCodesign(args) {
  const result = spawnSync("codesign", args, { encoding: "utf8" });
  if (result.error) {
    throw result.error;
  }
  const combinedOutput = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
  if (result.status !== 0) {
    throw new Error(`codesign ${args.join(" ")} failed with exit code ${result.status}:\n${combinedOutput}`);
  }
  return combinedOutput;
}

function verifyMacSignature(appPath) {
  if (process.platform !== "darwin") {
    throw new Error("verify-mac-signature.cjs can only execute codesign verification on macOS.");
  }
  if (!fs.statSync(appPath, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Packaged macOS .app bundle was not found: ${appPath}`);
  }

  const codeResourcesPath = assertCodeResourcesSeal(appPath);
  runCodesign(["--verify", "--deep", "--strict", "--verbose=2", appPath]);
  const displayOutput = runCodesign(["-dvv", appPath]);
  assertMacSignatureDetails(displayOutput);

  console.log(`[desktop-mac-sign] verified bundle signature and seal: ${codeResourcesPath}`);
  console.log(displayOutput);
}

function main() {
  const { values } = parseArgs({
    options: {
      app: { type: "string" },
      dist: { type: "string" },
      arch: { type: "string" },
    },
    strict: true,
  });

  const appPath = values.app
    ? path.resolve(values.app)
    : resolveMacAppPath(path.resolve(values.dist || path.join(__dirname, "..", "..", "build", "dist")), values.arch || "arm64");

  verifyMacSignature(appPath);
}

module.exports = {
  resolveMacAppPath,
  assertMacSignatureDetails,
  assertCodeResourcesSeal,
  verifyMacSignature,
};

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error("[desktop-mac-sign] verification failed.", error);
    process.exit(1);
  }
}
