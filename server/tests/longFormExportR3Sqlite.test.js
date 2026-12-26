require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const { novelExportService } = require("../dist/modules/export/novelExport.service.js");

async function cleanupNovel(novelId) {
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("R3 Long-Form Export Integrity: 180-chapter 500,000+ char novel exports consistently across TXT, Markdown, JSON, and ZIP without truncation or credential leakage", async () => {
  const novelId = "r3-export-180ch-500k";
  await cleanupNovel(novelId);

  const CHAPTER_COUNT = 180;
  // Build deterministic ~3,000-char prose per chapter => ~540,000+ chars total across 180 chapters!
  const bodyBlock = "青石巷的梅雨连下了三天，旧邮局木门在风里轻轻作响，林舟对照着十年前的汇款单与旧门牌编号，逐页核对每一个时间戳与人名记录，不放过任何一处细微出入。".repeat(45);
  assert.ok(bodyBlock.length >= 2800);

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "五十四万字长篇导出验收样本",
      description: "用于验证 180 章超过 50 万字在 TXT / Markdown / JSON / ZIP 四种格式下的顺序、首尾与完整性。",
      writingLanguage: "zh-CN",
      narrativeForm: "long_novel",
    },
  });

  const chapterRows = [];
  for (let order = 1; order <= CHAPTER_COUNT; order += 1) {
    const startSentinel = `[CH_${String(order).padStart(3, "0")}_START]`;
    const endSentinel = `[CH_${String(order).padStart(3, "0")}_END]`;
    chapterRows.push({
      id: `${novelId}-c${order}`,
      novelId,
      order,
      title: `长篇测试章${order}`,
      content: `${startSentinel}\n${bodyBlock}\n${endSentinel}`,
    });
  }
  await prisma.chapter.createMany({ data: chapterRows });

  const expectedTotalChars = chapterRows.reduce((sum, ch) => sum + ch.content.length, 0);
  assert.ok(expectedTotalChars >= 500_000, `expected >= 500,000 chars, got ${expectedTotalChars}`);

  try {
    // 1. TXT export
    const txtRes = await novelExportService.buildExportContent(novelId, "txt", "full");
    assert.equal(typeof txtRes.content, "string");
    assert.ok(txtRes.content.length >= 500_000);
    assert.ok(txtRes.content.includes("[CH_001_START]"));
    assert.ok(txtRes.content.includes("[CH_001_END]"));
    assert.ok(txtRes.content.includes("[CH_090_START]"));
    assert.ok(txtRes.content.includes("[CH_180_START]"));
    assert.ok(txtRes.content.includes("[CH_180_END]"));
    assert.ok(txtRes.content.indexOf("[CH_001_START]") < txtRes.content.indexOf("[CH_090_START]"));
    assert.ok(txtRes.content.indexOf("[CH_090_START]") < txtRes.content.indexOf("[CH_180_START]"));
    assert.ok(!txtRes.content.includes("DEEPSEEK_API_KEY"));
    assert.ok(!txtRes.content.includes("OPENAI_API_KEY"));

    // 2. Markdown export
    const mdRes = await novelExportService.buildExportContent(novelId, "markdown", "full");
    assert.equal(typeof mdRes.content, "string");
    assert.ok(mdRes.content.length >= 500_000);
    assert.ok(mdRes.content.includes("[CH_001_START]"));
    assert.ok(mdRes.content.includes("[CH_180_END]"));
    assert.ok(mdRes.content.indexOf("[CH_001_START]") < mdRes.content.indexOf("[CH_180_START]"));

    // 3. JSON export
    const jsonRes = await novelExportService.buildExportContent(novelId, "json", "full");
    assert.equal(typeof jsonRes.content, "string");
    const parsed = JSON.parse(jsonRes.content);
    const exportedChapters = parsed.data?.chapter?.chapters ?? [];
    assert.equal(exportedChapters.length, CHAPTER_COUNT, "JSON export must preserve exact 180 chapters");
    assert.equal(exportedChapters[0].order, 1);
    assert.equal(exportedChapters[CHAPTER_COUNT - 1].order, CHAPTER_COUNT);
    assert.ok(exportedChapters[0].content.includes("[CH_001_START]"));
    assert.ok(exportedChapters[CHAPTER_COUNT - 1].content.includes("[CH_180_END]"));
    // Verify strict monotonic chapter ordering 1..180
    for (let i = 0; i < CHAPTER_COUNT; i += 1) {
      assert.equal(exportedChapters[i].order, i + 1);
    }

    // 4. ZIP archive export
    const zipRes = await novelExportService.buildExportContent(novelId, "zip", "full");
    assert.ok(Buffer.isBuffer(zipRes.content), "ZIP export must return a Buffer");
    assert.equal(zipRes.content[0], 0x50, "ZIP magic byte P");
    assert.equal(zipRes.content[1], 0x4b, "ZIP magic byte K");
    // Count ZIP Central Directory File Headers (PK\x01\x02) — must be >= 180 chapter entries!
    let centralHeaderCount = 0;
    for (let i = 0; i < zipRes.content.length - 3; i += 1) {
      if (
        zipRes.content[i] === 0x50
        && zipRes.content[i + 1] === 0x4b
        && zipRes.content[i + 2] === 0x01
        && zipRes.content[i + 3] === 0x02
      ) {
        centralHeaderCount += 1;
      }
    }
    assert.ok(
      centralHeaderCount >= CHAPTER_COUNT,
      `ZIP archive must contain at least ${CHAPTER_COUNT} entries, got ${centralHeaderCount}`,
    );
  } finally {
    await cleanupNovel(novelId);
  }
});
