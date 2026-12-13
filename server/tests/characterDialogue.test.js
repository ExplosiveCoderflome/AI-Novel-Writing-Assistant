const test = require("node:test");
const assert = require("node:assert/strict");

const { prisma } = require("../dist/db/prisma.js");
const { setPromptRunnerStructuredInvokerForTests } = require("../dist/prompting/core/promptRunner.js");
const {
  CharacterDialogueService,
  formatRecentDialogueHistory,
  selectRecentDialogueTurns,
} = require("../dist/services/novel/characterDialogue/CharacterDialogueService.js");
const {
  CharacterConversationService,
} = require("../dist/services/characterConversation/CharacterConversationService.js");
const {
  encodeAttributedVoiceQuote,
  extractAttributedVoiceQuotesFromEvidence,
  isQuoteVerifiedInChapterContent,
} = require("../dist/services/novel/characterDialogue/voiceContext.js");
const {
  characterMindDeltaSchema,
} = require("../dist/prompting/prompts/novel/characterMind.promptSchemas.js");

const now = new Date("2026-07-13T14:00:00.000Z");

function influenceRow(data = {}) {
  return {
    id: "influence-1",
    sessionId: "session-1",
    conversationSessionId: "conv-1",
    novelId: "novel-1",
    characterId: "character-1",
    sourceMindSnapshotId: "mind-1",
    summary: "他愿意先用一件小事验证对方。",
    behaviorGuidance: "先提出一个可撤回的小交换，再决定是否交出线索。",
    emotionalGuidance: "谨慎里带一点松动。",
    relationTension: "信任仍需被证明。",
    evidenceJson: JSON.stringify(["他仍在隐瞒钥匙的用途。"]),
    confidence: 0.78,
    targetStartChapterOrder: 8,
    targetEndChapterOrder: 10,
    status: "draft",
    activatedAt: null,
    appliedAt: null,
    resolvedChapterId: null,
    resolutionEvidenceJson: "[]",
    createdAt: now,
    updatedAt: now,
    ...data,
  };
}

function sessionRow(data = {}) {
  return {
    id: "session-1",
    novelId: "novel-1",
    characterId: "character-1",
    sourceMindSnapshotId: "mind-1",
    status: "active",
    turns: [],
    influences: [],
    createdAt: now,
    updatedAt: now,
    ...data,
  };
}

function mockCharacterRow(overrides = {}) {
  return {
    id: "character-1",
    name: "程秩",
    aliasesJson: "[]",
    role: "主角",
    storyFunction: null,
    personality: "谨慎",
    background: null,
    development: null,
    currentState: null,
    currentGoal: "查清真相",
    identityLabel: null,
    factionLabel: null,
    stanceLabel: null,
    voiceTexture: "低沉简短",
    signatureDetail: null,
    outerGoal: null,
    innerNeed: null,
    fear: null,
    wound: null,
    misbelief: null,
    secret: null,
    moralLine: null,
    ...overrides,
  };
}

function withPrismaMocks(overrides, run) {
  const originals = {};
  for (const [key, value] of Object.entries(overrides)) {
    originals[key] = prisma[key];
    prisma[key] = value;
  }
  return Promise.resolve()
    .then(run)
    .finally(() => {
      for (const [key, value] of Object.entries(originals)) {
        prisma[key] = value;
      }
      setPromptRunnerStructuredInvokerForTests();
    });
}

test("starting a dialogue archives the prior active session and binds the current mind snapshot when present", async () => {
  const service = new CharacterDialogueService();
  const archived = [];
  await withPrismaMocks({
    character: { findFirst: async () => ({ id: "character-1" }) },
    characterMindSnapshot: { findFirst: async () => ({ id: "mind-1" }) },
    $transaction: async (callback) => callback({
      characterDialogueSession: {
        updateMany: async (args) => {
          archived.push(args);
          return { count: 1 };
        },
        create: async () => sessionRow(),
      },
    }),
  }, async () => {
    const session = await service.startSession("novel-1", "character-1");
    assert.equal(session.status, "active");
    assert.equal(session.sourceMindSnapshotId, "mind-1");
    assert.deepEqual(archived[0].where, { novelId: "novel-1", characterId: "character-1", status: "active" });
    assert.equal(archived[0].data.status, "archived");
  });
});

