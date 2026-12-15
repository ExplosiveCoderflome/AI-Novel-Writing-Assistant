const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "issue-415-stage2-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const {
  loadBookEditSnapshot,
  renderBookEditSnapshotText,
  resolveRawOutputToBookEditPlan,
} = require("../../dist/app/director/bookEditAgent/snapshot");
const { executeBookEditOperations } = require("../../dist/app/director/bookEditAgent/applyPlan");
const {
  reevaluateBookEditPlanDependencies,
} = require("../../dist/app/director/bookEditAgent/planImpactResolver");
const { bookEditAgentPrompt } = require("../../dist/prompting/prompts/novel/director/bookEditAgent.prompt");
const { buildVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
const { persistActiveVolumeWorkspace } = require("../../dist/services/novel/volume/volumeWorkspacePersistence");

test.after(async () => {
  await prisma.$disconnect();
});

async function seedNarrativeBook({ tag, stageScopeMode, bookBounds, openingScope, endingFlavor }) {
  const novel = await prisma.novel.create({
    data: {
      title: `阶段2测试-${tag}`,
      directorVersion: "v2",
      outline: "原始大纲",
    },
  });

  const world = await prisma.novelWorld.create({
    data: {
      novelId: novel.id,
      title: `${tag}-世界`,
      coverSummary: "灵植修真界",
      structuredDataJson: JSON.stringify({
        profile: {
          summary: "灵植修真界",
          identity: openingScope,
          tone: "写实经营",
          coreConflict: "灵植资源垄断与小人物破局",
        },
        rules: {
          summary: "灵植培育需付出寿元与灵石代价",
        },
        forces: [
          {
            id: `force-${tag}-1`,
            name: "青云宗执法堂",
            type: "宗门机构",
            summary: "管辖外门弟子与灵田税收",
            baseOfPower: "青云宗",
            currentObjective: "收取外门贡品",
            pressure: "强压杂役入宗签契",
            narrativeRole: "前期压力源",
          },
        ],
      }),
    },
  });

  const character = await prisma.character.create({
    data: {
      novelId: novel.id,
      name: "程秩",
      role: "主角",
      currentGoal: "通过外门考核加入青云宗",
      outerGoal: "以灵植之道问鼎长生",
    },
  });

  await prisma.bookContract.create({
    data: {
      novelId: novel.id,
      readingPromise: "靠灵植经营与算计步步破局",
      protagonistFantasy: "从低微灵植夫成长为幕后大掌柜",
      coreSellingPoint: "种田经营反差",
      chapter3Payoff: "卖掉第一批变异灵谷",
      chapter10Payoff: "站稳脚跟反制压榨",
      chapter30Payoff: "建立稳定货源",
      escalationLadder: "青云坊市 -> 郡城商盟 -> 州域大宗博弈",
      relationshipMainline: "与旧识亦敌亦友的利益共生",
      absoluteRedLinesJson: JSON.stringify(["不写无代价白嫖外挂"]),
    },
  });

  const constraintEngine = {
    mechanics: {
      mode: "custom",
      ruleSummary: "灵植培育遵循等价代价与周期法则",
      costAndLimits: ["培育变异灵植必须投入对应灵气与时间成本"],
      prohibitedShortcuts: ["禁止无代价白嫖外挂"],
    },
    roadmap: {
      stageScopeMode,
      bookBounds,
      openingScope,
      futurePossibilities: stageScopeMode === "expanding" ? ["郡城商盟", "跨州灵脉"] : [],
      stages: [
        {
          stageId: "stage_1",
          name: "开篇立身",
          stageScope: openingScope,
          changeFocus: "从被动受压转向自主立足",
          triggerAndDecision: "决定是否依附宗门",
          costAndConsequence: "失去宗门庇护但换取经营自主权",
          exitEvidence: "站稳开篇立身脚跟并还清旧债",
        },
        {
          stageId: "stage_2",
          name: "终局兑现",
          stageScope: bookBounds,
          changeFocus: "以灵植网络定立新秩序",
          triggerAndDecision: "拒绝垄断联盟并公开育种法",
          costAndConsequence: "承受全线反扑",
          exitEvidence: endingFlavor,
        },
      ],
    },
  };

  await prisma.storyMacroPlan.create({
    data: {
      novelId: novel.id,
      storyInput: "灵植经营长篇",
      decompositionJson: JSON.stringify({
        selling_point: "种田经营反差",
        core_conflict: "小人物破局",
        ending_flavor: endingFlavor,
      }),
      constraintEngineJson: JSON.stringify({ engine: constraintEngine }),
      stateJson: JSON.stringify({ currentPhase: 0 }),
    },
  });

  const c1 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 1,
      title: "第一章 入宗通知",
      content: "程秩攥着外门考核名帖，望着山门外的雨幕，心里盘算着入宗后的日子。",
      expectation: "程秩拿到青云宗考核名帖",
    },
  });
  const c2 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 2,
      title: "第二章 报到外门",
      content: "",
      expectation: "程秩前往青云宗外门报到并遭遇执事刁难",
    },
  });

  const volumeId = `vol-${tag}`;
  const doc = buildVolumeWorkspaceDocument({
    novelId: novel.id,
    volumes: [
      {
        id: volumeId,
        novelId: novel.id,
        sortOrder: 1,
        title: "第一卷 灵田起步",
        summary: "入宗外门并熬过第一轮盘剥",
        openPayoffs: [],
        status: "active",
        chapters: [
          {
            id: `plan-${tag}-1`,
            volumeId,
            chapterId: c1.id,
            chapterOrder: 1,
            title: c1.title,
            summary: c1.expectation,
            payoffRefs: [],
          },
          {
            id: `plan-${tag}-2`,
            volumeId,
            chapterId: c2.id,
            chapterOrder: 2,
            title: c2.title,
            summary: c2.expectation,
            payoffRefs: [],
          },
        ],
      },
    ],
  });
  const version = await prisma.volumePlanVersion.create({
    data: {
      novelId: novel.id,
      version: 1,
      status: "active",
      contentJson: JSON.stringify(doc),
    },
  });
  const syncedDoc = { ...doc, activeVersionId: version.id };
  await prisma.volumePlanVersion.update({
    where: { id: version.id },
    data: { contentJson: JSON.stringify(syncedDoc) },
  });
  await prisma.$transaction(async (tx) => {
    await persistActiveVolumeWorkspace(tx, novel.id, syncedDoc, version.id);
  });

  return { novel, world, character, chapters: [c1, c2], plan2Id: `plan-${tag}-2` };
}

