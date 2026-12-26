require("../../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../../dist/db/prisma.js");
const { readDirectorWorkspace } = require("../../dist/app/director/workspace.js");
const { buildDirectorStartFallbackStoryDraft } = require("@ai-novel/shared/types/director/startFallbackDraft");

async function cleanup(novelId, genreId, modeId, sourceNovelId) {
  await prisma.storyMacroPlan.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
  if (sourceNovelId) await prisma.novel.deleteMany({ where: { id: sourceNovelId } });
  if (genreId) await prisma.novelGenre.deleteMany({ where: { id: genreId } });
  if (modeId) await prisma.novelStoryMode.deleteMany({ where: { id: modeId } });
}

test("#641 empty description yields editable fallback draft and setupSummary without mutating Novel.description", async () => {
  const novelId = "n-641-empty";
  const sourceNovelId = "n-641-source";
  const genreId = "g-641";
  const modeId = "m-641";
  await cleanup(novelId, genreId, modeId, sourceNovelId);

  await prisma.novelGenre.create({ data: { id: genreId, name: "悬疑惊悚" } });
  await prisma.novelStoryMode.create({ data: { id: modeId, name: "线索推理", profileJson: "{}" } });
  await prisma.novel.create({ data: { id: sourceNovelId, title: "前作旧案", directorVersion: "v2" } });
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "雨夜档案",
      description: null,
      directorVersion: "v2",
      genreId,
      primaryStoryModeId: modeId,
      sourceNovelId,
      writingMode: "continuation",
      projectMode: "co_pilot",
      aiFreedom: "medium",
      narrativePov: "third_person",
      pacePreference: "balanced",
      emotionIntensity: "high",
      styleTone: "冷峻克制",
      targetAudience: "喜欢硬核悬疑的读者",
      bookSellingPoint: "每份档案都隐藏被篡改的一行字",
      competingFeel: "比传统刑侦更重心理压迫",
      first30ChapterPromise: "前30章揭开第一起失踪案真相",
      estimatedChapterCount: 120,
      defaultChapterLength: 2600,
      writingPlatform: "qidian_male",
      writingPlatformSnapshotJson: JSON.stringify({ label: "起点男频" }),
    },
  });

  try {
    const workspace = await readDirectorWorkspace(novelId);
    assert.equal(workspace.storyInputSource, "auto_draft");
    assert.ok(workspace.fallbackStoryInput);
    assert.match(workspace.fallbackStoryInput, /雨夜档案/);
    assert.match(workspace.fallbackStoryInput, /悬疑惊悚/);
    assert.match(workspace.fallbackStoryInput, /线索推理/);
    assert.match(workspace.fallbackStoryInput, /前作旧案/);
    assert.match(workspace.fallbackStoryInput, /硬核悬疑/);
    assert.match(workspace.fallbackStoryInput, /冷峻克制/);

    assert.equal(workspace.setupSummary.genreName, "悬疑惊悚");
    assert.equal(workspace.setupSummary.primaryStoryModeName, "线索推理");
    assert.equal(workspace.setupSummary.estimatedChapterCount, 120);
    assert.equal(workspace.setupSummary.defaultChapterLength, 2600);
    assert.equal(workspace.setupSummary.aiFreedom, "medium");
    assert.equal(workspace.setupSummary.projectMode, "co_pilot");
    assert.equal(workspace.setupSummary.worldName, null);
    assert.equal(workspace.setupSummary.continuationSourceLabel, "前作旧案");
    assert.equal(workspace.setupSummary.writingPlatformLabel, "起点男频");

    // Must NOT write back to Novel.description
    const saved = await prisma.novel.findUnique({ where: { id: novelId }, select: { description: true } });
    assert.equal(saved.description, null);
  } finally {
    await cleanup(novelId, genreId, modeId, sourceNovelId);
  }
});

test("#641 book with existing description or storyMacroPlan.storyInput keeps exact saved text", async () => {
  const novelId = "n-641-desc";
  await cleanup(novelId);
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "已有简介样书",
      description: "作者亲自写好的简介内容。",
      directorVersion: "v2",
    },
  });

  try {
    const workspace = await readDirectorWorkspace(novelId);
    assert.equal(workspace.storyInputSource, "saved");
    assert.equal(workspace.fallbackStoryInput, null);
    assert.equal(workspace.continuationStoryInput, "作者亲自写好的简介内容。");

    const enDraft = buildDirectorStartFallbackStoryDraft({
      title: "Rain Archive",
      writingLanguage: "en",
      setupSummary: {
        ...workspace.setupSummary,
        genreName: "Mystery",
        primaryStoryModeName: "Investigation",
      },
    });
    assert.match(enDraft, /Rain Archive/);
    assert.match(enDraft, /Mystery/);
    assert.match(enDraft, /Investigation/);
  } finally {
    await cleanup(novelId);
  }
});
