const test = require("node:test");
const assert = require("node:assert/strict");
const {
  BOOK_OPENING_HISTORY_EARLY_AUTHOR_MAX_CHARS,
  BOOK_OPENING_HISTORY_RECENT_ASSISTANT_MAX_CHARS,
  BOOK_OPENING_HISTORY_RECENT_FULL_TURNS,
  BOOK_OPENING_HISTORY_TOTAL_CHAR_BUDGET,
  BookOpeningAgentService,
  buildBookOpeningHistory,
  mergeBookOpeningBrief,
  resolveBookOpeningPromptVersion,
  selectBookOpeningAgentPrompt,
} = require("../../dist/app/director/bookOpeningAgent");
const { getRegisteredPromptAsset } = require("../../dist/prompting/registry");
const { readCreationFlowTemplate } = require("../../dist/prompting/workbench/creationFlow");
const promptRunner = require("../../dist/prompting/core/promptRunner");
const llmSelectionSettings = require("../../dist/services/settings/LLMSelectionSettingsService");
const {
  bookOpeningAgentPrompt,
  bookOpeningAgentPromptV3,
} = require("../../dist/prompting/prompts/novel/director/bookOpeningAgent.prompt");

function withEnv(key, value, fn) {
  const prev = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  }
}

const SAMPLE_CATALOG = {
  genres: [{ id: "g1", name: "古代悬疑", description: "重推理" }],
  storyModes: [{ id: "m1", name: "探案流", description: "线索推进" }],
};

test("#590 buildBookOpeningHistory keeps last 4 full turns and earlier author-only turns within budget", () => {
  const rows = Array.from({ length: 15 }, (_, index) => ({
    status: index === 3 ? "failed" : "completed",
    requestText: `第${index + 1}轮作者需求：${"需".repeat(index <= 10 ? 240 : 20)}`,
    replyText: `第${index + 1}轮助手回复：${"答".repeat(750)}`,
  }));

  const fullChars = rows
    .filter((row) => row.status === "completed")
    .reduce((sum, row) => sum + row.requestText.length + (row.replyText?.length ?? 0), 0);

  const compressed = buildBookOpeningHistory(rows);
  // 14 completed turns (index 3 is failed and must be filtered out).
  assert.equal(compressed.length, 14);
  const totalChars = compressed.reduce((sum, item) => sum + item.requestText.length + (item.replyText?.length ?? 0), 0);
  assert.ok(totalChars <= BOOK_OPENING_HISTORY_TOTAL_CHAR_BUDGET);
  assert.ok(totalChars < fullChars * 0.5);

  const early = compressed.slice(0, compressed.length - BOOK_OPENING_HISTORY_RECENT_FULL_TURNS);
  const recent = compressed.slice(-BOOK_OPENING_HISTORY_RECENT_FULL_TURNS);

  for (const item of early) {
    assert.equal(item.replyText, null);
    assert.ok(item.requestText.length <= BOOK_OPENING_HISTORY_EARLY_AUTHOR_MAX_CHARS);
    assert.ok(item.requestText.endsWith("…"));
  }
  for (const item of recent) {
    assert.ok(typeof item.replyText === "string" && item.replyText.length > 0);
    assert.ok(item.replyText.length <= BOOK_OPENING_HISTORY_RECENT_ASSISTANT_MAX_CHARS);
    assert.ok(item.replyText.endsWith("…"));
  }
  assert.equal(recent.at(-1).requestText, rows.at(-1).requestText);
});

test("#590 buildBookOpeningHistory never truncates the latest completed author request even when over 6000 chars", () => {
  const hugeRequest = "最新诉求".repeat(1600);
  assert.ok(hugeRequest.length > BOOK_OPENING_HISTORY_TOTAL_CHAR_BUDGET);
  const history = buildBookOpeningHistory([
    { status: "completed", requestText: "旧需求", replyText: "旧回复" },
    { status: "completed", requestText: hugeRequest, replyText: "回复内容" },
  ]);
  assert.equal(history.length, 1);
  assert.equal(history[0].requestText, hugeRequest);
  assert.equal(history[0].replyText, null);
});

