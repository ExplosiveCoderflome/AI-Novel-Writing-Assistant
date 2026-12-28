require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const yauzl = require("yauzl");
const { prisma } = require("../dist/db/prisma.js");
const { novelExportService } = require("../dist/modules/export/novelExport.service.js");
const { chapterExportText, safeFileNamePart } = require("../dist/modules/export/novelExport.formatting.js");

const SECRET_OPENAI = "sk-proj-R3EXPORT_OPENAI_SECRET_KEY_9f3a2b1c";
const SECRET_DEEPSEEK = "sk-R3EXPORT_DEEPSEEK_SECRET_KEY_7e8d6c5b";
const SECRET_BEARER = "Bearer sk-R3EXPORT_PIPELINE_ERROR_TOKEN_aabbccdd";
const SECRET_SETTING = "sk-R3EXPORT_APPSETTING_MODEL_ROUTE_11223344";

async function cleanupNovel(novelId) {
  await prisma.generationJob.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
  await prisma.aPIKey.deleteMany({
    where: { provider: { in: ["r3-openai-fixture", "r3-deepseek-fixture"] } },
  });
  await prisma.appSetting.deleteMany({ where: { key: "r3.export.fixture.modelRoute" } });
}

async function unpackZip(buffer) {
  assert.ok(Buffer.isBuffer(buffer));
  const zip = await new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, archive) => {
      if (error) reject(error);
      else resolve(archive);
    });
  });
  return new Promise((resolve, reject) => {
    const entries = [];
    zip.on("error", reject);
    zip.on("end", () => resolve(entries));
    zip.on("entry", (entry) => {
      zip.openReadStream(entry, (error, stream) => {
        if (error) {
          zip.close();
          reject(error);
          return;
        }
        const chunks = [];
        stream.on("error", reject);
        stream.on("data", (chunk) => chunks.push(chunk));
        stream.on("end", () => {
          entries.push({ name: entry.fileName, content: Buffer.concat(chunks).toString("utf8") });
          zip.readEntry();
        });
      });
    });
    zip.readEntry();
  });
}

function assertNoCredentialLeakage(label, text) {
  const forbidden = [
    SECRET_OPENAI,
    SECRET_DEEPSEEK,
    SECRET_BEARER,
    SECRET_SETTING,
    "DEEPSEEK_API_KEY",
    "OPENAI_API_KEY",
    "sk-proj-R3EXPORT",
    "sk-R3EXPORT_DEEPSEEK",
    "sk-R3EXPORT_PIPELINE",
    "sk-R3EXPORT_APPSETTING",
  ];
  for (const secret of forbidden) {
    assert.ok(
      !text.includes(secret),
      `${label} must not leak credential fragment: ${secret.slice(0, 24)}…`,
    );
  }
}

function extractTxtChapterBodies(txt, chapters) {
  const bodies = [];
  for (let i = 0; i < chapters.length; i += 1) {
    const chapter = chapters[i];
    const header = `第${chapter.order}章 ${chapter.title}`;
    const headerIndex = txt.indexOf(header);
    assert.ok(headerIndex >= 0, `TXT missing chapter header for order=${chapter.order}`);
    const bodyStart = txt.indexOf("\n", txt.indexOf("-".repeat(48), headerIndex)) + 1;
    assert.ok(bodyStart > 0, `TXT missing body start for order=${chapter.order}`);
    const nextHeader = i + 1 < chapters.length
      ? txt.indexOf(`第${chapters[i + 1].order}章 ${chapters[i + 1].title}`, bodyStart)
      : -1;
    const rawBody = nextHeader >= 0 ? txt.slice(bodyStart, nextHeader) : txt.slice(bodyStart);
    bodies.push(rawBody.replace(/^=+\n?/gm, "").replace(/\n+$/g, ""));
  }
  return bodies;
}

function extractMarkdownSectionPayload(markdown, heading, missingLabel) {
  const marker = `## ${heading}`;
  const sectionStart = markdown.indexOf(marker);
  assert.ok(sectionStart >= 0, `Markdown export must include ${missingLabel} section`);
  const jsonFence = markdown.indexOf("```json", sectionStart);
  assert.ok(jsonFence >= 0, `Markdown ${missingLabel} section must embed full JSON`);
  const jsonStart = markdown.indexOf("\n", jsonFence) + 1;
  const jsonEnd = markdown.indexOf("\n```", jsonStart);
  assert.ok(jsonEnd > jsonStart, `Markdown ${missingLabel} JSON fence must close`);
  return JSON.parse(markdown.slice(jsonStart, jsonEnd));
}

function extractMarkdownChapterPayload(markdown) {
  return extractMarkdownSectionPayload(markdown, "章节", "chapter");
}

