require("../scripts/testing/sqlite-preload.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma } = require("../dist/db/prisma.js");
const { createContextBlock } = require("../dist/prompting/core/contextBudget.js");
const { prepareEffectivePromptExecution } = require("../dist/prompting/execution/describePrompt.js");
const { promptSlotOverrideService } = require("../dist/prompting/slots/PromptSlotOverrideService.js");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
const { chapterAcceptanceAssessmentPrompt } = require("../dist/prompting/prompts/novel/chapterAcceptance.prompts.js");
const { chapterPatchRepairPrompt } = require("../dist/prompting/prompts/novel/chapterPatchRepair.prompts.js");
const { chapterRepairPrompt } = require("../dist/prompting/prompts/novel/review.prompts.js");
const {
  DEFAULT_WRITER_ENDING_HOOK_PREFERENCE,
  withLegacyEndingHookConflictModeForEval,
} = require("../dist/prompting/prompts/novel/endingHookPreference.js");

const ALLOW_CALM_COPY = "允许平静收尾与留白，自然收束或自然带出悬念均可，不得为了制造悬念生硬插入危机、突发事件或反转。";
const REQUIRE_CALM_COPY = "本章明确要求平静收尾，以克制对话与日常余味结束，严禁在章末强塞新危机、突发事件或强行反转。";
const HARDCODED_CONFLICT_LINE = "(1) 结尾是否形成了新的悬念或钩子？";

function makeBaseContextBlocks(extraMissionLine = "") {
  return [
    createContextBlock({
      id: "writing_platform",
      group: "writing_platform",
      priority: 105,
      required: true,
      content: "慢热克制言情写法",
    }),
    createContextBlock({
      id: "book_contract",
      group: "book_contract",
      priority: 104,
      required: true,
      content: "严禁强塞工业糖精或生硬反转",
    }),
    createContextBlock({
      id: "chapter_mission",
      group: "chapter_mission",
      priority: 100,
      required: true,
      content: [
        "章节任务：第6章 檐下分伞",
        "目标：傍晚突降阵雨，两人在旧书店屋檐下避雨交谈，克制递进好感。",
        extraMissionLine,
      ].filter(Boolean).join("\n"),
    }),
    createContextBlock({
      id: "reader_experience",
      group: "reader_experience",
      priority: 100,
      required: true,
      content: "读者体验合同：真实克制的日常相处与余味。",
    }),
    createContextBlock({
      id: "character_hard_facts",
      group: "character_hard_facts",
      priority: 99,
      required: true,
      content: "许知微与程砚在第5章共同修书建立默契。",
    }),
    createContextBlock({
      id: "obligation_contract",
      group: "obligation_contract",
      priority: 99,
      required: true,
      content: extraMissionLine ? `本章必须命中：${extraMissionLine}` : "本章必须命中：屋檐下分伞并自然对话。",
    }),
    createContextBlock({
      id: "volume_window",
      group: "volume_window",
      priority: 96,
      required: true,
      content: "第一卷 檐下听雨",
    }),
    createContextBlock({
      id: "participant_subset",
      group: "participant_subset",
      priority: 92,
      required: true,
      content: "许知微、程砚",
    }),
    createContextBlock({
      id: "local_state",
      group: "local_state",
      priority: 89,
      required: true,
      content: "傍晚旧书店屋檐下刚落急雨。",
    }),
    createContextBlock({
      id: "style_contract",
      group: "style_contract",
      priority: 74,
      required: true,
      content: "克制留白，不写总结句。",
    }),
  ];
}

async function seedNovelWithEndingOverride(novelId, endingPreference) {
  await prisma.promptSlotOverride.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "檐下听雨声",
      writingLanguage: "zh-CN",
    },
  });
  if (endingPreference) {
    await promptSlotOverrideService.save({
      scope: "novel",
      novelId,
      promptId: "novel.chapter.writer",
      slotUpdates: {
        "writer.endingHookPreference": endingPreference,
      },
    });
  }
}

