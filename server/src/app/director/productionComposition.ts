import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { outlineOpeningPlan, prepareOutlineHandoff, withOutlineOpeningSteps } from "./outlineOpening";
import { assertOutlineReference } from "../../modules/planning/outline/constraints";
import {formatModelError} from "@ai-novel/shared/errors";
import {assertNoCharacterRename} from "../../modules/novel/characters/renaming";
import { matchesApprovedChapterPlans } from "./revisions/chapterReview";
import { prepareEditedChapterGate } from "./recovery/editedChapterGate";
import {withStepUsage} from "./usage";
import { prisma } from "../../db/prisma";
import { createProductionStepRegistry, directorProductionPlan, createStoryMacroStepHandler, createBookContractStepHandler,
  createWorldSetupStepHandler, createCharacterSetupStepHandler, createVolumeStrategyStepHandler, createVolumeBeatSheetStepHandler,
  createChapterRouteWindowStepHandler, createVolumeChapterListStepHandler, createChapterDetailBundleStepHandler, createExecutionContractSyncStepHandler, createChapterBatchStepHandler,
  resolveChapterQualityReports, PrismaEventLog, artifactContentHash, inferExistingAssets, type DirectorNextServiceOptions } from "../../modules/director";
import { NovelContinuationService } from "../../services/novel/NovelContinuationService";
import { StoryMacroPlanService } from "../../services/novel/storyMacro/StoryMacroPlanService";
import {
  formatBookMechanicsSummary,
  formatBookRoadmapSummary,
} from "../../services/novel/storyMacro/storyMacroPlanSchema";
import { BookContractGenerationService } from "../../services/novel/bookContract";
import { BookContractService } from "../../services/novel/BookContractService";
import { WorldContextGateway } from "../../services/novel/worldContext/WorldContextGateway";
import { NovelVolumeService } from "../../services/novel/volume/NovelVolumeService";
import {ChapterRouteWindowService} from "../../services/novel/planning/ChapterRouteWindowService";
import { ChapterService } from "../../services/novel/ChapterService";
import { CharacterPreparationService } from "../../services/novel/characterPrep/CharacterPreparationService";
import { generateAutoCharacterCastDraft, appendCharacterCastOptionsDraft } from "../../services/novel/characterPrep/characterCastGeneration";
import { NovelCorePipelineService } from "../../services/novel/novelCorePipelineService";
import { NovelCoreSnapshotService } from "../../services/novel/novelCoreSnapshotService";
import {buildDirectorCompletionProfile} from "@ai-novel/shared/types/directorCompletion";
import { DIRECTOR_ISSUE_CATALOG_BY_CODE, DIRECTOR_ISSUE_CODES, DIRECTOR_ISSUE_POLICY_PRESETS, directorIssuePolicySchema, type DirectorIssuePolicy } from "@ai-novel/shared/types/directorIssue";
import { requireLaunch, modelOptions, bookContractInput, targetVolume, ensureExecutionWindowRoutes, readExecutionWindow } from "./productionInputs";
import { readBatchOutcome } from "./batchOutcome";
import {readEditedArtifact, resumeBusiness, cancelBusiness} from "./savedContent";
import {confirmedCastForPlanning} from "./revisions/castDiscussion";
import {readExistingAssets} from "./existingAssets";
import {isCurrentV2ChapterProductionCompleted as isCurrentChapterProductionCompleted} from "../../services/novel/production/completion";
import {CHAPTER_ARTIFACT_BOUNDARY_TYPE} from "../../services/novel/runtime/artifactSync";
import {directorArtifactTypes, resolveConfirmationArtifactTypes} from "./projections/confirmationRoutes";
import {readProductionProjection} from "./projections/productionProgress";
import {assertNovelDirectorVersion, assertV2RunExecution, readRunExecutionEpoch} from "../../modules/novel/director-routing";
import {AppError} from "../../middleware/errorHandler";
import {directorIssuePolicyService} from "../../services/novel/director/issues/DirectorIssuePolicyService";
import {resolveDirectorChapterBudget} from "../../services/settings/chapterBudget";
import {LEGACY_DIRECTOR_CHAPTER_TOKEN_LIMIT} from "@ai-novel/shared/types/director/chapterBudget";
import { createKernelProductionStep, createNativeKernelRuntime, assertKernelOpenReadiness } from "./productionKernel";
import {MANUAL_CHAPTER_PLAN_VERSION, readManualChapterRequest, type ManualChapterLaunchInput} from "./productionKernel/manual/contract";
import {assertKernelStartReadiness} from "./productionKernel";
import { drainQueuedBookEdits } from "./bookEditAgent";
import { triggerBatchStageSummaryIfEnabled } from "./workspace/batchStageSummary";
import type { StepHandler } from "../../modules/director";