function assertRedactedPipelinePayload(label, pipelineJob) {
  assert.ok(pipelineJob, `${label} full export should include latest pipeline job for desensitization coverage`);
  assert.equal(typeof pipelineJob.error, "string");
  assert.equal(typeof pipelineJob.payload, "string");
  assert.match(pipelineJob.error, /\[REDACTED\]/);
  const payload = JSON.parse(pipelineJob.payload);
  assert.equal(payload.retryHint, "rotate key");
  assert.equal(payload.apiKey, "[REDACTED]");
  assert.equal(payload.authorization, "[REDACTED]");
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

  // Seed credentials that must never appear in any export format.
  await prisma.aPIKey.createMany({
    data: [
      {
        id: "r3-apikey-openai",
        provider: "r3-openai-fixture",
        displayName: "R3 OpenAI Fixture",
        key: SECRET_OPENAI,
        model: "gpt-4o-mini",
        isActive: true,
      },
      {
        id: "r3-apikey-deepseek",
        provider: "r3-deepseek-fixture",
        displayName: "R3 DeepSeek Fixture",
        key: SECRET_DEEPSEEK,
        model: "deepseek-chat",
        isActive: true,
      },
    ],
  });
  await prisma.appSetting.create({
    data: {
      key: "r3.export.fixture.modelRoute",
      value: JSON.stringify({
        provider: "r3-openai-fixture",
        model: "gpt-4o-mini",
        apiKey: SECRET_SETTING,
      }),
    },
  });
  await prisma.generationJob.create({
    data: {
      id: `${novelId}-job-1`,
      novelId,
      startOrder: 1,
      endOrder: CHAPTER_COUNT,
      status: "failed",
      progress: 0.4,
      completedCount: 72,
      totalCount: CHAPTER_COUNT,
      error: `provider auth failed with ${SECRET_BEARER} and apiKey=${SECRET_OPENAI}`,
      lastErrorType: "auth",
      payload: JSON.stringify({
        retryHint: "rotate key",
        apiKey: SECRET_DEEPSEEK,
        authorization: SECRET_BEARER,
      }),
    },
  });

  const expectedTotalChars = chapterRows.reduce((sum, ch) => sum + ch.content.length, 0);
  assert.ok(expectedTotalChars >= 500_000, `expected >= 500,000 chars, got ${expectedTotalChars}`);

  try {
    // 1. TXT — full chapter body consistency in order
    const txtRes = await novelExportService.buildExportContent(novelId, "txt", "full");
    assert.equal(typeof txtRes.content, "string");
    assert.ok(txtRes.content.length >= 500_000);
    const txtBodies = extractTxtChapterBodies(txtRes.content, chapterRows);
    assert.equal(txtBodies.length, CHAPTER_COUNT);
    for (let i = 0; i < CHAPTER_COUNT; i += 1) {
      assert.equal(
        txtBodies[i],
        chapterExportText(chapterRows[i].content),
        `TXT chapter ${i + 1} body must match source prose byte-for-byte after export normalization`,
      );
    }
    assert.ok(txtRes.content.indexOf("[CH_001_START]") < txtRes.content.indexOf("[CH_090_START]"));
    assert.ok(txtRes.content.indexOf("[CH_090_START]") < txtRes.content.indexOf("[CH_180_START]"));
    assertNoCredentialLeakage("TXT", txtRes.content);

    // 2. Markdown — unpack embedded chapter JSON and compare every chapter body
    const mdRes = await novelExportService.buildExportContent(novelId, "markdown", "full");
    assert.equal(typeof mdRes.content, "string");
    assert.ok(mdRes.content.length >= 500_000);
    const mdChapterSection = extractMarkdownChapterPayload(mdRes.content);
    const mdChapters = mdChapterSection.chapters ?? [];
    assert.equal(mdChapters.length, CHAPTER_COUNT, "Markdown embedded chapter JSON must keep all 180 chapters");
    for (let i = 0; i < CHAPTER_COUNT; i += 1) {
      assert.equal(mdChapters[i].order, i + 1);
      assert.equal(mdChapters[i].title, chapterRows[i].title);
      assert.equal(mdChapters[i].content, chapterRows[i].content);
    }
    const mdPipelineSection = extractMarkdownSectionPayload(mdRes.content, "质量修复", "pipeline");
    assertRedactedPipelinePayload("Markdown", mdPipelineSection.latestPipelineJob);
    assertNoCredentialLeakage("Markdown", mdRes.content);

    // 3. JSON — exact order + full content for every chapter
    const jsonRes = await novelExportService.buildExportContent(novelId, "json", "full");
    assert.equal(typeof jsonRes.content, "string");
    const parsed = JSON.parse(jsonRes.content);
    const exportedChapters = parsed.data?.chapter?.chapters ?? [];
    assert.equal(exportedChapters.length, CHAPTER_COUNT, "JSON export must preserve exact 180 chapters");
    for (let i = 0; i < CHAPTER_COUNT; i += 1) {
      assert.equal(exportedChapters[i].order, i + 1);
      assert.equal(exportedChapters[i].title, chapterRows[i].title);
      assert.equal(exportedChapters[i].content, chapterRows[i].content);
    }
    assertRedactedPipelinePayload("JSON", parsed.data?.pipeline?.latestPipelineJob);
    assertNoCredentialLeakage("JSON", jsonRes.content);

    // 4. ZIP — actually unpack and verify every chapter file
    const zipRes = await novelExportService.buildExportContent(novelId, "zip", "full");
    assert.ok(Buffer.isBuffer(zipRes.content), "ZIP export must return a Buffer");
    assert.equal(zipRes.content[0], 0x50, "ZIP magic byte P");
    assert.equal(zipRes.content[1], 0x4b, "ZIP magic byte K");
    const zipEntries = await unpackZip(zipRes.content);
    assert.equal(zipEntries.length, CHAPTER_COUNT, "ZIP must unpack to exactly 180 chapter files");
    for (let i = 0; i < CHAPTER_COUNT; i += 1) {
      const expectedName = `${String(chapterRows[i].order).padStart(4, "0")}-${safeFileNamePart(chapterRows[i].title)}.txt`;
      assert.equal(zipEntries[i].name, expectedName);
      const expectedBody = `第${chapterRows[i].order}章 ${chapterRows[i].title}\n\n${chapterExportText(chapterRows[i].content)}\n`;
      assert.equal(zipEntries[i].content, expectedBody);
      assertNoCredentialLeakage(`ZIP:${zipEntries[i].name}`, zipEntries[i].content);
    }
  } finally {
    await cleanupNovel(novelId);
  }
});
