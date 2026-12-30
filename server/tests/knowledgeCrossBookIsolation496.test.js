const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PrismaClient } = require("@prisma/client");
const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

let prisma;
let originalPrisma;
let tempDir;

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-isolation-496-"));
  const url = initializeTemporarySqliteDatabase(tempDir, "fixture.db", { autoCleanup: true });
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) });
  const prismaModule = require("../dist/db/prisma");
  originalPrisma = prismaModule.prisma;
  prismaModule.prisma = prisma;
});

test.after(async () => {
  if (originalPrisma) {
    require("../dist/db/prisma").prisma = originalPrisma;
  }
  await prisma?.$disconnect();
  if (tempDir) {
    assert.equal(fs.realpathSync(path.dirname(tempDir)), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(tempDir).startsWith("rag-isolation-496-"));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

async function createDocWithVersion({ id, title, content, status = "enabled" }) {
  await prisma.knowledgeDocument.create({
    data: {
      id,
      title,
      fileName: `${id}.txt`,
      status,
      activeVersionNumber: 1,
    },
  });
  const version = await prisma.knowledgeDocumentVersion.create({
    data: {
      id: `${id}-v1`,
      documentId: id,
      versionNumber: 1,
      content,
      contentHash: `${id}-hash`,
      charCount: content.length,
    },
  });
  await prisma.knowledgeDocument.update({
    where: { id },
    data: { activeVersionId: version.id },
  });
}

test("cross-book isolation (#496): bound docs never leak into unbound books while shared unbound and associated-world docs remain accessible", async () => {
  const { resolveKnowledgeDocumentIds } = require("../dist/services/knowledge/common");
  const { HybridRetrievalService } = require("../dist/services/rag/HybridRetrievalService");
  const { NovelReferenceService } = require("../dist/services/novel/NovelReferenceService");

  const world1 = await prisma.world.create({
    data: { id: "world-1", name: "沧澜界" },
  });
  const world2 = await prisma.world.create({
    data: { id: "world-2", name: "星渊界" },
  });
  const bookA = await prisma.novel.create({
    data: { id: "book-a", title: "作品A" },
  });
  const bookB = await prisma.novel.create({
    data: { id: "book-b", title: "作品B" },
  });
  const bookC = await prisma.novel.create({
    data: { id: "book-c", title: "作品C", worldId: world1.id },
  });

  await createDocWithVersion({
    id: "doc-a-private",
    title: "作品A专属设定",
    content: "作品A专属秘密口诀：玄冥剑宗",
  });
  await createDocWithVersion({
    id: "doc-world-1",
    title: "沧澜界通史",
    content: "沧澜界灵气潮汐规则",
  });
  await createDocWithVersion({
    id: "doc-world-2",
    title: "星渊界秘史",
    content: "星渊界专属禁术",
  });
  await createDocWithVersion({
    id: "doc-shared-global",
    title: "通用写法与公共资料",
    content: "公共参考资料：三幕式推进节奏",
  });
  await createDocWithVersion({
    id: "doc-shared-disabled",
    title: "已停用公共资料",
    content: "不应被召回",
    status: "disabled",
  });

  await prisma.knowledgeBinding.createMany({
    data: [
      { targetType: "novel", targetId: bookA.id, documentId: "doc-a-private" },
      { targetType: "world", targetId: world1.id, documentId: "doc-world-1" },
      { targetType: "world", targetId: world2.id, documentId: "doc-world-2" },
    ],
  });

  // 1. Book A has explicit binding -> only its bound doc
  const bookADocs = await resolveKnowledgeDocumentIds({ targetType: "novel", targetId: bookA.id });
  assert.deepEqual(bookADocs, ["doc-a-private"]);

  // 2. Book B has no binding and no world -> only unbound enabled shared docs (never Book A or World 1/2 docs)
  const bookBDocs = await resolveKnowledgeDocumentIds({ targetType: "novel", targetId: bookB.id });
  assert.deepEqual(bookBDocs, ["doc-shared-global"]);

  // 3. Book C has no novel binding but belongs to World 1 -> inherits World 1's bound doc from DB
  const bookCDocsImplicit = await resolveKnowledgeDocumentIds({ targetType: "novel", targetId: bookC.id });
  assert.deepEqual(bookCDocsImplicit, ["doc-world-1"]);

  // 4. Unscoped global search still sees all enabled documents
  const globalDocs = await resolveKnowledgeDocumentIds({});
  assert.deepEqual(globalDocs.sort(), ["doc-a-private", "doc-shared-global", "doc-world-1", "doc-world-2"]);

  // 5. Explicit knowledgeDocumentIds selection remains honored
  const explicitDocs = await resolveKnowledgeDocumentIds({
    targetType: "novel",
    targetId: bookB.id,
    knowledgeDocumentIds: ["doc-a-private"],
  });
  assert.deepEqual(explicitDocs, ["doc-a-private"]);

  // 6. NovelReferenceService respects the same isolation boundaries
  const refService = new NovelReferenceService();
  const bookBRefs = await refService.resolveKnowledgeContentsForNovel(bookB.id);
  assert.deepEqual(bookBRefs.map((item) => item.id), ["doc-shared-global"]);
  const bookCRefs = await refService.resolveKnowledgeContentsForNovel(bookC.id);
  assert.deepEqual(bookCRefs.map((item) => item.id), ["doc-world-1"]);

  // 7. HybridRetrievalService.describeReadSources matches the exact same resolved documents
  const hybrid = new HybridRetrievalService({}, {});
  const bookBSources = await hybrid.describeReadSources({ novelId: bookB.id });
  assert.deepEqual(bookBSources.documents, ["doc-shared-global"]);
  const bookCSources = await hybrid.describeReadSources({ novelId: bookC.id });
  assert.deepEqual(bookCSources.documents, ["doc-world-1"]);
  const bookASources = await hybrid.describeReadSources({ novelId: bookA.id });
  assert.deepEqual(bookASources.documents, ["doc-a-private"]);

  // 8. Boundary (#496): mismatched caller-supplied worldId must NEVER leak another world's private documents
  const bookBWithForeignWorld = await resolveKnowledgeDocumentIds({
    targetType: "novel",
    targetId: bookB.id,
    worldId: world1.id,
  });
  assert.deepEqual(bookBWithForeignWorld, ["doc-shared-global"]);
  const bookBSourcesWithForeignWorld = await hybrid.describeReadSources({
    novelId: bookB.id,
    worldId: world1.id,
  });
  assert.deepEqual(bookBSourcesWithForeignWorld.documents, ["doc-shared-global"]);

  // Book C belongs to World 1, so passing World 2 still resolves only World 1's docs (never World 2's docs)
  const bookCSourcesWithForeignWorld = await hybrid.describeReadSources({
    novelId: bookC.id,
    worldId: world2.id,
  });
  assert.deepEqual(bookCSourcesWithForeignWorld.documents, ["doc-world-1"]);

  // Direct world-scoped query without novelId still resolves that world's bound documents
  const world2DirectSources = await hybrid.describeReadSources({ worldId: world2.id });
  assert.deepEqual(world2DirectSources.documents, ["doc-world-2"]);
});
