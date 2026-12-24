const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma } = require("../dist/db/prisma.js");
const { registerWritingPlatformRoutes } = require("../dist/modules/novel/writing-platform/http/writingPlatformRoutes.js");
const { AppError } = require("../dist/middleware/errorHandler.js");
const { formatProjectContext } = require("../dist/services/novel/storyMacro/storyMacroPlanService.shared.js");
const { NovelContinuationService } = require("../dist/services/novel/NovelContinuationService.js");
const { NovelCreateResourceRecommendationService } = require("../dist/services/novel/NovelCreateResourceRecommendationService.js");

test("writing platform updates ignore manual-create approval task but retain active director guard", async () => {
  const original = { novel: prisma.novel.findUnique, count: prisma.novelWorkflowTask.count, update: prisma.novel.update };
  const handlers = {};
  const router = { post: () => {}, put: (path, ...args) => { handlers[path] = args.at(-1); } };
  try {
    registerWritingPlatformRoutes(router);
    prisma.novel.findUnique = async () => ({ id: "n1", narrativeForm: "long_novel", writingPlatform: null, writingPlatformSnapshotJson: null });
    prisma.novel.update = async ({ data }) => ({ id: "n1", ...data });
    let where;
    prisma.novelWorkflowTask.count = async (args) => { where = args.where; return 0; };
    let result;
    let failure;
    await handlers["/:id/writing-platform"]({ params: { id: "n1" }, body: { platform: "fanqie_free" } }, { json: value => { result = value; } }, error => { failure = error; });
    assert.equal(failure, undefined);
    assert.equal(result.data.writingPlatform, "fanqie_free");
    assert.deepEqual(where.OR, [
      { status: { in: ["queued", "running"] } },
      { status: "waiting_approval", lane: { not: "manual_create" } },
    ]);
    prisma.novelWorkflowTask.count = async () => 1;
    await handlers["/:id/writing-platform"]({ params: { id: "n1" }, body: { platform: "qidian_male" } }, { json: () => assert.fail("active task should block update") }, error => { failure = error; });
    assert.ok(failure instanceof AppError);
    assert.equal(failure.statusCode, 409);
  } finally {
    prisma.novel.findUnique = original.novel;
    prisma.novelWorkflowTask.count = original.count;
    prisma.novel.update = original.update;
  }
});

test("story macro project context carries V2 collaboration settings and only supplied continuation facts", () => {
  const base = { id: "n", title: "Book", targetAudience: null, bookSellingPoint: null, competingFeel: null,
    first30ChapterPromise: null, commercialTagsJson: null, styleTone: null, narrativePov: null, pacePreference: null,
    emotionIntensity: null, estimatedChapterCount: null, genre: null, primaryStoryMode: null, secondaryStoryMode: null,
    projectMode: "co_pilot", aiFreedom: "low", writingMode: "continuation" };
  const context = formatProjectContext(base, "", "续写来源：前作终局后角色仍然失踪");
  assert.match(context, /项目模式：人机协作/);
  assert.match(context, /AI 自由度：低/);
  assert.match(context, /前作终局后角色仍然失踪/);
  const original = formatProjectContext({ ...base, writingMode: "original", projectMode: null, aiFreedom: null });
  assert.doesNotMatch(original, /项目模式|AI 自由度|续写来源/);
});

test("continuation source validation reports expected business errors as 4xx AppErrors", async () => {
  const original = prisma.novel.findUnique;
  try {
    prisma.novel.findUnique = async () => null;
    await assert.rejects(
      new NovelContinuationService().validateWritingModeConfig({ writingMode: "continuation", sourceNovelId: "missing" }),
      error => error instanceof AppError && error.statusCode === 404 && /续写来源作品不存在/.test(error.message),
    );
  } finally {
    prisma.novel.findUnique = original;
  }
});

test("automatic create-time resource recommendation keeps the selected model and attribution", async () => {
  const service = new NovelCreateResourceRecommendationService();
  const genre = { id: "g", name: "G", path: "G" };
  const mode = { id: "m", name: "M", path: "M" };
  service.loadOptions = async () => ({ genres: [genre], allGenres: [genre], storyModes: [mode], allStoryModes: [mode] });
  let received;
  service.recommendFromOptions = async input => {
    received = input;
    throw new Error("captured recommendation input");
  };
  await assert.rejects(service.resolveRequired({ provider: "openai", model: "selected-model", temperature: 0.7,
    stage: "novel_create_resource_resolve", entrypoint: "novel_create" }), /captured recommendation input/);
  assert.equal(received.provider, "openai");
  assert.equal(received.model, "selected-model");
  assert.equal(received.temperature, 0.7);
  assert.equal(received.stage, "novel_create_resource_resolve");
  assert.equal(received.entrypoint, "novel_create");
});
