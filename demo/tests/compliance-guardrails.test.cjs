"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  nextBeijingHourTimestamp,
  msUntilNextBeijingHour,
  removeSandboxDirectorySafe,
  purgeOrphanSandboxDirectories,
} = require("../src/sandboxes/cleanup.cjs");
const { Registry } = require("../src/control/registry.cjs");
const { loadConfig } = require("../src/config.cjs");

test("北京时间每晚清盘时间计算准确，过期清理与全量清盘会物理删除磁盘目录且保留策略", async () => {
  // 2026-12-12 03:30:00 UTC+8 => 2026-12-11T19:30:00.000Z
  const beforeWipe = Date.parse("2026-12-11T19:30:00.000Z");
  const nextSameDay = nextBeijingHourTimestamp(4, beforeWipe);
  assert.equal(new Date(nextSameDay).toISOString(), "2026-12-11T20:00:00.000Z");
  assert.equal(msUntilNextBeijingHour(4, beforeWipe), 30 * 60 * 1000);

  // 2026-12-12 04:10:00 UTC+8 => next day 04:00 UTC+8
  const afterWipe = Date.parse("2026-12-11T20:10:00.000Z");
  assert.equal(new Date(nextBeijingHourTimestamp(4, afterWipe)).toISOString(), "2026-12-12T20:00:00.000Z");

  // Physical directory removal & Registry purge/wipe
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-demo-compliance-"));
  try {
    const config = { ...loadConfig({}), dataDir };
    const registry = new Registry(config);
    registry.setPolicy({ maxSandboxes: 42 });

    const r1 = registry.reserve("a".repeat(43), "198.51.100.1");
    const r2 = registry.reserve("b".repeat(43), "198.51.100.2");
    fs.mkdirSync(r1.visitor.directory, { recursive: true });
    fs.writeFileSync(r1.visitor.databasePath, "dummy");
    fs.mkdirSync(r2.visitor.directory, { recursive: true });
    fs.writeFileSync(r2.visitor.databasePath, "dummy");
    const orphanDir = path.join(dataDir, "sandboxes", "orphan-space");
    fs.mkdirSync(orphanDir, { recursive: true });

    // Force r1 expired
    registry.db.prepare("UPDATE visitors SET expiresAt = ? WHERE id = ?").run(Date.now() - 1000, r1.visitor.id);
    const expired = registry.purgeExpiredVisitors(Date.now());
    assert.equal(expired.length, 1);
    assert.equal(expired[0].id, r1.visitor.id);
    assert.equal(await removeSandboxDirectorySafe(config, r1.visitor.directory), true);
    assert.equal(fs.existsSync(r1.visitor.directory), false);
    assert.equal(await purgeOrphanSandboxDirectories(config, registry.listVisitorIds()), 1);
    assert.equal(fs.existsSync(orphanDir), false);

    // Full nightly wipe clears remaining visitor and preserves policy
    const wiped = registry.wipeAllVisitors();
    assert.equal(wiped.length, 1);
    assert.equal(wiped[0].id, r2.visitor.id);
    assert.equal(await removeSandboxDirectorySafe(config, r2.visitor.directory), true);
    assert.equal(fs.existsSync(r2.visitor.directory), false);
    assert.equal(registry.getPolicy().maxSandboxes, 42);
    registry.close();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
