const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("manual create saves platform atomically, replays without mutations, and preserves generation guards", async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "manual-review-"));
  Object.assign(process.env, { DIRECTOR_NEXT_ENABLED: "true", AI_NOVEL_RUNTIME: "desktop", AI_NOVEL_APP_DATA_DIR: dir,
    DATABASE_URL: `file:${path.join(dir, "test.db")}` });
  const { ensureRuntimeDatabaseReady } = require("../dist/db/runtimeMigrations");
  const { prisma } = require("../dist/db/prisma");
  await ensureRuntimeDatabaseReady();
  const { novelCreateResourceRecommendationService: resources } = require("../dist/services/novel/NovelCreateResourceRecommendationService");
  const { writingPlatformProfileService: profiles } = require("../dist/modules/novel/writing-platform");
  const calls = [];
  t.mock.method(resources, "resolveRequired", async input => { calls.push(input); return {}; });
  const server = require("../dist/app").createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }); await prisma.$disconnect(); });
  async function request(route, body, method = "POST") {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, {
      method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  }
  async function task(id) {
    const result = await request("novel-workflows/bootstrap", { workflowTaskId: id, lane: "manual_create",
      seedPayload: { basicForm: { title: "恢复平台草稿", writingPlatformPreference: "fanqie_free" } } });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.data.id;
  }
  const taskId = await task("manual-create-" + "b".repeat(32));
  assert.equal(JSON.parse((await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: taskId } })).seedPayloadJson)
    .basicForm.writingPlatformPreference, "fanqie_free");
  const payload = { title: "续篇", manualWorkflowTaskId: taskId, writingMode: "original", writingLanguage: "en",
    writingPlatformPreference: "fanqie_free", provider: "custom", model: "current", temperature: 0,
    continuationBookAnalysisSections: ["timeline"], arbitraryExtra: "must not persist" };
  const realSnapshot = profiles.snapshot.bind(profiles);
  const snapshotMock = t.mock.method(profiles, "snapshot", async () => { throw new Error("profile temporarily unavailable"); });
  const failed = await request("novels", payload);
  assert.equal(failed.status, 500);
  assert.equal(await prisma.novel.count(), 0, "profile failure must not create a book");
  assert.equal((await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: taskId } })).novelId, null);
  snapshotMock.mock.restore();
  // Failure of the actual novel write must not link the task or leave a partial platform snapshot.
  await prisma.$executeRawUnsafe(`CREATE TRIGGER reject_review_novel BEFORE INSERT ON Novel WHEN NEW.title='拒绝写入'
    BEGIN SELECT RAISE(ABORT, 'test write failure'); END`);
  assert.equal((await request("novels", { ...payload, title: "拒绝写入" })).status, 500);
  assert.equal(await prisma.novel.count(), 0);
  const customProfile = JSON.parse(JSON.stringify((await profiles.get("fanqie_free")).profile));
  customProfile.guidance.long_novel.drafting = "测试自定义平台写法";
  await profiles.save("fanqie_free", customProfile);
  await profiles.save("fanqie_free", customProfile);
  const results = await Promise.all([request("novels", payload), request("novels", payload)]);
  for (const result of results) {
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.data.writingPlatform, "fanqie_free");
    assert.equal(result.body.data.writingLanguage, "en");
    assert.equal(result.body.data.continuationBookAnalysisSections, null, "creation returns normalized fields");
  }
  const id = results[0].body.data.id;
  assert.equal(results[1].body.data.id, id);
  assert.equal(await prisma.novel.count(), 1);
  const saved = await prisma.novel.findUniqueOrThrow({ where: { id } });
  const snapshot = JSON.parse(saved.writingPlatformSnapshotJson);
  assert.equal(saved.writingPlatformProfileVersion, snapshot.profileVersion);
  assert.equal(snapshot.platform, "fanqie_free");
  assert.equal(snapshot.narrativeForm, "long_novel");
  assert.equal(snapshot.source, "custom");
  assert.equal(snapshot.profileVersion, 2);
  assert.equal(snapshot.guidance.drafting, "测试自定义平台写法");
  for (const field of ["provider", "model", "temperature", "entrypoint", "arbitraryExtra", "writingPlatformPreference"])
    assert.equal(Object.hasOwn(saved, field), false, field);
  const call = calls.at(-1);
  assert.equal(call.provider, "custom"); assert.equal(call.model, "current"); assert.equal(call.temperature, 0);
  assert.equal(call.taskId, taskId); assert.equal(call.stage, "novel_create_resource_resolve"); assert.equal(call.entrypoint, "novel_create");
  const callCount = calls.length;
  t.mock.method(profiles, "snapshot", async () => assert.fail("replay cannot reread or change platform"));
  const replay = await request("novels", { ...payload, title: "不能覆盖原作品", narrativeForm: "short_story", writingPlatformPreference: "qidian_male" });
  assert.equal(replay.status, 201, JSON.stringify(replay.body));
  assert.equal(replay.body.data.title, "续篇"); assert.equal(replay.body.data.writingPlatform, "fanqie_free");
  assert.equal(calls.length, callCount);
  profiles.snapshot = realSnapshot;
  const detail = await request(`novels/${id}`, undefined, "GET");
  assert.equal(detail.body.data.writingPlatform, "fanqie_free");
  assert.equal(detail.body.data.writingPlatformProfileVersion, snapshot.profileVersion);
  assert.equal(detail.body.data.continuationBookAnalysisSections, null);
  for (const platform of ["qidian_male", "jinjiang_female"]) {
    const result = await request(`novels/${id}/writing-platform`, { platform }, "PUT");
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.data.writingPlatform, platform);
  }
  for (const lane of ["manual_create", "auto_director", "creation_studio"]) {
    for (const status of ["queued", "running", "waiting_approval", "succeeded", "failed", "cancelled"]) {
      const row = await prisma.novelWorkflowTask.create({ data: { novelId: id, lane, status, title: "平台切换守卫" } });
      const before = await prisma.novel.findUniqueOrThrow({ where: { id } });
      const platform = before.writingPlatform === "fanqie_free" ? "qidian_male" : "fanqie_free";
      const result = await request(`novels/${id}/writing-platform`, { platform }, "PUT");
      const blocked = ["queued", "running"].includes(status) || status === "waiting_approval" && lane !== "manual_create";
      assert.equal(result.status, blocked ? 409 : 200, `${lane}/${status} ${JSON.stringify(result.body)}`);
      // Existing snapshot no-op stays idempotent, including during generation.
      const unchanged = await request(`novels/${id}/writing-platform`, { platform: blocked ? before.writingPlatform : platform }, "PUT");
      assert.equal(unchanged.status, 200);
      await prisma.novelWorkflowTask.update({ where: { id: row.id }, data: { status: "succeeded" } });
    }
  }
  const beforeInvalid = await prisma.novel.count();
  for (const invalid of [
    { narrativeForm: "short_story", writingPlatformPreference: "qidian_male" },
    { writingPlatformPreference: "unknown" }, { provider: " " }, { temperature: -1 }, { temperature: 2.1 }, { model: 9 },
  ]) assert.equal((await request("novels", { title: "invalid", ...invalid })).status, 400, JSON.stringify(invalid));
  assert.equal(await prisma.novel.count(), beforeInvalid);
  // Direct creation and legacy callers remain supported, with empty model normalized to route defaults.
  for (const preference of [undefined, "ai_recommend", "fanqie_free"]) {
    const result = await request("novels", { title: "旧入口", writingPlatformPreference: preference, model: "   " });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.data.writingPlatform, preference === "fanqie_free" ? preference : null);
    assert.equal(calls.at(-1).provider, undefined); assert.equal(calls.at(-1).model, undefined);
  }
});
