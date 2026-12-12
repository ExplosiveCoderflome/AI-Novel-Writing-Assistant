"use strict";

const fs = require("node:fs");
const path = require("node:path");

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function nextBeijingHourTimestamp(hourUtc8 = 4, nowMs = Date.now()) {
  const hour = Number.isInteger(hourUtc8) && hourUtc8 >= 0 && hourUtc8 <= 23 ? hourUtc8 : 4;
  const shifted = new Date(nowMs + BEIJING_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  let targetUtcMs = Date.UTC(year, month, day, hour, 0, 0, 0) - BEIJING_OFFSET_MS;
  if (targetUtcMs <= nowMs) {
    targetUtcMs += DAY_MS;
  }
  return targetUtcMs;
}

function msUntilNextBeijingHour(hourUtc8 = 4, nowMs = Date.now()) {
  return Math.max(1000, nextBeijingHourTimestamp(hourUtc8, nowMs) - nowMs);
}

function isInsideSandboxesDir(config, candidatePath) {
  const sandboxesRoot = path.resolve(path.join(config.dataDir, "sandboxes"));
  const resolved = path.resolve(candidatePath);
  const relative = path.relative(sandboxesRoot, resolved);
  return Boolean(relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}

async function removeSandboxDirectorySafe(config, dirPath) {
  if (!dirPath || !isInsideSandboxesDir(config, dirPath)) return false;
  if (!fs.existsSync(dirPath)) return false;
  await fs.promises.rm(dirPath, { recursive: true, force: true });
  return true;
}

async function purgeOrphanSandboxDirectories(config, activeIds) {
  const sandboxesRoot = path.resolve(path.join(config.dataDir, "sandboxes"));
  if (!fs.existsSync(sandboxesRoot)) return 0;
  const entries = await fs.promises.readdir(sandboxesRoot, { withFileTypes: true }).catch(() => []);
  let removed = 0;
  for (const entry of entries) {
    if (activeIds.has(entry.name)) continue;
    const target = path.join(sandboxesRoot, entry.name);
    if (await removeSandboxDirectorySafe(config, target)) removed += 1;
  }
  return removed;
}

module.exports = {
  nextBeijingHourTimestamp,
  msUntilNextBeijingHour,
  isInsideSandboxesDir,
  removeSandboxDirectorySafe,
  purgeOrphanSandboxDirectories,
};
