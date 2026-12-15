const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { performance } = require("node:perf_hooks");
const express = require("express");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "v2-stage1-workspace-status-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const {
  hasChapterProse,
  isChapterContentUnloaded,
} = require("@ai-novel/shared/types/director/workspaceStatus");
const { prisma } = require("../../dist/db/prisma");
const { errorHandler } = require("../../dist/middleware/errorHandler");
const { mountDirectorNext } = require("../../dist/modules/director/http");
const {
  readDirectorWorkspace,
  readDirectorWorkspaceDelta,
  readDirectorWorkspaceStatus,
} = require("../../dist/app/director/workspace");
const { readNovelBookProgress } = require("../../dist/services/novel/catalog/queries/NovelBookProgressQuery");
const { ManualChapterStore } = require("../../dist/services/novel/chapterEditor/persistence/ManualChapterStore");
const { MANUAL_CHAPTER_SYNC_TYPE } = require("../../dist/services/novel/chapterEditor/synchronization/ManualChapterSyncStore");
const { seedBookWithVolumes } = require("./issue415VolumeFixture.cjs");

test.after(async () => {
  await prisma.$disconnect();
});

test("T02 contract helpers distinguish loaded, unloaded, empty, and legacy chapter shapes", () => {
  assert.equal(hasChapterProse({ hasContent: true, contentAvailability: "loaded", content: "正文" }), true);
  assert.equal(hasChapterProse({ hasContent: true, contentAvailability: "unloaded", content: null }), true);
  assert.equal(hasChapterProse({ hasContent: false, contentAvailability: "empty", content: null }), false);
  assert.equal(hasChapterProse({ contentAvailability: "unloaded", content: null }), true);
  assert.equal(hasChapterProse({ contentAvailability: "empty", content: "   " }), false);
  assert.equal(hasChapterProse({ content: "旧客户端正文" }), true);
  assert.equal(hasChapterProse({ content: "   \n\t " }), false);
  assert.equal(hasChapterProse({ content: null }), false);

  assert.equal(isChapterContentUnloaded({ hasContent: true, contentAvailability: "unloaded", content: null }), true);
  assert.equal(isChapterContentUnloaded({ hasContent: true, content: null }), true);
  assert.equal(isChapterContentUnloaded({ hasContent: true, contentAvailability: "loaded", content: "正文" }), false);
  assert.equal(isChapterContentUnloaded({ hasContent: false, contentAvailability: "empty", content: null }), false);
});