test("Stage 2: covers expanding, fixed_stage, and episodic narrative boundaries without mutating assets on preview", async () => {
  // 1. Expanding mode: opening locale is not treated as whole-book restriction; cyclic/invalid deps are cleaned.
  const expanding = await seedNarrativeBook({
    tag: "expanding",
    stageScopeMode: "expanding",
    bookBounds: "九州灵植商道与宗门秩序",
    openingScope: "青云坊市灵植摊",
    endingFlavor: "建立跨州灵植行会，实现长生与秩序双兑现",
  });
  const expSnapshot = await loadBookEditSnapshot(expanding.novel.id, prisma);
  const expText = renderBookEditSnapshotText(expSnapshot);
  assert.match(expText, /开放递进舞台/);
  assert.match(expText, /青云坊市灵植摊/);

  const expPlan = resolveRawOutputToBookEditPlan({
    replyText: "已为你拆解跨阶段影响。",
    planSummary: "调整开篇起点并联动坊市势力",
    preservedSummary: [
      {
        scope: "全书机制与结局",
        items: ["保留灵植等价代价法则", "保留跨州灵植行会终局方向"],
        basis: "作者明确要求仅调整开篇起点",
      },
    ],
    operations: [
      {
        clientOpKey: "goal",
        targetType: "character",
        characterId: expanding.character.id,
        field: "currentGoal",
        after: "在青云坊市独自经营灵植铺",
        reason: "将入宗改为开铺",
        scopeClass: "author_explicit",
        recommendedAction: "apply",
        impactBasis: "作者明确修改开篇路线",
        preservedItems: ["保留以灵植问道长生的终极目标"],
        dependsOn: ["non_existent_key", "goal"], // invalid + self-dep must be stripped
      },
      {
        clientOpKey: "force",
        targetType: "world_force",
        action: "add",
        worldId: expanding.world.id,
        name: "青云坊市管事会",
        forceType: "坊市商会",
        summary: "掌管铺位租约与灵谷抽成",
        reason: "承接离开宗门后的新阶段阻力",
        scopeClass: "ai_provisional",
        recommendedAction: "optional",
        impactBasis: "离开宗门后需要新的坊市利益冲突源",
        dependsOn: ["goal"],
      },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  }, expSnapshot, "plan-exp");

  assert.equal(expPlan.stageScopeMode, "expanding");
  assert.equal(expPlan.operations[0].scopeClass, "author_explicit");
  assert.equal(expPlan.operations[0].dependsOn, undefined);
  assert.equal(expPlan.operations[1].scopeClass, "ai_provisional");
  assert.deepEqual(expPlan.operations[1].dependsOn, [expPlan.operations[0].id]);
  assert.equal(expPlan.operations[1].recommendedAction, "optional");

  // Preview/cancel must not mutate any database asset.
  const unchangedChar = await prisma.character.findUnique({ where: { id: expanding.character.id } });
  assert.equal(unchangedChar.currentGoal, "通过外门考核加入青云宗");

  // 2. Fixed single-stage mode: preservedSummary automatically protects fixed single-stage boundary.
  const fixed = await seedNarrativeBook({
    tag: "fixed",
    stageScopeMode: "fixed_stage",
    bookBounds: "仅限孤岛灯塔客栈内部与周边礁石",
    openingScope: "孤岛灯塔客栈",
    endingFlavor: "守住客栈秘密并送走最后一位滞留旅人",
  });
  const fixedSnapshot = await loadBookEditSnapshot(fixed.novel.id, prisma);
  const fixedPlan = resolveRawOutputToBookEditPlan({
    replyText: "只微调第二章客栈内的冲突，不扩展外部地图。",
    planSummary: "调整客栈内部第二章章纲",
    preservedSummary: [],
    operations: [
      {
        targetType: "chapter_plan",
        planId: fixed.plan2Id,
        field: "summary",
        after: "程秩在客栈账房盘查失窃账簿，与住客正面交锋",
        reason: "强化孤岛单舞台内部悬念",
        scopeClass: "opening_local",
        recommendedAction: "apply",
      },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  }, fixedSnapshot, "plan-fixed");
  assert.equal(fixedPlan.stageScopeMode, "fixed_stage");
  assert.ok(
    fixedPlan.preservedSummary.some((item) => item.scope.includes("固定单舞台")),
    "Fixed-stage book must surface fixed single-stage boundary preservation",
  );

  // 3. Episodic mode: prompt includes stage scope mode guard and plan preserves stageScopeMode.
  const episodic = await seedNarrativeBook({
    tag: "episodic",
    stageScopeMode: "episodic",
    bookBounds: "以青云灵植铺为主舞台展开各个委托单元",
    openingScope: "青云灵植铺",
    endingFlavor: "灵植铺成为百业信赖的公道行号",
  });
  const epiSnapshot = await loadBookEditSnapshot(episodic.novel.id, prisma);
  const epiPromptMessages = bookEditAgentPrompt.render({
    snapshotText: renderBookEditSnapshotText(epiSnapshot),
    history: [],
    requestText: "第二章改成帮隔壁丹师修复枯萎药圃的单元事件",
  }, { writingLanguage: "zh-CN" });
  assert.match(String(epiPromptMessages[0].content), /fixed_stage/);
  assert.match(String(epiPromptMessages[0].content), /episodic/);
  assert.match(String(epiPromptMessages[1].content), /单元循环舞台/);
});

test("Stage 2: 'revise early arc, keep ending intact' protects written prose and re-evaluates dependencies after partial apply", async () => {
  const book = await seedNarrativeBook({
    tag: "partial-apply",
    stageScopeMode: "expanding",
    bookBounds: "青云坊市起步，后期走向州域灵植商盟",
    openingScope: "青云坊市",
    endingFlavor: "建立跨州灵植行会，实现长生与秩序双兑现",
  });
  const snapshot = await loadBookEditSnapshot(book.novel.id, prisma);

  const plan = resolveRawOutputToBookEditPlan({
    replyText: "已为你将前期入宗改为独自开灵植铺，保留原有成长方向与结局，并保护已写第 1 章正文。",
    planSummary: "前期改为经营灵植铺，保留终局与已写正文",
    preservedSummary: [
      {
        scope: "全书机制与结局",
        items: ["保留灵植培育等价代价机制", "保留最终成长方向与跨州灵植行会结局"],
        basis: "作者明确要求只改前期、结局不动",
      },
    ],
    operations: [
      {
        clientOpKey: "char_goal",
        targetType: "character",
        characterId: book.character.id,
        field: "currentGoal",
        after: "放弃入宗，在青云坊市独自经营灵植铺",
        reason: "落实作者对前期主线的修改",
        scopeClass: "author_explicit",
        recommendedAction: "apply",
        impactBasis: "作者明确要求放弃加入宗门",
        preservedItems: ["保留长生问道与终局方向"],
      },
      {
        clientOpKey: "market_force",
        targetType: "world_force",
        action: "add",
        worldId: book.world.id,
        name: "青云坊市铺主会",
        forceType: "坊市势力",
        summary: "把持坊市灵田铺位租金与摊派规则",
        reason: "将宗门压力转为坊市利益冲突",
        scopeClass: "opening_local",
        recommendedAction: "apply",
        impactBasis: "开铺后前期阻力由宗门执事转为坊市势力",
        dependsOn: ["char_goal"],
      },
      {
        clientOpKey: "ch2_plan",
        targetType: "chapter_plan",
        planId: book.plan2Id,
        field: "summary",
        after: "程秩盘下坊市角落破铺，首日便遭遇铺主会加租刁难",
        reason: "联动更新未写第 2 章章纲",
        scopeClass: "opening_local",
        recommendedAction: "apply",
        impactBasis: "承接开铺设定与坊市势力冲突",
        dependsOn: ["char_goal", "market_force"],
      },
    ],
    writtenChapterImpacts: [
      {
        chapterId: book.chapters[0].id,
        reason: "第 1 章提到外门考核名帖，建议后续人工决定改为退帖开铺或保留作伏笔。",
      },
    ],
    suggestedActions: [],
  }, snapshot, "plan-early-only");

  // Written chapter protection is automatically surfaced in preservedSummary.
  assert.ok(plan.preservedSummary.some((item) => item.scope === "已写正文"));
  assert.equal(plan.writtenChapterImpacts.length, 1);

  // Interactive selection check: selecting ch2_plan without char_goal/market_force flags missing upstream.
  const interactiveWarnings = reevaluateBookEditPlanDependencies(plan, {
    selectedOperationIds: new Set(["op_3"]),
  });
  assert.equal(interactiveWarnings.length, 1);
  assert.deepEqual(interactiveWarnings[0].missingDependencyIds, ["op_1", "op_2"]);

  // Persist turn and perform PARTIAL APPLY (only op_1).
  const scopeKey = JSON.stringify(["director-book-edit", book.novel.id]);
  const turn = await prisma.agentConversationTurn.create({
    data: {
      id: "turn-stage2-partial",
      scopeKey,
      contextVersion: "v1",
      requestText: "主角不再加入宗门，改成独自经营灵植铺，但保留原来的成长方向和结局",
      replyText: "已整理影响预览",
      status: "completed",
      resultPayloadJson: JSON.stringify(plan),
    },
  });

  const partial1 = await executeBookEditOperations({
    novelId: book.novel.id,
    turnId: turn.id,
    scopeKey,
    operationIds: ["op_1"],
  });
  assert.equal(partial1.plan.status, "partially_applied");
  assert.deepEqual(partial1.appliedIds, ["op_1"]);

  // After applying op_1, op_2 becomes ready_after_partial_apply while op_3 still depends on op_2.
  const op2Warning = partial1.plan.dependencyWarnings.find((w) => w.operationId === "op_2");
  const op3Warning = partial1.plan.dependencyWarnings.find((w) => w.operationId === "op_3");
  assert.equal(op2Warning?.status, "ready_after_partial_apply");
  assert.equal(op3Warning?.status, "missing_upstream");
  assert.deepEqual(op3Warning?.missingDependencyIds, ["op_2"]);

  // Written chapter 1 prose must remain completely untouched!
  const ch1After = await prisma.chapter.findUnique({ where: { id: book.chapters[0].id } });
  assert.equal(ch1After.content, book.chapters[0].content);

  // Apply op_2 next: op_3 should now become ready_after_partial_apply.
  const partial2 = await executeBookEditOperations({
    novelId: book.novel.id,
    turnId: turn.id,
    scopeKey,
    operationIds: ["op_2"],
  });
  const op3AfterOp2 = partial2.plan.dependencyWarnings.find((w) => w.operationId === "op_3");
  assert.equal(op3AfterOp2?.status, "ready_after_partial_apply");
});

test("Stage 2 remediation (B1/B2/B3): blocks cross-version writes, enforces missing-dependency confirmation, validates 260-320 char fixed_stage bounds, and uses conservative scopeClass defaults", async () => {
  const { NovelVolumeService } = require("../../dist/services/novel/volume/NovelVolumeService");
  const { bookEditPlanSchema } = require("@ai-novel/shared/types/director/bookEditAgent");

  // B1: Proposal generated against version 1 MUST be rejected with 409 after version 2 activates.
  {
    const book = await seedNarrativeBook({
      tag: "b1-cross-version",
      stageScopeMode: "expanding",
      bookBounds: "从青云坊市到州域",
      openingScope: "青云坊市",
      endingFlavor: "长生",
    });
    const snap = await loadBookEditSnapshot(book.novel.id, prisma);
    assert.ok(snap.activeVolumeVersionId);
    const plan = resolveRawOutputToBookEditPlan({
      replyText: "修改角色目标和对应章纲",
      planSummary: "开铺",
      operations: [
        { clientOpKey: "goal", targetType: "character", characterId: book.character.id, field: "currentGoal", after: "决定在坊市开铺", reason: "作者要求" },
        { targetType: "chapter_plan", planId: book.plan2Id, field: "summary", after: "程秩在坊市盘下店铺。", reason: "承接开铺的目标", dependsOn: ["goal"] },
      ],
      writtenChapterImpacts: [],
      suggestedActions: [],
    }, snap, "b1-plan");
    assert.equal(plan.sourceVolumeVersionId, snap.activeVolumeVersionId);
    // Conservative default scopeClass: omitted metadata should NOT claim author_explicit or opening_local.
    assert.equal(plan.operations[0].scopeClass, "ai_provisional");
    assert.equal(plan.operations[1].scopeClass, "ai_provisional");

    const scopeKey = JSON.stringify(["director-book-edit", book.novel.id]);
    const turn = await prisma.agentConversationTurn.create({
      data: {
        id: "turn-b1-cross-version",
        scopeKey,
        contextVersion: "v1",
        requestText: "不入宗，开铺",
        replyText: "影响预览",
        status: "completed",
        resultPayloadJson: JSON.stringify(plan),
      },
    });
    const svc = new NovelVolumeService();
    const prev = await svc.getVolumes(book.novel.id, { hydrateCanonical: false });
    prev.volumes[0].title = "AUTHOR NEW VERSION";
    const draft = await svc.createVolumeDraft(book.novel.id, { volumes: prev.volumes, baseVersion: 1 });
    await svc.activateVolumeVersion(book.novel.id, draft.id);

    const beforeSummary = (await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: book.plan2Id } })).summary;
    await assert.rejects(
      () => executeBookEditOperations({
        novelId: book.novel.id,
        turnId: turn.id,
        scopeKey,
        operationIds: ["op_1", "op_2"],
      }),
      (err) => err.statusCode === 409 && err.details?.writeGuardSummary?.items?.[0]?.reason === "version_switched",
    );
    assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: book.plan2Id } })).summary, beforeSummary);
  }

  // B2: Applying a dependent op alone without allowMissingDependencies rejects with 409; explicit opt-in succeeds.
  {
    const book = await seedNarrativeBook({
      tag: "b2-missing-dep",
      stageScopeMode: "expanding",
      bookBounds: "从青云坊市到州域",
      openingScope: "青云坊市",
      endingFlavor: "长生",
    });
    const snap = await loadBookEditSnapshot(book.novel.id, prisma);
    const plan = resolveRawOutputToBookEditPlan({
      replyText: "修改角色目标和对应章纲",
      planSummary: "开铺",
      operations: [
        { clientOpKey: "goal", targetType: "character", characterId: book.character.id, field: "currentGoal", after: "决定在坊市开铺", reason: "作者要求" },
        { targetType: "chapter_plan", planId: book.plan2Id, field: "summary", after: "程秩在坊市盘下店铺。", reason: "承接开铺的目标", dependsOn: ["goal"] },
      ],
      writtenChapterImpacts: [],
      suggestedActions: [],
    }, snap, "b2-plan");
    const scopeKey = JSON.stringify(["director-book-edit", book.novel.id]);
    const turn = await prisma.agentConversationTurn.create({
      data: {
        id: "turn-b2-missing-dep",
        scopeKey,
        contextVersion: "v1",
        requestText: "不入宗，开铺",
        replyText: "影响预览",
        status: "completed",
        resultPayloadJson: JSON.stringify(plan),
      },
    });
    const beforeSummary = (await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: book.plan2Id } })).summary;
    await assert.rejects(
      () => executeBookEditOperations({
        novelId: book.novel.id,
        turnId: turn.id,
        scopeKey,
        operationIds: ["op_2"],
      }),
      (err) => err.statusCode === 409 && Array.isArray(err.details?.dependencyWarnings) && err.details.dependencyWarnings.length === 1,
    );
    assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: book.plan2Id } })).summary, beforeSummary);

    // Explicit author confirmation allows applying the dependent op intentionally.
    const confirmed = await executeBookEditOperations({
      novelId: book.novel.id,
      turnId: turn.id,
      scopeKey,
      operationIds: ["op_2"],
      allowMissingDependencies: true,
    });
    assert.deepEqual(confirmed.appliedIds, ["op_2"]);
  }

  // B3: fixed_stage bounds of 240, 260, and 320 chars all parse cleanly against bookEditPlanSchema.
  for (const repeat of [24, 26, 32]) {
    const book = await seedNarrativeBook({
      tag: `b3-fixed-${repeat * 10}`,
      stageScopeMode: "fixed_stage",
      bookBounds: "只在一个坊市内活动。".repeat(repeat),
      openingScope: "青云坊市",
      endingFlavor: "长生",
    });
    const snap = await loadBookEditSnapshot(book.novel.id, prisma);
    const plan = resolveRawOutputToBookEditPlan({
      replyText: "微调章纲",
      planSummary: "微调章纲",
      operations: [
        { targetType: "chapter_plan", planId: book.plan2Id, field: "summary", after: "程秩在坊市内化解涨租危机。", reason: "局部调整" },
      ],
      writtenChapterImpacts: [],
      suggestedActions: [],
    }, snap, `b3-plan-${repeat}`);
    const parsed = bookEditPlanSchema.safeParse(plan);
    assert.equal(parsed.success, true, `bookBounds len=${repeat * 10} failed: ${JSON.stringify(parsed.error?.issues)}`);
  }
});