test("recent dialogue history keeps the newest 12 turns (turns 9-20) and orders same-timestamp pairs author-before-character", () => {
  const turns = [];
  for (let round = 1; round <= 10; round += 1) {
    const ts = new Date(now.getTime() + round * 1000);
    turns.push({ id: `t-${round}-b`, role: "character", content: `第${round}轮角色回应`, createdAt: ts });
    turns.push({ id: `t-${round}-a`, role: "author", content: `第${round}轮作者发言`, createdAt: ts });
  }
  const selected = selectRecentDialogueTurns(turns, 12);
  assert.equal(selected.length, 12);
  assert.equal(selected[0].role, "author");
  assert.equal(selected[0].content, "第5轮作者发言");
  assert.equal(selected[selected.length - 1].role, "character");
  assert.equal(selected[selected.length - 1].content, "第10轮角色回应");

  const formatted = formatRecentDialogueHistory(turns, "林晚", 12);
  assert.doesNotMatch(formatted, /第1轮作者发言/);
  assert.doesNotMatch(formatted, /第4轮角色回应/);
  assert.match(formatted, /第8轮作者发言/);
  assert.match(formatted, /第10轮角色回应/);
});

test("two-stage dialogue injects verified AI-attributed spoken quotes, strips stale/future data, and saves turns with explicit IDs", async () => {
  const service = new CharacterDialogueService();
  const persistedTurns = [];
  const persistedInfluences = [];
  const capturedPrompts = [];
  let queriedTurnsOrder = null;
  let turnSeq = 0;

  const parsedDelta = characterMindDeltaSchema.parse({
    characterName: "程秩",
    currentInterpretation: "他怀疑顾沉隐瞒了账册去向。",
    evidence: ["程秩合上账册拒绝交出钥匙。"],
    spokenQuotes: ["钥匙在我手里，天亮前你把账算清。"],
    confidence: 0.9,
  });
  assert.deepEqual(parsedDelta.spokenQuotes, ["钥匙在我手里，天亮前你把账算清。"]);
  assert.equal(isQuoteVerifiedInChapterContent("钥匙在我手里，天亮前你把账算清。", "程秩冷声道：“钥匙在我手里，天亮前你把账算清。”"), true);
  assert.equal(isQuoteVerifiedInChapterContent("已被删改的台词", "程秩冷声道：“钥匙在我手里，天亮前你把账算清。”"), false);

  const twentyTurns = [];
  for (let round = 1; round <= 10; round += 1) {
    const ts = new Date(now.getTime() + round * 1000);
    twentyTurns.push({
      id: `turn-${round}-author`,
      role: "author",
      content: round === 8 ? "你先别告诉他真相。" : `第${round}轮提问`,
      createdAt: ts,
    });
    twentyTurns.push({
      id: `turn-${round}-char`,
      role: "character",
      content: round === 8 ? "好，我先瞒着他。" : `第${round}轮回答`,
      createdAt: new Date(ts.getTime() + 1),
    });
  }

  await withPrismaMocks({
    chapter: {
      findMany: async () => [{ order: 7, title: "雨夜码头", chapterStatus: "completed", generationState: "approved", content: "程秩站在码头边看着渡船靠岸，没有说话。" }],
    },
    characterDialogueSession: {
      findFirst: async (args) => {
        queriedTurnsOrder = args.include.turns.orderBy;
        return { id: "session-1", turns: twentyTurns.slice(-16).reverse() };
      },
    },
    characterMindSnapshot: {
      findFirst: async () => ({
        id: "mind-1", currentInterpretation: "他认为盟友还不可信。", privateIntent: null, activePlan: null,
        emotionalStance: "戒备", actionTendency: "试探", misbeliefsJson: "[]", evidenceJson: "[]",
      }),
      findMany: async () => [{
        evidenceJson: JSON.stringify([
          encodeAttributedVoiceQuote("钥匙在我手里，天亮前你把账算清。"),
          encodeAttributedVoiceQuote("这句已被作者从正文中删掉了。"),
        ]),
        emotionalStance: "戒备",
        confidence: 0.92,
        sourceChapter: {
          order: 3,
          content: "程秩冷声道：“钥匙在我手里，天亮前你把账算清。”",
        },
      }],
    },
    character: { findFirst: async () => mockCharacterRow() },
    storyStateSnapshot: { findFirst: async () => ({ summary: "钥匙仍在程秩手里", characterStates: [], informationStates: [] }) },
    characterRelationStage: {
      findMany: async () => [{
        sourceCharacter: { name: "程秩" },
        targetCharacter: { name: "顾沉" },
        stageLabel: "互相试探",
        stageSummary: "表面合作，暗中防备。",
        nextTurnPoint: "第 15 章顾沉背叛并夺走钥匙（未来机密）",
      }],
    },
    characterResourceLedgerItem: { findMany: async () => [] },
    characterDialogueInfluence: {
      updateMany: async () => ({ count: 0 }),
      findMany: async () => persistedInfluences,
    },
    novel: {
      findUnique: async () => ({
        title: "测试小说",
        genre: { name: "悬疑" },
        bible: null,
        bookContract: { coreSellingPoint: "追查真相", relationshipMainline: "第 30 章决裂复仇（未来主线）" },
      }),
    },
    $transaction: async (callback) => callback({
      characterDialogueTurn: {
        create: async ({ data }) => {
          turnSeq += 1;
          const row = { id: `turn-created-${turnSeq}`, ...data };
          persistedTurns.push(row);
          return row;
        },
      },
      characterDialogueInfluence: {
        create: async ({ data }) => {
          const row = influenceRow({ id: "influence-new", ...data });
          persistedInfluences.push(row);
          return row;
        },
      },
      characterDialogueSession: {
        findUniqueOrThrow: async () => sessionRow({
          turns: [...persistedTurns],
          influences: persistedInfluences.length > 0 ? [persistedInfluences[0]] : [],
        }),
      },
    }),
  }, async () => {
    setPromptRunnerStructuredInvokerForTests(async ({ label, messages }) => {
      capturedPrompts.push({ label, text: messages.map((m) => String(m.content)).join("\n") });
      if (label.startsWith("character.conversation.reply")) {
        return {
          data: { characterReply: "机会可以有，但钥匙不能先交。", uncertainty: null },
          repairUsed: false,
          repairAttempts: 0,
        };
      }
      return {
        data: {
          shouldSuggest: true,
          reason: "角色形成了先以小事验证对方的行动倾向。",
          influenceDraft: {
            summary: "他愿意先用小事验证盟友。",
            behaviorGuidance: "先提出一项可撤回的交换。",
            emotionalGuidance: "戒备略有松动。",
            relationTension: "信任仍需被证明。",
            evidence: ["作者希望他给机会，但他仍不交钥匙。"],
            confidence: 0.8,
          },
        },
        repairUsed: false,
        repairAttempts: 0,
      };
    });

    const result = await service.sendTurn("novel-1", "character-1", "session-1", "我希望你先给他一次机会。");
    assert.deepEqual(queriedTurnsOrder, [{ createdAt: "desc" }, { id: "desc" }]);
    assert.equal(result.characterTurn.id, "turn-created-2");
    assert.equal(result.characterTurn.content, "机会可以有，但钥匙不能先交。");
    assert.equal(result.influenceAssessmentStatus, "suggested");
    assert.equal(result.createdInfluenceId, "influence-new");
    assert.equal(result.influence?.id, "influence-new");
    assert.deepEqual(persistedTurns.map((item) => item.role), ["author", "character"]);
    assert.ok(persistedTurns[1].createdAt.getTime() > persistedTurns[0].createdAt.getTime());

    const replyCall = capturedPrompts.find((entry) => entry.label.startsWith("character.conversation.reply"));
    const evalCall = capturedPrompts.find((entry) => entry.label.startsWith("character.conversation.influence"));
    assert.ok(replyCall && evalCall);
    assert.match(replyCall.text, /你先别告诉他真相/);
    assert.match(evalCall.text, /你先别告诉他真相/);
    // Verified live quote from Chapter 3 (not in recentChapters Chapter 7) is explicitly injected into the voice block.
    assert.match(replyCall.text, /角色在正文中的已确认本人对白示例/);
    assert.match(replyCall.text, /- 第3章（戒备）：「钥匙在我手里，天亮前你把账算清。」/);
    assert.doesNotMatch(replyCall.text, /暂无可靠归属的本人正文对白样例/);
    assert.doesNotMatch(replyCall.text, /这句已被作者从正文中删掉了/);
    // Future turning points and mainline stay out of roleplay reply.
    assert.doesNotMatch(replyCall.text, /未来机密/);
    assert.doesNotMatch(replyCall.text, /未来主线/);
    assert.match(evalCall.text, /未来机密/);
  });

  assert.deepEqual(
    extractAttributedVoiceQuotesFromEvidence([encodeAttributedVoiceQuote("这句还在正文里。")], "她低声说：“这句还在正文里。”"),
    ["这句还在正文里。"],
  );
});

