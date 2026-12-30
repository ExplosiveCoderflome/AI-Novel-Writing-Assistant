"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ENDING_VARIANTS, redactSecrets } = require("./manifest.cjs");
const {
  buildRepresentativeCharacters,
  getFixtureAuthorPreferences,
  getFixtureSceneMetadata,
} = require("./fixtureProfiles.cjs");

function assertIsolatedTempDatabaseUrl(databaseUrl) {
  if (!databaseUrl || !databaseUrl.startsWith("file:")) {
    throw new Error(`Isolated SQLite file URL required, received: ${databaseUrl || "<empty>"}`);
  }
  const dbPath = path.resolve(databaseUrl.slice("file:".length));
  const tmpRoot = path.resolve(os.tmpdir());
  if (!dbPath.startsWith(tmpRoot)) {
    throw new Error(`Refusing to touch database outside os.tmpdir(): ${dbPath}`);
  }
  return dbPath;
}

function buildFixtureCharacters(fixture) {
  return buildRepresentativeCharacters(fixture);
}

function buildFixtureVolumeDocument(fixture, variant, targetWordCount) {
  const novelId = fixture.novel.id;
  const volumeId = `${novelId}-vol-1`;
  const visibleSources = (fixture.sourceChapters || [])
    .filter((s) => s.visibility !== "forbidden_future")
    .sort((a, b) => a.order - b.order);
  const forbiddenSources = (fixture.sourceChapters || [])
    .filter((s) => s.visibility === "forbidden_future");
  const hardConstraints = (fixture.novel.constraints || []).map((c) => c.text);
  const mustAdvance = [
    fixture.targetChapter.objective,
    ...(variant.extraMustHit || []),
  ];
  const hookTarget = variant.hookTargetOverride || "自然承接本章节奏，保留后续关系与生活线索。";
  const targetOrder = fixture.targetChapter.order;
  const sceneMeta = getFixtureSceneMetadata(fixture, variant);

  const chapters = [
    ...visibleSources.map((src) => ({
      id: src.chapterId,
      volumeId,
      chapterOrder: src.order,
      beatKey: "opening",
      title: src.title,
      summary: src.excerpt,
      purpose: src.excerpt,
      conflictLevel: 30,
      revealLevel: 20,
      targetWordCount: 500,
      mustAvoid: hardConstraints.join("；"),
      taskSheet: src.excerpt,
      sceneCards: null,
      payoffRefs: [],
    })),
    {
      id: fixture.targetChapter.chapterId,
      volumeId,
      chapterOrder: targetOrder,
      beatKey: "opening",
      title: fixture.targetChapter.title,
      summary: fixture.targetChapter.objective,
      purpose: fixture.targetChapter.objective,
      conflictLevel: 35,
      revealLevel: 25,
      targetWordCount,
      mustAvoid: [
        ...hardConstraints,
        ...forbiddenSources.map((s) => `不得提前泄露第${s.order}章未来事件（${s.title}）`),
      ].join("；"),
      taskSheet: [
        `本章核心任务：${fixture.targetChapter.objective}`,
        ...(variant.extraMustHit?.length ? [`必须兑现：${variant.extraMustHit.join("；")}`] : []),
        `硬性红线：${hardConstraints.join("；")}`,
        `章末方向：${hookTarget}`,
      ].join("\n"),
      sceneCards: JSON.stringify({
        targetWordCount,
        lengthBudget: {
          targetWordCount,
          softMinWordCount: Math.max(300, Math.floor(targetWordCount * 0.8)),
          softMaxWordCount: Math.ceil(targetWordCount * 1.25),
          hardMaxWordCount: Math.ceil(targetWordCount * 1.45),
        },
        readerExperience: {
          readerQuestion: fixture.targetChapter.objective,
          promisedReward: fixture.targetChapter.objective,
          rewardLevel: "partial",
          protagonistWant: fixture.targetChapter.objective,
          primaryResistance: sceneMeta.resistance,
          keyTurn: sceneMeta.turn,
          emotionalShift: sceneMeta.emotionalShift,
          informationReveal: "延续前文已建立的事实细节，不剧透未来章节。",
          netChange: hookTarget,
          inheritedHookResponsibilities: [],
          endingHook: hookTarget,
        },
        scenes: [
          {
            key: "scene-1",
            title: fixture.targetChapter.title,
            purpose: fixture.targetChapter.objective,
            entryState: visibleSources.at(-1)?.excerpt || "承接前文当前局面。",
            exitState: hookTarget,
            resistance: sceneMeta.resistance,
            turn: sceneMeta.turn,
            emotionalShift: sceneMeta.emotionalShift,
            readerValue: sceneMeta.readerValue,
            targetWordCount,
            mustAdvance,
            mustPreserve: hardConstraints,
            forbiddenExpansion: forbiddenSources.map((s) => `不得写到第${s.order}章：${s.title}`),
          },
        ],
      }),
      payoffRefs: [],
    },
  ];

  return {
    volumeId,
    hookTarget,
    mustAdvance,
    hardConstraints,
    visibleSources,
    forbiddenSources,
    workspace: {
      novelId,
      workspaceVersion: "v2",
      volumes: [
        {
          id: volumeId,
          novelId,
          sortOrder: 1,
          title: `第一卷 ${fixture.title}`,
          summary: fixture.targetChapter.objective,
          openingHook: visibleSources[0]?.excerpt || fixture.targetChapter.objective,
          mainPromise: hardConstraints.join("；") || fixture.targetChapter.objective,
          primaryPressureSource: "克制分寸与未说破的距离",
          coreSellingPoints: fixture.genre || "慢热克制",
          escalationMode: "日常细节递进",
          protagonistChange: "在日常相处中建立信任",
          midVolumeRisk: "关系停滞或失真",
          climax: "自然确认默契",
          payoffType: "关系余味",
          nextVolumeHook: "继续日常交集",
          resetPoint: "",
          openPayoffs: [],
          status: "active",
          sourceVersionId: "version-1",
          chapters,
        },
      ],
      strategyPlan: null,
      critiqueReport: null,
      beatSheets: [
        {
          volumeId,
          volumeSortOrder: 1,
          status: "generated",
          beats: [
            {
              key: "opening",
              label: "开篇",
              title: fixture.title,
              summary: fixture.targetChapter.objective,
              chapterSpanHint: `${Math.min(targetOrder, visibleSources[0]?.order || targetOrder)}-${targetOrder}`,
              mustDeliver: mustAdvance,
            },
          ],
        },
      ],
      rebalanceDecisions: [],
      readiness: {
        canGenerateStrategy: true,
        canGenerateSkeleton: true,
        canGenerateBeatSheet: true,
        canGenerateChapterList: true,
        canGenerateChapterDetail: true,
        blockingReasons: [],
      },
      derivedOutline: fixture.targetChapter.objective,
      derivedStructuredOutline: JSON.stringify({ volumes: [{ title: fixture.title }] }),
      source: "volume",
      activeVersionId: "version-1",
    },
  };
}

