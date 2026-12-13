const test = require("node:test");
const assert = require("node:assert/strict");

const {
  characterConversationTurnPrompt,
  characterConversationReplyPrompt,
  characterConversationInfluenceEvalPrompt,
  buildCharacterConversationContextBlocks,
  buildCharacterInfluenceEvalContextBlocks,
} = require("../dist/prompting/prompts/character/characterConversation.prompts.js");
const {
  characterConversationTurnResponseSchema,
  characterConversationReplyResponseSchema,
  characterConversationInfluenceEvalResponseSchema,
} = require("../dist/prompting/prompts/character/characterConversation.promptSchemas.js");
const {
  extractCharacterDialogueSamples,
  buildCharacterVoiceContextBlock,
} = require("../dist/services/novel/characterDialogue/voiceContext.js");

function render(policy) {
  return characterConversationTurnPrompt.render({ interactionPolicy: policy }, {
    blocks: buildCharacterConversationContextBlocks({
      subject: "角色：顾闻（拆书角色档案）",
      boundaries: "只允许使用截至第 12 章的原文证据。",
      authorMessage: "你为什么不信任陆沉？",
      evidence: "第 8 章｜顾闻拒绝交出账册。",
    }),
    selectedBlockIds: ["character_subject", "character_boundaries", "character_author_message"],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });
}

test("read-only character conversation rejects influence drafts", () => {
  const parsed = characterConversationTurnResponseSchema.parse({
    characterReply: "我只能说，这件事还不足以让我交出底牌。",
    evidence: [],
    uncertainty: null,
    influenceDraft: null,
  });
  assert.equal(parsed.influenceDraft, null);

  const systemText = String(render("read_only")[0].content);
  assert.match(systemText, /只读访谈/);
  assert.match(systemText, /influenceDraft 必须为 null/);
  assert.match(systemText, /绝不能用 0 代表无章节/);
  assert.match(characterConversationTurnPrompt.repairPolicy.guidance, /chapterOrder/);
  assert.match(characterConversationTurnPrompt.repairPolicy.guidance, /第 1 章/);
});

test("base character evidence uses null instead of a fabricated chapter number", () => {
  const parsed = characterConversationTurnResponseSchema.parse({
    characterReply: "我不愿提那些旧事。",
    evidence: [{
      label: "角色弱点",
      detail: "被质疑忠诚时容易情绪波动。",
      sourceType: "base_character",
      sourceRef: "base-character-ninghui",
      chapterOrder: null,
    }],
    uncertainty: "角色库没有章节情节，无法确认具体经历。",
    influenceDraft: null,
  });
  assert.equal(parsed.evidence[0].chapterOrder, null);
  assert.match(characterConversationTurnPrompt.repairPolicy.guidance, /设为 null 或省略/);
});

test("evidence interview prompt prohibits post-anchor knowledge", () => {
  const systemText = String(render("evidence_interview")[0].content);
  assert.match(systemText, /不得使用章节锚点之后的内容/);
  assert.match(systemText, /缺乏依据时必须在 uncertainty 说明无法确认/);
});

test("novel conversation can retain one evidenced soft influence", () => {
  const parsed = characterConversationTurnResponseSchema.parse({
    characterReply: "我会先试他一次，但不会把账册交出去。",
    evidence: [{
      label: "第 8 章的账册拒绝",
      detail: "顾闻拒绝交出账册。",
      sourceType: "chapter",
      sourceRef: "chapter-8",
      chapterOrder: 8,
    }],
    uncertainty: null,
    influenceDraft: {
      summary: "顾闻更倾向先以小事验证对方。",
      behaviorGuidance: "先提出可撤回的小交换，再决定是否合作。",
      emotionalGuidance: "保持戒备。",
      relationTension: "信任仍需被证明。",
      evidence: ["他拒绝交出账册，只接受可验证的试探。"],
      confidence: 0.8,
    },
  });
  assert.equal(parsed.influenceDraft.behaviorGuidance, "先提出可撤回的小交换，再决定是否合作。");
  assert.match(String(render("novel_influence")[0].content), /待作者确认的非正史软引导/);
});