test("T01 + T02: unified status, workspace projection, and book progress agree across empty, locked, manuscript-project, and paused books", async () => {
  const store = new ManualChapterStore();

  // 1. Standard V2 book with written, empty, whitespace-only, edited, and locked chapters + paused manual recovery run
  const { novel, chapters } = await seedBookWithVolumes("t02-mixed-states");
  await prisma.chapter.update({ where: { id: chapters[0].id }, data: { content: "第一章完整正文内容。" } });
  await prisma.chapter.update({ where: { id: chapters[1].id }, data: { content: "   \n\t\u3000\u00a0  " } });
  await prisma.chapter.update({ where: { id: chapters[2].id }, data: { content: "" } });
  const lockedChapter = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 4,
      title: "第四章人工锁定",
      content: "作者亲笔定稿正文。",
      chapterStatus: "completed",
      generationState: "approved",
      humanEditedAt: new Date("2026-12-15T01:00:00.000Z"),
    },
  });
  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId: novel.id,
      chapterId: lockedChapter.id,
      contentHash: "locked-check-hash",
      artifactType: MANUAL_CHAPTER_SYNC_TYPE,
      syncMode: "manual",
      status: "succeeded",
    },
  });

  // Seed a paused director run to prove read-only status/delta/workspace probes never clear pause state
  const runId = `run-paused-${novel.id}`;
  await prisma.directorNextRun.create({
    data: {
      id: runId,
      novelId: novel.id,
      driver: "auto",
      planVersion: "v2",
      contractJson: JSON.stringify({
        runId,
        novelId: novel.id,
        executionEpoch: 0,
        launchInput: { storyInput: "悬疑开篇" },
      }),
      control: {
        create: {
          novelId: novel.id,
          status: "paused",
          version: 3,
          cursorStepId: "chapter_4",
          pauseJson: JSON.stringify({ kind: "manual_recovery", reason: "quality_first" }),
        },
      },
    },
  });

  const [status, workspace, progressMap] = await Promise.all([
    readDirectorWorkspaceStatus(novel.id),
    readDirectorWorkspace(novel.id),
    readNovelBookProgress([{
      id: novel.id,
      directorVersion: "v2",
      directorEpoch: 0,
      narrativeForm: "long_novel",
      estimatedChapterCount: 30,
    }]),
  ]);

  const progress = progressMap.get(novel.id);
  assert.equal(status.chapterCount, 4);
  assert.equal(status.writtenChapterCount, undefined, "Pure status probe must not scan prose to compute writtenChapterCount");
  assert.equal(status.totalWordCount, undefined, "Pure status probe must not scan prose to compute totalWordCount");
  assert.equal(workspace.revision.writtenChapterCount, 2, "Full workspace uses exact JS .trim() for writtenChapterCount (full-width space & NBSP count as empty)");
  assert.equal(workspace.chapters.filter(hasChapterProse).length, 2);
  assert.ok(progress && progress.writtenChapters >= 2);
  assert.equal(status.directorVersion, "v2");
  assert.equal(status.directorEpoch, 0);
  assert.equal(status.directorStatus, "paused");
  assert.equal(status.activeRunId, runId);
  assert.equal(workspace.novel.directorVersion, "v2");
  assert.equal(workspace.novel.directorEpoch, 0);
  assert.equal(workspace.novel.activeManuscriptProjectId, null);

  // Verify T02 per-chapter fields
  const ch1 = workspace.chapters.find((item) => item.id === chapters[0].id);
  const ch2 = workspace.chapters.find((item) => item.id === chapters[1].id);
  const ch3 = workspace.chapters.find((item) => item.id === chapters[2].id);
  const ch4 = workspace.chapters.find((item) => item.id === lockedChapter.id);
  assert.equal(ch1?.hasContent, true);
  assert.equal(ch1?.contentAvailability, "loaded");
  assert.ok(ch1?.contentHash);
  assert.ok(ch1?.contentVersion);
  assert.equal(ch2?.hasContent, false);
  assert.equal(ch2?.contentAvailability, "empty");
  assert.equal(ch2?.contentHash, null);
  assert.equal(ch3?.hasContent, false);
  assert.equal(ch3?.contentAvailability, "empty");
  assert.equal(ch4?.hasContent, true);
  assert.equal(ch4?.contentAvailability, "loaded");

  // Paused director control row must remain untouched after reads
  const controlAfter = await prisma.directorNextRunControl.findUniqueOrThrow({ where: { runId } });
  assert.equal(controlAfter.status, "paused");
  assert.equal(controlAfter.version, 3);

  // 2. Active ManuscriptProject book: only active units count, and workspace must not double-fetch legacy chapters
  const msNovel = await prisma.novel.create({
    data: {
      title: "T02 原稿工作区样书",
      directorVersion: "v2",
      directorEpoch: 2,
      estimatedChapterCount: 10,
      narrativeForm: "long_novel",
    },
  });
  const msChActive = await prisma.chapter.create({
    data: { novelId: msNovel.id, order: 1, title: "有效稿本第一章", content: "有效稿本正文。" },
  });
  const msChArchived = await prisma.chapter.create({
    data: { novelId: msNovel.id, order: 2, title: "已停用旧稿第二章", content: "停用稿本不应计入。" },
  });
  const msProject = await prisma.manuscriptProject.create({
    data: {
      novel: { connect: { id: msNovel.id } },
      narrativeForm: "long_novel",
      status: "active",
      units: {
        create: [
          {
            displayOrder: 1,
            originalTitle: "有效稿本第一章",
            status: "active",
            chapterId: msChActive.id,
            sourceRangesJson: "[]",
          },
          {
            displayOrder: 2,
            originalTitle: "已停用旧稿第二章",
            status: "archived",
            chapterId: msChArchived.id,
            sourceRangesJson: "[]",
          },
        ],
      },
    },
  });

  // Guard against double-fetching novel.chapters when manuscriptProject exists
  const origNovelFindUnique = prisma.novel.findUnique;
  let includedLegacyChaptersForManuscript = false;
  prisma.novel.findUnique = function guardedFindUnique(args) {
    if (args?.where?.id === msNovel.id && args?.include?.chapters) {
      includedLegacyChaptersForManuscript = true;
    }
    return origNovelFindUnique.call(this, args);
  };
  let msWorkspace;
  let msStatus;
  try {
    [msStatus, msWorkspace] = await Promise.all([
      readDirectorWorkspaceStatus(msNovel.id),
      readDirectorWorkspace(msNovel.id),
    ]);
  } finally {
    prisma.novel.findUnique = origNovelFindUnique;
  }

  assert.equal(includedLegacyChaptersForManuscript, false, "ManuscriptProject workspace must not double-query legacy novel.chapters");
  assert.equal(msStatus.activeManuscriptProjectId, msProject.id);
  assert.equal(msStatus.directorEpoch, 2);
  assert.equal(msStatus.chapterCount, 1);
  assert.equal(msStatus.writtenChapterCount, undefined);
  assert.equal(msWorkspace.revision.writtenChapterCount, 1);
  assert.equal(msWorkspace.chapters.length, 1);
  assert.equal(msWorkspace.chapters[0].id, msChActive.id);

  // Verify manual edit changes chaptersRevision & workspaceRevision
  const beforeEdit = await readDirectorWorkspaceStatus(novel.id);
  await new Promise((resolve) => setTimeout(resolve, 15));
  await store.updateChapter(novel.id, chapters[0].id, { content: "第一章更新后的正文内容，字数变长。" });
  const afterEdit = await readDirectorWorkspaceStatus(novel.id);
  assert.notEqual(afterEdit.chaptersRevision, beforeEdit.chaptersRevision);
  assert.notEqual(afterEdit.workspaceRevision, beforeEdit.workspaceRevision);
});