async function seedNativeKernelCase(db, { fixture, arm, endingVariant, runId, targetWordCount }) {
  const variant = ENDING_VARIANTS[endingVariant] || ENDING_VARIANTS.allow_calm;
  const suffix = String(runId || crypto.randomBytes(4).toString("hex")).replace(/[^a-zA-Z0-9_-]/g, "").slice(-10);
  const novelId = `${fixture.novel.id}-${arm.toLowerCase()}-${suffix}`;
  const scopedFixture = JSON.parse(JSON.stringify(fixture));
  scopedFixture.novel.id = novelId;
  scopedFixture.targetChapter.chapterId = `${novelId}-ch-${fixture.targetChapter.order}`;
  scopedFixture.sourceChapters = (scopedFixture.sourceChapters || []).map((s) => ({
    ...s,
    chapterId: `${novelId}-ch-${s.order}`,
  }));

  const effectiveTargetWords = targetWordCount || scopedFixture.targetChapter.targetWordCount || 800;
  const built = buildFixtureVolumeDocument(scopedFixture, variant, effectiveTargetWords);
  const { persistActiveVolumeWorkspace } = require("../../../../dist/services/novel/volume/volumeWorkspacePersistence.js");
  const { promptSlotOverrideService } = require("../../../../dist/prompting/slots/PromptSlotOverrideService.js");
  const { batchContextCache } = require("../../../../dist/services/novel/runtime/BatchContextCache.js");
  const { buildChapterExecutionContractHash } = require("../../../../dist/services/planner/plannerPersistence.js");

  await db.novel.create({
    data: {
      id: novelId,
      title: scopedFixture.novel.title,
      description: scopedFixture.targetChapter.objective,
      writingLanguage: scopedFixture.novel.writingLanguage || "zh-CN",
      styleTone: scopedFixture.genre || "慢热克制",
      narrativePov: "third_person",
      bookSellingPoint: scopedFixture.genre || "慢热言情",
      first30ChapterPromise: built.hardConstraints.join("；") || scopedFixture.targetChapter.objective,
      estimatedChapterCount: Math.max(scopedFixture.targetChapter.order + 5, 30),
      directorVersion: "v2",
      directorEpoch: 0,
    },
  });

  await db.bookContract.create({
    data: {
      novelId,
      readingPromise: built.hardConstraints.join("；") || scopedFixture.targetChapter.objective,
      coreSellingPoint: scopedFixture.genre || "慢热克制",
      protagonistFantasy: scopedFixture.targetChapter.objective,
      chapter3Payoff: "初步建立人物默契与生活质感",
      chapter10Payoff: "通过日常事件自然拉近距离",
      chapter30Payoff: "关系水到渠成，保持克制余味",
      escalationLadder: "日常细节递进，不强塞工业糖精",
      relationshipMainline: scopedFixture.targetChapter.objective,
      absoluteRedLinesJson: JSON.stringify(built.hardConstraints),
    },
  });

  await db.volumePlanVersion.create({
    data: {
      id: `${novelId}-version-1`,
      novelId,
      version: 1,
      status: "active",
      contentJson: JSON.stringify(built.workspace),
    },
  });

  await db.$transaction((tx) => persistActiveVolumeWorkspace(tx, novelId, built.workspace, `${novelId}-version-1`));

  const persistedChapters = await db.chapter.findMany({
    where: { novelId },
    select: { id: true, order: true },
  });
  const chapterIdByOrder = new Map(persistedChapters.map((c) => [c.order, c.id]));

  // Populate ONLY allowed preceding chapters; forbidden future chapters are NEVER written into DB.
  for (const src of built.visibleSources) {
    let persistedId = chapterIdByOrder.get(src.order);
    if (persistedId) {
      await db.chapter.update({
        where: { id: persistedId },
        data: {
          content: src.excerpt,
          chapterStatus: "completed",
          generationState: "approved",
        },
      });
    } else {
      const created = await db.chapter.create({
        data: {
          novelId,
          order: src.order,
          title: src.title,
          content: src.excerpt,
          chapterStatus: "completed",
          generationState: "approved",
          targetWordCount: 500,
        },
      });
      persistedId = created.id;
      chapterIdByOrder.set(src.order, persistedId);
    }
    const timelineHash = crypto.createHash("sha1").update(String(src.excerpt || "").trim()).digest("hex");
    await db.chapterArtifactSyncCheckpoint.create({
      data: {
        novelId,
        chapterId: persistedId,
        artifactType: "timeline_finalization",
        contentHash: timelineHash,
        syncMode: "stable",
        status: "succeeded",
      },
    });
  }

  const targetChapterMeta = built.workspace.volumes[0].chapters.find(
    (c) => c.chapterOrder === scopedFixture.targetChapter.order,
  );
  let targetChapterId = chapterIdByOrder.get(scopedFixture.targetChapter.order);
  if (targetChapterId) {
    await db.chapter.update({
      where: { id: targetChapterId },
      data: {
        content: "",
        expectation: scopedFixture.targetChapter.objective,
        taskSheet: targetChapterMeta.taskSheet,
        sceneCards: targetChapterMeta.sceneCards,
        targetWordCount: effectiveTargetWords,
        conflictLevel: targetChapterMeta.conflictLevel,
        revealLevel: targetChapterMeta.revealLevel,
        mustAvoid: targetChapterMeta.mustAvoid,
      },
    });
  } else {
    const createdTarget = await db.chapter.create({
      data: {
        novelId,
        order: scopedFixture.targetChapter.order,
        title: scopedFixture.targetChapter.title,
        content: "",
        expectation: scopedFixture.targetChapter.objective,
        taskSheet: targetChapterMeta.taskSheet,
        sceneCards: targetChapterMeta.sceneCards,
        targetWordCount: effectiveTargetWords,
        conflictLevel: targetChapterMeta.conflictLevel,
        revealLevel: targetChapterMeta.revealLevel,
        mustAvoid: targetChapterMeta.mustAvoid,
      },
    });
    targetChapterId = createdTarget.id;
  }
  scopedFixture.targetChapter.chapterId = targetChapterId;

  const characters = buildFixtureCharacters(scopedFixture);
  for (const char of characters) {
    await db.character.create({
      data: {
        id: char.id,
        novelId,
        name: char.name,
        role: char.role,
        personality: char.personality,
        background: char.background,
        development: char.development,
        currentGoal: char.currentGoal,
        currentState: char.currentState,
      },
    });
  }

  // Persist synchronized StoryPlan + scene + executionContractHash so preparation reuses
  // the exact frozen chapter contract without calling planner LLMs or drifting between B0/B1.
  const persistedTargetChapter = await db.chapter.findUniqueOrThrow({
    where: { id: scopedFixture.targetChapter.chapterId },
    select: {
      expectation: true,
      targetWordCount: true,
      conflictLevel: true,
      revealLevel: true,
      mustAvoid: true,
      taskSheet: true,
      sceneCards: true,
      hook: true,
    },
  });
  const executionContractHash = buildChapterExecutionContractHash(persistedTargetChapter);

  await db.storyPlan.create({
    data: {
      id: `${novelId}-plan-target`,
      novelId,
      chapterId: scopedFixture.targetChapter.chapterId,
      level: "chapter",
      planRole: "progress",
      title: scopedFixture.targetChapter.title,
      objective: scopedFixture.targetChapter.objective,
      participantsJson: JSON.stringify(characters.map((c) => c.name)),
      revealsJson: JSON.stringify([]),
      riskNotesJson: JSON.stringify(built.hardConstraints),
      hookTarget: built.hookTarget,
      mustAdvanceJson: JSON.stringify(built.mustAdvance),
      mustPreserveJson: JSON.stringify(built.hardConstraints),
      rawPlanJson: JSON.stringify({
        executionContractHash,
        title: scopedFixture.targetChapter.title,
        objective: scopedFixture.targetChapter.objective,
        hookTarget: built.hookTarget,
        mustAdvance: built.mustAdvance,
        mustPreserve: built.hardConstraints,
      }),
      scenes: {
        create: [
          {
            sortOrder: 1,
            title: scopedFixture.targetChapter.title,
            objective: scopedFixture.targetChapter.objective,
            conflict: "双方克制分寸，情感变化只能通过自然对话与动作传递",
            reveal: "延续前文共同修书建立的日常默契",
            emotionBeat: "克制中的安静升温",
          },
        ],
      },
    },
  });

  // Apply confirmed author preferences for cases that test personalization (e.g. E10).
  const authorPreferences = getFixtureAuthorPreferences(scopedFixture);
  for (let idx = 0; idx < authorPreferences.length; idx++) {
    await db.creativeDecision.create({
      data: {
        novelId,
        category: "author_preference_rule",
        content: JSON.stringify({
          ruleId: `${novelId}-pref-${idx + 1}`,
          status: "confirmed",
          scope: "book",
          text: authorPreferences[idx],
          source: "author_confirmed",
        }),
        importance: "high",
      },
    });
  }

  // Apply book-level writer.endingHookPreference override when variant != default.
  // Both B0 and B1 receive the EXACT SAME database slot override; B0 runs under
  // withLegacyEndingHookConflictModeForEval to reproduce the pre-fix self-check/acceptance conflict.
  if (variant.endingHookPreference) {
    await promptSlotOverrideService.save({
      scope: "novel",
      novelId,
      promptId: "novel.chapter.writer",
      slotUpdates: {
        "writer.endingHookPreference": variant.endingHookPreference,
      },
    });
  }

  if (typeof batchContextCache.invalidate === "function") {
    batchContextCache.invalidate(novelId);
  } else if (typeof batchContextCache.invalidateNovel === "function") {
    batchContextCache.invalidateNovel(novelId);
  }

  return {
    novelId,
    chapterId: scopedFixture.targetChapter.chapterId,
    chapterOrder: scopedFixture.targetChapter.order,
    scopedFixture,
    variant,
    effectiveTargetWords,
  };
}

