#!/usr/bin/env node
/**
 * Staged rollout percentage & emergency release rollback controls.
 * - promote: updates stagingPercentage (1..100) in latest*.yml on an existing GitHub Release.
 * - halt: demotes a faulty release to prerelease and restores the previous healthy tag as Latest.
 * Always supports --dry-run to preview changes without mutating GitHub Releases.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");
const { parseArgs } = require("node:util");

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
    return {
      action: "halt",
      badTag,
      fallbackTag,
      commands: [
        ["gh", "release", "edit", badTag, "--prerelease", "--latest=false"],
        ["gh", "release", "edit", fallbackTag, "--prerelease=false", "--latest"],
      ],
      dryRun: options.dryRun === true,
    };
  }
  throw new Error(`Unsupported rollout action "${String(options.action)}". Expected "promote" or "halt".`);
}

function executePromote(plan) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-rollout-promote-"));
  try {
    let updatedCount = 0;
    for (const fileName of plan.metadataFiles) {
      if (plan.dryRun) {
        console.log(`[desktop-rollout] dry-run: would update ${fileName} on ${plan.tag} to stagingPercentage=${plan.percentage}`);
        continue;
      }
      try {
        execFileSync("gh", ["release", "download", plan.tag, "--pattern", fileName, "--dir", tempDir, "--clobber"], {
          cwd: repoRoot,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch {
        continue;
      }
      const target = path.join(tempDir, fileName);
      if (!fs.existsSync(target)) {
        continue;
      }
      const updated = applyStagingPercentageToYaml(fs.readFileSync(target, "utf8"), plan.percentage);
      fs.writeFileSync(target, updated, "utf8");
      execFileSync("gh", ["release", "upload", plan.tag, `${target}#${fileName}`, "--clobber"], {
        cwd: repoRoot,
        stdio: "inherit",
      });
      updatedCount += 1;
    }
    if (!plan.dryRun && updatedCount === 0) {
      throw new Error(`No latest*.yml update metadata assets were found on release ${plan.tag}.`);
    }
    console.log(`[desktop-rollout] ${plan.dryRun ? "dry-run planned" : `updated ${updatedCount} metadata files for`} ${plan.tag} (${plan.percentage}%).`);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function executeHalt(plan) {
  for (const [cmd, ...args] of plan.commands) {
    if (plan.dryRun) {
      console.log(`[desktop-rollout] dry-run: ${cmd} ${args.join(" ")}`);
      continue;
    }
    execFileSync(cmd, args, { cwd: repoRoot, stdio: "inherit" });
  }
  console.log(`[desktop-rollout] ${plan.dryRun ? "dry-run planned" : "completed"} emergency halt: demoted ${plan.badTag}, restored ${plan.fallbackTag} as Latest.`);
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