test("Stage 2 remediation round 2 (R8/R10): long dependency warnings stay schema-valid and dependent directives queue with their prerequisite materials", async () => {
  const { bookEditPlanSchema } = require("@ai-novel/shared/types/director/bookEditAgent");

  // R8: partial adoption with 10 long upstream titles keeps dependencyWarnings <= 400 chars and readable for next apply
  {
    const tag = "r8-long-deps";
    const b = await seedNarrativeBook({
      tag,
      stageScopeMode: "expanding",
      bookBounds: "从青云坊市到州域",
      openingScope: "青云坊市",
      endingFlavor: "长生",
    });
    const snap = await loadBookEditSnapshot(b.novel.id, prisma);
    const more = Array.from({ length: 10 }, (_, i) => ({
      clientOpKey: `char${i}`,
      targetType: "character_create",
      name: `青云坊市灵谷总商会第${i + 1}分号驻南州灵植铺兼任西山行会账务督查使与往来商旅代表·许玉${i}`,
      reason: "增设十个分号的代表",
      role: "分号代表",
    }));
    const plan = resolveRawOutputToBookEditPlan({
      replyText: "修改角色目标和对应章纲",
      planSummary: "开铺",
      operations: [
        { clientOpKey: "goal", targetType: "character", characterId: b.character.id, field: "currentGoal", after: "决定在坊市开铺", reason: "作者要求" },
        ...more,
        {
          targetType: "chapter_plan",
          planId: b.plan2Id,
          field: "summary",
          after: "程秩在坊市盘下店铺，召集各分号代表。",
          reason: "召集各分号",
          dependsOn: more.map((x) => x.clientOpKey),
        },
      ],
      writtenChapterImpacts: [],
      suggestedActions: [],
    }, snap, tag);
    assert.equal(bookEditPlanSchema.safeParse(plan).success, true);

    const scopeKey = JSON.stringify(["director-book-edit", b.novel.id]);
    const turn = await prisma.agentConversationTurn.create({
      data: {
        id: `turn-${tag}`,
        scopeKey,
        contextVersion: "v1",
        requestText: "不入宗，开铺",
        replyText: "影响预览",
        status: "completed",
        resultPayloadJson: JSON.stringify(plan),
      },
    });
    const partial = await executeBookEditOperations({
      novelId: b.novel.id,
      turnId: turn.id,
      scopeKey,
      operationIds: ["op_1"],
    });
    assert.deepEqual(partial.appliedIds, ["op_1"]);

    const saved = JSON.parse((await prisma.agentConversationTurn.findUniqueOrThrow({ where: { id: turn.id } })).resultPayloadJson);
    const parsed = bookEditPlanSchema.safeParse(saved);
    assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues));
    assert.ok((saved.dependencyWarnings?.[0]?.message.length ?? 0) <= 400);

    const second = await executeBookEditOperations({
      novelId: b.novel.id,
      turnId: turn.id,
      scopeKey,
      operationIds: ["op_2"],
    });
    assert.deepEqual(second.appliedIds, ["op_2"]);
  }

  // R10: dependent steering_directive must queue alongside its prerequisite material op instead of going live immediately
  {
    const tag = "r10-queue-deps";
    const b = await seedNarrativeBook({
      tag,
      stageScopeMode: "expanding",
      bookBounds: "从青云坊市到州域",
      openingScope: "青云坊市",
      endingFlavor: "长生",
    });
    const snap = await loadBookEditSnapshot(b.novel.id, prisma);
    const plan = resolveRawOutputToBookEditPlan({
      replyText: "修改角色目标和后续要求",
      planSummary: "开铺",
      operations: [
        { clientOpKey: "goal", targetType: "character", characterId: b.character.id, field: "currentGoal", after: "决定在坊市开铺", reason: "作者要求" },
        {
          targetType: "steering_directive",
          action: "add",
          scope: "all_future",
          title: "开铺后续",
          content: "开铺后每章呈现经营进度。",
          reason: "需要开铺目标",
          dependsOn: ["goal"],
        },
        {
          targetType: "steering_directive",
          action: "add",
          scope: "all_future",
          title: "独立文风要求",
          content: "保持冷峻克制叙述。",
          reason: "不依赖开铺资料",
        },
      ],
      writtenChapterImpacts: [],
      suggestedActions: [],
    }, snap, tag);
    const scopeKey = JSON.stringify(["director-book-edit", b.novel.id]);
    const turn = await prisma.agentConversationTurn.create({
      data: {
        id: `turn-${tag}`,
        scopeKey,
        contextVersion: "v1",
        requestText: "不入宗，开铺",
        replyText: "影响预览",
        status: "completed",
        resultPayloadJson: JSON.stringify(plan),
      },
    });
    await prisma.generationJob.create({
      data: {
        id: `busy-${tag}`,
        novelId: b.novel.id,
        startOrder: 1,
        endOrder: 2,
        status: "running",
        payload: "{}",
      },
    });
    const result = await executeBookEditOperations({
      novelId: b.novel.id,
      turnId: turn.id,
      scopeKey,
      operationIds: ["op_1", "op_2", "op_3"],
      mode: "queue_if_busy",
    });
    // op_1 (material) and op_2 (dependent directive) are BOTH queued; independent op_3 can still apply immediately!
    assert.ok(result.queuedIds.includes("op_1"));
    assert.ok(result.queuedIds.includes("op_2"));
    assert.ok(!result.appliedIds.includes("op_2"));
    assert.deepEqual(result.appliedIds, ["op_3"]);
    assert.equal(result.directives.some((d) => d.title === "开铺后续"), false);
    assert.equal(result.directives.some((d) => d.title === "独立文风要求"), true);
  }
});

