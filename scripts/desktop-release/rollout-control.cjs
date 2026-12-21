#!/usr/bin/env node
/**
 * Staged rollout percentage & emergency release rollback controls.
 * - promote: updates stagingPercentage (1..100) in latest*.yml on an existing GitHub Release.
 * - halt: unpublishes a faulty release and restores the previous healthy tag as Latest.
 * Always supports --dry-run to preview changes without mutating GitHub Releases.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { parseArgs } = require("node:util");

const { platformBuildRequirements, sha2File } = require("./guard.cjs");

const repoRoot = path.resolve(__dirname, "../..");
const UPDATE_METADATA_FILES = ["latest.yml", "latest-mac.yml", "latest-linux.yml"];

function loadYaml() {
  const electronBuilderPackageJson = require.resolve("electron-builder/package.json", {
    paths: [path.join(repoRoot, "desktop"), repoRoot],
  });
  return createRequire(electronBuilderPackageJson)("js-yaml");
}

function parseStagingPercentage(rawValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === "") {
    return null;
  }
  const numeric = Number(String(rawValue).trim());
  if (!Number.isInteger(numeric) || numeric < 1 || numeric > 100) {
    throw new Error(`Staging percentage must be an integer between 1 and 100; got ${String(rawValue)}.`);
  }
  return numeric;
}

function applyStagingPercentageToYaml(yamlContent, percentage) {
  const normalizedPct = parseStagingPercentage(percentage);
  const yaml = loadYaml();
  const doc = yaml.load(yamlContent);
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.files) || doc.files.length === 0) {
    throw new Error("Update metadata YAML is missing valid files entries.");
  }
  if (normalizedPct === null || normalizedPct === 100) {
    delete doc.stagingPercentage;
  } else {
    doc.stagingPercentage = normalizedPct;
  }
  return `${yaml.dump(doc, { lineWidth: -1 }).trim()}\n`;
}

function assertVersionTagFormat(tag, label) {
  if (typeof tag !== "string" || !/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag.trim())) {
    throw new Error(`${label} must be a stable version tag vX.Y.Z; got ${String(tag || "(missing)")}.`);
  }
  return tag.trim();
}

function planRolloutAction(options) {
  if (options.action === "promote") {
    const tag = assertVersionTagFormat(options.tag, "--tag");
    const percentage = parseStagingPercentage(options.percentage);
    if (percentage === null) {
      throw new Error("--percentage (1..100) is required for --action promote.");
    }
    return {
      action: "promote",
      tag,
      percentage,
      metadataFiles: [...UPDATE_METADATA_FILES],
      dryRun: options.dryRun === true,
    };
  }
  if (options.action === "halt") {
    const badTag = assertVersionTagFormat(options.badTag, "--bad-tag");
    const fallbackTag = assertVersionTagFormat(options.fallbackTag, "--fallback-tag");
    if (badTag === fallbackTag) {
      throw new Error("--bad-tag and --fallback-tag must be different releases.");
    }
    if (fallbackTag.localeCompare(badTag, "en", { numeric: true }) >= 0) {
      throw new Error("Fallback must be an earlier stable release.");
    }
    return {
      action: "halt",
      badTag,
      fallbackTag,
      commands: [
        ["gh", "release", "edit", badTag, "--draft"],
        ["gh", "release", "edit", fallbackTag, "--prerelease=false", "--latest"],
      ],
      dryRun: options.dryRun === true,
    };
  }
  throw new Error(`Unsupported rollout action "${String(options.action)}". Expected "promote" or "halt".`);
}

function github(args) {
  return execFileSync("gh", args, { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

function readStableRelease(tag, execute, latest = false) {
  const release = JSON.parse(execute(["release", "view", ...(latest ? [] : [tag]), "--json", "tagName,isDraft,isPrerelease,assets"]));
  if (release.tagName !== tag || release.isDraft !== false || release.isPrerelease !== false) {
    throw new Error(`Expected ${latest ? "current Latest" : "stable release"} ${tag}.`);
  }
  return release;
}

function verifyReleaseMetadata(tag, directory, execute, latest = false) {
  const release = readStableRelease(tag, execute, latest);
  const assets = new Map(release.assets.map(asset => [asset.name, asset]));
  const prefix = `Biz-Novel-Studio-${tag.slice(1)}`;
  const required = Object.values(platformBuildRequirements);
  for (const name of [...UPDATE_METADATA_FILES, ...required.flatMap(item => item.requiredSuffixes.map(suffix => prefix + suffix))]) {
    const asset = assets.get(name);
    if (asset?.state !== "uploaded" || !(asset.size > 0) || !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) {
      throw new Error(`Missing or incomplete asset ${name} on ${tag}.`);
    }
  }
  for (const name of UPDATE_METADATA_FILES) {
    execute(["release", "download", tag, "--pattern", name, "--dir", directory]);
    const file = path.join(directory, name);
    const doc = loadYaml().load(fs.readFileSync(file, "utf8"));
    const packages = required.filter(item => item.updateFile === name).map(item => prefix + item.requiredSuffixes[0]);
    if (`sha256:${sha2File(file, "sha256")}` !== assets.get(name).digest || doc?.version !== tag.slice(1)
      || !Array.isArray(doc.files) || !packages.includes(doc.path) || !doc.sha512
      || doc.files.find(entry => entry.url === doc.path)?.sha512 !== doc.sha512
      || !packages.every(pkg => doc.files.some(entry => entry.url === pkg))
      || !doc.files.every(entry => packages.includes(entry.url) && entry.size === assets.get(entry.url).size
        && typeof entry.sha512 === "string" && Buffer.from(entry.sha512, "base64").length === 64)) {
      throw new Error(`Invalid update metadata ${name} on ${tag}.`);
    }
  }
  return assets;
}

function executePromote(plan, execute = github) {
  const original = fs.mkdtempSync(path.join(os.tmpdir(), "anw-rollout-"));
  const staged = path.join(original, "staged");
  fs.mkdirSync(staged);
  const attempted = [];
  let keepBackup = false;
  try {
    const assets = verifyReleaseMetadata(plan.tag, original, execute, true);
    for (const name of plan.metadataFiles) {
      const input = fs.readFileSync(path.join(original, name), "utf8");
      const current = parseStagingPercentage(loadYaml().load(input).stagingPercentage) ?? 100;
      if (plan.percentage < current) throw new Error(`Cannot promote ${name} from ${current}% to ${plan.percentage}%.`);
      fs.writeFileSync(path.join(staged, name), applyStagingPercentageToYaml(input, plan.percentage));
    }
    if (!plan.dryRun) {
      const current = readStableRelease(plan.tag, execute, true);
      if (plan.metadataFiles.some(name => current.assets.find(asset => asset.name === name)?.digest !== assets.get(name).digest)) {
        throw new Error("Release changed during validation. Check it again before promoting.");
      }
      for (const name of plan.metadataFiles) {
        attempted.push(name);
        execute(["release", "upload", plan.tag, path.join(staged, name), "--clobber"]);
      }
      const updated = readStableRelease(plan.tag, execute, true);
      for (const name of plan.metadataFiles) {
        if (updated.assets.find(asset => asset.name === name)?.digest !== `sha256:${sha2File(path.join(staged, name), "sha256")}`) {
          throw new Error(`Failed to verify updated ${name}.`);
        }
      }
    }
    console.log(`[desktop-rollout] ${plan.dryRun ? "dry-run verified" : "updated"} ${plan.tag} (${plan.percentage}%).`);
  } catch (error) {
    for (const name of attempted.reverse()) {
      try {
        execute(["release", "upload", plan.tag, path.join(original, name), "--clobber"]);
      } catch (restoreError) {
        keepBackup = true;
        console.error(`Failed to restore ${name}. Original metadata retained at ${original}`, restoreError);
      }
    }
    throw error;
  } finally {
    if (!keepBackup) fs.rmSync(original, { recursive: true, force: true });
  }
}

function executeHalt(plan, execute = github) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "anw-halt-"));
  try {
    verifyReleaseMetadata(plan.fallbackTag, directory, execute);
    readStableRelease(plan.badTag, execute, true);
    for (const [cmd, ...args] of plan.commands) {
      if (plan.dryRun) console.log(`[desktop-rollout] dry-run: ${cmd} ${args.join(" ")}`);
      else execute(args);
    }
    if (!plan.dryRun) {
      readStableRelease(plan.fallbackTag, execute, true);
      const bad = JSON.parse(execute(["release", "view", plan.badTag, "--json", "tagName,isDraft"]));
      if (bad.tagName !== plan.badTag || bad.isDraft !== true) throw new Error("Faulty release is still public");
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      action: { type: "string" },
      tag: { type: "string" },
      percentage: { type: "string" },
      "bad-tag": { type: "string" },
      "fallback-tag": { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
    strict: true,
  });
  return {
    action: values.action,
    tag: values.tag,
    percentage: values.percentage,
    badTag: values["bad-tag"],
    fallbackTag: values["fallback-tag"],
    dryRun: values["dry-run"] === true,
  };
}

function main() {
  const plan = planRolloutAction(parseCli(process.argv.slice(2)));
  if (plan.action === "promote") {
    executePromote(plan);
    return;
  }
  executeHalt(plan);
}

module.exports = {
  UPDATE_METADATA_FILES,
  parseStagingPercentage,
  applyStagingPercentageToYaml,
  planRolloutAction,
  executePromote,
  executeHalt,
  parseCli,
};

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[desktop-rollout] ${error.message}`);
    process.exitCode = 1;
  }
}
