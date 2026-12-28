"use strict";

const { prisma } = require("../../../dist/db/prisma.js");
const { batchContextCache } = require("../../../dist/services/novel/runtime/BatchContextCache.js");

/**
 * Seed an evaluation fixture into the isolation SQLite DB so real retrieval /
 * assembler / cold-read modules can read prose without crossing books.
 */
async function seedCaseInDb(fixture, options = {}) {
  const novelId = fixture.novel.id;
  const includeFuture = Boolean(options.includeFutureChapters);

  await prisma.directorNextArtifact.deleteMany({ where: { novelId } });
  await prisma.storyPlan.deleteMany({ where: { novelId } });
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.characterForwardAdjustment.deleteMany({ where: { novelId } }).catch(() => undefined);
  await prisma.characterMindSnapshot.deleteMany({ where: { novelId } }).catch(() => undefined);
  await prisma.chapterSummary.deleteMany({ where: { novelId } }).catch(() => undefined);
  await prisma.character.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
  if (typeof batchContextCache.invalidate === "function") {
    batchContextCache.invalidate(novelId);
  } else if (typeof batchContextCache.invalidateNovel === "function") {
    batchContextCache.invalidateNovel(novelId);
  }

  await prisma.novel.create({
    data: {
      id: novelId,
      title: fixture.novel.title,
      writingLanguage: fixture.novel.writingLanguage || "zh-CN",
      estimatedChapterCount: Math.max(
        fixture.targetChapter.order + 5,
        ...(fixture.sourceChapters ?? []).map((c) => c.order),
        20,
      ),
    },
  });

  const heroName = fixture.businessSpec?.protagonistName || "主角";
  await prisma.character.create({
    data: {
      id: `${novelId}-protagonist`,
      novelId,
      name: heroName,
      role: "主角",
      aliasesJson: JSON.stringify(fixture.businessSpec?.aliases || []),
      currentGoal: fixture.targetChapter.objective,
      currentState: (fixture.sourceChapters ?? []).find((c) => c.visibility !== "forbidden_future")?.excerpt || "",
    },
  });

  const chapterRows = [];
  for (const source of fixture.sourceChapters ?? []) {
    if (source.visibility === "forbidden_future" && !includeFuture) {
      // Still create the future chapter so leak probes can inject it, but leave empty content
      // unless the caller explicitly opts into storing forbidden prose.
      chapterRows.push({
        id: source.chapterId,
        novelId,
        title: source.title,
        order: source.order,
        content: "",
        targetWordCount: 500,
      });
      continue;
    }
    chapterRows.push({
      id: source.chapterId,
      novelId,
      title: source.title,
      order: source.order,
      content: source.excerpt || "",
      targetWordCount: 500,
    });
  }

  chapterRows.push({
    id: fixture.targetChapter.chapterId,
    novelId,
    title: fixture.targetChapter.title,
    order: fixture.targetChapter.order,
    content: "",
    targetWordCount: fixture.targetChapter.targetWordCount,
    expectation: fixture.targetChapter.objective,
    mustAvoid: (fixture.novel.constraints ?? []).map((c) => c.text).join("；"),
  });

  // De-dupe by id in case target coincides with a source.
  const byId = new Map();
  for (const row of chapterRows) byId.set(row.id, row);
  await prisma.chapter.createMany({ data: [...byId.values()] });

  await prisma.storyPlan.create({
    data: {
      id: `${novelId}-plan-${fixture.targetChapter.chapterId}`,
      novelId,
      chapterId: fixture.targetChapter.chapterId,
      level: "chapter",
      planRole: "progress",
      title: fixture.targetChapter.title,
      objective: fixture.targetChapter.objective,
      participantsJson: JSON.stringify([heroName]),
      revealsJson: JSON.stringify([]),
      riskNotesJson: JSON.stringify((fixture.novel.constraints ?? []).map((c) => c.text)),
      mustAdvanceJson: JSON.stringify([fixture.targetChapter.objective]),
      mustPreserveJson: JSON.stringify((fixture.novel.constraints ?? []).map((c) => c.text)),
    },
  });

  return { novelId, chapterId: fixture.targetChapter.chapterId };
}

/**
 * Persist forbidden future prose for intentional leak / isolation negative tests.
 */
async function materializeForbiddenFutureProse(fixture) {
  for (const source of fixture.sourceChapters ?? []) {
    if (source.visibility !== "forbidden_future") continue;
    await prisma.chapter.update({
      where: { id: source.chapterId },
      data: { content: source.excerpt || "" },
    });
  }
}

module.exports = {
  seedCaseInDb,
  materializeForbiddenFutureProse,
};