function snapshotOpeningPolicy(policy: DirectorIssuePolicy) {
  const pipelinePolicy = directorIssuePolicySchema.parse(policy);
  const requestsQualityPause = DIRECTOR_ISSUE_CODES.some(code => {
    const entry = DIRECTOR_ISSUE_CATALOG_BY_CODE[code];
    return entry.category === "quality" && !entry.enforcedAction && pipelinePolicy.issueActions[code] === "pause_for_manual";
  });
  return {mode: requestsQualityPause ? "quality_first" as const : "completion_first" as const,
    version: "director-next-policy-v1", pipelinePolicy};
}

function withPreBatchSnapshot(
  snapshots: Pick<NovelCoreSnapshotService, "createNovelSnapshot">,
  handler: StepHandler,
): StepHandler {
  return async (context) => {
    const range = context.contract.chapterRange;
    const isManualSingleChapter = Boolean(readManualChapterRequest(context.contract));
    if (!isManualSingleChapter && range) {
      const label = `before-chapters-${range.from}-${range.to}-${context.runId.slice(0, 8)}`;
      try {
        const existing = await prisma.novelSnapshot.findFirst({
          where: {
            novelId: context.contract.novelId,
            triggerType: "before_pipeline",
            label,
          },
          select: { id: true },
        });
        if (!existing) {
          await snapshots.createNovelSnapshot(context.contract.novelId, "before_pipeline", label);
        }
      } catch (error) {
        console.warn("[director.next] pre-batch snapshot skipped", {
          novelId: context.contract.novelId,
          runId: context.runId,
          label,
          error,
        });
      }
    }
    return handler(context);
  };
}

function withNonBlockingBatchStageSummary(handler: StepHandler): StepHandler {
  return async (context) => {
    const result = await handler(context);
    const range = context.contract.chapterRange;
    const isManualSingleChapter = Boolean(readManualChapterRequest(context.contract));
    if (
      !isManualSingleChapter
      && !result.stopSignal
      && range
      && result.artifact?.contentRef?.startsWith("chapter_batch_closed:")
    ) {
      const options = modelOptions(context);
      void triggerBatchStageSummaryIfEnabled({
        novelId: context.contract.novelId,
        runId: context.runId,
        range,
        provider: options.provider,
        model: options.model,
        temperature: 0.2,
      }).catch(() => undefined);
    }
    return result;
  };
}

