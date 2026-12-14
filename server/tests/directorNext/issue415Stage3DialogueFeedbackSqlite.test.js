const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "issue-415-stage3-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const promptRunner = require("../../dist/prompting/core/promptRunner");
const { CharacterDialogueService } = require("../../dist/services/novel/characterDialogue/CharacterDialogueService");
const { ChapterArtifactDeltaService } = require("../../dist/services/novel/runtime/ChapterArtifactDeltaService");
const { readChapterChangeReport } = require("../../dist/app/director/workspace/chapterChangeReport");
const { encodeAttributedVoiceQuote } = require("../../dist/services/novel/characterDialogue/voiceContext");
const { GenerationContextAssembler } = require("../../dist/services/novel/runtime/GenerationContextAssembler");
const { buildDynamicCharacterGuidance, buildParticipants } = require("../../dist/prompting/prompts/novel/chapterLayeredContextCharacters");
const { buildParticipantText, buildCharacterGuidanceText } = require("../../dist/prompting/prompts/novel/chapterLayeredContextShared");
const { ManualChapterStore } = require("../../dist/services/novel/chapterEditor/persistence/ManualChapterStore");
const { DefaultNovelApplicationServices } = require("../../dist/services/novel/application/NovelApplicationServices");

test.after(async () => {
  await prisma.$disconnect();
});

async function seedDialogueBook(tag) {
  const novel = await prisma.novel.create({
    data: {
      title: `阶段3测试-${tag}`,
      directorVersion: "v2",
    },
  });
  const character = await prisma.character.create({
    data: {
      novelId: novel.id,
      name: "程秩",
      role: "主角",
      personality: "沉稳克制、算账极细",
      voiceTexture: "语速平缓、惜字如金",
      currentGoal: "在青云坊市守住灵植铺",
    },
  });
  const ch1 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 1,
      title: "第一章 盘账",
      content: "程秩合上账本，平静道：“这批灵谷，少一粒我都不签契。”",
      expectation: "程秩清点坊市灵谷账目",
    },
  });
  const ch2 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 2,
      title: "第二章 试探",
      content: "程秩盯着管事的衣袖，没有接茶，只淡淡说了句货色还没验完。",
      expectation: "管事登门试探程秩",
    },
  });
  const ch3 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 3,
      title: "第三章 摊牌",
      content: "程秩当众翻开旧账，冷声拒绝了坊市铺主会的涨租要求。",
      expectation: "程秩拒绝涨租要求",
    },
  });
  return { novel, character, chapters: [ch1, ch2, ch3] };
}