test("concurrent turns return their own characterTurn ID and attach uncertainty to the exact turn (P1-2)", async () => {
  const service = new CharacterDialogueService();
  const turnsInDb = [];
  let turnSeq = 0;

  await withPrismaMocks({
    chapter: { findMany: async () => [{ order: 7, title: "钥匙", chapterStatus: "completed", content: "正文" }] },
    characterDialogueSession: { findFirst: async () => ({ id: "session-1", turns: [...turnsInDb] }) },
    characterMindSnapshot: { findFirst: async () => null, findMany: async () => [] },
    character: { findFirst: async () => mockCharacterRow() },
    storyStateSnapshot: { findFirst: async () => null },
    characterRelationStage: { findMany: async () => [] },
    characterResourceLedgerItem: { findMany: async () => [] },
    characterDialogueInfluence: {
      updateMany: async () => ({ count: 0 }),
      findMany: async () => [],
    },
    novel: { findUnique: async () => ({ title: "测试小说", genre: null, bible: null, bookContract: null }) },
    $transaction: async (callback) => callback({
      characterDialogueTurn: {
        create: async ({ data }) => {
          turnSeq += 1;
          const row = { id: `turn-${turnSeq}`, ...data };
          turnsInDb.push(row);
          return row;
        },
      },
      characterDialogueInfluence: {
        create: async ({ data }) => influenceRow({ id: "inf-A", ...data }),
      },
      characterDialogueSession: {
        findUniqueOrThrow: async () => sessionRow({ turns: [...turnsInDb], influences: [] }),
      },
    }),
  }, async () => {
    setPromptRunnerStructuredInvokerForTests(async ({ label }) => {
      if (label.startsWith("character.conversation.reply")) {
        return { data: { characterReply: "回复A：先别交钥匙。", uncertainty: "不确定对方是否知情。" }, repairUsed: false, repairAttempts: 0 };
      }
      // Simulate concurrent Turn B completing and appending Reply B before Turn A finishes evaluation!
      turnsInDb.push(
        { id: "turn-B-author", sessionId: "session-1", role: "author", content: "对话B", createdAt: new Date(now.getTime() + 5000) },
        { id: "turn-B-char", sessionId: "session-1", role: "character", content: "回复B：今天天气不错。", createdAt: new Date(now.getTime() + 5001) },
      );
      return {
        data: {
          shouldSuggest: true,
          reason: "A 产生了试探倾向",
          influenceDraft: {
            summary: "建议A",
            behaviorGuidance: "先试探再交钥匙",
            evidence: ["回复A"],
            confidence: 0.85,
          },
        },
        repairUsed: false,
        repairAttempts: 0,
      };
    });

    const resultA = await service.sendTurn("novel-1", "character-1", "session-1", "对话A");
    // Turn A must still return Reply A (turn-2), NOT Reply B (turn-B-char)!
    assert.equal(resultA.characterTurn.id, "turn-2");
    assert.equal(resultA.characterTurn.content, "回复A：先别交钥匙。");
    assert.equal(resultA.uncertainty, "不确定对方是否知情。");
    assert.equal(resultA.influence?.id, "inf-A");
  });
});