/** Composition only: business generation remains owned by existing novel services. */
export function createDirectorProductionOptions(): DirectorNextServiceOptions {
  const continuation = new NovelContinuationService();
  const macro = new StoryMacroPlanService(), book = new BookContractService(), volumes = new NovelVolumeService();
  const characters = new CharacterPreparationService(), pipeline = new NovelCorePipelineService(), snapshots = new NovelCoreSnapshotService(), events = new PrismaEventLog();
  const contentHash = artifactContentHash;
  const fullVolumeRoutes = createVolumeChapterListStepHandler({volumeService: volumes, inputProvider: async context => {
    const workspace = await volumes.getVolumes(context.contract.novelId, {hydrateCanonical:false});
    const launch = requireLaunch(context.contract);
    return {...modelOptions(context), workspace, targetVolumeId: targetVolume(context, workspace),
      estimatedChapterCount: launch.estimatedChapterCount,
      ...(launch.polishChapterTitles ? {polishChapterTitles: true} : {})};
  }, contentHash, onProgress: (context, progress) => events.append({
    runId: context.runId, type: "chapter_list_progress",
    payload: {controlVersion: context.control.version, progress},
  })});
  const routeService = new ChapterRouteWindowService(volumes);
  const productionRoutes = createChapterRouteWindowStepHandler({volumeService: volumes, routeService,
    inputProvider: async context => {
      const workspace = await volumes.getVolumes(context.contract.novelId, {hydrateCanonical:false});
      const launch = requireLaunch(context.contract);
      return {...modelOptions(context), targetVolumeId: targetVolume(context, workspace),
        ...(launch.polishChapterTitles ? {polishChapterTitles: true} : {})};
    }, contentHash});
  const stepRegistry = createProductionStepRegistry(withStepUsage(withOutlineOpeningSteps({
    story_macro: createStoryMacroStepHandler({storyMacroService: macro, inputProvider: async context => ({...modelOptions(context), storyInput: requireLaunch(context.contract).storyInput}), contentHash}),
    book_contract: createBookContractStepHandler({generationService: new BookContractGenerationService(), bookContractService: book,
      inputProvider: async context => ({novelId: context.contract.novelId, ...modelOptions(context), promptInput: await bookContractInput(context, macro)}), contentHash}),
    world_setup: createWorldSetupStepHandler({worldService: new WorldContextGateway(), inputProvider: async context => {
      const macroPlan = await macro.getPlan(context.contract.novelId);
      const unifiedContext = [
        formatBookMechanicsSummary(macroPlan?.constraintEngine?.mechanics),
        formatBookRoadmapSummary(macroPlan?.constraintEngine?.roadmap),
        macroPlan ? JSON.stringify(macroPlan) : "",
        await continuation.buildPlanningContext(context.contract.novelId),
      ].filter(Boolean).join("\n\n");
      return {...modelOptions(context),
        storyInput: requireLaunch(context.contract).storyInput, worldMode: requireLaunch(context.contract).worldMode, openingOnly: true,
        storyMacroContext: unifiedContext, bookContractContext: JSON.stringify(await book.getByNovelId(context.contract.novelId))};
    }, contentHash}),
    character_setup: createCharacterSetupStepHandler({inputProvider: async context => ({...modelOptions(context),
      storyInput: [requireLaunch(context.contract).storyInput, await continuation.buildPlanningContext(context.contract.novelId)].filter(Boolean).join("\n\n"),
      useWorldContext: requireLaunch(context.contract).worldMode !== "skip", taskId: context.runId, entrypoint: "director_next"}),
      characterService: {readCast: async novelId => ({characters: await prisma.character.findMany({where: {novelId}}), relations: await characters.listCharacterRelations(novelId)}),
        prepareEmptyCast: async (novelId, input) => {
          const generated = await generateAutoCharacterCastDraft(novelId, input);
          const ids = await appendCharacterCastOptionsDraft(novelId, generated.storyInput, {options: [generated.parsed.option]});
          if (ids.length !== 1) throw new Error("角色候选保存结果无效。");
          return characters.applyCharacterCastOption(novelId, ids[0], {requireEmptyCast: true, postApplyMode: "deferred"});
        }}, contentHash}),
    volume_strategy: createVolumeStrategyStepHandler({volumeService: volumes, inputProvider: async context => ({...modelOptions(context), estimatedChapterCount: requireLaunch(context.contract).estimatedChapterCount,
      userPreferredVolumeCount: requireLaunch(context.contract).userPreferredVolumeCount,
      confirmedCast: await confirmedCastForPlanning(context.runId, context.contract.novelId)}), contentHash}),
    volume_beat_sheet: createVolumeBeatSheetStepHandler({volumeService: volumes, inputProvider: async context => {
      // Old runs may have adopted a skeleton as a complete strategy. Check the saved business facts.
      await volumes.recoverVolumeStrategy(context.contract.novelId, {
        ...modelOptions(context), estimatedChapterCount: requireLaunch(context.contract).estimatedChapterCount,
        taskId: context.runId, entrypoint: "director_next",
      });
      const range = context.contract.chapterRange;
      if (range) {
        const remaining = range.to-range.from+1;
        const launch = requireLaunch(context.contract);
        await routeService.ensureRouteWindow(context.contract.novelId, range.from, {
          ...modelOptions(context), min: Math.min(3, remaining), target: Math.min(5, remaining), taskId: context.runId,
          completionProfile: buildDirectorCompletionProfile(launch.estimatedChapterCount),
          ...(launch.polishChapterTitles ? {polishChapterTitles: true} : {}),
        });
      }
      const workspace = await volumes.getVolumes(context.contract.novelId, {hydrateCanonical:false});
      return {...modelOptions(context), workspace, targetVolumeId: targetVolume(context, workspace), reuseSaved: Boolean(range)};
    }, contentHash}),
    volume_chapter_list: context => context.contract.chapterRange ? productionRoutes(context) : fullVolumeRoutes(context),
    chapter_detail_bundle: createChapterDetailBundleStepHandler({volumeService: volumes, inputProvider: async context => {
      const {workspace, targets} = await ensureExecutionWindowRoutes(context, {volumes, routeService});
      const launch = requireLaunch(context.contract);
      return {...modelOptions(context), workspace, targets, ...(typeof launch.defaultChapterLength === "number" ? {defaultChapterLength: launch.defaultChapterLength} : {})};
    }, resolveIssues: async (_context, reports) => resolveChapterQualityReports(reports), contentHash}),
    execution_contract_sync: createExecutionContractSyncStepHandler({volumeService: {syncVolumeChaptersWithOptions:(novelId,input,options)=>volumes.syncVolumeChaptersWithOptions(novelId,input,{...options,hydrateCanonical:false})}, chapterService: new ChapterService(), inputProvider: async context => {
      const workspace = await volumes.getVolumes(context.contract.novelId, {hydrateCanonical:false});
      const window = await readExecutionWindow(context, workspace);
      const approved = await matchesApprovedChapterPlans(context, window.workspace);
      return {...window, approvedPlanVersionId: approved ? window.workspace.activeVersionId ?? undefined : undefined};
    }, contentHash}),
    chapter_batch: withPreBatchSnapshot(snapshots, withNonBlockingBatchStageSummary(createKernelProductionStep({db: prisma, runtime: context => createNativeKernelRuntime(prisma, context),
      legacy: createChapterBatchStepHandler({pipelineService: pipeline, inputProvider: async context => {
      const input = requireLaunch(context.contract), range = context.contract.chapterRange;
      if (!range) throw new Error("正文生成缺少章节授权范围。");
      const binding = (await events.list(context.runId)).some(event => event.type === "chapter_batch_job");
      if (!binding) {
        const saved = await prisma.chapter.findMany({where: {novelId: context.contract.novelId, order: {gte: range.from, lte: range.to}},
          include: {artifactSyncCheckpoints: {where: {artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE, status: "succeeded"}, select: {contentHash: true, metadataJson: true}, orderBy: {updatedAt: "desc"}, take: 6}}});
        if (saved.some(chapter => chapter.content?.trim() && !isCurrentChapterProductionCompleted(chapter))) throw new Error("授权范围包含已有正文，请选择尚未写作的章节；已有正文可从章节页面查看和调整。");
      }
      const policy = directorIssuePolicySchema.parse(context.contract.issuePolicy.pipelinePolicy);
      return {...modelOptions(context), startOrder: range.from, endOrder: range.to, directorNext: {runId: context.runId, decisions: [],
        chapterTokenLimit: input.chapterTokenLimit ?? LEGACY_DIRECTOR_CHAPTER_TOKEN_LIMIT,
        ...(input.chapterBudgetAutomatic ? {chapterBudgetAutomatic: true} : {})},
        issueGovernanceVersion: 1 as const, issuePolicySnapshot: policy, autoReview: true, autoRepair: true,
        controlPolicy: {kickoffMode: "director_start" as const, advanceMode: range.to === input.estimatedChapterCount ? "full_book_autopilot" as const : "auto_to_execution" as const,
          reviewCheckpoints: [], autoExecutionRange: {mode: "chapter_range" as const, start: range.from, end: range.to}}};
    }, jobBinding: {get: async runId => {
      const event = (await events.list(runId)).find(event => event.type === "chapter_batch_job");
      if (!event) return null;
      const payload = event.payload as {jobId?: unknown};if (typeof payload?.jobId !== "string" || !payload.jobId) throw new Error("正文作业绑定损坏。");return payload.jobId;
    }, save: async (runId, jobId) => events.append({runId, type: "chapter_batch_job", payload: {jobId}})},
      readOutcome: readBatchOutcome, waitForPoll: () => new Promise(resolve => setTimeout(resolve, 1000)),
      isRunActive: async runId => (await prisma.directorNextRunControl.findUnique({where: {runId}, select: {status: true}}))?.status === "running", contentHash})}))),
  }, volumes)));
  const manualPlan = {version: MANUAL_CHAPTER_PLAN_VERSION, externalArtifacts: ["novel_seed"],
    steps: [{...directorProductionPlan.steps.find(step => step.id === "chapter_batch")!, requires: ["novel_seed"], overwrites: [], gateable: false}]};
  return {formatError: formatModelError, prepareGate: prepareEditedChapterGate, plan: directorProductionPlan, additionalPlans: [manualPlan, outlineOpeningPlan], stepRegistry, readEditedArtifact,
    resumeBusiness: async (contract, tx, chapterBudget, resolveUnknownClaims) => {
      const ref = contract.launchInput?.outlineBinding;
      if (ref) {
        await tx.novel.update({where: {id: contract.novelId}, data: {directorEpoch: {increment: 0}}});
        await assertOutlineReference(tx, contract.novelId, ref);
      }
      return resumeBusiness(contract, tx, chapterBudget, resolveUnknownClaims);
    }, cancelBusiness,
    executionBoundary: {
      assertWritable: (novelId, tx) => assertNoCharacterRename(tx, novelId),
      beforeOpen: async (novelId, tx, contract) => {
        const nextChapterLength = typeof contract.launchInput?.defaultChapterLength === "number"
          ? contract.launchInput.defaultChapterLength
          : undefined;
        const novel = await tx.novel.update({where: {id: novelId}, data: {
            directorEpoch: {increment: 0},
            ...(nextChapterLength !== undefined ? {defaultChapterLength: nextChapterLength} : {}),
          },
          select: {creativeCarryoverContractJson: true}});
        const carryoverHash = contract.launchInput?.openingCarryoverContractHash;
        if (carryoverHash !== undefined && carryoverHash !== contentHash(novel.creativeCarryoverContractJson)) {
          throw new AppError("开书承接方案已更新，请重试开书。", 409, {
            uiMessage: {key: "directorNext:bookOpeningCarryoverChanged"},
          });
        }
        const ref = contract.launchInput?.outlineBinding;
        if (ref) await assertOutlineReference(tx, novelId, ref);
        return (await assertNovelDirectorVersion(novelId, "v2", undefined, tx)).epoch;
      },
      assertRun: assertV2RunExecution,
      beforeRetry: async (contract, tx) => {
        const epoch = readRunExecutionEpoch(JSON.stringify(contract));
        const locked = await tx.novel.updateMany({where: {id: contract.novelId, directorEpoch: epoch}, data: {directorEpoch: {increment: 0}}});
        if (!locked.count) throw new AppError("本书创作归属已变化，请重新打开导演台。", 409, { uiMessage: { key: "serviceErrors:theDirectorAssignedToThisBookChangedReopenTheDirector" } });
        const ref = contract.launchInput?.outlineBinding;
        if (ref) await assertOutlineReference(tx, contract.novelId, ref);
        await assertNovelDirectorVersion(contract.novelId, "v2", epoch, tx);
      },
      canRun: async runId => {
        try {await assertV2RunExecution(runId); return true;} catch (error) {
          if (error instanceof AppError && error.statusCode === 409) return false;
          throw error;
        }
      },
    },
    sourceRoute: novelId => `/lab/director/${encodeURIComponent(novelId)}`,
    onStepBoundary: async novelId => {
      await drainQueuedBookEdits(novelId, { allowActiveRunStepBoundary: true });
    },
    artifactTypes: directorArtifactTypes, resolveArtifactTypes: resolveConfirmationArtifactTypes, readProductionProjection, contractFactory: input => {
    const launch = input.launchInput;
    if (!launch) throw new Error("启动创作需要故事、模型与范围快照。");
    if (!launch.targetVolumeId && launch.targetMode !== "opening") throw new Error("启动创作需要明确选择开篇或目标卷。");
    const mode = launch.issuePolicyMode ?? "completion_first";
    const preset = DIRECTOR_ISSUE_POLICY_PRESETS.find(item => item.id === (mode === "quality_first" ? "quality_first" : "finish_full_book"));
    if (!preset) throw new Error("缺少质量策略预设。");
    const requestedSteps = input.stepIdsInScope ?? (launch.executionRange ? null : directorProductionPlan.steps.filter(step => !["chapter_detail_bundle", "execution_contract_sync", "chapter_batch"].includes(step.id)).map(step => step.id));
    if (requestedSteps?.some(id => !directorProductionPlan.steps.some(step => step.id === id))) throw new Error("创作步骤范围无效。");
    if (!launch.executionRange && requestedSteps?.some(id => ["chapter_detail_bundle", "execution_contract_sync", "chapter_batch"].includes(id))) throw new Error("正文准备与生成需要明确授权范围。");
    const manual = (launch as ManualChapterLaunchInput).manualChapter;
    const scope = manual ? `manual:chapter:${manual.chapterId}:${manual.operation}:${input.runId}` : launch.executionRange ? `chapters:${launch.executionRange.from}-${launch.executionRange.to}${launch.targetVolumeId ? `:volume:${launch.targetVolumeId}` : ""}` : launch.targetVolumeId ? `volume:${launch.targetVolumeId}` : "book";
    const contract = {runId: input.runId, novelId: input.novelId, driver: input.driver, planVersion: manual ? MANUAL_CHAPTER_PLAN_VERSION : directorProductionPlan.version, scope,
      stepIdsInScope: requestedSteps, chapterRange: launch.executionRange ?? null,
      issuePolicy: launch.openingIssuePolicy ? snapshotOpeningPolicy(launch.openingIssuePolicy) : {mode, version: "director-next-policy-v1", pipelinePolicy: {...preset.policy, issueActions: {...preset.policy.issueActions}}},
      modelConfig: {route: launch.provider ?? "default", model: launch.model ?? "default", version: "director-next-model-v1"},
      launchInput: launch, tokenBudget: null, rejectionBudget: 3};
    requireLaunch(contract);readManualChapterRequest(contract);return contract;
  }, prepareOpen: async (contract, previousRun) => {
    await prepareOutlineHandoff(contract);
    const identity = await assertNovelDirectorVersion(contract.novelId, "v2");
    contract.executionEpoch = identity.epoch;
    const manual = readManualChapterRequest(contract);
    if (manual) await assertKernelStartReadiness(prisma, contract);
    else await assertKernelOpenReadiness(prisma, contract);
    const launch = requireLaunch(contract);
    if (launch.chapterTokenLimit == null) {
      const budget = await resolveDirectorChapterBudget();
      launch.chapterTokenLimit = budget.tokenLimit;
      if (budget.automatic) launch.chapterBudgetAutomatic = true;
    }
    if (!launch.openingIssuePolicy) {
      const {effectivePolicy} = await directorIssuePolicyService.getNovelPolicy(contract.novelId);
      if (!launch.issuePolicyMode) {
        contract.issuePolicy = snapshotOpeningPolicy(effectivePolicy);
      } else if (effectivePolicy.chapterReviewRetryPolicy && contract.issuePolicy.pipelinePolicy) {
        contract.issuePolicy.pipelinePolicy.chapterReviewRetryPolicy = {...effectivePolicy.chapterReviewRetryPolicy};
      }
    }
    const novel = await prisma.novel.findUniqueOrThrow({where: {id: contract.novelId}, select: {id: true, title: true, description: true, writingLanguage: true}});
    launch.writingLanguage = normalizeWritingLanguage(previousRun ? previousRun.launchInput?.writingLanguage : novel.writingLanguage);
    return [{type: "novel_seed", scope: contract.scope, status: "confirmed", protectedUserContent: true, contentRef: `novel:${novel.id}`, contentHash: contentHash({novel: {...novel, writingLanguage: launch.writingLanguage}, launchInput: contract.launchInput})},
      ...(manual ? [] : await inferExistingAssets(contract, {read: readExistingAssets, contentHash}))];
  }};
}