test("Stage 3: separates reply from evaluation, retries failed evaluation cleanly with turn provenance and tier routing", async (t) => {
  const { novel, character } = await seedDialogueBook("retry-and-tiers");
  const service = new CharacterDialogueService();
  const session = await service.startSession(novel.id, character.id);

  // 1) Casual chat / explicit rejection / ambiguous prompt -> no suggestion.
  let evalMode = "fail";
  t.mock.method(promptRunner, "runStructuredPrompt", async ({ asset }) => {
    if (asset.id === "character.conversation.reply") {
      return {
        output: {
          characterReply: "铺子里的灵谷刚晒完，账本我也理清了，往后绝不再信执事的口头承诺。",
          uncertainty: null,
        },
      };
    }
    if (evalMode === "fail") {
      throw new Error("simulated evaluation timeout");
    }
    if (evalMode === "none") {
      return {
        output: { shouldSuggest: false, reason: "仅日常闲聊或作者明确否定改动", influenceDraft: null },
      };
    }
    if (evalMode === "long_term") {
      return {
        output: {
          shouldSuggest: true,
          reason: "涉及长期路线转向",
          influenceDraft: {
            summary: "程秩决定彻底放弃依附青云宗，转走坊市独立商路",
            behaviorGuidance: "后续拒绝所有宗门招揽并着手建立独立进货渠",
            emotionalGuidance: "外松内紧，对宗门使者保持礼貌疏离",
            relationTension: "与外门执事的隐性利益裂痕公开化",
            impactTier: "long_term",
            mediumTermRelationFocus: "与外门执事从上下级转为竞合关系",
            mediumTermStageGoal: "在坊市建立不依赖宗门的灵谷渠道",
            longTermBookEditPrompt: "主角程秩不再加入青云宗，改走坊市独立经营灵植铺路线，请预览跨阶段影响。",
            evidence: ["往后绝不再信执事的口头承诺"],
            confidence: 0.9,
          },
        },
      };
    }
    return {
      output: {
        shouldSuggest: true,
        reason: "短期戒备策略变化",
        influenceDraft: {
          summary: "见到坊市管事时先验货再签契，不再轻易让步",
          behaviorGuidance: "面对管事施压时保持冷静，先核对灵谷账目",
          emotionalGuidance: "克制警惕",
          relationTension: "对管事不再客套敷衍",
          impactTier: "short_term",
          evidence: ["往后绝不再信执事的口头承诺"],
          confidence: 0.88,
        },
      },
    };
  });

  // Step A: Reply succeeds, background evaluation fails -> dialogue turn is still saved & readable!
  const failedTurn = await service.sendTurn(novel.id, character.id, session.id, "执事又来画大饼了，你还打算信他吗？");
  assert.equal(failedTurn.influenceAssessmentStatus, "failed");
  assert.equal(failedTurn.influence, null);
  assert.equal(failedTurn.session.turns.length, 2);
  const savedCharTurnId = failedTurn.characterTurn.id;

  // Step B: Retry evaluation independently -> does NOT duplicate turns, attaches exact turn provenance & long_term tier.
  evalMode = "long_term";
  const retried = await service.retryInfluenceEvaluation(novel.id, character.id, session.id, {
    turnId: savedCharTurnId,
  });
  assert.equal(retried.influenceAssessmentStatus, "suggested");
  assert.equal(retried.session.turns.length, 2, "Retry must not duplicate saved dialogue turns");
  assert.equal(retried.influence?.impactTier, "long_term");
  assert.equal(retried.influence?.sourceCharacterTurnId, savedCharTurnId);
  assert.ok(retried.influence?.sourceAuthorTurnId);
  assert.equal(retried.influence?.sourceAuthorQuote, "执事又来画大饼了，你还打算信他吗？");
  assert.match(retried.influence?.longTermBookEditPrompt ?? "", /AI|预览|灵植铺/);

  // Step C: Retrying the same turn again deduplicates and returns the existing draft.
  const retriedAgain = await service.retryInfluenceEvaluation(novel.id, character.id, session.id, {
    turnId: savedCharTurnId,
  });
  assert.equal(retriedAgain.influence?.id, retried.influence?.id);

  // Step D: Casual chat / explicit rejection returns none and creates no influence.
  evalMode = "none";
  const casual = await service.sendTurn(novel.id, character.id, session.id, "我就随便问问，先别改后面剧情。");
  assert.equal(casual.influenceAssessmentStatus, "none");
  assert.equal(casual.influence, null);
});

