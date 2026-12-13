const test = require("node:test");
const assert = require("node:assert/strict");

const { prisma } = require("../dist/db/prisma.js");
const { setPromptRunnerStructuredInvokerForTests } = require("../dist/prompting/core/promptRunner.js");
const {
  CharacterDialogueService,
  formatRecentDialogueHistory,
  selectRecentDialogueTurns,
} = require("../dist/services/novel/characterDialogue/CharacterDialogueService.js");

const now = new Date("2026-07-13T14:00:00.000Z");

function influenceRow(data = {}) {
  return {
    id: "influence-1",
    sessionId: "session-1",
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
    // Deliberately insert character before author at identical timestamp to verify deterministic tie-breaking.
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

test("two-stage dialogue turn saves reply first, strips future relation turning points from roleplay, and isolates turn-bound draft creation", async () => {
  const service = new CharacterDialogueService();
  const persistedTurns = [];
  const persistedInfluences = [];
  const capturedPrompts = [];
  let queriedTurnsOrder = null;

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
      findMany: async () => [{ order: 7, title: "钥匙", chapterStatus: "completed", generationState: "approved", content: "程秩没有交出钥匙。" }],
    },
    characterDialogueSession: {
      findFirst: async (args) => {
        queriedTurnsOrder = args.include.turns.orderBy;
        // Simulate Prisma returning the newest 16 turns in descending order.
        return { id: "session-1", turns: twentyTurns.slice(-16).reverse() };
      },
    },
    characterMindSnapshot: {
      findFirst: async () => ({
        id: "mind-1", currentInterpretation: "他认为盟友还不可信。", privateIntent: null, activePlan: null,
        emotionalStance: "戒备", actionTendency: "试探", misbeliefsJson: "[]", evidenceJson: "[]",
      }),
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
    characterDialogueInfluence: { updateMany: async () => ({ count: 0 }) },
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
        createMany: async ({ data }) => {
          persistedTurns.push(...data);
          return { count: data.length };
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
          turns: [
            { id: "turn-author", role: "author", content: "我希望你先给他一次机会。", createdAt: now },
            { id: "turn-character", role: "character", content: "机会可以有，但钥匙不能先交。", createdAt: new Date(now.getTime() + 1) },
          ],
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
    assert.equal(result.characterTurn.content, "机会可以有，但钥匙不能先交。");
    assert.equal(result.influenceAssessmentStatus, "suggested");
    assert.equal(result.createdInfluenceId, "influence-new");
    assert.equal(result.influence?.id, "influence-new");
    assert.deepEqual(persistedTurns.map((item) => item.role), ["author", "character"]);
    assert.ok(persistedTurns[1].createdAt.getTime() > persistedTurns[0].createdAt.getTime());
    assert.equal(persistedInfluences.length, 1);
    assert.equal(persistedInfluences[0].targetStartChapterOrder, 8);
    assert.equal(persistedInfluences[0].targetEndChapterOrder, 10);

    const replyCall = capturedPrompts.find((entry) => entry.label.startsWith("character.conversation.reply"));
    const evalCall = capturedPrompts.find((entry) => entry.label.startsWith("character.conversation.influence"));
    assert.ok(replyCall && evalCall);
    // Round 8 retraction must be visible to both reply and evaluation prompts.
    assert.match(replyCall.text, /你先别告诉他真相/);
    assert.match(evalCall.text, /你先别告诉他真相/);
    // Future turning points and mainline must NOT leak into in-character roleplay reply.
    assert.doesNotMatch(replyCall.text, /未来机密/);
    assert.doesNotMatch(replyCall.text, /未来主线/);
    assert.match(evalCall.text, /未来机密/);
  });
});

test("casual follow-up turn returns none without masquerading prior draft, and evaluation failure preserves saved turns", async () => {
  const service = new CharacterDialogueService();
  const olderDraft = influenceRow({ id: "draft-old", summary: "上一轮遗留草稿" });
  let savedTurnCount = 0;

  await withPrismaMocks({
    chapter: { findMany: async () => [{ order: 7, title: "钥匙", chapterStatus: "completed", content: "正文" }] },
    characterDialogueSession: { findFirst: async () => ({ id: "session-1", turns: [] }) },
    characterMindSnapshot: { findFirst: async () => null },
    character: { findFirst: async () => mockCharacterRow() },
    storyStateSnapshot: { findFirst: async () => null },
    characterRelationStage: { findMany: async () => [] },
    characterResourceLedgerItem: { findMany: async () => [] },
    characterDialogueInfluence: { updateMany: async () => ({ count: 0 }) },
    novel: { findUnique: async () => ({ title: "测试小说", genre: null, bible: null, bookContract: null }) },
    $transaction: async (callback) => callback({
      characterDialogueTurn: {
        createMany: async ({ data }) => {
          savedTurnCount += data.length;
          return { count: data.length };
        },
      },
      characterDialogueSession: {
        findUniqueOrThrow: async () => sessionRow({
          turns: [
            { id: "turn-author", role: "author", content: "你今天吃饭了吗？", createdAt: now },
            { id: "turn-character", role: "character", content: "还没，忙着对账。", createdAt: new Date(now.getTime() + 1) },
          ],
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
    assert.equal(savedTurnCount, 4);
  });
});

test("activating and dismissing by explicit influenceId isolates interleaved drafts, enforces conflict confirmation, and protects active influences", async () => {
  const service = new CharacterDialogueService();
  const draft1 = influenceRow({ id: "draft-1", summary: "窗口 A 的草稿", updatedAt: now });
  const draft2 = influenceRow({ id: "draft-2", summary: "窗口 B 的新草稿", updatedAt: new Date(now.getTime() + 5000) });
  const activeConflict = influenceRow({ id: "active-9", status: "active", summary: "既有生效建议", targetStartChapterOrder: 8, targetEndChapterOrder: 10 });
  const store = new Map([
    [draft1.id, { ...draft1 }],
    [draft2.id, { ...draft2 }],
    [activeConflict.id, { ...activeConflict }],
  ]);
  const supersededUpdates = [];

  const mockInfluenceTable = {
    updateMany: async (args) => {
      if (args.data.status === "superseded") supersededUpdates.push(args);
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
    update: async ({ where, data }) => {
      const existing = store.get(where.id);
      const updated = { ...existing, ...data, updatedAt: new Date(now.getTime() + 10_000) };
      store.set(where.id, updated);
      return updated;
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
    // 1. Overlapping active influence requires explicit confirmSupersede.
    await assert.rejects(
      () => service.activateLatestDraftInfluence("novel-1", "character-1", "session-1", {
        influenceId: draft1.id,
        expectedUpdatedAt: draft1.updatedAt.toISOString(),
      }),
      /请确认替换后再应用/,
    );

    // 2. Stale conflict confirmation list is rejected with 409.
    await assert.rejects(
      () => service.activateLatestDraftInfluence("novel-1", "character-1", "session-1", {
        influenceId: draft1.id,
        expectedUpdatedAt: draft1.updatedAt.toISOString(),
        confirmSupersede: true,
        confirmedConflictIds: ["other-id"],
      }),
      /冲突建议已发生变化/,
    );

    // 3. Activating draft-1 with explicit ID and confirmed conflict IDs activates ONLY draft-1; draft-2 remains untouched!
    const activated = await service.activateLatestDraftInfluence("novel-1", "character-1", "session-1", {
      influenceId: draft1.id,
      expectedUpdatedAt: draft1.updatedAt.toISOString(),
      confirmSupersede: true,
      confirmedConflictIds: [activeConflict.id],
    });
    assert.equal(activated.id, draft1.id);
    assert.equal(activated.status, "active");
    assert.equal(store.get(draft2.id).status, "draft");
    assert.equal(supersededUpdates.length, 1);
    assert.equal(supersededUpdates[0].where.status, "active");
    assert.equal(supersededUpdates[0].data.status, "superseded");

    // 4. Dismissing an already-active influence is rejected (must use withdrawInfluenceById).
    await assert.rejects(
      () => service.dismissLatestDraftInfluence("novel-1", "character-1", "session-1", {
        influenceId: draft1.id,
      }),
      /只有待确认的建议可以忽略/,
    );

    // 5. Dismissing draft-2 with stale expectedUpdatedAt is rejected (409).
    await assert.rejects(
      () => service.dismissLatestDraftInfluence("novel-1", "character-1", "session-1", {
        influenceId: draft2.id,
        expectedUpdatedAt: now.toISOString(),
      }),
      /已在其他窗口更新/,
    );

    // 6. Dismissing draft-2 with matching version succeeds without touching draft-1.
    const dismissed = await service.dismissLatestDraftInfluence("novel-1", "character-1", "session-1", {
      influenceId: draft2.id,
      expectedUpdatedAt: draft2.updatedAt.toISOString(),
    });
    assert.equal(dismissed.id, draft2.id);
    assert.equal(dismissed.status, "dismissed");
    assert.equal(store.get(draft1.id).status, "active");
  });
});