test("T03: 2,000-chapter book runs 30 unchanged delta refreshes with 0 prose chapters returned and 0 full-prose DB queries", async () => {
  // Seed both a 30-chapter small book and a 2,000-chapter long-form book (1,500 chars per chapter)
  const prose1500 = "林晚推开旧档室木门，窗外细雨斜打青砖，案头那封火漆信封的边角已被人轻轻启开。".repeat(38).slice(0, 1500);

  async function seedBookWithChapterCount(title, count) {
    const novel = await prisma.novel.create({
      data: {
        title,
        directorVersion: "v2",
        estimatedChapterCount: count,
        narrativeForm: "long_novel",
      },
    });
    const rows = Array.from({ length: count }, (_, idx) => ({
      novelId: novel.id,
      order: idx + 1,
      title: `第 ${idx + 1} 章`,
      content: prose1500,
      chapterStatus: "completed",
      generationState: "approved",
    }));
    // Batch createMany in chunks of 500 for fast SQLite insertion
    for (let offset = 0; offset < rows.length; offset += 500) {
      await prisma.chapter.createMany({ data: rows.slice(offset, offset + 500) });
    }
    return novel;
  }

  const smallNovel = await seedBookWithChapterCount("T03 三十章对照小书", 30);
  const longNovel = await seedBookWithChapterCount("T03 两千章长篇样本", 2000);

  // Baseline full read on 2,000-chapter book
  const fullStart = performance.now();
  const fullWorkspace = await readDirectorWorkspace(longNovel.id);
  const fullMs = performance.now() - fullStart;
  const fullBytes = Buffer.byteLength(JSON.stringify(fullWorkspace), "utf8");
  assert.equal(fullWorkspace.chapters.length, 2000);
  assert.ok(fullBytes > 8_000_000, `Expected 2,000-chapter full payload > 8MB, got ${fullBytes}`);
  assert.ok(fullWorkspace.revision?.workspaceRevision);

  // Spy on ALL Prisma model queries AND raw SQL queries during 30 unchanged refreshes
  const origChapterFindMany = prisma.chapter.findMany;
  const origSegmentFindMany = prisma.shortStorySegment.findMany;
  const origNovelFindUnique = prisma.novel.findUnique;
  const origQueryRaw = prisma.$queryRaw;
  const origQueryRawUnsafe = prisma.$queryRawUnsafe;
  let fullProseQueriesDuringRefresh = 0;
  let rawSqlQueriesDuringRefresh = 0;
  prisma.chapter.findMany = function spyChapterFindMany(args) {
    if (!args?.select || args.select.content) {
      fullProseQueriesDuringRefresh += 1;
    }
    return origChapterFindMany.call(this, args);
  };
  prisma.shortStorySegment.findMany = function spySegmentFindMany(args) {
    if (!args?.select || args.select.content) {
      fullProseQueriesDuringRefresh += 1;
    }
    return origSegmentFindMany.call(this, args);
  };
  prisma.novel.findUnique = function spyNovelFindUnique(args) {
    if (args?.include?.chapters) {
      fullProseQueriesDuringRefresh += 1;
    }
    return origNovelFindUnique.call(this, args);
  };
  prisma.$queryRaw = function spyQueryRaw(...args) {
    rawSqlQueriesDuringRefresh += 1;
    return origQueryRaw.apply(this, args);
  };
  prisma.$queryRawUnsafe = function spyQueryRawUnsafe(...args) {
    rawSqlQueriesDuringRefresh += 1;
    return origQueryRawUnsafe.apply(this, args);
  };

  let maxDeltaBytes = 0;
  const deltaStart = performance.now();
  try {
    for (let i = 0; i < 30; i += 1) {
      const delta = await readDirectorWorkspaceDelta(longNovel.id, {
        knownRevision: fullWorkspace.revision.workspaceRevision,
      });
      assert.equal(delta.changed, false);
      assert.equal("workspace" in delta, false);
      assert.equal(delta.revision.chapterCount, 2000);
      assert.equal(delta.revision.writtenChapterCount, undefined);
      const bytes = Buffer.byteLength(JSON.stringify(delta), "utf8");
      if (bytes > maxDeltaBytes) maxDeltaBytes = bytes;
    }
  } finally {
    prisma.chapter.findMany = origChapterFindMany;
    prisma.shortStorySegment.findMany = origSegmentFindMany;
    prisma.novel.findUnique = origNovelFindUnique;
    prisma.$queryRaw = origQueryRaw;
    prisma.$queryRawUnsafe = origQueryRawUnsafe;
  }
  const deltaTotalMs = performance.now() - deltaStart;

  assert.equal(rawSqlQueriesDuringRefresh, 0, "Unchanged delta refresh must not run raw SQL scanning prose");
  assert.equal(fullProseQueriesDuringRefresh, 0, "Unchanged delta refresh must never query full chapter/segment prose");
  assert.ok(maxDeltaBytes < 2048, `Expected unchanged delta payload < 2KB, got ${maxDeltaBytes} bytes`);

  // Verify 30-chapter small book delta works cleanly too
  const smallFull = await readDirectorWorkspace(smallNovel.id);
  const smallDelta = await readDirectorWorkspaceDelta(smallNovel.id, {
    knownRevision: smallFull.revision.workspaceRevision,
  });
  assert.equal(smallDelta.changed, false);
  assert.equal(smallFull.revision.writtenChapterCount, 30);

  // Mutating a character changes materialsRevision -> delta returns changed: true
  await prisma.character.create({
    data: { novelId: smallNovel.id, name: "沈照", role: "配角" },
  });
  const afterCharDelta = await readDirectorWorkspaceDelta(smallNovel.id, {
    knownRevision: smallFull.revision.workspaceRevision,
  });
  assert.equal(afterCharDelta.changed, true);
  assert.notEqual(afterCharDelta.revision.materialsRevision, smallFull.revision.materialsRevision);
  assert.equal(afterCharDelta.workspace.materials.characters.length, 1);

  // Mutating a volume plan changes planningRevision -> delta returns changed: true
  await prisma.volumePlan.create({
    data: { novelId: smallNovel.id, sortOrder: 1, title: "第一卷" },
  });
  const afterVolDelta = await readDirectorWorkspaceDelta(smallNovel.id, {
    knownRevision: afterCharDelta.revision.workspaceRevision,
  });
  assert.equal(afterVolDelta.changed, true);
  assert.notEqual(afterVolDelta.revision.planningRevision, afterCharDelta.revision.planningRevision);

  console.info(
    `[T01/T03 benchmark] 2000ch full=${(fullBytes / 1_000_000).toFixed(3)}MB (${fullMs.toFixed(1)}ms) | `
      + `30x unchanged delta max=${maxDeltaBytes}B (avg ${(deltaTotalMs / 30).toFixed(1)}ms/req)`,
  );
});

