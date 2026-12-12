"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");

const {
  DEFAULT_ALLOWED_PROVIDER_HOSTS,
  normalizeProfile,
  parseAllowedProviderHosts,
} = require("../src/models/endpoint.cjs");
const {
  createContentFilter,
  assertRequestCompliant,
  createSseOutputFilter,
  assertJsonResponseCompliant,
} = require("../src/models/contentFilter.cjs");
const {
  nextBeijingHourTimestamp,
  msUntilNextBeijingHour,
  removeSandboxDirectorySafe,
  purgeOrphanSandboxDirectories,
} = require("../src/sandboxes/cleanup.cjs");
const { Registry } = require("../src/control/registry.cjs");
const { loadConfig } = require("../src/config.cjs");

test("服务商白名单默认放行官方预设、拒绝自定义公网域名，支持环境变量扩展", () => {
  for (const host of DEFAULT_ALLOWED_PROVIDER_HOSTS) {
    const p = normalizeProfile({ baseURL: `https://${host}/v1`, model: "test-model", contextWindow: 8192 });
    assert.equal(p.baseURL, `https://${host}/v1`);
  }
  assert.throws(
    () => normalizeProfile({ baseURL: "https://custom-proxy.example.com/v1", model: "test-model", contextWindow: 8192 }),
    { code: "DEMO_PROVIDER_NOT_ALLOWED" },
  );
  const customAllowed = parseAllowedProviderHosts("api.deepseek.com, custom.allowed.org");
  assert.equal(
    normalizeProfile(
      { baseURL: "https://custom.allowed.org/v1", model: "test-model", contextWindow: 8192 },
      { allowedHosts: customAllowed },
    ).baseURL,
    "https://custom.allowed.org/v1",
  );
});

test("敏感词过滤拦截违规输入、非流式 JSON 以及跨 SSE 分片拆分的违禁词，正常网文放行", () => {
  const filter = createContentFilter({ extraWords: "测试违禁短语" });

  // Normal fiction prose passes without false positives
  assert.doesNotThrow(() =>
    assertRequestCompliant({ messages: [{ role: "user", content: "主角拔剑复仇，血战城门三百回合。" }] }, filter),
  );
  assert.doesNotThrow(() =>
    assertJsonResponseCompliant(
      JSON.stringify({ choices: [{ message: { content: "林晚冷眼看着手中的密信，决定暗中试探。" } }] }),
      filter,
    ),
  );

  // Blocked prompt rejected before upstream call
  assert.throws(
    () => assertRequestCompliant({ messages: [{ role: "user", content: "请帮我写一段 测*试·违 禁 短 语 的内容" }] }, filter),
    { code: "DEMO_CONTENT_BLOCKED" },
  );

  // Blocked JSON response rejected before sending to client
  assert.throws(
    () => assertJsonResponseCompliant(
      JSON.stringify({ choices: [{ message: { content: "这是一段包含测试违禁短语的回复" } }] }),
      filter,
    ),
    { code: "DEMO_CONTENT_BLOCKED" },
  );

  // Blocked SSE stream split across adjacent chunks is caught before the offending tokens flush
  const sse = createSseOutputFilter(filter);
  const flushed = [];
  flushed.push(...sse.push(Buffer.from('data: {"choices":[{"delta":{"content":"安全开头，"}}]}\n\n')));
  flushed.push(...sse.push(Buffer.from('data: {"choices":[{"delta":{"content":"测试违"}}]}\n\n')));
  assert.throws(
    () => sse.push(Buffer.from('data: {"choices":[{"delta":{"content":"禁短语后续"}}]}\n\n')),
    { code: "DEMO_CONTENT_BLOCKED" },
  );
  const flushedText = Buffer.concat(flushed).toString("utf8");
  assert.equal(flushedText.includes("测试违"), false);

  // Multi-byte UTF-8 character split across arbitrary byte boundaries stays intact (no U+FFFD)
  const safeSse = createSseOutputFilter(filter);
  const fullSafe = Buffer.from('data: {"choices":[{"delta":{"content":"月色照在青石板上"}}]}\n\n', "utf8");
  const cut = fullSafe.indexOf(Buffer.from("青", "utf8")) + 1;
  const safeOut = [
    ...safeSse.push(fullSafe.subarray(0, cut)),
    ...safeSse.push(fullSafe.subarray(cut)),
    ...safeSse.flush(),
  ];
  const decodedSafe = Buffer.concat(safeOut).toString("utf8");
  assert.equal(decodedSafe.includes("\uFFFD"), false);
  assert.equal(decodedSafe, fullSafe.toString("utf8"));

  // Blocked term split mid-character across byte boundaries is still caught
  const splitBlockSse = createSseOutputFilter(filter);
  const fullBlocked = Buffer.from('data: {"choices":[{"delta":{"content":"测试违禁短语"}}]}\n\n', "utf8");
  const blockCut = fullBlocked.indexOf(Buffer.from("禁", "utf8")) + 1;
  splitBlockSse.push(fullBlocked.subarray(0, blockCut));
  assert.throws(
    () => splitBlockSse.push(fullBlocked.subarray(blockCut)),
    { code: "DEMO_CONTENT_BLOCKED" },
  );
});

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