test("B0 vs B1 reproduction: legacy B0 keeps conflicting cliffhanger self-check while B1 removes it for allow_calm", async () => {
  const novelId = "b1-test-allow-calm";
  await seedNovelWithEndingOverride(novelId, ALLOW_CALM_COPY);

  const writerInput = {
    novelTitle: "檐下听雨声",
    chapterOrder: 6,
    chapterTitle: "第6章 檐下分伞",
    mode: "draft",
    targetWordCount: 800,
  };
  const blocks = makeBaseContextBlocks();

  // 1) B0 reproduction: even with allow_calm override, legacy mode still forces cliffhanger self-check.
  const b0Writer = await withLegacyEndingHookConflictModeForEval(() => prepareEffectivePromptExecution({
    asset: chapterWriterPrompt,
    promptInput: writerInput,
    contextBlocks: blocks,
    options: { novelId },
  }));
  const b0System = String(b0Writer.messages[0].content);
  assert.ok(b0System.includes(ALLOW_CALM_COPY), "B0 still renders slot #4 custom text");
  assert.ok(b0System.includes(HARDCODED_CONFLICT_LINE), "B0 reproduces the hardcoded cliffhanger self-check conflict");

  const b0Acceptance = await withLegacyEndingHookConflictModeForEval(() => prepareEffectivePromptExecution({
    asset: chapterAcceptanceAssessmentPrompt,
    promptInput: {
      novelTitle: "檐下听雨声",
      chapterOrder: 6,
      chapterTitle: "第6章 檐下分伞",
      targetWordCount: 800,
      content: "雨势渐小时，两人并肩走进细雨里。",
      styleReviewEnabled: false,
    },
    contextBlocks: blocks,
    options: { novelId },
  }));
  assert.ok(!String(b0Acceptance.messages[0].content).includes("【已生效章末偏好】"), "B0 acceptance does not receive writer ending preference");

  // 2) B1 fixed: allow_calm eliminates the conflict across writer, acceptance, patch repair, and full repair.
  const b1Writer = await prepareEffectivePromptExecution({
    asset: chapterWriterPrompt,
    promptInput: writerInput,
    contextBlocks: blocks,
    options: { novelId },
  });
  const b1System = String(b1Writer.messages[0].content);
  assert.ok(b1System.includes(ALLOW_CALM_COPY), "B1 keeps effective allow_calm ending preference");
  assert.ok(!b1System.includes(HARDCODED_CONFLICT_LINE), "B1 removes conflicting hardcoded cliffhanger self-check");
  assert.ok(b1System.includes("已生效的章末偏好与本章明确任务"), "B1 aligns self-check with effective preference");
  assert.ok(b1System.includes("(2) obligation contract 的所有必达项是否已在正文中可见兑现？"), "B1 preserves mandatory obligation check");

  const b1Acceptance = await prepareEffectivePromptExecution({
    asset: chapterAcceptanceAssessmentPrompt,
    promptInput: {
      novelTitle: "檐下听雨声",
      chapterOrder: 6,
      chapterTitle: "第6章 檐下分伞",
      targetWordCount: 800,
      content: "雨势渐小时，两人并肩走进细雨里。",
      styleReviewEnabled: false,
    },
    contextBlocks: blocks,
    options: { novelId },
  });
  const b1AccSystem = String(b1Acceptance.messages[0].content);
  assert.ok(b1AccSystem.includes(`【已生效章末偏好】${ALLOW_CALM_COPY}`), "B1 acceptance receives effective allow_calm preference");
  assert.ok(b1AccSystem.includes("不得仅因缺新钩子要求返工"), "B1 acceptance forbids rework solely for missing new hook");

  const b1Patch = await prepareEffectivePromptExecution({
    asset: chapterPatchRepairPrompt,
    promptInput: {
      novelTitle: "檐下听雨声",
      chapterTitle: "第6章 檐下分伞",
      chapterContent: "雨势渐小时，两人并肩走进细雨里。",
      issuesJson: JSON.stringify([{ severity: "low", category: "pacing", evidence: "结尾较平", fixSuggestion: "润色细节" }]),
    },
    contextBlocks: blocks,
    options: { novelId },
  });
  const b1PatchSystem = String(b1Patch.messages[0].content);
  assert.ok(b1PatchSystem.includes(`【已生效章末偏好】${ALLOW_CALM_COPY}`), "B1 patch repair receives effective ending preference");
  assert.ok(b1PatchSystem.includes("不得为了加强刺激或钩子强塞新危机或强行反转"), "B1 patch repair prevents injecting forced cliffhangers");

  const b1FullRepair = await prepareEffectivePromptExecution({
    asset: chapterRepairPrompt,
    promptInput: {
      novelTitle: "檐下听雨声",
      bibleContent: "慢热克制言情",
      chapterTitle: "第6章 檐下分伞",
      chapterContent: "雨势渐小时，两人并肩走进细雨里。",
      issuesJson: JSON.stringify([]),
      ragContext: "none",
    },
    contextBlocks: blocks,
    options: { novelId },
  });
  const b1FullSystem = String(b1FullRepair.messages[0].content);
  assert.ok(b1FullSystem.includes(`【已生效章末偏好】${ALLOW_CALM_COPY}`), "B1 full repair receives effective ending preference");
  assert.ok(b1FullSystem.includes("不得强塞新危机、反转或额外悬念"), "B1 full repair respects calm ending");
});