test("Stage 3: chapter change report traces source turn quote, unapplied reason on defer, and evidence on applied without blocking", async (t) => {
  const { novel, character, chapters } = await seedDialogueBook("report-trace");
  const dialogueService = new CharacterDialogueService();
  const artifactService = new ChapterArtifactDeltaService();
  const session = await dialogueService.startSession(novel.id, character.id);

  t.mock.method(promptRunner, "runStructuredPrompt", async ({ asset }) => {
    if (asset.id === "character.conversation.reply") {
      return { output: { characterReply: "下次见了管事，账没算清前我绝不碰他递来的茶。", uncertainty: null } };
    }
    return {
      output: {
        shouldSuggest: true,
        reason: "具体短期行为变化",
        influenceDraft: {
          summary: "见管事时不接茶，先核对灵谷旧账",
          behaviorGuidance: "碰面时冷淡拒茶，要求先验货对账",
          impactTier: "short_term",
          evidence: ["账没算清前我绝不碰他递来的茶"],
          confidence: 0.92,
        },
      },
    };
  });

  const turnRes = await dialogueService.sendTurn(novel.id, character.id, session.id, "下次管事再请你喝茶谈涨租，你怎么应对？");
  assert.ok(turnRes.influence);

  // Activate the suggestion for chapters 2-3 (adjusting window explicitly).
  await prisma.chapter.update({ where: { id: chapters[1].id }, data: { content: "" } });
  await prisma.chapter.update({ where: { id: chapters[2].id }, data: { content: "" } });
  const activated = await dialogueService.activateLatestDraftInfluence(novel.id, character.id, session.id, {
    influenceId: turnRes.influence.id,
    targetStartChapterOrder: 2,
    targetEndChapterOrder: 3,
  });
  assert.equal(activated.status, "active");

  // Write chapter 2 prose where the suggestion is deferred (not yet reflected) -> must keep active & record unappliedReason.
  const ch2Prose = "程秩清点完灵谷袋口，天色已暗，管事并未按约定登门。";
  await prisma.chapter.update({ where: { id: chapters[1].id }, data: { content: ch2Prose } });
  const deferAppliedCount = await artifactService.applyCharacterDialogueInfluenceResolutions({
    novelId: novel.id,
    chapterId: chapters[1].id,
    expectedChapterContent: ch2Prose,
    chapterOrder: 2,
    activeInfluences: [{
      id: activated.id,
      characterId: character.id,
      characterName: character.name,
      summary: activated.summary,
      behaviorGuidance: activated.behaviorGuidance,
      emotionalGuidance: activated.emotionalGuidance ?? null,
      relationTension: activated.relationTension ?? null,
      targetStartChapterOrder: 2,
      targetEndChapterOrder: 3,
    }],
    resolutions: [{
      influenceId: activated.id,
      status: "defer",
      evidence: [],
      unappliedReason: "本章管事未出场，程秩尚无当面拒茶对账的机会。",
      confidence: 0.9,
    }],
  });
  assert.equal(deferAppliedCount, 0);

  const ch2Report = await readChapterChangeReport(novel.id, chapters[1].id);
  const ch2Inf = ch2Report.dialogueInfluences.find((item) => item.id === activated.id);
  assert.equal(ch2Inf?.status, "active");
  assert.equal(ch2Inf?.appliedInThisChapter, false);
  assert.equal(ch2Inf?.unappliedReason, "本章管事未出场，程秩尚无当面拒茶对账的机会。");
  assert.equal(ch2Inf?.sourceAuthorQuote, "下次管事再请你喝茶谈涨租，你怎么应对？");
  assert.ok(ch2Inf?.activatedAt);

  // Write chapter 3 prose where the suggestion IS reflected -> applied with quote evidence & source trace.
  const ch3Prose = "管事端上热茶，程秩抬手推回茶盏，先把旧账摊在桌面。";
  await prisma.chapter.update({ where: { id: chapters[2].id }, data: { content: ch3Prose } });
  const ch3AppliedCount = await artifactService.applyCharacterDialogueInfluenceResolutions({
    novelId: novel.id,
    chapterId: chapters[2].id,
    expectedChapterContent: ch3Prose,
    chapterOrder: 3,
    activeInfluences: [{
      id: activated.id,
      characterId: character.id,
      characterName: character.name,
      summary: activated.summary,
      behaviorGuidance: activated.behaviorGuidance,
      emotionalGuidance: activated.emotionalGuidance ?? null,
      relationTension: activated.relationTension ?? null,
      targetStartChapterOrder: 2,
      targetEndChapterOrder: 3,
    }],
    resolutions: [{
      influenceId: activated.id,
      status: "applied",
      evidence: ["程秩抬手推回茶盏，先把旧账摊在桌面。"],
      confidence: 0.95,
    }],
  });
  assert.equal(ch3AppliedCount, 1);

  const ch3Report = await readChapterChangeReport(novel.id, chapters[2].id);
  const ch3Inf = ch3Report.dialogueInfluences.find((item) => item.id === activated.id);
  assert.equal(ch3Inf?.status, "applied");
  assert.equal(ch3Inf?.appliedInThisChapter, true);
  assert.deepEqual(ch3Inf?.evidenceQuotes, ["程秩抬手推回茶盏，先把旧账摊在桌面。"]);
  assert.equal(ch3Inf?.sourceAuthorQuote, "下次管事再请你喝茶谈涨租，你怎么应对？");
});