test("repeated session reads never bump influence updatedAt (P1-1) and pendingInfluences are not truncated by 12 historical records (P2-1)", async () => {
  const convService = new CharacterConversationService();
  const dialogueService = new CharacterDialogueService();
  const originalUpdatedAt = new Date("2026-07-13T14:20:06.391Z");
  const oldDraft = influenceRow({
    id: "draft-oldest",
    sessionId: "legacy-1",
    conversationSessionId: "conv-1",
    status: "draft",
    summary: "第 1 条早期的待确认建议",
    createdAt: new Date("2026-07-13T12:00:00.000Z"),
    updatedAt: originalUpdatedAt,
  });
  const fifteenHistorical = Array.from({ length: 15 }, (_, idx) =>
    influenceRow({
      id: `hist-${idx + 1}`,
      sessionId: "legacy-1",
      conversationSessionId: "conv-1",
      status: "dismissed",
      createdAt: new Date(now.getTime() + (idx + 1) * 1000),
      updatedAt: new Date(now.getTime() + (idx + 1) * 1000),
    }),
  );
  let influenceUpdateManyCalls = 0;

  await withPrismaMocks({
    characterDialogueSession: {
      findFirst: async () => ({ id: "legacy-1", novelId: "novel-1", characterId: "character-1", status: "active", turns: [], influences: [fifteenHistorical[14]], createdAt: now, updatedAt: now }),
      findUniqueOrThrow: async () => ({ id: "legacy-1", novelId: "novel-1", characterId: "character-1", sourceMindSnapshotId: null, status: "active", turns: [], createdAt: now, updatedAt: now }),
    },
    characterConversationSession: {
      findUnique: async () => ({ id: "conv-1", legacyDialogueSessionId: "legacy-1", status: "active", turns: [] }),
      findUniqueOrThrow: async () => ({
        id: "conv-1",
        subjectKind: "novel_character",
        subjectId: "character-1",
        scopeKind: "novel",
        scopeId: "novel-1",
        interactionPolicy: "novel_influence",
        chapterAnchor: null,
        legacyDialogueSessionId: "legacy-1",
        status: "active",
        turns: [],
        influences: [fifteenHistorical[14]],
        createdAt: now,
        updatedAt: now,
      }),
      findFirst: async () => ({
        id: "conv-1",
        subjectKind: "novel_character",
        subjectId: "character-1",
        scopeKind: "novel",
        scopeId: "novel-1",
        interactionPolicy: "novel_influence",
        chapterAnchor: null,
        legacyDialogueSessionId: "legacy-1",
        status: "active",
        turns: [],
        influences: [fifteenHistorical[14]],
        createdAt: now,
        updatedAt: now,
      }),
    },
    chapter: { findMany: async () => [{ order: 7, chapterStatus: "completed", content: "正文" }] },
    characterDialogueInfluence: {
      count: async () => 0,
      updateMany: async () => {
        influenceUpdateManyCalls += 1;
        return { count: 0 };
      },
      findMany: async ({ where }) => {
        if (where.status === "draft") return [oldDraft];
        return [];
      },
    },
  }, async () => {
    const req = { kind: "novel_character", id: "character-1", scopeKind: "novel", scopeId: "novel-1" };
    const first = await convService.getActiveSession(req);
    const second = await convService.getActiveSession(req);
    // Steady-state reads must perform ZERO writes to CharacterDialogueInfluence!
    assert.equal(influenceUpdateManyCalls, 0);
    assert.equal(first.pendingInfluences.length, 1);
    assert.equal(first.pendingInfluences[0].id, "draft-oldest");
    assert.equal(first.pendingInfluences[0].updatedAt, originalUpdatedAt.toISOString());
    assert.equal(second.pendingInfluences[0].updatedAt, originalUpdatedAt.toISOString());

    const direct = await dialogueService.getActiveSession("novel-1", "character-1");
    assert.equal(direct.pendingInfluences.length, 1);
    assert.equal(direct.pendingInfluences[0].id, "draft-oldest");
  });
});