test("#590 BookOpeningAgentService.sendMessage queries store.history only once per turn and passes compressed history", async (t) => {
  let historyCalls = 0;
  let capturedPromptInput = null;
  let capturedAsset = null;
  const rows = Array.from({ length: 6 }, (_, i) => ({
    id: `t-${i}`,
    status: "completed",
    requestText: `需求${i + 1}`,
    replyText: `回复${i + 1}` + "字".repeat(700),
    resultPayloadJson: null,
  }));

  const fakeDb = {
    novelGenre: { findMany: async () => SAMPLE_CATALOG.genres },
    novelStoryMode: { findMany: async () => SAMPLE_CATALOG.storyModes },
    agentConversationTurn: {
      findMany: async () => { historyCalls += 1; return rows; },
      updateMany: async () => ({ count: 1 }),
    },
    $transaction: async (fn) => fn({
      agentConversationTurn: { updateMany: async () => ({ count: 1 }) },
    }),
  };

  t.mock.method(llmSelectionSettings, "getLLMSelectionSettings", async () => null);
  t.mock.method(promptRunner, "streamStructuredPrompt", async ({ asset, promptInput }) => {
    capturedAsset = asset;
    capturedPromptInput = promptInput;
    return {
      stream: (async function* () {})(),
      complete: Promise.resolve({
        output: {
          replyText: "收到，已整理。",
          quickReplies: ["继续细化"],
          brief: { workingTitle: "新书", logline: "核心梗概" },
          readyToLaunch: false,
          missingNotes: [],
        },
        meta: { invocation: { promptId: asset.id, promptVersion: asset.version } },
      }),
    };
  });

  const service = new BookOpeningAgentService(fakeDb);
  // Bypass startReply background execution by invoking the callback synchronously.
  service.store.history = async () => {
    historyCalls += 1;
    return rows;
  };
  service.store.startReply = async (_meta, run) => {
    await run();
    return { turnId: "req-1" };
  };

  await service.sendMessage("sess-1", {
    requestId: "req-1",
    requestText: "我想写一个悬疑故事",
    provider: "deepseek",
    model: "deepseek-chat",
  });

  assert.equal(historyCalls, 1);
  assert.equal(capturedAsset.version, "v2");
  assert.deepEqual(capturedPromptInput.history, buildBookOpeningHistory(rows));
  assert.equal(capturedPromptInput.history[0].replyText, null);
  assert.equal(capturedPromptInput.history[1].replyText, null);
  assert.ok(capturedPromptInput.history[2].replyText.length <= BOOK_OPENING_HISTORY_RECENT_ASSISTANT_MAX_CHARS);
});

test("#591 book_opening_agent v2 and v3 are both registered, selectable by env with v2 default, and v3 instructs incremental patches", () => {
  assert.ok(getRegisteredPromptAsset("novel.director.book_opening_agent", "v2"));
  assert.ok(getRegisteredPromptAsset("novel.director.book_opening_agent", "v3"));
  assert.equal(readCreationFlowTemplate("novel.director.book_opening_agent@v2").version, "v2");
  assert.equal(readCreationFlowTemplate("novel.director.book_opening_agent@v3").version, "v3");

  withEnv("BOOK_OPENING_PROMPT_VERSION", undefined, () => {
    assert.equal(resolveBookOpeningPromptVersion(), "v2");
    assert.equal(selectBookOpeningAgentPrompt(), bookOpeningAgentPrompt);
  });
  withEnv("BOOK_OPENING_PROMPT_VERSION", "v3", () => {
    assert.equal(resolveBookOpeningPromptVersion(), "v3");
    assert.equal(selectBookOpeningAgentPrompt(), bookOpeningAgentPromptV3);
  });
  withEnv("BOOK_OPENING_PROMPT_VERSION", "unknown", () => {
    assert.equal(resolveBookOpeningPromptVersion(), "v2");
    assert.equal(selectBookOpeningAgentPrompt(), bookOpeningAgentPrompt);
  });

  const sampleInput = { catalogText: "", currentBriefText: "", history: [], requestText: "改下卖点" };
  const v2Zh = String(bookOpeningAgentPrompt.render(sampleInput, { writingLanguage: "zh-CN" })[0].content);
  const v3Zh = String(bookOpeningAgentPromptV3.render(sampleInput, { writingLanguage: "zh-CN" })[0].content);
  assert.match(v2Zh, /每轮都必须根据对话内容给出当前最完整/);
  assert.match(v3Zh, /省略 = 保持上一轮的值/);
  assert.match(v3Zh, /既有开书方案 \+ 本轮 brief 补丁合并后的完整结果/);

  const v3En = String(bookOpeningAgentPromptV3.render(sampleInput, { writingLanguage: "en" })[0].content);
  assert.match(v3En, /omit unchanged fields/);
  assert.match(v3En, /merged result of the existing brief plus this turn's patch/);
});

test("#591 mergeBookOpeningBrief handles incremental patches without dropping agreed fields", () => {
  const prev = mergeBookOpeningBrief(
    null,
    {
      workingTitle: "雪夜账册",
      logline: "小账房靠账本破案。",
      sellingPoint: "旧卖点",
      coreConflict: "三日结案令",
      genreId: "g1",
      primaryStoryModeId: "m1",
    },
    SAMPLE_CATALOG,
    "zh-CN",
  );

  const patched = mergeBookOpeningBrief(prev, { sellingPoint: "新卖点：每章可核验的数字反杀" }, SAMPLE_CATALOG, "zh-CN");
  assert.equal(patched.workingTitle, "雪夜账册");
  assert.equal(patched.logline, "小账房靠账本破案。");
  assert.equal(patched.sellingPoint, "新卖点：每章可核验的数字反杀");
  assert.equal(patched.coreConflict, "三日结案令");

  const emptyPatched = mergeBookOpeningBrief(patched, {}, SAMPLE_CATALOG, "zh-CN");
  assert.deepEqual(emptyPatched, patched);

  const nullTitlePatched = mergeBookOpeningBrief(patched, { workingTitle: null }, SAMPLE_CATALOG, "zh-CN");
  assert.equal(nullTitlePatched.workingTitle, "雪夜账册");
});
