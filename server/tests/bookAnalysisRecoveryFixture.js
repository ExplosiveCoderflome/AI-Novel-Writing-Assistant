const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-analysis-task-recovery-"));
process.env.AI_NOVEL_RUNTIME = "desktop";
process.env.DATABASE_URL = `file:${path.join(tempDir, "fixture.db").replaceAll("\\", "/")}`;
process.env.BOOK_ANALYSIS_NOTES_CONCURRENCY = "1";
process.env.BOOK_ANALYSIS_SECTION_CONCURRENCY = "1";

const { prisma } = require("../dist/db/prisma.js");
const { ensureRuntimeDatabaseReady } = require("../dist/db/runtimeMigrations.js");
const SECTION_KEYS = [
  "overview",
  "plot_structure",
  "timeline",
  "character_system",
  "worldbuilding",
  "themes",
  "style_technique",
  "market_highlights",
];

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createNoopDocumentChapterService() {
  return {
    ensureChaptersForVersion: async (documentVersionId) => ({
      documentVersionId,
      splitter: "single",
      chapters: [],
    }),
  };
}

async function createAnalysisFixture(options = {}) {
  const content = options.content ?? [
    "第一章 雪夜入局",
    "正文内容".repeat(80),
    "第二章 暗线浮现",
    "正文内容".repeat(80),
  ].join("\n\n");
  const document = await prisma.knowledgeDocument.create({
    data: { title: options.title ?? "拆书恢复用例", fileName: "recovery.txt" },
  });
  const version = await prisma.knowledgeDocumentVersion.create({
    data: {
      documentId: document.id,
      versionNumber: 1,
      content,
      contentHash: createHash("sha256").update(content).digest("hex"),
      charCount: content.length,
    },
  });
  await prisma.knowledgeDocument.update({
    where: { id: document.id },
    data: { activeVersionId: version.id, activeVersionNumber: 1 },
  });
  const analysis = await prisma.bookAnalysis.create({
    data: {
      documentId: document.id,
      documentVersionId: version.id,
      title: options.title ?? "拆书恢复用例 v1",
      status: options.status ?? "running",
      pendingManualRecovery: options.pendingManualRecovery ?? false,
      heartbeatAt: options.heartbeatAt ?? null,
      attemptCount: options.attemptCount ?? 0,
      maxAttempts: options.maxAttempts ?? 1,
      progress: options.progress ?? 0.5,
      lastError: options.lastError ?? null,
      lastRunAt: options.lastRunAt ?? null,
      ...(options.budgetTokens !== undefined ? { budgetTokens: options.budgetTokens } : {}),
      ...(options.usedTokens !== undefined ? { usedTokens: options.usedTokens } : {}),
      ...(options.reservedTokens !== undefined ? { reservedTokens: options.reservedTokens } : {}),
    },
  });

  const sectionsInput = options.sections ?? SECTION_KEYS.map((sectionKey, index) => ({
    sectionKey,
    title: sectionKey,
    sortOrder: index,
    status: "idle",
    frozen: false,
    aiContent: null,
    editedContent: null,
  }));

  await prisma.bookAnalysisSection.createMany({
    data: sectionsInput.map((section, index) => ({
      analysisId: analysis.id,
      sectionKey: section.sectionKey,
      title: section.title ?? section.sectionKey,
      sortOrder: section.sortOrder ?? index,
      status: section.status ?? "idle",
      frozen: section.frozen ?? false,
      aiContent: section.aiContent ?? null,
      editedContent: section.editedContent ?? null,
      structuredDataJson: section.structuredDataJson ?? null,
    })),
  });

  return { document, version, analysis };
}

async function waitForCondition(predicate, timeoutMs = 3000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("Timed out waiting for condition.");
}

test.before(() => ensureRuntimeDatabaseReady());
test.after(() => prisma.$disconnect());

module.exports = { prisma, SECTION_KEYS, createAnalysisFixture, createDeferred, createNoopDocumentChapterService, waitForCondition };