test("casual follow-up turn returns none without masquerading prior draft, and evaluation failure preserves saved turns", async () => {
  const service = new CharacterDialogueService();
  const olderDraft = influenceRow({ id: "draft-old", summary: "上一轮遗留草稿" });
  const savedTurns = [];
  let seq = 0;

  await withPrismaMocks({
    chapter: { findMany: async () => [{ order: 7, title: "钥匙", chapterStatus: "completed", content: "正文" }] },
    characterDialogueSession: { findFirst: async () => ({ id: "session-1", turns: [] }) },
    characterMindSnapshot: { findFirst: async () => null, findMany: async () => [] },
    character: { findFirst: async () => mockCharacterRow() },
    storyStateSnapshot: { findFirst: async () => null },
    characterRelationStage: { findMany: async () => [] },
    characterResourceLedgerItem: { findMany: async () => [] },
    characterDialogueInfluence: {
      updateMany: async () => ({ count: 0 }),
      findMany: async () => [olderDraft],
    },
    novel: { findUnique: async () => ({ title: "测试小说", genre: null, bible: null, bookContract: null }) },
    $transaction: async (callback) => callback({
      characterDialogueTurn: {
        create: async ({ data }) => {
          seq += 1;
          const row = { id: `turn-${seq}`, ...data };
          savedTurns.push(row);
          return row;
        },
      },
      characterDialogueSession: {
        findUniqueOrThrow: async () => sessionRow({
          turns: [...savedTurns],
          influences: [olderDraft],
        }),
      },
    }),
  }, async () => {
    setPromptRunnerStructuredInvokerForTests(async ({ label }) => {
      if (label.startsWith("character.conversation.reply")) {
        return { data: { characterReply: "还没，忙着对账。", uncertainty: null }, repairUsed: false, repairAttempts: 0 };
      }
      return { data: { shouldSuggest: false, reason: "日常寒暄", influenceDraft: null }, repairUsed: false, repairAttempts: 0 };
    });

    const casualResult = await service.sendTurn("novel-1", "character-1", "session-1", "你今天吃饭了吗？");
    assert.equal(casualResult.influenceAssessmentStatus, "none");
    assert.equal(casualResult.influence, null);
    assert.equal(casualResult.createdInfluenceId, null);
    assert.equal(casualResult.session.pendingInfluences.length, 1);
    assert.equal(casualResult.session.pendingInfluences[0].id, "draft-old");

    setPromptRunnerStructuredInvokerForTests(async ({ label }) => {
      if (label.startsWith("character.conversation.reply")) {
        return { data: { characterReply: "先别问了。", uncertainty: null }, repairUsed: false, repairAttempts: 0 };
      }
      throw new Error("eval model timeout");
    });

    const failedEvalResult = await service.sendTurn("novel-1", "character-1", "session-1", "还有别的事吗？");
    assert.equal(failedEvalResult.influenceAssessmentStatus, "failed");
    assert.equal(failedEvalResult.influence, null);
    assert.equal(failedEvalResult.createdInfluenceId, null);
    assert.equal(savedTurns.length, 4);
  });
});