function resolveLiveApiKey(config) {
  const { getProviderEnvApiKey, providerRequiresApiKey, PROVIDERS, isBuiltInProvider } = require("../../../../dist/llm/providers.js");
  if (config.apiKeyEnv) {
    const val = process.env[config.apiKeyEnv];
    if (val && val.trim()) return val.trim();
    throw new Error(`环境变量 ${config.apiKeyEnv} 未设置或为空。`);
  }
  const envKey = getProviderEnvApiKey(config.provider);
  if (envKey) return envKey;
  if (!providerRequiresApiKey(config.provider)) return "";
  const expectedEnv = isBuiltInProvider(config.provider) ? PROVIDERS[config.provider].envKey : "<PROVIDER_API_KEY>";
  throw new Error(`缺少 ${config.provider} 的 API Key：请先设置环境变量 ${expectedEnv}（或通过 --api-key-env 指定变量名），严禁在命令行参数中直接传入明文密钥。`);
}

function buildStageTraceFromRun(unitRunRow, chapterRow, outcome, config) {
  const progress = unitRunRow?.progressJson ? JSON.parse(unitRunRow.progressJson) : (outcome?.progress || {});
  const artifacts = unitRunRow?.stageArtifactsJson
    ? JSON.parse(unitRunRow.stageArtifactsJson)
    : (unitRunRow?.artifactsJson ? JSON.parse(unitRunRow.artifactsJson) : {});
  const completedSet = new Set(Array.isArray(progress.completed) ? progress.completed : []);
  const executedStages = [];
  const skippedStages = [];

  if (completedSet.has("prepare") || progress.prepared || artifacts.prepared) executedStages.push("prepare");
  else skippedStages.push({ stage: "prepare", reason: "not_completed" });

  if (completedSet.has("draft") || progress.original) executedStages.push("draft");
  else skippedStages.push({ stage: "draft", reason: "not_completed" });

  const initialAssessment = artifacts.stageData?.accept?.assessment || progress.original?.verdict || null;
  if (completedSet.has("accept") || progress.original?.verdict) executedStages.push("accept");
  else skippedStages.push({ stage: "accept", reason: "not_reached" });

  const repairTriggered = Boolean(
    completedSet.has("repair")
    || progress.candidate
    || artifacts.candidate
    || artifacts.receipts?.repair,
  );
  if (repairTriggered) {
    executedStages.push("repair");
  } else {
    const accStatus = initialAssessment?.status || "unknown";
    skippedStages.push({
      stage: "repair",
      reason: !config.allowRepair
        ? "disabled_by_eval_flag"
        : `not_triggered(acceptance_status=${accStatus})`,
    });
  }

  const candidateAssessment = artifacts.stageData?.verify?.assessment || progress.candidate?.verdict || null;
  if (completedSet.has("verify") || progress.candidate?.verdict) executedStages.push("verify");
  else skippedStages.push({ stage: "verify", reason: repairTriggered ? "not_completed" : "repair_not_triggered" });

  if (completedSet.has("select") || progress.selected) executedStages.push("select");
  if (completedSet.has("commit") || progress.committedContentHash) executedStages.push("commit");
  else skippedStages.push({ stage: "commit", reason: `outcome=${outcome?.status || "unknown"}` });

  if (completedSet.has("reconcile") || progress.reconciled) executedStages.push("reconcile");
  else skippedStages.push({ stage: "reconcile", reason: config.skipReconcile ? "disabled_in_eval_profile" : "not_completed" });

  const draftContent = (
    artifacts.original
    || artifacts.originalContent
    || progress.original?.content
    || chapterRow?.content
    || ""
  );
  const candidateContent = artifacts.candidate || null;
  const finalContent = chapterRow?.content || (progress.selected === "candidate" ? candidateContent : draftContent) || draftContent;

  return {
    executedStages,
    skippedStages,
    repairTriggered,
    draftContent,
    candidateContent,
    finalContent,
    acceptance: initialAssessment,
    candidateAcceptance: candidateAssessment,
    selectedBranch: progress.selected || null,
    stageReceipts: artifacts.receipts || {},
  };
}