test("Stage 3: verified voice samples flow into prose generation & audit context and auto-invalidate on prose edit or snapshot restore", async () => {
  const { novel, character, chapters } = await seedDialogueBook("voice-reuse");
  const store = new ManualChapterStore();
  const appServices = new DefaultNovelApplicationServices();

  const encoded = encodeAttributedVoiceQuote(
    "这批灵谷，少一粒我都不签契。",
    chapters[0].content,
    "程秩合上账本，平静道",
  );
  await prisma.characterMindSnapshot.create({
    data: {
      novelId: novel.id,
      characterId: character.id,
      sourceChapterId: chapters[0].id,
      sourceType: "chapter_artifact",
      currentInterpretation: "核查账目底线",
      evidenceJson: JSON.stringify([encoded, "普通思路依据：坚守坊市底价"]),
      isCurrent: true,
    },
  });

  // Snapshot before speaker swap so we can verify restore reverification too.
  const preEditSnap = await appServices.createNovelSnapshot(novel.id, "manual", "换说话人前快照");

  // 1) Before edit: GenerationContextAssembler + participant/guidance builders surface verified voice sample cleanly (no [v:...] tag).
  const assembler = new GenerationContextAssembler();
  const assembled = await assembler.assemble(novel.id, chapters[1].id, {});
  const mindState = assembled.contextPackage.characterMindStates.find((item) => item.characterId === character.id);
  assert.deepEqual(mindState?.verifiedVoiceQuotes, ["这批灵谷，少一粒我都不签契。"]);

  const dynamicGuidance = buildDynamicCharacterGuidance({
    ...assembled.contextPackage,
    characterDynamics: {
      characters: [{
        characterId: character.id,
        name: character.name,
        role: character.role,
        castRole: "protagonist",
        volumeRoleLabel: "主角",
        volumeResponsibility: "推进灵植铺主线",
        currentGoal: character.currentGoal,
        currentState: "戒备",
        factionLabel: null,
        stanceLabel: null,
        plannedChapterOrders: [2],
        absenceRisk: "none",
        absenceSpan: 0,
        isCoreInVolume: true,
      }],
      relations: [],
      candidates: [],
    },
  });
  const writeContext = {
    participants: buildParticipants(assembled.contextPackage, dynamicGuidance.characterBehaviorGuides),
    characterBehaviorGuides: dynamicGuidance.characterBehaviorGuides,
  };
  const participantText = buildParticipantText(writeContext);
  const guidanceText = buildCharacterGuidanceText(writeContext);
  assert.match(participantText, /已核验声线原句：「|已核验声线原句：“这批灵谷，少一粒我都不签契。”/);
  assert.doesNotMatch(participantText, /\[v:/);
  assert.match(guidanceText, /这批灵谷，少一粒我都不签契。/);

  // 2) After manual edit swaps speaker -> reverifyChapterVoiceSamples immediately drops stale voice quote while keeping non-quote evidence.
  await store.updateChapter(novel.id, chapters[0].id, {
    content: "顾沉合上账本，平静道：“这批灵谷，少一粒我都不签契。”",
  });
  const afterEditMind = await prisma.characterMindSnapshot.findFirst({
    where: { novelId: novel.id, characterId: character.id, sourceChapterId: chapters[0].id },
  });
  const afterEditEvidence = JSON.parse(afterEditMind.evidenceJson);
  assert.equal(afterEditEvidence.some((item) => item.includes("原句对白")), false, "Stale speaker-swapped quote must be dropped immediately");
  assert.equal(afterEditEvidence.some((item) => item.includes("坚守坊市底价")), true, "Non-quote mind evidence must be preserved");

  // 3) Re-seed quote against edited prose, then restore pre-edit snapshot -> restore reverifies & invalidates stale quote from post-edit version.
  const editedCh1 = await prisma.chapter.findUnique({ where: { id: chapters[0].id } });
  const postEditEncoded = encodeAttributedVoiceQuote(
    "这批灵谷，少一粒我都不签契。",
    editedCh1.content,
    "顾沉合上账本，平静道",
  );
  await prisma.characterMindSnapshot.update({
    where: { id: afterEditMind.id },
    data: { evidenceJson: JSON.stringify([postEditEncoded]) },
  });
  await appServices.restoreFromSnapshot(novel.id, preEditSnap.id, {
    preserveManualLocked: true,
    restoreVolumePlan: false,
    skipUnchanged: true,
  });
  const afterRestoreMind = await prisma.characterMindSnapshot.findFirst({
    where: { id: afterEditMind.id },
  });
  assert.deepEqual(JSON.parse(afterRestoreMind.evidenceJson), [], "Post-edit speaker quote must be invalidated after restoring pre-edit prose");
});

test("Stage 3 remediation (C1/C2/C3/C4): dedupes active/concurrent retries, preserves per-chapter defer history, keeps [v:...] tag on surviving quotes, supports deferred eval and blocks direct long_term activation", async (t) => {
  // C1 & C2 + deferred immediate reply + long_term direct activation guard
  {
    const book = await seedDialogueBook("c1-c2-dedup");
    const service = new CharacterDialogueService();
    const session = await service.startSession(book.novel.id, book.character.id);
    let mode = "failed";
    let evalCalls = 0;
    t.mock.method(promptRunner, "runStructuredPrompt", async ({ asset }) => {
      if (asset.id === "character.conversation.reply") {
        return { output: { characterReply: "下次一定先查账。", uncertainty: null } };
      }
      evalCalls += 1;
      if (mode === "failed") throw new Error("intentional timeout");
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (mode === "long_term") {
        return {
          output: {
            shouldSuggest: true,
            reason: "全书长期转向",
            influenceDraft: {
              summary: "彻底放弃宗门线改走独立商盟",
              behaviorGuidance: "全书长期路线变更",
              impactTier: "long_term",
              longTermBookEditPrompt: "改走独立商盟路线，请先预览跨阶段影响。",
              evidence: ["下次一定先查账"],
              confidence: 0.92,
            },
          },
        };
      }
      return {
        output: {
          shouldSuggest: true,
          reason: "后续主动查账",
          influenceDraft: {
            summary: "下次一定先查账",
            behaviorGuidance: "查验账目",
            evidence: ["先查账"],
            confidence: 0.95,
            impactTier: "short_term",
          },
        },
      };
    });

    // Immediate reply mode returns saved character turn with status=pending without invoking eval.
    const deferred = await service.sendTurn(book.novel.id, book.character.id, session.id, "以后还信掌柜吗？", {
      deferInfluenceEvaluation: true,
    });
    assert.equal(deferred.influenceAssessmentStatus, "pending");
    assert.equal(evalCalls, 0, "deferInfluenceEvaluation must return saved reply immediately before eval");

    // C2: Parallel retries on the exact same turn coalesce into a single eval and single DB row!
    mode = "short_term";
    const [r1, r2] = await Promise.all([
      service.retryInfluenceEvaluation(book.novel.id, book.character.id, session.id, { turnId: deferred.characterTurn.id }),
      service.retryInfluenceEvaluation(book.novel.id, book.character.id, session.id, { turnId: deferred.characterTurn.id }),
    ]);
    assert.equal(r1.createdInfluenceId, r2.createdInfluenceId);
    assert.equal(await prisma.characterDialogueInfluence.count({ where: { sessionId: session.id } }), 1);

    // C1: Activate that suggestion -> retrying the same turn rejects with 409 and creates NO second draft!
    for (const c of book.chapters.slice(1)) {
      await prisma.chapter.update({ where: { id: c.id }, data: { content: "" } });
    }
    const activated = await service.activateLatestDraftInfluence(book.novel.id, book.character.id, session.id, {
      influenceId: r1.createdInfluenceId,
      targetStartChapterOrder: 2,
      targetEndChapterOrder: 3,
    });
    assert.equal(activated.status, "active");
    await assert.rejects(
      () => service.retryInfluenceEvaluation(book.novel.id, book.character.id, session.id, { turnId: deferred.characterTurn.id }),
      (err) => err.statusCode === 409,
    );
    assert.equal(await prisma.characterDialogueInfluence.count({ where: { sessionId: session.id } }), 1);

    // C3: Ch2 defer unappliedReason survives after Ch3 marks the same influence applied!
    const artifact = new ChapterArtifactDeltaService();
    const ch2Text = "掌柜未到。";
    await prisma.chapter.update({ where: { id: book.chapters[1].id }, data: { content: ch2Text } });
    await artifact.applyCharacterDialogueInfluenceResolutions({
      novelId: book.novel.id,
      chapterId: book.chapters[1].id,
      expectedChapterContent: ch2Text,
      chapterOrder: 2,
      activeInfluences: [{ ...activated, characterName: book.character.name }],
      resolutions: [{ influenceId: activated.id, status: "defer", evidence: [], unappliedReason: "掌柜未到。", confidence: 0.94 }],
    });
    const ch3Text = "程秩先查了账。";
    await prisma.chapter.update({ where: { id: book.chapters[2].id }, data: { content: ch3Text } });
    await artifact.applyCharacterDialogueInfluenceResolutions({
      novelId: book.novel.id,
      chapterId: book.chapters[2].id,
      expectedChapterContent: ch3Text,
      chapterOrder: 3,
      activeInfluences: [{ ...activated, characterName: book.character.name }],
      resolutions: [{ influenceId: activated.id, status: "applied", evidence: ["程秩先查了账。"], confidence: 0.96 }],
    });
    const ch2ReportAfterCh3 = await readChapterChangeReport(book.novel.id, book.chapters[1].id);
    const ch2Item = ch2ReportAfterCh3.dialogueInfluences.find((item) => item.id === activated.id);
    assert.equal(ch2Item?.appliedInThisChapter, false);
    assert.equal(ch2Item?.unappliedReason, "掌柜未到。");
    const ch3Report = await readChapterChangeReport(book.novel.id, book.chapters[2].id);
    const ch3Item = ch3Report.dialogueInfluences.find((item) => item.id === activated.id);
    assert.equal(ch3Item?.appliedInThisChapter, true);
    assert.deepEqual(ch3Item?.evidenceQuotes, ["程秩先查了账。"]);

    // long_term influence cannot be directly activated as a 3-chapter short-term cue
    mode = "long_term";
    const ltTurn = await service.sendTurn(book.novel.id, book.character.id, session.id, "咱们彻底改路线吧");
    assert.equal(ltTurn.influence?.impactTier, "long_term");
    await assert.rejects(
      () => service.activateLatestDraftInfluence(book.novel.id, book.character.id, session.id, {
        influenceId: ltTurn.influence.id,
        targetStartChapterOrder: 2,
        targetEndChapterOrder: 3,
      }),
      (err) => err.statusCode === 409,
    );
  }

  // C4: Deleting one quote preserves the surviving quote's [v:...] tag across subsequent unrelated edits
  {
    const { novel, character, chapters } = await seedDialogueBook("c4-voice-tag-preserve");
    const store = new ManualChapterStore();
    const lines = ["程秩低声说：“今天我绝不认账。”", "程秩大声说：“账本是我亲手写的。”"];
    const prose = lines.join("\n");
    await store.updateChapter(novel.id, chapters[0].id, { content: prose });
    const first = encodeAttributedVoiceQuote("今天我绝不认账。", prose, "程秩低声说");
    const second = encodeAttributedVoiceQuote("账本是我亲手写的。", prose, "程秩大声说");
    const row = await prisma.characterMindSnapshot.create({
      data: {
        novelId: novel.id,
        characterId: character.id,
        sourceChapterId: chapters[0].id,
        sourceType: "chapter_artifact",
        currentInterpretation: "核验",
        evidenceJson: JSON.stringify([first, second]),
        isCurrent: true,
      },
    });
    const readEvidence = async () => JSON.parse((await prisma.characterMindSnapshot.findUniqueOrThrow({ where: { id: row.id } })).evidenceJson);
    await store.updateChapter(novel.id, chapters[0].id, { content: lines[1] });
    assert.deepEqual(await readEvidence(), [second], "Surviving quote must retain its [v:...] anchor tag");
    await new Promise((resolve) => setTimeout(resolve, 20));
    await store.updateChapter(novel.id, chapters[0].id, { content: `${lines[1]}\n大雨终于停了。` });
    assert.deepEqual(await readEvidence(), [second], "Unrelated edit must not drop surviving versioned quote");
  }
});

test("Stage 3 remediation round 2 (R6/R7): chapter reordering never leaks applied quotes across chapterIds and concurrent initial eval + retry produces at most 1 draft", async (t) => {
  // R6: swapping chapter orders must not leak chapter 3's applied quote onto chapter 1 now at order 3
  {
    const book = await seedDialogueBook("r6-order-swap");
    const service = new CharacterDialogueService();
    const session = await service.startSession(book.novel.id, book.character.id);
    t.mock.method(promptRunner, "runStructuredPrompt", async ({ asset }) => {
      if (asset.id === "character.conversation.reply") {
        return { output: { characterReply: "下次一定先查账。", uncertainty: null } };
      }
      return {
        output: {
          shouldSuggest: true,
          reason: "后续主动查账",
          influenceDraft: {
            summary: "下次一定先查账",
            behaviorGuidance: "查验账目",
            evidence: ["先查账"],
            confidence: 0.95,
            impactTier: "short_term",
          },
        },
      };
    });
    const turn = await service.sendTurn(book.novel.id, book.character.id, session.id, "以后还信掌柜吗？");
    for (const c of book.chapters.slice(1)) {
      await prisma.chapter.update({ where: { id: c.id }, data: { content: "" } });
    }
    const active = await service.activateLatestDraftInfluence(book.novel.id, book.character.id, session.id, {
      influenceId: turn.createdInfluenceId,
      targetStartChapterOrder: 2,
      targetEndChapterOrder: 3,
    });
    const artifact = new ChapterArtifactDeltaService();
    const record = async (order, content, resolution) => {
      const chapterId = book.chapters[order - 1].id;
      await prisma.chapter.update({ where: { id: chapterId }, data: { content } });
      await artifact.applyCharacterDialogueInfluenceResolutions({
        novelId: book.novel.id,
        chapterId,
        expectedChapterContent: content,
        chapterOrder: order,
        activeInfluences: [{ ...active, characterName: book.character.name }],
        resolutions: [{ influenceId: active.id, confidence: 0.94, ...resolution }],
      });
    };
    await record(2, "掌柜未到。", { status: "defer", evidence: [], unappliedReason: "掌柜未到。" });
    await record(3, "程秩先查了账。", { status: "applied", evidence: ["程秩先查了账。"] });

    // Swap chapter 1 (order 1) and chapter 3 (order 3)
    const store = new ManualChapterStore();
    await store.updateChapter(book.novel.id, book.chapters[2].id, { order: 4 });
    await store.updateChapter(book.novel.id, book.chapters[0].id, { order: 3 });
    await store.updateChapter(book.novel.id, book.chapters[2].id, { order: 1 });

    const movedCh0Report = (await readChapterChangeReport(book.novel.id, book.chapters[0].id))
      .dialogueInfluences.find((i) => i.id === active.id);
    assert.notEqual(movedCh0Report?.appliedInThisChapter, true);
    assert.deepEqual(movedCh0Report?.evidenceQuotes ?? [], []);
    assert.equal(movedCh0Report?.unappliedReason ?? null, null);
  }

  // R7: calling retryInfluenceEvaluation while initial sendTurn evaluation is still in flight must produce exactly 1 draft
  {
    const book = await seedDialogueBook("r7-concurrent-eval-retry");
    const service = new CharacterDialogueService();
    const session = await service.startSession(book.novel.id, book.character.id);
    let retryResult;
    let evalCallCount = 0;
    t.mock.method(promptRunner, "runStructuredPrompt", async ({ asset, options }) => {
      if (asset.id === "character.conversation.reply") {
        return { output: { characterReply: "下次一定先查账。", uncertainty: null } };
      }
      evalCallCount += 1;
      if (options.entrypoint === "dialogue_influence_eval") {
        await Promise.race([
          service.retryInfluenceEvaluation(book.novel.id, book.character.id, session.id).then((r) => { retryResult = r; }),
          new Promise((r) => setTimeout(r, 250)),
        ]);
      }
      return {
        output: {
          shouldSuggest: true,
          reason: "后续主动查账",
          influenceDraft: {
            summary: "下次一定先查账",
            behaviorGuidance: "查验账目",
            evidence: ["先查账"],
            confidence: 0.95,
            impactTier: "short_term",
          },
        },
      };
    });
    const reply = await service.sendTurn(book.novel.id, book.character.id, session.id, "以后还信掌柜吗？");
    // Give microtask queue a tick for coalesced retry promise to settle
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(evalCallCount, 1, "Coalesced retry must not launch a duplicate LLM evaluation");
    assert.equal(retryResult?.characterTurn.id, reply.characterTurn.id);
    assert.equal(retryResult?.createdInfluenceId, reply.createdInfluenceId);
    const count = await prisma.characterDialogueInfluence.count({ where: { sessionId: session.id } });
    assert.equal(count, 1);
  }
});

test("Stage 3 remediation round 3 (T7): directly applied quote is invalidated after chapter rewrite and resynchronization", async (t) => {
  const { ManualChapterSyncService, readManualChapterSync } = require("../../dist/services/novel/chapterEditor/synchronization");
  const { chapterArtifactBackgroundSyncService } = require("../../dist/services/novel/runtime/ChapterArtifactBackgroundSyncService");

  const book = await seedDialogueBook("t7-direct-apply-rewrite");
  const service = new CharacterDialogueService();
  const session = await service.startSession(book.novel.id, book.character.id);
  t.mock.method(promptRunner, "runStructuredPrompt", async ({ asset }) => {
    if (asset.id === "character.conversation.reply") {
      return { output: { characterReply: "下次一定先查账。", uncertainty: null } };
    }
    return {
      output: {
        shouldSuggest: true,
        reason: "后续主动查账",
        influenceDraft: {
          summary: "下次一定先查账",
          behaviorGuidance: "查验账目",
          evidence: ["先查账"],
          confidence: 0.95,
          impactTier: "short_term",
        },
      },
    };
  });
  const turn = await service.sendTurn(book.novel.id, book.character.id, session.id, "以后还信掌柜吗？");
  for (const c of book.chapters.slice(1)) {
    await prisma.chapter.update({ where: { id: c.id }, data: { content: "" } });
  }
  const active = await service.activateLatestDraftInfluence(book.novel.id, book.character.id, session.id, {
    influenceId: turn.createdInfluenceId,
    targetStartChapterOrder: 2,
    targetEndChapterOrder: 3,
  });
  const artifact = new ChapterArtifactDeltaService();
  const quote = "程秩先查了账。";
  await prisma.chapter.update({ where: { id: book.chapters[1].id }, data: { content: quote } });
  await artifact.applyCharacterDialogueInfluenceResolutions({
    novelId: book.novel.id,
    chapterId: book.chapters[1].id,
    expectedChapterContent: quote,
    chapterOrder: 2,
    activeInfluences: [{ ...active, characterName: book.character.name }],
    resolutions: [{ influenceId: active.id, status: "applied", evidence: [quote], confidence: 0.94 }],
  });
  const beforeRewrite = (await readChapterChangeReport(book.novel.id, book.chapters[1].id))
    .dialogueInfluences.find((i) => i.id === active.id);
  assert.equal(beforeRewrite?.appliedInThisChapter, true);

  // Author rewrites chapter removing the quote, then manual chapter sync completes.
  const rewritten = "程秩没有查账，转身离开了店铺。";
  await new ManualChapterStore().updateChapter(book.novel.id, book.chapters[1].id, { content: rewritten });
  const marker = await readManualChapterSync(book.novel.id, book.chapters[1].id, rewritten);
  assert.equal(marker.status, "pending");
  const payload = JSON.parse(marker.metadataJson);
  t.mock.method(chapterArtifactBackgroundSyncService, "runChapterSyncNow", async () => ({
    status: "completed",
    completedArtifacts: ["artifact_delta"],
    contentHash: payload.contentHash,
  }));
  await new ManualChapterSyncService().run(payload);
  assert.equal((await readManualChapterSync(book.novel.id, book.chapters[1].id, rewritten)).status, "succeeded");

  const afterSync = (await readChapterChangeReport(book.novel.id, book.chapters[1].id))
    .dialogueInfluences.find((i) => i.id === active.id);
  assert.notEqual(afterSync?.appliedInThisChapter, true);
  assert.deepEqual(afterSync?.evidenceQuotes ?? [], []);
});

test("Stage 3 remediation round 4 (U6): writeDialogue and chapterChangeReport verify every quote individually and drop fabricated quotes", async (t) => {
  const { writeDialogue } = require("../../dist/modules/production/infrastructure/storyState/persistence/dialogue");

  const book = await seedDialogueBook("u6-per-quote-verify");
  const service = new CharacterDialogueService();
  const session = await service.startSession(book.novel.id, book.character.id);
  t.mock.method(promptRunner, "runStructuredPrompt", async ({ asset }) => {
    if (asset.id === "character.conversation.reply") {
      return { output: { characterReply: "下次一定先查账。", uncertainty: null } };
    }
    return {
      output: {
        shouldSuggest: true,
        reason: "后续主动查账",
        influenceDraft: {
          summary: "下次一定先查账",
          behaviorGuidance: "查验账目",
          evidence: ["先查账"],
          confidence: 0.95,
          impactTier: "short_term",
        },
      },
    };
  });
  const turn = await service.sendTurn(book.novel.id, book.character.id, session.id, "以后还信掌柜吗？");
  for (const c of book.chapters.slice(1)) {
    await prisma.chapter.update({ where: { id: c.id }, data: { content: "" } });
  }
  const active = await service.activateLatestDraftInfluence(book.novel.id, book.character.id, session.id, {
    influenceId: turn.createdInfluenceId,
    targetStartChapterOrder: 2,
    targetEndChapterOrder: 3,
  });

  const prose = "程秩先查了账。天已大亮。";
  await prisma.chapter.update({ where: { id: book.chapters[1].id }, data: { content: prose } });
  await prisma.$transaction(async (tx) => {
    await writeDialogue({
      tx,
      context: {
        content: prose,
        run: { progress: { unit: { novelId: book.novel.id, chapterId: book.chapters[1].id, order: 2 } } },
      },
      output: {
        characterDialogueInfluenceResolutions: [{
          influenceId: active.id,
          status: "applied",
          evidence: ["程秩先查了账。", "掌柜当众认了错。"],
          confidence: 0.92,
        }],
      },
    });
  });

  const report = (await readChapterChangeReport(book.novel.id, book.chapters[1].id))
    .dialogueInfluences.find((i) => i.id === active.id);
  assert.equal(report?.appliedInThisChapter, true);
  assert.deepEqual(report?.evidenceQuotes, ["程秩先查了账。"], "Fabricated second quote must be stripped");

  // Also test read-time safety: if DB already contains a fabricated quote alongside matching contentHash, report strips it and sets appliedInThisChapter=false when none match!
  const { buildChapterArtifactContentHash } = require("../../dist/services/novel/runtime/artifactSync/ChapterArtifactContentVersion");
  await prisma.characterDialogueInfluence.update({
    where: { id: active.id },
    data: {
      resolutionEvidenceJson: JSON.stringify({
        quotes: ["掌柜当众认了错。"],
        chapterResolutions: [{
          chapterId: book.chapters[1].id,
          chapterOrder: 2,
          contentHash: buildChapterArtifactContentHash(prose),
          status: "applied",
          quotes: ["掌柜当众认了错。"],
          recordedAt: new Date().toISOString(),
        }],
      }),
    },
  });
  const reportNoneValid = (await readChapterChangeReport(book.novel.id, book.chapters[1].id))
    .dialogueInfluences.find((i) => i.id === active.id);
  assert.equal(reportNoneValid?.appliedInThisChapter, false);
  assert.deepEqual(reportNoneValid?.evidenceQuotes ?? [], []);
});
