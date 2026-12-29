import type { PrismaClient } from "@prisma/client";
import { directorIssuePolicySchema } from "@ai-novel/shared/types/directorIssue";
import type { StepContext } from "../../../../modules/director";
import { createLongChapterProfile, hashProductionContent, PrismaUnitProgressStore, ProductionChapterLifecycleService,
  type PostGenerationStyleReviewPort, type UnitRun, type PreparedChapter, type UnitPorts, type ProductionProfile } from "../../../../modules/production";
import { canonicalProductionJson, ProductionVersionConflictError } from "../../../../modules/production/common";
import { MANUAL_CHAPTER_SYNC_TYPE } from "../../../../services/novel/chapterEditor/synchronization/ManualChapterSyncStore";
import { isProtectedHumanChapter } from "../../../../services/novel/chapterEditor/domain/chapterProvenance";
import type { KernelBatchRuntime } from "../batch/step";
import { createKernelOwnership, productionBatchOwnerKey } from "../execution/ownership";
import { createKernelChapterBudget } from "../execution/chapterBudget";
import { runKernelRequestScope } from "../execution/requestScope";
import { bindKernelModelPolicy } from "../modelPolicy/binding";
import { captureKernelModelPolicy, createKernelFrozenModelPolicy, type KernelModelPolicySources } from "../modelPolicy/source";
import { createKernelPromptPreparer } from "../prompts/preflight";
import { createNativeKernelStages } from "./stages";
import {resolveLLMClientOptions} from "../../../../llm/factory";
import {withoutLlmTaskOutputBudgets, withLlmExecutionPolicy, resolveScopedTaskOutputTokens} from "../../../../platform/llm/execution";
import {captureKernelTaskOutputBudgets, createConfiguredKernelProfile, withKernelTaskOutputStages} from "../modelPolicy/outputBudgets";
import type {KernelModelPolicy} from "../modelPolicy/types";
import {configureManualChapterProfile, readManualChapterRequest} from "../manual/contract";
import {
  applyAdaptiveDecisionToProfile,
  buildAdaptiveDistantProseQueriesMap,
  buildAdaptiveModelCallCapMap,
  resolveAdaptiveWindowForBatch,
  resolveCharacterAgencyTriggerPoint,
  runCharacterAgencyDraftForBatch,
} from "../experimental";

export interface NativeKernelRuntimeOptions {
  modelSources?: KernelModelPolicySources;
  /** Optional post-generation style review port. Default off: runtime composition installs
   *  none, so the book switch alone never triggers a review until a real adapter exists. */
  postGenerationStyleReview?: PostGenerationStyleReviewPort;
  /** Optional per-chapter distant prose lookup queries (used by isolated prose-first evaluation). */
  extraDistantProseQueriesByOrder?: ReadonlyMap<number, string[]>;
}

const CORE_MODEL_CALL_STAGES = new Set(["draft", "accept", "repair", "verify"]);