async function runArmViaNativeKernel({
  db,
  fixture,
  arm,
  config,
  budgetController,
  setCurrentArm,
  localTransport,
  profileMutator,
  afterSeedHook,
  extraDistantProseQueries,
}) {
  const { createDirectorProductionOptions } = require("../../../../dist/app/director/productionComposition.js");
  const { createNativeKernelRuntime } = require("../../../../dist/app/director/productionKernel/index.js");
  const { runUnit } = require("../../../../dist/modules/production/index.js");
  const { readExecutionContracts, artifactContentHash } = require("../../../../dist/modules/director/index.js");
  const { withModelRequestGuard } = require("../../../../dist/platform/llm/retries/RequestBudget.js");
  const { runWithInvocationUsageObserver } = require("../../../../dist/platform/llm/usage/index.js");
  const { runWithLlmUsageTracking } = require("../../../../dist/llm/usageTracking.js");
  const { withLiteraryConstraintProfileForEval } = require("../../../../dist/prompting/prompts/novel/literaryConstraintTiering.js");
  const { DIRECTOR_ISSUE_POLICY_PRESETS } = require("@ai-novel/shared/types/directorIssue");
  const factory = require("../../../../dist/llm/factory.js");
  const { ragConfig } = require("../../../../dist/config/rag.js");
  const { resolveProviderBaseUrl } = require("../../../../dist/llm/providers.js");
  const { resolveLLMClientOptions } = factory;

  // Guarantee unmetered RAG/Qdrant/Embedding channels stay off even if config/rag was loaded earlier.
  const prevRagEnabled = ragConfig.enabled;
  ragConfig.enabled = false;

  try {
  setCurrentArm(arm);
  const runId = `live-eval-${fixture.evalCode.toLowerCase()}-${arm.toLowerCase()}-${crypto.randomBytes(4).toString("hex")}`;

  const seeded = await seedNativeKernelCase(db, {
    fixture,
    arm,
    endingVariant: config.endingVariant,
    runId,
    targetWordCount: config.targetWordCount,
  });

  if (typeof afterSeedHook === "function") {
    await afterSeedHook(seeded);
  }

  // Configure provider credentials strictly in memory (never persisted to disk/DB).
  if (!localTransport) {
    const apiKey = resolveLiveApiKey(config);
    const baseURL = config.baseUrl || resolveProviderBaseUrl(config.provider);
    factory.setProviderSecretCache(config.provider, {
      key: apiKey,
      model: config.model,
      baseURL,
      authMode: config.provider === "anthropic" ? "x-api-key" : "bearer",
      reasoningEnabled: false,
    });
  }

  const options = createDirectorProductionOptions();
  const contract = options.contractFactory({
    runId,
    novelId: seeded.novelId,
    driver: "assisted",
    stepIdsInScope: ["chapter_batch"],
    launchInput: {
      storyInput: seeded.scopedFixture.targetChapter.objective,
      estimatedChapterCount: Math.max(seeded.chapterOrder + 5, 30),
      chapterTokenLimit: config.maxTokens,
      issuePolicyMode: "completion_first",
      worldMode: "skip",
      targetMode: "opening",
      provider: config.provider,
      model: config.model,
      temperature: config.temperature,
      executionRange: { from: seeded.chapterOrder, to: seeded.chapterOrder },
    },
  });
  contract.executionEpoch = 0;
  if (!contract.issuePolicy.pipelinePolicy) {
    const defaultPreset = DIRECTOR_ISSUE_POLICY_PRESETS.find((row) => row.id === "finish_full_book") || DIRECTOR_ISSUE_POLICY_PRESETS[0];
    contract.issuePolicy.pipelinePolicy = structuredClone(defaultPreset.policy);
  }

  await db.directorNextRun.create({
    data: {
      id: contract.runId,
      novelId: contract.novelId,
      driver: "assisted",
      planVersion: contract.planVersion,
      contractJson: JSON.stringify(contract),
    },
  });
  await db.directorNextRunControl.create({
    data: {
      runId: contract.runId,
      novelId: contract.novelId,
      version: 2,
      status: "running",
      cursorStepId: "chapter_batch",
      leaseOwner: "live-eval-worker",
      leaseExpiresAt: new Date(Date.now() + 600_000),
    },
  });

  // Freeze and confirm the fixture's chapter execution contract so B0 & B1 share
  // the exact same input contract without extra planner model calls causing input drift.
  const savedContracts = await readExecutionContracts(db, contract);
  await db.directorNextArtifact.create({
    data: {
      id: `${contract.runId}:chapter_execution_contract`,
      novelId: contract.novelId,
      scope: contract.scope,
      type: "chapter_execution_contract",
      status: "confirmed",
      version: 1,
      contentHash: artifactContentHash(savedContracts),
      contentRef: `chapter_execution_contract:${contract.novelId}`,
      protectedUserContent: false,
    },
  });

  const stepContext = {
    runId: contract.runId,
    contract,
    control: {
      version: 2,
      status: "running",
      pause: null,
      gate: null,
      cursorStepId: "chapter_batch",
      failureReason: null,
    },
    execution: {
      leaseOwner: "live-eval-worker",
      leaseExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
    step: { id: "chapter_batch", title: "Chapter Batch" },
  };

  // Pin fixed model policy with zero fallback and zero auto-model-switch.
  const effectiveContextWindow = Number.isInteger(config.contextWindow) && config.contextWindow >= 8192
    ? config.contextWindow
    : 128_000;
  const effectiveMaxOutput = Math.min(config.maxOutputTokensPerCall || 4096, effectiveContextWindow - 2048);
  const modelSources = {
    readFallback: async () => ({
      enabled: false,
      provider: config.provider,
      model: config.model,
      temperature: 0.2,
      maxTokens: effectiveMaxOutput,
      retryCount: 0,
      requestProtocol: config.provider === "anthropic" ? "anthropic_messages" : "openai_compatible",
      structuredResponseFormat: "auto",
      reasoningEffort: null,
    }),
    readWindows: () => [{
      provider: config.provider,
      model: config.model,
      contextWindow: effectiveContextWindow,
    }],
    resolveModel: async (provider, opts = {}) => {
      const resolved = await resolveLLMClientOptions(provider || config.provider, {
        ...opts,
        model: opts.model || config.model,
      });
      const clampedMaxTokens = typeof resolved.maxTokens === "number" && Number.isFinite(resolved.maxTokens) && resolved.maxTokens > 0
        ? Math.min(Math.floor(resolved.maxTokens), effectiveMaxOutput)
        : effectiveMaxOutput;
      return {
        ...resolved,
        maxTokens: clampedMaxTokens,
      };
    },
  };

  const extraDistantProseQueriesByOrder = Array.isArray(extraDistantProseQueries) && extraDistantProseQueries.length > 0
    ? new Map([[seeded.chapterOrder, extraDistantProseQueries]])
    : undefined;
  const runtime = await createNativeKernelRuntime(db, stepContext, {
    modelSources,
    ...(extraDistantProseQueriesByOrder ? { extraDistantProseQueriesByOrder } : {}),
  });
  const unit = {
    novelId: seeded.novelId,
    chapterId: seeded.chapterId,
    order: seeded.chapterOrder,
  };
  const unitRequest = runtime.request(unit);
  if (!config.allowRepair) {
    unitRequest.profile.repair.mode = "detect_only";
  }
  if (config.skipReconcile) {
    unitRequest.profile.stages = unitRequest.profile.stages.filter((stage) => stage !== "reconcile");
    unitRequest.profile.reconcile = "deferred";
  }
  if (typeof profileMutator === "function") {
    profileMutator(unitRequest);
  }
  const unitPorts = runtime.ports(unit);
  let lastStageError = null;
  for (const stageKey of Object.keys(unitPorts.stages || {})) {
    const stagePort = unitPorts.stages[stageKey];
    if (stagePort && typeof stagePort.execute === "function") {
      const origExecute = stagePort.execute.bind(stagePort);
      stagePort.execute = async (...args) => {
        try {
          return await origExecute(...args);
        } catch (err) {
          lastStageError = {
            stage: stageKey,
            message: redactSecrets(err instanceof Error ? err.message : String(err)),
          };
          throw err;
        }
      };
    }
  }

  const literaryConstraintProfile = arm === "B0"
    ? "b0"
    : arm === "B2"
      ? "b2"
      : arm === "B3"
        ? "b3"
        : "b1";

  const executeArm = async () => {
    const runner = async () => {
      return withModelRequestGuard(
        () => budgetController.beforePhysicalRequest(),
        () => runWithInvocationUsageObserver(
          (record) => budgetController.observeUsage(record),
          () => runWithLlmUsageTracking(
            { directorNextRunId: contract.runId, novelId: seeded.novelId, chapterId: seeded.chapterId, stage: "chapter_batch" },
            () => runUnit(unitRequest, unitPorts),
          ),
        ),
      );
    };
    return withLiteraryConstraintProfileForEval(literaryConstraintProfile, runner);
  };

  let outcome = null;
  let errorMessage = null;
  try {
    outcome = await executeArm();
  } catch (err) {
    budgetController.markInFlightFailure(err);
    errorMessage = redactSecrets(err instanceof Error ? err.message : String(err));
  }

  const [unitRunRow, chapterRow] = await Promise.all([
    db.productionUnitRun.findFirst({
      where: { novelId: seeded.novelId, chapterId: seeded.chapterId },
      orderBy: { updatedAt: "desc" },
    }),
    db.chapter.findUnique({
      where: { id: seeded.chapterId },
      select: { id: true, title: true, content: true, updatedAt: true },
    }),
  ]);

  const trace = buildStageTraceFromRun(unitRunRow, chapterRow, outcome, config);

  return {
    arm,
    literaryConstraintProfile,
    runId,
    novelId: seeded.novelId,
    chapterId: seeded.chapterId,
    endingVariant: config.endingVariant,
    endingHookPreference: seeded.variant.endingHookPreference,
    status: errorMessage
      ? "failed"
      : (outcome?.status === "completed" ? "completed" : outcome?.status || "unknown"),
    outcomeStatus: outcome?.status || "error",
    outcomeReason: outcome?.reason || null,
    error: errorMessage || (lastStageError ? `[${lastStageError.stage}] ${lastStageError.message}` : null),
    executedStages: trace.executedStages,
    skippedStages: trace.skippedStages,
    repairTriggered: trace.repairTriggered,
    draftContent: trace.draftContent,
    finalContent: trace.finalContent,
    acceptance: trace.acceptance,
    candidateAcceptance: trace.candidateAcceptance,
    selectedBranch: trace.selectedBranch,
    prompts: budgetController.getPromptsForArm(arm),
  };
  } finally {
    ragConfig.enabled = prevRagEnabled;
  }
}

module.exports = {
  assertIsolatedTempDatabaseUrl,
  buildFixtureCharacters,
  buildFixtureVolumeDocument,
  seedNativeKernelCase,
  resolveLiveApiKey,
  runArmViaNativeKernel,
};