test("two-stage novel dialogue separates pure in-character reply from strict influence evaluation", () => {
  const voiceBlock = buildCharacterVoiceContextBlock({
    characterName: "林婉茹",
    identityLabel: "海商账房",
    personality: "精明克制、留有余地",
    genreName: "古代海商",
    worldSettingSummary: "海禁森严，商帮暗流涌动。",
    recentChapters: [
      {
        order: 1,
        title: "初入港口",
        content: [
          "林婉茹拨了两下算盘珠子，头也没抬：“这笔账不对，少算了三成损耗。”",
          "陈三搓着手笑：“林姑娘火眼金睛。”",
          "林婉茹合上账册，淡淡看他一眼。",
          "“明天辰时把单据补齐，否则这单生意免谈。”",
        ].join("\n"),
      },
    ],
    styleContext: {
      compiledBlocks: {
        contract: {
          character: { hasContent: true, summary: "少直接解释心理", lines: ["通过停顿与反问体现戒备"] },
          language: { hasContent: true, summary: "古朴利落", lines: ["短句为主，避免现代职场词汇"] },
          rhythm: { hasContent: false, lines: [] },
          antiAi: { hasContent: true, lines: ["禁止总分总汇报体"] },
        },
      },
    },
  });

  const samples = extractCharacterDialogueSamples("林婉茹", [
    {
      order: 1,
      title: "初入港口",
      content: "林婉茹拨了两下算盘珠子：“这笔账不对，少算了三成损耗。”\n陈三笑：“林姑娘好眼力。”",
    },
  ]);
  assert.deepEqual(samples, [{ chapterOrder: 1, quote: "这笔账不对，少算了三成损耗。" }]);
  assert.match(voiceBlock, /声线与作品语感/);
  assert.match(voiceBlock, /通过停顿与反问体现戒备/);
  assert.match(voiceBlock, /禁止总分总汇报体/);
  assert.match(voiceBlock, /明天辰时把单据补齐/);

  const replyBlocks = buildCharacterConversationContextBlocks({
    subject: "角色：林婉茹",
    boundaries: "尚未开写正文",
    voice: voiceBlock,
    authorMessage: "你当前在做什么？",
    authorPromptPrefix: "对方刚刚对你说：",
  });
  const replyMessages = characterConversationReplyPrompt.render({ characterName: "林婉茹" }, {
    blocks: replyBlocks,
    selectedBlockIds: replyBlocks.map((block) => block.id),
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });
  const replySystem = String(replyMessages[0].content);
  assert.match(replySystem, /严禁工作汇报体/);
  assert.match(replySystem, /2～4 句/);
  assert.doesNotMatch(replySystem, /influenceDraft/);
  assert.match(String(replyMessages[1].content), /声线与作品语感/);

  const parsedReply = characterConversationReplyResponseSchema.parse({
    characterReply: "核对这几天的米粮账。七张嘴等着吃饭，手头那点碎银子怕撑不过月底。",
    uncertainty: null,
  });
  assert.equal(parsedReply.uncertainty, null);

  const evalBlocks = buildCharacterInfluenceEvalContextBlocks({
    subject: "角色：林婉茹",
    boundaries: "尚未开写正文",
    authorMessage: "你当前在做什么？",
    characterReply: parsedReply.characterReply,
  });
  const evalMessages = characterConversationInfluenceEvalPrompt.render({ characterName: "林婉茹" }, {
    blocks: evalBlocks,
    selectedBlockIds: evalBlocks.map((block) => block.id),
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 0,
  });
  const evalSystem = String(evalMessages[0].content);
  assert.match(evalSystem, /宁缺毋滥/);
  assert.match(evalSystem, /询问现状/);
  assert.match(evalSystem, /shouldSuggest: false/);

  const parsedNoInfluence = characterConversationInfluenceEvalResponseSchema.parse({
    shouldSuggest: false,
    reason: "仅询问现状，角色复述既有处境，未形成新的行为转向。",
    influenceDraft: null,
  });
  assert.equal(parsedNoInfluence.shouldSuggest, false);
  assert.equal(parsedNoInfluence.influenceDraft, null);
});
