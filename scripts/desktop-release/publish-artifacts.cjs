#!/usr/bin/env node
/**
 * Upload already-built desktop artifacts after dual proofs + build manifests pass.
 * Never stages or invokes electron-builder. Use --dry-run to verify without uploading.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { parseArgs } = require("node:util");
const {
  verifyUpload,
  assertAllBuildManifests,
  readVersion,
  resolveArtifactFile,
  sha2File,
} = require("./guard.cjs");
const {
  applyStagingPercentageToYaml,
  parseStagingPercentage,
} = require("./rollout-control.cjs");

const repoRoot = path.resolve(__dirname, "../..");
const defaultBuildsRoot = path.join(repoRoot, ".tmp", "desktop-builds");

function loadYaml() {
  const electronBuilderPackageJson = require.resolve("electron-builder/package.json", {
    paths: [path.join(repoRoot, "desktop"), repoRoot],
  });
  return createRequire(electronBuilderPackageJson)("js-yaml");
}

function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      "dry-run": { type: "boolean", default: false },
      "builds-root": { type: "string", default: defaultBuildsRoot },
    },
    strict: true,
  });
  return {
    dryRun: values["dry-run"] === true,
    buildsRoot: path.resolve(repoRoot, values["builds-root"]),
  };
}

function mergeMacLatestYml(macX64Dir, macArm64Dir, manifests = null) {
  const yaml = loadYaml();
  const x64Path = path.join(macX64Dir, "latest-mac.yml");
  const arm64Path = path.join(macArm64Dir, "latest-mac.yml");
  const x64Doc = yaml.load(fs.readFileSync(x64Path, "utf8"));
  const arm64Doc = yaml.load(fs.readFileSync(arm64Path, "utf8"));
  if (!x64Doc || !arm64Doc || x64Doc.version !== arm64Doc.version) {
    throw new Error("macOS update metadata versions must match before merge.");
  }
  const byUrl = new Map();
  for (const entry of [...(x64Doc.files || []), ...(arm64Doc.files || [])]) {
    if (!entry?.url || typeof entry.url !== "string") {
      throw new Error("macOS update metadata entries must include a file url.");
    }
    byUrl.set(entry.url, entry);
  }
  const files = [...byUrl.values()].sort((left, right) => String(left.url).localeCompare(String(right.url)));
  if (files.length < 2) {
    throw new Error("Merged latest-mac.yml must include both macOS architectures.");
  }
  if (manifests) {
    const packageFiles = [...(manifests["mac-x64"]?.files || []), ...(manifests["mac-arm64"]?.files || [])]
      .filter((file) => file.name.endsWith(".dmg"));
    for (const entry of files) {
      const match = packageFiles.find((file) => file.name === entry.url);
      if (!match || match.sha512 !== entry.sha512 || match.size !== Number(entry.size)) {
        throw new Error(`Merged latest-mac.yml digest mismatch for ${entry.url}; no publication is allowed.`);
      }
    }
  }
  const primary = files.find((entry) => String(entry.url).includes("arm64")) || files[0];
  return `${yaml.dump({
    version: arm64Doc.version,
    files,
    path: primary.url,
    sha512: primary.sha512,
    releaseDate: arm64Doc.releaseDate || x64Doc.releaseDate || new Date().toISOString(),
  }, { lineWidth: -1 }).trim()}\n`;
}

function collectUploadPlan(buildsRoot, manifests, options = {}) {
  const stagingPercentage = parseStagingPercentage(options.stagingPercentage);
  const metadataDir = fs.mkdtempSync(path.join(buildsRoot, ".upload-"));
  const packagePlan = [];
  const metadataPlan = [];
  for (const [platformKey, manifest] of Object.entries(manifests)) {
    const distDir = path.join(buildsRoot, platformKey);
    for (const file of manifest.files) {
      if (platformKey.startsWith("mac-") && file.name === "latest-mac.yml") {
        continue;
      }
      const { target } = resolveArtifactFile(distDir, file.name);
      let uploadSource = target;
      if (file.name.endsWith(".yml") && stagingPercentage !== null && stagingPercentage < 100) {
        const stagedPath = path.join(metadataDir, file.name);
        fs.writeFileSync(stagedPath, applyStagingPercentageToYaml(fs.readFileSync(target, "utf8"), stagingPercentage), "utf8");
        uploadSource = stagedPath;
      }
      const item = {
        source: uploadSource,
        name: file.name,
        platformKey,
        sha256: uploadSource === target ? file.sha256 : sha2File(uploadSource, "sha256"),
      };
      if (file.name.endsWith(".yml")) metadataPlan.push(item);
      else packagePlan.push(item);
    }
  }
  const mergedMacYmlRaw = mergeMacLatestYml(
    path.join(buildsRoot, "mac-x64"),
    path.join(buildsRoot, "mac-arm64"),
    manifests,
  );
  const mergedMacYml = stagingPercentage !== null && stagingPercentage < 100
    ? applyStagingPercentageToYaml(mergedMacYmlRaw, stagingPercentage)
    : mergedMacYmlRaw;
  const mergedPath = path.join(metadataDir, "latest-mac.yml");
  fs.writeFileSync(mergedPath, mergedMacYml, "utf8");
  metadataPlan.push({
    source: mergedPath,
    name: "latest-mac.yml",
    platformKey: "mac-merged",
    sha256: sha2File(mergedPath, "sha256"),
  });
  // Packages first, then update metadata, so published yml never precedes its bytes.
  const plan = [...packagePlan, ...metadataPlan];
  const names = new Set();
  for (const item of plan) {
    if (names.has(item.name)) {
      throw new Error(`Duplicate release asset name in upload plan: ${item.name}`);
    }
    names.add(item.name);
  }
  return plan;
}

function publishDraft(tag, plan, execute = execFileSync) {
  // A public tag is immutable here. Only a fresh draft may receive a new set of files.
  const gh = (...args) => execute("gh", ["release", ...args], { cwd: repoRoot, encoding: "utf8" });
  gh("create", tag, "--verify-tag", "--draft", "--title", tag, "--notes", "");
  uploadAssets(tag, plan, false, execute);
  const draft = JSON.parse(gh("view", tag, "--json", "tagName,isDraft,isPrerelease,assets"));
  if (!draft.isDraft || draft.isPrerelease || draft.tagName !== tag || draft.assets.length !== plan.length
      || plan.some(item => !draft.assets.some(asset => asset.name === item.name && asset.state === "uploaded"
        && asset.digest === `sha256:${item.sha256}` && asset.size === fs.statSync(item.source).size))) {
    throw new Error("Draft verification failed. No public release was made.");
  }
  gh("edit", tag, "--draft=false", "--latest");
}

function uploadAssets(tag, plan, dryRun, execute = execFileSync) {
  for (const item of plan) {
    if (path.basename(item.source) !== item.name || item.source.includes("#") || sha2File(item.source, "sha256") !== item.sha256) {
      throw new Error(`Upload basename or digest mismatch: ${item.name}`);
    }
  }
  if (dryRun) {
    for (const item of plan) {
      console.log(`[desktop-release] dry-run: would upload ${item.name} from ${item.source}`);
    }
    return;
  }
  for (const metadata of [false, true]) {
    const files = plan.filter(item => item.name.endsWith(".yml") === metadata).map(item => item.source);
    if (files.length) execute("gh", ["release", "upload", tag, ...files], { cwd: repoRoot, stdio: "inherit" });
  }
}

function main() {
  const options = parseCli(process.argv.slice(2));
  const env = process.env;
  if (env.GITHUB_ACTIONS === "true" && env.GITHUB_REF_TYPE !== "tag" && !options.dryRun) {
    throw new Error("Public desktop uploads require a version tag, not workflow dispatch on a branch.");
  }
  const tag = verifyUpload(repoRoot, { env, runChecks: () => {}, forceTests: false });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
  const version = readVersion(repoRoot);
  const { buildEvidence } = require("./candidate.cjs");
  const evidence = buildEvidence(env, head, version, options.buildsRoot);
  const manifests = assertAllBuildManifests(repoRoot, evidence, head, version, options.buildsRoot);
  const stagingPercentage = parseStagingPercentage(env.AI_NOVEL_STAGING_PERCENTAGE);
  const plan = collectUploadPlan(options.buildsRoot, manifests, { stagingPercentage });
  console.log(
    `[desktop-release] verified ${plan.length} release assets for ${tag}${stagingPercentage !== null && stagingPercentage < 100 ? ` (staged rollout: ${stagingPercentage}%)` : ""}`,
  );
  if (options.dryRun) uploadAssets(tag, plan, true);
  else publishDraft(tag, plan);
  console.log(`[desktop-release] ${options.dryRun ? "dry-run verified" : "uploaded"} artifacts for ${tag}`);
}

module.exports = {
  mergeMacLatestYml,
  collectUploadPlan,
  uploadAssets,
  publishDraft,
  parseCli,
};

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[desktop-release] ${error.message}`);
    process.exitCode = 1;
  }
}