/** Captures one batch contract and worker lease. Construction performs no model request. */
export async function createNativeKernelRuntime(db: PrismaClient, context: StepContext,
  options: NativeKernelRuntimeOptions = {}): Promise<KernelBatchRuntime> {
  context = { ...context, contract: structuredClone(context.contract), control: structuredClone(context.control),
    execution: context.execution ? { ...context.execution } : undefined, step: { ...context.step } };
  const contract = context.contract, ownership = createKernelOwnership(context), manual = readManualChapterRequest(contract);
  const policySource = directorIssuePolicySchema.parse(contract.issuePolicy.pipelinePolicy);
  const capture = (saved?: KernelModelPolicy) => withoutLlmTaskOutputBudgets(() => captureKernelModelPolicy(contract, options.modelSources, saved));
  const modelPolicy = await bindKernelModelPolicy(db, context, () => capture());
  const frozen = createKernelFrozenModelPolicy(modelPolicy, () => capture(modelPolicy));
  const outputBudgets = await captureKernelTaskOutputBudgets(modelPolicy, options.modelSources);
  const profile = configureManualChapterProfile(createConfiguredKernelProfile(outputBudgets), manual?.operation);
  if (manual?.options.artifactSyncMode) profile.reconcile = manual.options.artifactSyncMode;
  const experimental = !manual ? contract.launchInput?.experimental : undefined;
  const existingProfiles = new Map((await db.productionUnitRun.findMany({where: {ownerKey: productionBatchOwnerKey(contract.runId), novelId: contract.novelId},
    select: {chapterId: true, profileSnapshotJson: true}})).map(row => [row.chapterId, JSON.parse(row.profileSnapshotJson) as ProductionProfile]));
  const preflight = createKernelPromptPreparer({ ...frozen, resolveModel: async (...args) => {
    const current = await (options.modelSources?.resolveModel ?? resolveLLMClientOptions)(...args);
    return {...current, maxTokens: resolveScopedTaskOutputTokens(current.provider, current.model, current.modelRoute ?? current.taskType, current.maxTokens)};
  } });
  const budget = createKernelChapterBudget(db, context), lifecycle = new ProductionChapterLifecycleService();
  let adaptiveResolution: Awaited<ReturnType<typeof resolveAdaptiveWindowForBatch>> = null;
  let adaptiveResolved = false;
  let extraDistantProseQueriesByOrder: Map<number, string[]> | undefined = options.extraDistantProseQueriesByOrder
    ? new Map(options.extraDistantProseQueriesByOrder)
    : undefined;
  let maxModelCallsByOrder: ReturnType<typeof buildAdaptiveModelCallCapMap>;
  let agencyTrigger = experimental?.characterAgencyDraft && contract.chapterRange
    ? resolveCharacterAgencyTriggerPoint({
      from: contract.chapterRange.from,
      to: contract.chapterRange.to,
      adaptiveSnapshot: null,
    })
    : null;
  const experimentalReserveTokens = (fallbackTokens: number) =>
    Math.max(1, Math.min(fallbackTokens, Math.floor(contract.launchInput?.chapterTokenLimit ?? fallbackTokens)));
  const store = new PrismaUnitProgressStore(db, { assertOwnership: ownership,
    writeChapter: lifecycle.commit.bind(lifecycle), finalizeChapter: lifecycle.finalizeSelected.bind(lifecycle) });
  const modelIdentity = hashProductionContent(canonicalProductionJson(modelPolicy));
  async function fence(run: UnitRun) {
    await db.$transaction(async tx => {
      await ownership(tx, { ...run.progress, ownerKey: run.ownerKey });
      const claim = await tx.productionUnitRun.findUnique({ where: { id: run.id },
        select: { ownerKey: true, novelId: true, chapterId: true, version: true, activeStage: true, activeRequestKey: true } });
      if (!claim || claim.ownerKey !== run.ownerKey || claim.novelId !== run.progress.unit.novelId
        || claim.chapterId !== run.progress.unit.chapterId || claim.version !== run.version
        || claim.activeStage !== run.activeStage || claim.activeRequestKey !== run.activeRequestKey) throw new ProductionVersionConflictError();
      const chapter = await tx.chapter.findFirst({ where: { id: run.progress.unit.chapterId,
        novelId: contract.novelId, order: run.progress.unit.order }, select: { content: true, updatedAt: true } });
      if (!chapter) throw new ProductionVersionConflictError();
      if (run.progress.committedContentHash) {
        if (hashProductionContent(chapter.content ?? "") !== run.progress.committedContentHash) throw new ProductionVersionConflictError();
      } else {
        const prepared = run.artifacts.prepared as unknown as PreparedChapter | undefined;
        const preparing = run.artifacts.activeDescriptor?.input as { baseline?: PreparedChapter["baseline"] } | undefined;
        const baseline = prepared?.baseline ?? preparing?.baseline;
        if (baseline && (chapter.content !== baseline.content || (prepared && chapter.updatedAt.toISOString() !== baseline.updatedAt))) {
          throw new ProductionVersionConflictError();
        }
      }
    });
    await frozen.assertCurrent();
  }
  const readBaseline: Parameters<typeof createNativeKernelStages>[0]["readBaseline"] = async unit => {
    if (manual && unit.chapterId !== manual.chapterId) throw new ProductionVersionConflictError();
    await db.$transaction(tx => ownership(tx, { unit }));
    const chapter = await db.chapter.findFirstOrThrow({ where: { id: unit.chapterId, novelId: unit.novelId, order: unit.order },
      select: { content: true, updatedAt: true, authorProvenance: true, humanEditedAt: true, artifactSyncCheckpoints: { where: { artifactType: MANUAL_CHAPTER_SYNC_TYPE },
        select: { artifactType: true, contentHash: true } } } });
    if (manual && chapter.content !== manual.baseline.content) throw new ProductionVersionConflictError();
    return { content: chapter.content, updatedAt: chapter.updatedAt.toISOString(),
      protectedUserContent: isProtectedHumanChapter(chapter) };
  };
  const hasExperimentalHooks = Boolean(experimental?.adaptiveWindowStrategy || experimental?.characterAgencyDraft);
  const frozenFallbackPolicy = {
    fallback: {
      enabled: false,
      provider: modelPolicy.provider,
      model: modelPolicy.model,
      temperature: 0.3,
      retryCount: 0,
      maxTokens: null,
      requestProtocol: "auto" as const,
      structuredResponseFormat: "auto" as const,
      reasoningEffort: null,
    },
    assertConfiguration: (configuration: { provider: string; model: string }) => {
      if (configuration.provider !== modelPolicy.provider || configuration.model !== modelPolicy.model) {
        throw new ProductionVersionConflictError();
      }
    },
    assertRequest: () => {},
  };
  return {
    ...(hasExperimentalHooks ? {
      beforeUnit: async (unit) => {
        if (experimental?.adaptiveWindowStrategy && !adaptiveResolved) {
          adaptiveResolved = true;
          adaptiveResolution = await resolveAdaptiveWindowForBatch({
            db,
            context,
            modelPolicy,
            chapterId: unit.chapterId,
            runModelCall: (fn) => runKernelRequestScope({
              unit,
              requestKey: `experimental:d4:${contract.runId}:${contract.chapterRange?.from ?? unit.order}-${contract.chapterRange?.to ?? unit.order}`,
              maxRequests: 1,
              countsTowardModelCallLimit: false,
              reserveTokens: experimentalReserveTokens(4_096),
              budget,
              fence: async () => {
                await db.$transaction((tx) => ownership(tx, { unit }));
                await frozen.assertCurrent();
              },
            }, () => withLlmExecutionPolicy(frozenFallbackPolicy, fn)),
          });
          const adaptiveQueries = buildAdaptiveDistantProseQueriesMap(adaptiveResolution);
          if (adaptiveQueries && extraDistantProseQueriesByOrder) {
            const merged = new Map<number, string[]>(extraDistantProseQueriesByOrder);
            for (const [order, queries] of adaptiveQueries.entries()) {
              merged.set(order, Array.from(new Set([...(merged.get(order) ?? []), ...queries])));
            }
            extraDistantProseQueriesByOrder = merged;
          } else if (adaptiveQueries) {
            extraDistantProseQueriesByOrder = adaptiveQueries;
          }
          maxModelCallsByOrder = buildAdaptiveModelCallCapMap(adaptiveResolution);
          if (experimental.characterAgencyDraft && contract.chapterRange) {
            agencyTrigger = resolveCharacterAgencyTriggerPoint({
              from: contract.chapterRange.from,
              to: contract.chapterRange.to,
              adaptiveSnapshot: adaptiveResolution?.snapshot ?? null,
            });
          }
        }
        if (agencyTrigger && unit.order === agencyTrigger.atChapterOrder) {
          await runCharacterAgencyDraftForBatch({
            db,
            context,
            modelPolicy,
            adaptiveSnapshot: adaptiveResolution?.snapshot ?? null,
            chapterId: unit.chapterId,
            runModelCall: (meta, fn) => runKernelRequestScope({
              unit,
              requestKey: `experimental:d8:${contract.runId}:${unit.order}:r${meta.round}:c${meta.callIndex}:${meta.characterId}`,
              maxRequests: 1,
              countsTowardModelCallLimit: false,
              reserveTokens: experimentalReserveTokens(2_048),
              budget,
              fence: async () => {
                await db.$transaction((tx) => ownership(tx, { unit }));
                await frozen.assertCurrent();
              },
            }, () => withLlmExecutionPolicy(frozenFallbackPolicy, fn)),
          });
        }
      },
    } : {}),
    request: unit => ({ ownerKey: productionBatchOwnerKey(contract.runId), unit: { ...unit }, profile: structuredClone(
      existingProfiles.get(unit.chapterId)
        ?? (adaptiveResolution
          ? applyAdaptiveDecisionToProfile(profile, adaptiveResolution.decisionByOrder.get(unit.order))
          : profile),
    ),
      policy: { blockingAction: contract.issuePolicy.mode === "quality_first" ? "pause_for_manual" : "continue_with_warning" },
      policySource: JSON.parse(JSON.stringify(policySource)), model: { provider: modelPolicy.provider, model: modelPolicy.model,
        promptVersion: "native-kernel@1", configVersion: modelIdentity, inputFingerprint: hashProductionContent(canonicalProductionJson(contract)) } }),
    ports(unit): UnitPorts {
      unit = { ...unit };
      return { store, fence, budget: { reserve: async input => ({ reservationKey: input.requestKey,
        accepted: await budget.preflight(unit, input.requestKey, input.outputTokens, {
          countsTowardModelCallLimit: CORE_MODEL_CALL_STAGES.has(input.stage),
        }) }) },
        stages: withKernelTaskOutputStages(createNativeKernelStages({ db, context, ownership, preflight, budget, fence, readBaseline, unit,
          ...(options.postGenerationStyleReview ? { postGenerationStyleReview: options.postGenerationStyleReview } : {}),
          ...(extraDistantProseQueriesByOrder ? { extraDistantProseQueriesByOrder } : {}),
          ...(maxModelCallsByOrder ? { maxModelCallsByOrder } : {}) }),
          outputBudgets, modelPolicy.structuredThinking !== "default_off") };
    },
  };
}