test("Stage 2 remediation round 3 (T6): second queued batch cannot bypass a failed prerequisite during drain while independent batches still succeed", async () => {
  const { drainQueuedBookEdits } = require("../../dist/app/director/bookEditAgent/applyPlan");
  const { readBookSteeringDirectives } = require("../../dist/services/novel/steering/bookSteeringDirectives");

  const tag = "t6-two-batch-queue-dep";
  const b = await seedNarrativeBook({
    tag,
    stageScopeMode: "expanding",
    bookBounds: "从青云坊市到州域",
    openingScope: "青云坊市",
    endingFlavor: "长生",
  });
  const snap = await loadBookEditSnapshot(b.novel.id, prisma);
  const plan = resolveRawOutputToBookEditPlan({
    replyText: "修改角色目标和后续要求",
    planSummary: "开铺",
    operations: [
      { clientOpKey: "goal", targetType: "character", characterId: b.character.id, field: "currentGoal", after: "决定在坊市开铺", reason: "作者要求" },
      { targetType: "steering_directive", action: "add", scope: "all_future", title: "开铺后续", content: "开铺后每章呈现经营进度。", reason: "需要开铺目标", dependsOn: ["goal"] },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  }, snap, tag);
  const scopeKey = JSON.stringify(["director-book-edit", b.novel.id]);
  const turn = await prisma.agentConversationTurn.create({
    data: {
      id: `turn-${tag}`,
      scopeKey,
      contextVersion: "v1",
      requestText: "不入宗，开铺",
      replyText: "影响预览",
      status: "completed",
      resultPayloadJson: JSON.stringify(plan),
    },
  });
  await prisma.generationJob.create({
    data: { id: `busy-${tag}`, novelId: b.novel.id, startOrder: 1, endOrder: 2, status: "running", payload: "{}" },
  });

  // Batch 1 queues op_1; Batch 2 submits [op_1, op_2] so op_2 is queued separately without allowMissingDependencies.
  await executeBookEditOperations({ novelId: b.novel.id, turnId: turn.id, scopeKey, operationIds: ["op_1"], mode: "queue_if_busy" });
  await executeBookEditOperations({ novelId: b.novel.id, turnId: turn.id, scopeKey, operationIds: ["op_1", "op_2"], mode: "queue_if_busy" });

  // Finish running job and mutate character goal concurrently so Batch 1 fails.
  await prisma.generationJob.update({ where: { id: `busy-${tag}` }, data: { status: "succeeded" } });
  await prisma.character.update({ where: { id: b.character.id }, data: { currentGoal: "作者决定留在宗门" } });

  const drained = await drainQueuedBookEdits(b.novel.id);
  const liveDirectives = await readBookSteeringDirectives(b.novel.id, prisma);
  assert.equal(liveDirectives.length, 0, "Dependent directive must NOT go live after prerequisite batch failed");
  assert.equal(drained.failedBatchIds.length, 2);
});

test("Stage 2 remediation round 4 (U5): acknowledging one missing dependency does not bypass a different dependency that fails later on dequeue", async () => {
  const { drainQueuedBookEdits } = require("../../dist/app/director/bookEditAgent/applyPlan");
  const { readBookSteeringDirectives } = require("../../dist/services/novel/steering/bookSteeringDirectives");

  const tag = "u5-scoped-dep-ack";
  const b = await seedNarrativeBook({
    tag,
    stageScopeMode: "expanding",
    bookBounds: "从青云坊市到州域",
    openingScope: "青云坊市",
    endingFlavor: "长生",
  });
  const snap = await loadBookEditSnapshot(b.novel.id, prisma);
  const plan = resolveRawOutputToBookEditPlan({
    replyText: "同时修改目标、章纲与后续要求",
    planSummary: "开铺与后续要求",
    operations: [
      { clientOpKey: "goalA", targetType: "character", characterId: b.character.id, field: "currentGoal", after: "决定在坊市开铺", reason: "作者要求" },
      { clientOpKey: "planB", targetType: "chapter_plan", planId: b.plan2Id, field: "summary", after: "程秩盘下铺位。", reason: "承接开铺" },
      { targetType: "steering_directive", action: "add", scope: "all_future", title: "开铺后续C", content: "每章写经营进度。", reason: "依赖 A 与 B", dependsOn: ["goalA", "planB"] },
    ],
    writtenChapterImpacts: [],
    suggestedActions: [],
  }, snap, tag);
  assert.deepEqual(plan.operations[2].dependsOn, ["op_1", "op_2"]);

  const scopeKey = JSON.stringify(["director-book-edit", b.novel.id]);
  const turn = await prisma.agentConversationTurn.create({
    data: {
      id: `turn-${tag}`,
      scopeKey,
      contextVersion: "v1",
      requestText: "开铺并写后续要求",
      replyText: "影响预览",
      status: "completed",
      resultPayloadJson: JSON.stringify(plan),
    },
  });
  await prisma.generationJob.create({
    data: { id: `busy-${tag}`, novelId: b.novel.id, startOrder: 1, endOrder: 2, status: "running", payload: "{}" },
  });

  // 1) Queue A (op_1)
  await executeBookEditOperations({ novelId: b.novel.id, turnId: turn.id, scopeKey, operationIds: ["op_1"], mode: "queue_if_busy" });
  // 2) Submit [op_1, op_3] with allowMissingDependencies=true -> author ONLY acknowledged skipping unselected B (op_2), NOT A (op_1)!
  const secondQueue = await executeBookEditOperations({
    novelId: b.novel.id,
    turnId: turn.id,
    scopeKey,
    operationIds: ["op_1", "op_3"],
    mode: "queue_if_busy",
    allowMissingDependencies: true,
  });
  assert.deepEqual(secondQueue.queuedBatch?.acknowledgedMissingDependencies, { op_3: ["op_2"] });

  // 3) Finish running job, mutate A concurrently so Batch 1 fails -> Batch 2 (C) MUST be blocked because A (op_1) was NOT acknowledged!
  await prisma.generationJob.update({ where: { id: `busy-${tag}` }, data: { status: "succeeded" } });
  await prisma.character.update({ where: { id: b.character.id }, data: { currentGoal: "作者改回留在宗门" } });

  const drained = await drainQueuedBookEdits(b.novel.id);
  const liveDirectives = await readBookSteeringDirectives(b.novel.id, prisma);
  assert.equal(liveDirectives.length, 0, "C must NOT go live when unacknowledged dependency A failed");
  assert.equal(drained.failedBatchIds.length, 2);
});
