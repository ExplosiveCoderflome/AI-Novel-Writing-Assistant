const test = require("node:test");
const assert = require("node:assert/strict");
const { NovelChapterEditorService } = require("../dist/services/novel/chapterEditor/NovelChapterEditorService");

function manuscriptContext(content) {
  return {
    source: {
      sourceHash: "source-hash",
      unitId: "unit-1",
      ranges: [{ start: 0, end: content.length }],
      originalText: content,
      excerpted: false,
    },
    previousWorkingChapters: [],
    wholeBookPlanningConstraints: {
      label: "全书约束，不代表本章已经发生",
      baselineRevisionId: "baseline",
      workingRevisionId: "working",
      endingDirection: "",
      immutableFacts: [],
      currentChapterPlan: null,
    },
    preserve: { coreFacts: true, identity: true, causality: true, pov: true, ending: true },
  };
}

function createService(content, captured) {
  const workspaceService = {
    loadContext: async () => ({
      chapter: { content, updatedAt: null, authorProvenance: null },
      styleSummary: null,
    }),
  };
  const promptRunner = async (request) => {
    captured.push(request);
    return {
      output: {
        macroAlignmentNote: null,
        candidates: [
          { label: "方案一", content: "第一版修订结果足够长，便于生成差异分块。", summary: "s", rationale: "r", riskNotes: [], semanticTags: [] },
          { label: "方案二", content: "第二版修订结果同样足够长，便于生成差异分块。", summary: "s", rationale: "r", riskNotes: [], semanticTags: [] },
        ],
      },
    };
  };
  return new NovelChapterEditorService(workspaceService, promptRunner);
}

function chapterInput(content) {
  return {
    source: "preset",
    scope: "chapter",
    presetOperation: "polish",
    contentSnapshot: content,
    constraints: { keepFacts: true, keepPov: true, noUnauthorizedSetting: true, preserveCoreInfo: true },
  };
}

test("原稿修订整章非空白字符恰好 12000（含大量空白换行）通过上限并进入候选生成", async () => {
  const content = `${"长".repeat(12000)}\n${" ".repeat(40)}\n`;
  assert.equal(content.replace(/\s+/g, "").length, 12000);
  assert.ok(content.length > 12000);
  const captured = [];
  const result = await createService(content, captured).previewAiRevision(
    "novel-1",
    "chapter-1",
    chapterInput(content),
    manuscriptContext(content),
  );
  assert.equal(result.scope, "chapter");
  assert.equal(result.targetRange.text, content);
  assert.equal(result.candidates.length, 2);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].promptInput.selectedText, content);
  assert.ok(captured[0].promptInput.manuscriptContext);
});

test("原稿修订整章 12001 个非空白字符被明确拒绝并提示 12000 上限", async () => {
  const content = "长".repeat(12001);
  await assert.rejects(
    () => createService(content, []).previewAiRevision(
      "novel-1",
      "chapter-1",
      chapterInput(content),
      manuscriptContext(content),
    ),
    (error) => /12000/.test(error.message) && (error.details?.uiMessage?.params?.limit ?? error.uiMessage?.params?.limit) === 12000,
  );
});

test("普通章节编辑器仍按 8000 字上限拒绝 8001 字整章", async () => {
  const content = "长".repeat(8001);
  await assert.rejects(
    () => createService(content, []).previewAiRevision("novel-1", "chapter-1", chapterInput(content)),
    (error) => /8000/.test(error.message),
  );
});

test("原稿整章上限常量在两处导出且一致为 12000", () => {
  const manuscript = require("../dist/modules/novel/manuscript/application/ManuscriptRevisionService");
  const editor = require("../dist/services/novel/chapterEditor/NovelChapterEditorService");
  assert.equal(editor.MANUSCRIPT_FULL_CHAPTER_REVISION_LIMIT, 12000);
  assert.equal(manuscript.MANUSCRIPT_FULL_CHAPTER_REVISION_LIMIT, 12000);
});