test("T03 HTTP routes: /workspace, /workspace/status, and /workspace/delta preserve backward compatibility and delta behavior", async () => {
  const { novel, chapters } = await seedBookWithVolumes("t03-http-routes");

  const app = express();
  app.use(express.json());
  mountDirectorNext(app, {
    commandService: { execute: async () => ({}) },
    projectionService: { get: async () => ({}) },
    runRepository: {
      findActiveRunIdByNovel: async () => null,
      listRunIds: async () => [],
      getContract: async () => null,
      getControl: async () => null,
    },
    eventLog: { list: async () => [] },
    readWorkspace: readDirectorWorkspace,
    readWorkspaceStatus: readDirectorWorkspaceStatus,
    readWorkspaceDelta: readDirectorWorkspaceDelta,
  });
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // 1. Legacy /workspace returns full backward-compatible workspace + T02/T03 fields
    const fullRes = await fetch(`${base}/api/director-next/novels/${novel.id}/workspace`);
    assert.equal(fullRes.status, 200);
    const fullJson = await fullRes.json();
    assert.equal(fullJson.success, true);
    assert.equal(fullJson.data.novel.id, novel.id);
    assert.equal(fullJson.data.chapters.length, 3);
    assert.equal(fullJson.data.chapters[0].hasContent, true);
    assert.equal(fullJson.data.chapters[0].contentAvailability, "loaded");
    assert.ok(fullJson.data.revision?.workspaceRevision);

    // 2. /workspace/status returns lightweight revision without chapters array
    const statusRes = await fetch(`${base}/api/director-next/novels/${novel.id}/workspace/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.data.workspaceRevision, fullJson.data.revision.workspaceRevision);
    assert.equal("chapters" in statusJson.data, false);

    // 3. /workspace/delta with matching knownRevision returns changed: false
    const unchangedRes = await fetch(
      `${base}/api/director-next/novels/${novel.id}/workspace/delta?knownRevision=${encodeURIComponent(fullJson.data.revision.workspaceRevision)}`,
    );
    assert.equal(unchangedRes.status, 200);
    const unchangedJson = await unchangedRes.json();
    assert.equal(unchangedJson.data.changed, false);
    assert.equal("workspace" in unchangedJson.data, false);

    // 4. Modify chapter 1 -> /workspace/delta returns changed: true with updated workspace
    await new Promise((resolve) => setTimeout(resolve, 15));
    await prisma.chapter.update({
      where: { id: chapters[0].id },
      data: { content: "HTTP 路由测试修改后的第一章正文。" },
    });
    const changedRes = await fetch(
      `${base}/api/director-next/novels/${novel.id}/workspace/delta?knownRevision=${encodeURIComponent(fullJson.data.revision.workspaceRevision)}`,
    );
    assert.equal(changedRes.status, 200);
    const changedJson = await changedRes.json();
    assert.equal(changedJson.data.changed, true);
    assert.equal(changedJson.data.workspace.chapters[0].content, "HTTP 路由测试修改后的第一章正文。");
    assert.notEqual(changedJson.data.revision.workspaceRevision, fullJson.data.revision.workspaceRevision);
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("PR #421 review: workspaceRevision detects bound OutlineRevision drift, CharacterForwardAdjustment/StoryPlan changes, and gateJson content edits", async () => {
  const { createHash } = require("node:crypto");
  const { novel, chapters } = await seedBookWithVolumes("pr421-missed-sources");

  // 1. Seed a bound OutlineProject + OutlineRevision v1 + OutlineBookBinding
  const docV1 = {
    schemaVersion: 1,
    story: {
      nodeId: "story-1",
      title: "绑定独立大纲测试",
      premise: "初版核心梗概",
      synopsis: "初版简介",
      theme: "成长",
      tone: "悬疑",
      endingDirection: "反转收束",
    },
    volumes: [{
      nodeId: "v1",
      order: 1,
      title: "第一卷",
      planningDepth: "detailed",
      summary: "初版卷纲",
      chapterNodeIds: ["c1"],
    }],
    chapters: [{
      nodeId: "c1",
      volumeNodeId: "v1",
      order: 1,
      title: "第一章",
      planningDepth: "detailed",
      summary: "初版章纲",
      characterNodeIds: [],
      payoffNodeIds: [],
    }],
    characters: [],
    payoffs: [],
    facts: [],
  };
  const docV1Json = JSON.stringify(docV1);
  // Use canonical hash matching OutlineDocument hash or verify via OutlineProject currentVersion/revisionId
  const { outlineHash } = require("../../dist/modules/planning/outline/openBook/domain/mapping");
  const project = await prisma.outlineProject.create({
    data: {
      title: "绑定独立大纲测试",
      status: "active",
      boundNovelId: novel.id,
      currentVersion: 1,
    },
  });
  const rev1 = await prisma.outlineRevision.create({
    data: {
      projectId: project.id,
      version: 1,
      documentJson: docV1Json,
      sourceType: "manual",
    },
  });
  await prisma.outlineProject.update({
    where: { id: project.id },
    data: { currentRevisionId: rev1.id },
  });
  await prisma.outlineBookBinding.create({
    data: {
      id: `binding-${novel.id}`,
      projectId: project.id,
      revisionId: rev1.id,
      revisionVersion: 1,
      sourceDocumentHash: outlineHash(docV1),
      novelId: novel.id,
      requestKey: `req-${novel.id}`,
      requestHash: createHash("sha256").update(novel.id).digest("hex"),
      mappingSchemaVersion: 1,
      mappingJson: JSON.stringify({ volumes: [], chapters: [], characters: [], payoffs: [] }),
      policyVersion: 1,
      policyJson: JSON.stringify({ rules: [] }),
      postCreateStateJson: JSON.stringify({}),
    },
  });

  const initialFull = await readDirectorWorkspace(novel.id);
  assert.equal(initialFull.outlineBinding?.currentVersion, 1);
  assert.deepEqual(initialFull.outlineBinding?.sourceDifferences, []);

  // Edit the bound outline project to produce v2 revision -> delta MUST return changed: true with sourceDifferences
  const docV2 = {
    ...docV1,
    story: { ...docV1.story, premise: "修订后的新版核心梗概" },
    volumes: [{ ...docV1.volumes[0], title: "第一卷（已修订）" }],
  };
  const rev2 = await prisma.outlineRevision.create({
    data: {
      projectId: project.id,
      version: 2,
      parentRevisionId: rev1.id,
      documentJson: JSON.stringify(docV2),
      sourceType: "manual",
    },
  });
  await prisma.outlineProject.update({
    where: { id: project.id },
    data: { currentVersion: 2, currentRevisionId: rev2.id },
  });

  const afterOutlineEdit = await readDirectorWorkspaceDelta(novel.id, {
    knownRevision: initialFull.revision.workspaceRevision,
  });
  assert.equal(afterOutlineEdit.changed, true, "Editing a bound OutlineProject revision must invalidate workspaceRevision");
  assert.notEqual(afterOutlineEdit.revision.planningRevision, initialFull.revision.planningRevision);
  assert.equal(afterOutlineEdit.workspace.outlineBinding?.currentVersion, 2);
  assert.ok((afterOutlineEdit.workspace.outlineBinding?.sourceDifferences?.length ?? 0) > 0);

  // 2. CharacterForwardAdjustment & StoryPlan changes must invalidate workspaceRevision
  const char = await prisma.character.create({
    data: { novelId: novel.id, name: "林晚", role: "主角" },
  });
  const afterChar = await readDirectorWorkspaceDelta(novel.id, {
    knownRevision: afterOutlineEdit.revision.workspaceRevision,
  });
  assert.equal(afterChar.changed, true);

  await prisma.characterForwardAdjustment.create({
    data: {
      novelId: novel.id,
      characterId: char.id,
      revision: 1,
      effectiveFromChapterOrder: 2,
      beforeJson: JSON.stringify({ currentGoal: "旧目标" }),
      afterJson: JSON.stringify({ currentGoal: "新目标" }),
    },
  });
  const afterForwardAdj = await readDirectorWorkspaceDelta(novel.id, {
    knownRevision: afterChar.revision.workspaceRevision,
  });
  assert.equal(afterForwardAdj.changed, true, "CharacterForwardAdjustment must invalidate reviewRevision");
  assert.notEqual(afterForwardAdj.revision.reviewRevision, afterChar.revision.reviewRevision);

  await prisma.storyPlan.create({
    data: {
      novelId: novel.id,
      chapterId: chapters[1].id,
      level: "chapter",
      title: "第二章计划",
      objective: "推进调查",
      participantsJson: JSON.stringify([char.id]),
    },
  });
  const afterStoryPlan = await readDirectorWorkspaceDelta(novel.id, {
    knownRevision: afterForwardAdj.revision.workspaceRevision,
  });
  assert.equal(afterStoryPlan.changed, true, "StoryPlan update must invalidate planningRevision");
  assert.notEqual(afterStoryPlan.revision.planningRevision, afterForwardAdj.revision.planningRevision);

  // 3. gateJson content change (while remaining non-null) must invalidate reviewRevision
  const runId = `run-gate-${novel.id}`;
  await prisma.directorNextRun.create({
    data: {
      id: runId,
      novelId: novel.id,
      driver: "assisted",
      planVersion: "v2",
      contractJson: JSON.stringify({ runId, novelId: novel.id, executionEpoch: 0, launchInput: { storyInput: "x" } }),
      control: {
        create: {
          novelId: novel.id,
          status: "waiting_gate",
          version: 1,
          gateJson: JSON.stringify({ gateId: "g1", artifactTypes: ["volume_strategy"] }),
        },
      },
    },
  });
  const afterGate1 = await readDirectorWorkspaceDelta(novel.id, {
    knownRevision: afterStoryPlan.revision.workspaceRevision,
  });
  assert.equal(afterGate1.changed, true);

  await prisma.directorNextRunControl.update({
    where: { runId },
    data: {
      gateJson: JSON.stringify({ gateId: "g2", artifactTypes: ["chapter_task_sheet"] }),
    },
  });
  const afterGate2 = await readDirectorWorkspaceDelta(novel.id, {
    knownRevision: afterGate1.revision.workspaceRevision,
  });
  assert.equal(afterGate2.changed, true, "Changing gateJson contents must invalidate reviewRevision");
  assert.notEqual(afterGate2.revision.reviewRevision, afterGate1.revision.reviewRevision);
});