test("atomic activate and dismiss enforce exact influenceId, version match, and confirmedConflictIds scope (P1-1, P1-3, P2-2)", async () => {
  const service = new CharacterDialogueService();
  const draft1 = influenceRow({ id: "draft-1", summary: "窗口 A 的草稿", updatedAt: now });
  const draft2 = influenceRow({ id: "draft-2", summary: "窗口 B 的新草稿", updatedAt: new Date(now.getTime() + 5000) });
  const activeConflict = influenceRow({ id: "active-9", status: "active", summary: "既有生效建议", targetStartChapterOrder: 8, targetEndChapterOrder: 10 });
  const store = new Map([
    [draft1.id, { ...draft1 }],
    [draft2.id, { ...draft2 }],
    [activeConflict.id, { ...activeConflict }],
  ]);
  const supersededCalls = [];

  const mockInfluenceTable = {
    updateMany: async (args) => {
      if (args.data.status === "superseded") {
        supersededCalls.push(args);
        return { count: 1 };
      }
      if (args.where.id && typeof args.where.id === "string") {
        const existing = store.get(args.where.id);
        if (!existing) return { count: 0 };
        if (args.where.status && existing.status !== args.where.status) return { count: 0 };
        if (args.where.updatedAt && existing.updatedAt.getTime() !== args.where.updatedAt.getTime()) return { count: 0 };
        store.set(existing.id, { ...existing, ...args.data, updatedAt: new Date(now.getTime() + 10_000) });
        return { count: 1 };
      }
      return { count: 0 };
    },
    findFirst: async ({ where }) => {
      if (where.id) return store.get(where.id) ?? null;
      return [...store.values()].find((item) => item.status === where.status) ?? null;
    },
    findMany: async ({ where }) => {
      return [...store.values()].filter((item) =>
        item.status === where.status
        && (!where.id?.not || item.id !== where.id.not)
        && item.targetStartChapterOrder <= where.targetStartChapterOrder.lte
        && item.targetEndChapterOrder >= where.targetEndChapterOrder.gte,
      );
    },
  };

  await withPrismaMocks({
    character: {
      findFirst: async () => mockCharacterRow(),
      findMany: async () => [mockCharacterRow()],
    },
    chapter: {
      findMany: async () => [{ id: "ch-7", order: 7, chapterStatus: "completed", generationState: "approved", content: "正文" }],
    },
    volumePlan: { findMany: async () => [] },
    characterTimeline: { findMany: async () => [] },
    characterDialogueInfluence: mockInfluenceTable,
    $transaction: async (callback) => callback({ characterDialogueInfluence: mockInfluenceTable }),
  }, async () => {
    await assert.rejects(
      () => service.activateLatestDraftInfluence("novel-1", "character-1", "session-1", {
        influenceId: draft1.id,
        expectedUpdatedAt: draft1.updatedAt.toISOString(),
      }),
      /请确认替换后再应用/,
    );

    await assert.rejects(
      () => service.activateLatestDraftInfluence("novel-1", "character-1", "session-1", {
        influenceId: draft1.id,
        expectedUpdatedAt: draft1.updatedAt.toISOString(),
        confirmSupersede: true,
        confirmedConflictIds: ["other-id"],
      }),
      /冲突建议已发生变化/,
    );

    const activated = await service.activateLatestDraftInfluence("novel-1", "character-1", "session-1", {
      influenceId: draft1.id,
      expectedUpdatedAt: draft1.updatedAt.toISOString(),
      confirmSupersede: true,
      confirmedConflictIds: [activeConflict.id],
    });
    assert.equal(activated.id, draft1.id);
    assert.equal(activated.status, "active");
    assert.equal(store.get(draft2.id).status, "draft");
    assert.equal(supersededCalls.length, 1);
    // Server must only supersede the explicitly confirmed conflict IDs!
    assert.deepEqual(supersededCalls[0].where.id.in, [activeConflict.id]);

    await assert.rejects(
      () => service.dismissLatestDraftInfluence("novel-1", "character-1", "session-1", {
        influenceId: draft1.id,
      }),
      /只有待确认的建议可以忽略/,
    );

    await assert.rejects(
      () => service.dismissLatestDraftInfluence("novel-1", "character-1", "session-1", {
        influenceId: draft2.id,
        expectedUpdatedAt: now.toISOString(),
      }),
      /已在其他窗口更新/,
    );

    const dismissed = await service.dismissLatestDraftInfluence("novel-1", "character-1", "session-1", {
      influenceId: draft2.id,
      expectedUpdatedAt: draft2.updatedAt.toISOString(),
    });
    assert.equal(dismissed.id, draft2.id);
    assert.equal(dismissed.status, "dismissed");
    assert.equal(store.get(draft1.id).status, "active");
  });
});