test("B1 Case 2 & Case 3: explicit require_calm and required_reveal coexist safely without exempting hard chapter tasks", async () => {
  const novelId = "b1-test-require-calm";
  await seedNovelWithEndingOverride(novelId, REQUIRE_CALM_COPY);
  const blocks = makeBaseContextBlocks("章末明确揭露程砚就是画册原藏家的外孙（须有正文证据）");

  const writer = await prepareEffectivePromptExecution({
    asset: chapterWriterPrompt,
    promptInput: {
      novelTitle: "檐下听雨声",
      chapterOrder: 6,
      chapterTitle: "第6章 檐下分伞",
      mode: "draft",
      targetWordCount: 800,
    },
    contextBlocks: blocks,
    options: { novelId },
  });
  const writerSys = String(writer.messages[0].content);
  assert.ok(writerSys.includes(REQUIRE_CALM_COPY));
  assert.ok(!writerSys.includes(HARDCODED_CONFLICT_LINE));
  assert.ok(writerSys.includes("若本章明确指定章末事件或揭露，须在正文中兑现"));

  const acceptance = await prepareEffectivePromptExecution({
    asset: chapterAcceptanceAssessmentPrompt,
    promptInput: {
      novelTitle: "檐下听雨声",
      chapterOrder: 6,
      chapterTitle: "第6章 檐下分伞",
      targetWordCount: 800,
      content: "雨势渐小，程砚将伞留给她后转身离开。",
      styleReviewEnabled: false,
    },
    contextBlocks: blocks,
    options: { novelId },
  });
  const accSys = String(acceptance.messages[0].content);
  assert.ok(accSys.includes(`【已生效章末偏好】${REQUIRE_CALM_COPY}`));
  assert.ok(accSys.includes("允许留白不能豁免该必达项"));
  assert.ok(accSys.includes("交由作者决定"));
});

test("B1 Case 4: unset ending preference keeps B0 default behavior byte-for-byte identical for existing books", async () => {
  const novelId = "b1-test-unset-default";
  await seedNovelWithEndingOverride(novelId, null);
  const blocks = makeBaseContextBlocks();

  const writerInput = {
    novelTitle: "传统爽文",
    chapterOrder: 6,
    chapterTitle: "第6章 决战前夜",
    mode: "draft",
    targetWordCount: 3000,
  };
  const b0Writer = await withLegacyEndingHookConflictModeForEval(() => prepareEffectivePromptExecution({
    asset: chapterWriterPrompt,
    promptInput: writerInput,
    contextBlocks: blocks,
    options: { novelId },
  }));
  const b1Writer = await prepareEffectivePromptExecution({
    asset: chapterWriterPrompt,
    promptInput: writerInput,
    contextBlocks: blocks,
    options: { novelId },
  });
  assert.equal(String(b1Writer.messages[0].content), String(b0Writer.messages[0].content));
  assert.ok(String(b1Writer.messages[0].content).includes(DEFAULT_WRITER_ENDING_HOOK_PREFERENCE));
  assert.ok(String(b1Writer.messages[0].content).includes(HARDCODED_CONFLICT_LINE));

  const accInput = {
    novelTitle: "传统爽文",
    chapterOrder: 6,
    chapterTitle: "第6章 决战前夜",
    targetWordCount: 3000,
    content: "夜色压城。",
    styleReviewEnabled: false,
  };
  const b0Acc = await withLegacyEndingHookConflictModeForEval(() => prepareEffectivePromptExecution({
    asset: chapterAcceptanceAssessmentPrompt,
    promptInput: accInput,
    contextBlocks: blocks,
    options: { novelId },
  }));
  const b1Acc = await prepareEffectivePromptExecution({
    asset: chapterAcceptanceAssessmentPrompt,
    promptInput: accInput,
    contextBlocks: blocks,
    options: { novelId },
  });
  assert.equal(String(b1Acc.messages[0].content), String(b0Acc.messages[0].content));
  assert.ok(!String(b1Acc.messages[0].content).includes("【已生效章末偏好】"));
});
