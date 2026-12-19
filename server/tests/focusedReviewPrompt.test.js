const assert = require("node:assert/strict");
const test = require("node:test");

const { auditChapterPrompt } = require("../dist/prompting/prompts/audit/audit.prompts.js");
const { fullAuditOutputSchema } = require("../dist/services/audit/auditSchemas.js");

const baseInput = {
  novelTitle: "示例作品",
  chapterTitle: "第一章",
  requestedTypes: ["continuity", "character", "plot", "mode_fit"],
  storyModeContext: "",
  content: "人物甲看向窗外。",
  ragContext: "",
};

test("focused review prompt carries the author's request as review context", () => {
  const messages = auditChapterPrompt.render({
    ...baseInput,
    focusRequest: "检查角色说话方式是否过于相似。",
  }, { blocks: [] });
  assert.match(String(messages[1].content), /作者专项审查要求/);
  assert.match(String(messages[1].content), /检查角色说话方式是否过于相似/);
});

test("regular review prompt does not add an empty focus section", () => {
  const messages = auditChapterPrompt.render(baseInput, { blocks: [] });
  assert.doesNotMatch(String(messages[1].content), /作者专项审查要求/);
});

test("review issue schema preserves a bounded evidence quote", () => {
  const parsed = fullAuditOutputSchema.parse({
    issues: [{
      severity: "medium",
      category: "pacing",
      evidence: "中段推进不足。",
      evidenceQuote: "他停在门口，没有继续向前。",
      fixSuggestion: "补充行动结果。",
    }],
  });
  assert.equal(parsed.issues[0].evidenceQuote, "他停在门口，没有继续向前。");
  assert.throws(() => fullAuditOutputSchema.parse({
    issues: [{
      severity: "medium",
      category: "pacing",
      evidence: "中段推进不足。",
      evidenceQuote: "x".repeat(401),
      fixSuggestion: "补充行动结果。",
    }],
  }));
});