test("withdrawInfluenceById uses atomic status check so a concurrently applied influence cannot be overwritten (P1-2)", async () => {
  const service = new CharacterDialogueService();
  let rowState = influenceRow({
    id: "inf-race",
    status: "active",
    resolvedChapterId: null,
  });

  await withPrismaMocks({
    chapter: { findMany: async () => [{ order: 7, chapterStatus: "completed", content: "正文" }] },
    characterDialogueInfluence: {
      findFirst: async () => {
        const snapshot = { ...rowState };
        // Simulate auto-director completing the chapter and marking the influence applied right after findFirst.
        if (rowState.status === "active") {
          rowState = {
            ...rowState,
            status: "applied",
            appliedAt: new Date(now.getTime() + 1000),
            resolvedChapterId: "finished-chapter",
          };
        }
        return snapshot;
      },
      updateMany: async ({ where, data }) => {
        const allowed = Array.isArray(where.status?.in) ? where.status.in : [where.status];
        if (where.id === rowState.id && allowed.includes(rowState.status)) {
          rowState = { ...rowState, ...data };
          return { count: 1 };
        }
        return { count: 0 };
      },
    },
  }, async () => {
    await assert.rejects(
      () => service.withdrawInfluenceById("novel-1", "character-1", "inf-race"),
      (error) => {
        assert.equal(error.statusCode, 409);
        assert.match(error.message, /已体现或已结束/);
        return true;
      },
    );
    assert.equal(rowState.status, "applied");
    assert.equal(rowState.resolvedChapterId, "finished-chapter");
  });
});
