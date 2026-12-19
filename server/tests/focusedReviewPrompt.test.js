const assert = require("node:assert/strict");
const test = require("node:test");

const { auditChapterPrompt } = require("../dist/prompting/prompts/audit/audit.prompts.js");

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
