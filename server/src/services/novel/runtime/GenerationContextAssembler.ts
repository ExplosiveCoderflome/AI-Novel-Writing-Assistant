import { characterAliases } from "@ai-novel/shared/characters";
import { normalizePromptConstraintMode } from "@ai-novel/shared/types/novel";
import type { GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import {
  formatCreativeCarryoverForChapterWriting,
  getCarryoverSourceProperNouns,
  parseAdoptedAdaptationCarryoverContract,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import { buildDirectorCompletionProfile } from "@ai-novel/shared/types/directorCompletion";
import { buildCompressionLog } from "../../../prompting/core/contextBudget";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { ragServices } from "../../rag";
import { plannerService } from "../../planner/PlannerService";
import { buildChapterRagQuery } from "../NovelReferenceService";
import { NovelContinuationService } from "../NovelContinuationService";
import { referenceStyleBindingService } from "../director/reference";
import { parseJsonStringArray } from "../novelP0Utils";
import { StyleBindingService } from "../../styleEngine/StyleBindingService";
import { WorldContextGateway } from "../worldContext/WorldContextGateway";
import { characterDynamicsQueryService } from "../dynamics/CharacterDynamicsQueryService";
import { characterResourceLedgerService } from "../characterResource/CharacterResourceLedgerService";
import { payoffLedgerSyncService } from "../../payoff/PayoffLedgerSyncService";
import { buildSyntheticPayoffIssues } from "../../payoff/payoffLedgerShared";
import {
  buildRuntimeLedgerFromCanonical,
  buildRuntimeOpenConflictsFromCanonical,
  buildRuntimeStateSnapshotFromCanonical,
} from "../state/CanonicalStateService";
import { contextAssemblyService } from "../production/ContextAssemblyService";
import type { ChapterRuntimeRequestInput } from "./chapterRuntimeSchema";
import {
  buildPreviousChaptersSummary,
} from "./runtimeContextBlocks";
import { buildStoryModePromptBlock, normalizeStoryModeOutput } from "../../storyMode/storyModeProfile";
import { filterFreshChapterSummaries } from "./artifactSync/chapterSummaryFreshness";
import { findRecentNonEmptyChapters } from "./nonEmptyChapterQuery";
import {
  extractAttributedVoiceQuotesFromEvidence,
  filterVerifiedMindEvidence,
} from "../characterDialogue/voiceContext";
import { mapRowToPlan } from "../storyMacro/storyMacroPlanPersistence";
import {
  buildBookContractContext,
  buildNarrativeProgressHint,
  buildChapterRepairContextFromPackage,
  buildChapterReviewContext,
  buildChapterWriteContext,
  buildMacroConstraintContext,
  buildVolumeWindowContext,
  getAllContextBlocks,
  getRuntimePromptBudgetProfiles,
} from "../../../prompting/prompts/novel/chapterLayeredContext";
import { novelFactService } from "../fact/NovelFactService";
import { batchContextCache } from "./BatchContextCache";
import {
  buildRuntimeCharacterHardFactsList,
  parseCharacterProhibitionsJson,
} from "../characters/characterHardFacts";
import {
  buildBlockingPendingReviewProposalWhere,
  loadPendingCharacterHardFactReviews,
} from "./context/pendingReviewContext";
import { buildSyntheticCharacterResourceIssues } from "./context/syntheticCharacterResourceIssues";
import {
  buildRuntimeVolumeWindowSeed,
  resolveActiveMilestonePayoffs,
} from "./context/bookAndVolumeRewardContext";
import {
  extractChapterOpening,
  extractChapterTail,
  runtimeChapterSelect,
} from "./context/chapterSourceText";
import { buildRollingExpressionEchoHint } from "./context/rollingExpressionEchoes";
import { resolveChapterResourceCharacterIds } from "./context/chapterParticipantSelection";
import { NOVEL_PROMPT_BUDGETS } from "../../../prompting/prompts/novel/promptBudgetProfiles";
import { evaluateChapterContextProviderContracts, type RagRetrievalContextDiagnostic } from "./context/chapterContextProviderContracts";
import { characterLocationService } from "../characters/locations";
import { readActiveManuscriptChapters } from "../../../modules/novel/manuscript/application/ManuscriptIsolation";
import { readConfirmedPageChapter, assertPageContractSynchronized } from "../volume/pageContract";
import { mapRuntimePlan as mapPlan } from "./chapterContract";
import {
  AUTHOR_PREFERENCE_DECISION_CATEGORY,
  deriveChapterSceneTags,
  formatResolvedAuthorPreferencesForPrompt,
  resolveEffectiveAuthorPreferences,
} from "../personalization";
import {
  resolveCharacterEpistemicBoundariesForWriter,
  resolveDistantProseEvidenceForWriter,
} from "./context/chapterV1ContextEnrichment";

export { buildBlockingPendingReviewProposalWhere } from "./context/pendingReviewContext";
export { resolveChapterResourceCharacterIds } from "./context/chapterParticipantSelection";

const OPENING_COMPARE_LIMIT = 3;
const OPENING_SLICE_LENGTH = 220;

export class GenerationContextAssembler {
  private readonly continuationService = new NovelContinuationService();
  private readonly worldContextGateway = new WorldContextGateway();
  private readonly styleBindingService = new StyleBindingService();

  async assemble(
    novelId: string,
    chapterId: string,
    request: ChapterRuntimeRequestInput,
    options: { reviewSavedProse?: boolean; extraDistantSceneQueries?: ReadonlyArray<string> } = {},
  ): Promise<{
    novel: { id: string; title: string };
    chapter: {
      id: string;
      title: string;
      order: number;
      content: string | null;
      expectation: string | null;
      targetWordCount: number | null;
      conflictLevel: number | null;
      revealLevel: number | null;
      mustAvoid: string | null;
      taskSheet: string | null;
      sceneCards: string | null;
      hook: string | null;
    };
    contextPackage: GenerationContextPackage;
  }> {
    // Phase 2：novel 稳定层从缓存获取，避免每章重复全量查询
    const [novel, chapter] = await Promise.all([
      batchContextCache.getNovelRow(novelId),
      prisma.chapter.findFirst({
        where: { id: chapterId, novelId },
        select: runtimeChapterSelect,
      }),
    ]);

    if (!novel || !chapter) {
      throw new Error("Novel or chapter not found.");
    }
    const activeManuscriptChapters = await readActiveManuscriptChapters(prisma as never, novelId);
    const manuscriptChapter = activeManuscriptChapters?.find(item => item.id === chapterId);
    if (activeManuscriptChapters && !manuscriptChapter) throw new AppError("本章已停用，请从原稿修订工作区恢复后再操作。", 409, { uiMessage: { key: "serviceErrors:restoreThisDisabledChapterInTheManuscriptRevisionWorkspaceFirst" } });
    const effectiveOrder = manuscriptChapter?.order ?? chapter.order;
    const confirmedChapterContract = await readConfirmedPageChapter(prisma, novelId, chapterId);
    // A changed outline can guide review of saved prose while the original execution receipt still protects its task and scenes.
    const executionPlan = options.reviewSavedProse && chapter.content?.trim() ? undefined : confirmedChapterContract;
    await assertPageContractSynchronized(prisma, novelId, chapterId, executionPlan, chapter);

    // Context assembly is a read boundary. Planning and contract writes must
    // finish in ChapterExecutionPreparationService before this method runs.
    const ensuredPlan = await plannerService.getChapterPlan(novelId, chapterId);
    const resourceCharacterIds = resolveChapterResourceCharacterIds({
      plan: ensuredPlan,
      characters: novel.characters,
    });
    const pendingReviewProposalCountPromise = prisma.stateChangeProposal.count({
      where: buildBlockingPendingReviewProposalWhere(novelId, chapterId),
    });
    const pendingCharacterHardFactReviewsPromise = loadPendingCharacterHardFactReviews(novelId, chapterId);
    const referenceStyleReady = novel.writingMode !== "continuation" && novel.referenceBookAnalysisId
      ? referenceStyleBindingService.tryBindExistingReadyProfile(novelId)
      : Promise.resolve();
    const [
      worldContextBlock,
      pendingReviewProposalCount,
      pendingCharacterHardFactReviews,
      openAuditIssues,
      summaries,
      recentChapters,
      decisions,
      epistemicInformationRows,
      epistemicCharacterStateRows,
      epistemicMindRows,
      characterForwardAdjustments,
      resolvedAuthorPreferences,
      characterDynamics,
      characterMindRows,
      characterDialogueRows,
      continuationPack,
      styleContext,
      payoffLedger,
      characterResourceContext,
    ] = await Promise.all([
      this.worldContextGateway.getWorldContextBlock(novelId, { purpose: "chapter" }),
      pendingReviewProposalCountPromise,
      pendingCharacterHardFactReviewsPromise,
      prisma.auditIssue.findMany({
        where: {
          status: "open",
          report: {
            is: {
              novelId,
              chapterId,
            },
          },
        },
        orderBy: [{ createdAt: "desc" }],
      }),
      activeManuscriptChapters
        ? Promise.resolve([])
        : prisma.chapterSummary.findMany({
          where: {
            novelId,
            chapter: { order: { lt: chapter.order } },
          },
          include: { chapter: true },
          orderBy: { chapter: { order: "desc" } },
          take: 6,
        }),
      findRecentNonEmptyChapters({
        novelId,
        limit: 1,
        beforeOrder: effectiveOrder,
        activeManuscriptChapters,
      }),
      prisma.creativeDecision.findMany({
        where: {
          novelId,
          category: {
            notIn: [
              AUTHOR_PREFERENCE_DECISION_CATEGORY,
            ],
          },
          OR: [{ expiresAt: null }, { expiresAt: { gte: chapter.order } }],
        },
        orderBy: [{ importance: "asc" }, { createdAt: "desc" }],
        take: 12,
      }),
      chapter.order > 1
        ? (typeof prisma.informationState?.findMany === "function"
          ? prisma.informationState.findMany({
            where: {
              snapshot: {
                novelId,
                sourceChapter: { is: { order: { lt: chapter.order } } },
              },
            },
            select: {
              holderType: true,
              holderRefId: true,
              fact: true,
              status: true,
              summary: true,
              snapshot: { select: { sourceChapter: { select: { order: true } } } },
            },
            orderBy: [
              { snapshot: { sourceChapter: { order: "desc" } } },
              { createdAt: "desc" },
            ],
            take: 120,
          }).catch((error: unknown) => {
            console.warn("[chapter-runtime] informationState enrichment degraded", { novelId, chapterId, error });
            return [];
          })
          : Promise.resolve([]))
        : Promise.resolve([]),
      chapter.order > 1
        ? (typeof prisma.characterState?.findMany === "function"
          ? prisma.characterState.findMany({
            where: {
              snapshot: {
                novelId,
                sourceChapter: { is: { order: { lt: chapter.order } } },
              },
              OR: [
                { AND: [{ knownFactsJson: { not: null } }, { knownFactsJson: { not: "" } }, { knownFactsJson: { not: "[]" } }] },
                { AND: [{ misbeliefsJson: { not: null } }, { misbeliefsJson: { not: "" } }, { misbeliefsJson: { not: "[]" } }] },
              ],
            },
            select: {
              characterId: true,
              knownFactsJson: true,
              misbeliefsJson: true,
              snapshot: { select: { sourceChapter: { select: { order: true } } } },
            },
            orderBy: [
              { snapshot: { sourceChapter: { order: "desc" } } },
              { createdAt: "desc" },
            ],
            take: 60,
          }).catch((error: unknown) => {
            console.warn("[chapter-runtime] characterState enrichment degraded", { novelId, chapterId, error });
            return [];
          })
          : Promise.resolve([]))
        : Promise.resolve([]),
      chapter.order > 1
        ? (typeof prisma.characterMindSnapshot?.findMany === "function"
          ? prisma.characterMindSnapshot.findMany({
            where: {
              novelId,
              sourceChapter: { is: { order: { lt: chapter.order } } },
            },
            select: {
              characterId: true,
              privateIntent: true,
              beliefsJson: true,
              misbeliefsJson: true,
              updatedAt: true,
              sourceChapter: { select: { order: true } },
            },
            orderBy: [{ updatedAt: "desc" }],
            take: 60,
          }).catch((error: unknown) => {
            console.warn("[chapter-runtime] characterMindSnapshot enrichment degraded", { novelId, chapterId, error });
            return [];
          })
          : Promise.resolve([]))
        : Promise.resolve([]),
      typeof prisma.characterForwardAdjustment?.findMany === "function"
        ? prisma.characterForwardAdjustment.findMany({
          where: { novelId },
          select: {
            characterId: true,
            revision: true,
            effectiveFromChapterOrder: true,
            beforeJson: true,
            afterJson: true,
          },
          orderBy: [{ effectiveFromChapterOrder: "asc" }, { revision: "asc" }],
        }).catch((error: unknown) => {
          console.warn("[chapter-runtime] characterForwardAdjustment enrichment degraded", { novelId, chapterId, error });
          return [];
        })
        : Promise.resolve([]),
      resolveEffectiveAuthorPreferences({
        novelId,
        chapterOrder: chapter.order,
        characterIds: resourceCharacterIds,
        sceneTags: deriveChapterSceneTags(chapter.sceneCards, chapter.targetWordCount),
        novelGenreName: novel.genre?.name ?? null,
      }),
      characterDynamicsQueryService.getOverview(novelId, {
        chapterOrder: chapter.order,
      }).catch((error: unknown) => {
        console.warn("[chapter-runtime] characterDynamics overview degraded", { novelId, chapterId, error });
        return null;
      }),
      prisma.characterMindSnapshot.findMany({
        where: { novelId, isCurrent: true },
        select: {
          characterId: true, currentInterpretation: true, privateIntent: true, activePlan: true,
          emotionalStance: true, actionTendency: true, decisionTrigger: true, beliefsJson: true,
          misbeliefsJson: true, evidenceJson: true, confidence: true, sourceChapterId: true, updatedAt: true,
          sourceChapter: { select: { order: true, content: true, humanEditedAt: true } },
        },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.characterDialogueInfluence.findMany({
        where: {
          novelId,
          // 对话影响只为章节计划中真实参与的角色装配；缺少参与者时宁可不注入。
          characterId: { in: resourceCharacterIds },
          status: "active",
          targetStartChapterOrder: { lte: chapter.order },
          targetEndChapterOrder: { gte: chapter.order },
        },
        select: {
          id: true,
          characterId: true,
          summary: true,
          behaviorGuidance: true,
          emotionalGuidance: true,
          relationTension: true,
          targetStartChapterOrder: true,
          targetEndChapterOrder: true,
        },
        orderBy: [{ activatedAt: "desc" }, { updatedAt: "desc" }],
        take: 12,
      }).catch(() => []),
      this.continuationService.buildChapterContextPack(novelId),
      referenceStyleReady.then(() => this.styleBindingService.resolveForGeneration({
        novelId,
        chapterId,
        taskStyleProfileId: request.taskStyleProfileId,
      })),
      payoffLedgerSyncService.getPayoffLedger(novelId, {
        chapterOrder: chapter.order,
      }),
      characterResourceLedgerService.buildContext(novelId, {
        chapterId,
        chapterOrder: chapter.order,
        includePreviousPending: novel.directorVersion === "v2",
        ...(resourceCharacterIds.length > 0 ? { characterIds: resourceCharacterIds } : {}),
      }).catch((error) => {
        if (novel.directorVersion === "v2") throw error;
        return null;
      }),
    ]);

    const resolvedStateDrivenContext = await contextAssemblyService.build({
      novelId,
      chapterId,
      chapterOrder: chapter.order,
      includeCurrentChapterState: false,
      policy: request.controlPolicy,
      pendingReviewProposalCount,
      openAuditIssueCount: openAuditIssues.length,
      hasRepairableDraft: Boolean(chapter.content?.trim()),
    });
    // Phase 2 缺陷5：timelineContext 在写作路径已不消费（PR-B 已移除），
    // 停止每章构建，将 timelineContext 置 null。ChapterQualityGateService
    // 对 null 有防御处理（直接跳过 timeline 检查）。
    const canonicalState = resolvedStateDrivenContext.snapshot;

    const canonicalLedger = buildRuntimeLedgerFromCanonical(canonicalState);
    const freshSummaries = (await filterFreshChapterSummaries(novelId, summaries)).slice(0, 3);
    const previousChaptersSummary = buildPreviousChaptersSummary(request.previousChaptersSummary, freshSummaries);
    const mappedOpenConflicts = buildRuntimeOpenConflictsFromCanonical(canonicalState);
    const storyMacroPlan = novel.storyMacroPlan ? mapRowToPlan(novel.storyMacroPlan) : null;
    const volumeWindow = buildVolumeWindowContext(buildRuntimeVolumeWindowSeed(
      novel.volumePlans.map((volume) => ({
        id: volume.id,
        sortOrder: volume.sortOrder,
        title: volume.title,
        summary: volume.summary,
        mainPromise: volume.mainPromise,
        openPayoffsJson: volume.openPayoffsJson,
        sourceVersion: volume.sourceVersion,
        chapters: volume.chapters,
      })),
      chapter.order,
    ));
    const activeStyleProfileId = styleContext.matchedBindings[0]?.styleProfileId?.trim()
      || styleContext.matchedBindings[0]?.styleProfile?.id?.trim()
      || request.taskStyleProfileId?.trim()
      || "";
    const novelStyleTone = novel.styleTone?.trim() || "";
    const filteredToneGuardrails = canonicalState.bookContract.toneGuardrails.filter((item) => {
      const normalized = item.trim();
      if (!normalized) {
        return false;
      }
      if (!activeStyleProfileId) {
        return true;
      }
      return !novelStyleTone || normalized !== novelStyleTone;
    });
    const bookContract = buildBookContractContext({
      title: canonicalState.bookContract.title,
      genre: canonicalState.bookContract.genre ?? null,
      targetAudience: canonicalState.bookContract.targetAudience ?? novel.targetAudience,
      sellingPoint: canonicalState.bookContract.sellingPoint ?? novel.bookSellingPoint,
      first30ChapterPromise: canonicalState.bookContract.first30ChapterPromise ?? novel.first30ChapterPromise,
      narrativePov: novel.narrativePov,
      pacePreference: novel.pacePreference,
      emotionIntensity: novel.emotionIntensity,
      toneGuardrails: filteredToneGuardrails.length > 0
        ? filteredToneGuardrails
        : (!activeStyleProfileId && novelStyleTone ? [novelStyleTone] : []),
      hardConstraints: canonicalState.bookContract.hardConstraints.length > 0
        ? canonicalState.bookContract.hardConstraints
        : storyMacroPlan?.constraints ?? [],
      readingPromise: novel.bookContract?.readingPromise,
      protagonistFantasy: novel.bookContract?.protagonistFantasy,
      coreSellingPoint: novel.bookContract?.coreSellingPoint,
      chapter3Payoff: novel.bookContract?.chapter3Payoff,
      chapter10Payoff: novel.bookContract?.chapter10Payoff,
      chapter30Payoff: novel.bookContract?.chapter30Payoff,
      escalationLadder: novel.bookContract?.escalationLadder,
      relationshipMainline: novel.bookContract?.relationshipMainline,
      activeMilestonePayoffs: resolveActiveMilestonePayoffs({
        chapterOrder: chapter.order,
        chapter3Payoff: novel.bookContract?.chapter3Payoff,
        chapter10Payoff: novel.bookContract?.chapter10Payoff,
        chapter30Payoff: novel.bookContract?.chapter30Payoff,
      }),
      ...(() => {
        const completion = buildDirectorCompletionProfile(novel.estimatedChapterCount ?? 80);
        return {
          completionMode: completion.mode,
          promiseScope: completion.promiseScope,
          targetChapterCount: completion.targetChapterCount,
          endingRequiredBy: completion.endingRequiredBy,
        };
      })(),
    });
    const macroConstraints = buildMacroConstraintContext(storyMacroPlan);
    const productionFoundationPrompt = [
      novel.genre?.name ? `题材基底：${novel.genre.name}` : "",
      novel.genre?.description ? `题材定位：${novel.genre.description}` : "",
      novel.genre?.template ? `题材使用倾向：${novel.genre.template}` : "",
      buildStoryModePromptBlock({
        primary: novel.primaryStoryMode ? normalizeStoryModeOutput(novel.primaryStoryMode) : null,
        secondary: novel.secondaryStoryMode ? normalizeStoryModeOutput(novel.secondaryStoryMode) : null,
      }),
    ].filter(Boolean).join("\n\n");
    const mappedPlan = mapPlan(ensuredPlan);
    const mappedStateSnapshot = buildRuntimeStateSnapshotFromCanonical(canonicalState);
    const canonicalCharacterMap = new Map(
      canonicalState.characters.map((item) => [item.characterId, item]),
    );
    const characterLocations = novel.directorVersion === "v2"
      ? await characterLocationService.readBeforeChapter({novelId, chapterOrder: chapter.order, characters: novel.characters}) : null;
    const mappedCharacterRoster = novel.characters.map((item) => {
      const canonicalCharacter = canonicalCharacterMap.get(item.id);
      const adjustment = canonicalCharacter?.forwardAdjustment;
      return {
        id: item.id,
        name: canonicalCharacter?.name ?? item.name,
        aliases: [...new Set([item.name, ...characterAliases(item)])].filter(name => name !== (canonicalCharacter?.name ?? item.name)),
        role: item.role,
        personality: item.personality ?? null,
        background: item.background ?? null,
        development: adjustment?.development !== undefined ? adjustment.development : item.development ?? null,
        ...(adjustment?.development !== undefined ? { authorAdjustedDevelopment: adjustment.development } : {}),
        identityLabel: item.identityLabel ?? null,
        factionLabel: item.factionLabel ?? null,
        stanceLabel: item.stanceLabel ?? null,
        powerLevel: item.powerLevel ?? null,
        realm: item.realm ?? null,
        currentLocation: characterLocations?.get(item.id)?.currentLocation ?? item.currentLocation ?? null,
        ...(characterLocations?.has(item.id) ? {locationState: characterLocations.get(item.id)} : {}),
        availability: item.availability ?? null,
        prohibitions: parseCharacterProhibitionsJson(item.prohibitionsJson),
        currentState: adjustment?.currentState !== undefined ? adjustment.currentState : canonicalCharacter?.currentState ?? item.currentState ?? null,
        currentGoal: adjustment?.currentGoal !== undefined ? adjustment.currentGoal : canonicalCharacter?.currentGoal ?? item.currentGoal ?? null,
        appearance: item.appearance ?? null,
        physique: item.physique ?? null,
        attireStyle: item.attireStyle ?? null,
        signatureDetail: item.signatureDetail ?? null,
        voiceTexture: item.voiceTexture ?? null,
        presenceImpression: item.presenceImpression ?? null,
      };
    });
    const mappedCharacterHardFacts = buildRuntimeCharacterHardFactsList(
      mappedCharacterRoster,
      pendingCharacterHardFactReviews,
    );
    const parseMindItems = (raw: string) => {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.map((item) => String(item).trim()).filter(Boolean).slice(0, 4) : [];
      } catch {
        return [];
      }
    };
    const characterMindStates = characterMindRows.filter(item => (
      !canonicalCharacterMap.get(item.characterId)?.forwardAdjustment
      || (item.sourceChapter && item.sourceChapter.order < chapter.order)
    )).map((item) => ({
      characterId: item.characterId,
      currentInterpretation: item.currentInterpretation,
      privateIntent: item.privateIntent,
      activePlan: item.activePlan,
      emotionalStance: item.emotionalStance,
      actionTendency: item.actionTendency,
      decisionTrigger: item.decisionTrigger,
      beliefs: parseMindItems(item.beliefsJson),
      misbeliefs: parseMindItems(item.misbeliefsJson),
      evidence: filterVerifiedMindEvidence(
        parseMindItems(item.evidenceJson),
        {
          sourceChapterContent: item.sourceChapter?.content ?? null,
          sourceChapterHumanEditedAt: item.sourceChapter?.humanEditedAt ?? null,
          snapshotUpdatedAt: item.updatedAt,
        },
      ),
      verifiedVoiceQuotes: extractAttributedVoiceQuotesFromEvidence(
        parseMindItems(item.evidenceJson),
        item.sourceChapter?.content ?? null,
        {
          rejectUnversioned: Boolean(
            item.sourceChapter?.humanEditedAt
            && item.updatedAt
            && new Date(item.sourceChapter.humanEditedAt).getTime() > new Date(item.updatedAt).getTime(),
          ),
        },
      ).slice(0, 2),
      confidence: item.confidence,
      sourceChapterId: item.sourceChapterId,
    }));
    const characterDialogueGuidances = characterDialogueRows.map((item) => ({
      influenceId: item.id,
      characterId: item.characterId,
      summary: item.summary,
      behaviorGuidance: item.behaviorGuidance,
      emotionalGuidance: item.emotionalGuidance,
      relationTension: item.relationTension,
      targetStartChapterOrder: item.targetStartChapterOrder,
      targetEndChapterOrder: item.targetEndChapterOrder,
    }));
    const mappedCreativeDecisions = decisions.map((item) => ({
      id: item.id,
      chapterId: item.chapterId ?? null,
      category: item.category,
      content: item.content,
      importance: item.importance,
      expiresAt: item.expiresAt ?? null,
      sourceType: item.sourceType ?? null,
      sourceRefId: item.sourceRefId ?? null,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    }));
    const preferenceCharacterNames = new Map(novel.characters.map((item) => [item.id, item.name]));
    const formattedAuthorPreferences = formatResolvedAuthorPreferencesForPrompt(
      resolvedAuthorPreferences,
      { characterNames: preferenceCharacterNames },
    );
    const mappedOpenAuditIssues = openAuditIssues.map((item) => ({
      id: item.id,
      reportId: item.reportId,
      auditType: item.auditType as GenerationContextPackage["openAuditIssues"][number]["auditType"],
      severity: item.severity as GenerationContextPackage["openAuditIssues"][number]["severity"],
      code: item.code,
      description: item.description,
      evidence: item.evidence,
      fixSuggestion: item.fixSuggestion,
      status: item.status as GenerationContextPackage["openAuditIssues"][number]["status"],
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    })).concat(
      buildSyntheticPayoffIssues(payoffLedger.items, chapter.order).map((issue) => ({
        id: `payoff-ledger:${issue.ledgerKey}:${issue.code}`,
        reportId: `payoff-ledger:${novelId}:${chapterId}`,
        auditType: "plot" as const,
        severity: issue.severity,
        code: issue.code,
        description: issue.description,
        evidence: issue.evidence,
        fixSuggestion: issue.fixSuggestion,
        status: "open" as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })),
      buildSyntheticCharacterResourceIssues(characterResourceContext, { novelId, chapterId }),
    );
    const runtimeContinuation = {
      enabled: continuationPack.enabled,
      sourceType: continuationPack.sourceType,
      sourceId: continuationPack.sourceId,
      sourceTitle: continuationPack.sourceTitle,
      systemRule: continuationPack.systemRule,
      humanBlock: continuationPack.humanBlock,
      antiCopyCorpus: continuationPack.antiCopyCorpus,
    } satisfies GenerationContextPackage["continuation"];

    const previousChapterTail = extractChapterTail(recentChapters[0]?.content);

    const storyWorldSlice = worldContextBlock?.rawSlice ?? null;
    const openingHint = await this.buildOpeningConstraintHint(novelId, chapter.order);
    const adaptationCarryover = novel.writingMode === "continuation" ? null
      : parseAdoptedAdaptationCarryoverContract(novel.creativeCarryoverContractJson);
    const ownedNames = adaptationCarryover
      ? [novel.title, ...mappedCharacterRoster.flatMap(({ name, aliases }) => [name, ...aliases])]
      : [];
    const adaptationForbiddenSourceProperNouns = getCarryoverSourceProperNouns(
      adaptationCarryover?.adaptationFocus?.forbiddenSourceProperNouns, ownedNames,
    );

    // Phase 2 缺陷6：合并 baseContextPackage 与 contextPackage 为单一构建。
    // 先用占位值构建 chapterWriteContext，再后置填充派生字段，消除字段手抄两遍。
    const sharedFields = {
      confirmedChapterContract,
      chapter: {
        id: chapter.id,
        title: chapter.title,
        order: chapter.order,
        content: chapter.content ?? null,
        expectation: chapter.expectation ?? null,
        targetWordCount: chapter.targetWordCount ?? novel.defaultChapterLength ?? null,
        conflictLevel: chapter.conflictLevel ?? null,
        revealLevel: chapter.revealLevel ?? null,
        mustAvoid: chapter.mustAvoid ?? null,
        taskSheet: chapter.taskSheet ?? null,
        sceneCards: chapter.sceneCards ?? null,
        hook: chapter.hook ?? null,
        supportingContextText: "",
      },
      plan: mappedPlan,
      narrativeProgressHint: buildNarrativeProgressHint(
        chapter.order,
        novel.estimatedChapterCount,
      ),
      canonicalState,
      nextAction: resolvedStateDrivenContext.nextAction,
      chapterStateGoal: resolvedStateDrivenContext.chapterStateGoal,
      protectedSecrets: resolvedStateDrivenContext.protectedSecrets,
      pendingReviewProposalCount,
      stateSnapshot: mappedStateSnapshot,
      openConflicts: mappedOpenConflicts,
      storyWorldSlice,
      characterDynamics: characterDynamics && {
        ...characterDynamics,
        characters: characterDynamics.characters.map(item => {
          const adjustment = canonicalCharacterMap.get(item.characterId)?.forwardAdjustment;
          return {
            ...item,
            name: canonicalCharacterMap.get(item.characterId)?.name ?? item.name,
            currentState: adjustment?.currentState !== undefined ? adjustment.currentState : item.currentState,
            currentGoal: adjustment?.currentGoal !== undefined ? adjustment.currentGoal : item.currentGoal,
          };
        }),
      },
      characterMindStates,
      characterDialogueGuidances,
      characterRoster: mappedCharacterRoster,
      characterHardFacts: mappedCharacterHardFacts,
      creativeDecisions: mappedCreativeDecisions,
      ...(formattedAuthorPreferences.length > 0 ? { authorPreferences: formattedAuthorPreferences } : {}),
      openAuditIssues: mappedOpenAuditIssues,
      previousChaptersSummary,
      previousChapterTail,
      previousChapterContent: recentChapters[0]?.content ?? null,
      openingHint,
      continuation: runtimeContinuation,
      styleContext,
      postGenerationStyleReviewEnabled: novel.postGenerationStyleReviewEnabled ?? true,
      ...(adaptationForbiddenSourceProperNouns.length > 0 ? { adaptationForbiddenSourceProperNouns } : {}),
      styleSignalPolicy: request.styleSignalPolicy,
      bookContract,
      macroConstraints,
      volumeWindow,
      ledgerPendingItems: canonicalLedger.ledgerPendingItems,
      ledgerUrgentItems: canonicalLedger.ledgerUrgentItems,
      ledgerOverdueItems: canonicalLedger.ledgerOverdueItems,
      ledgerSummary: canonicalLedger.ledgerSummary,
      // Phase 2 缺陷5：timelineContext 停止构建，写作路径已不消费
      timelineContext: null,
      characterResourceContext,
      contextGatingDecisions: [] as GenerationContextPackage["contextGatingDecisions"],
      chapterChangeFlags: {
        introducedPayoff: false,
        payoffResolutionSignal: false,
        relationshipShiftSignal: false,
        majorStateShiftSignal: false,
      },
      tokenBudgetPolicy: {
        chapterBudgetProfile: "balanced" as const,
        stageTokenCap: {
          writer: 2600,
          light_audit: 900,
          full_audit: 2600,
          repair: 2200,
        },
        retryCap: {
          full_audit: 1,
          repair: 1,
        },
        auditMode: "light" as const,
      },
      promptBudgetProfiles: getRuntimePromptBudgetProfiles(),
    };

    // buildChapterWriteContext 仅需稳定字段，用 sharedFields + 占位派生字段构建
    const chapterWriteContext = buildChapterWriteContext({
      bookContract,
      productionFoundationPrompt,
      macroConstraints,
      volumeWindow,
      adaptationCarryoverGuidance: adaptationCarryover
        ? formatCreativeCarryoverForChapterWriting(adaptationCarryover, chapter.order, ownedNames)
        : null,
      contextPackage: {
        ...sharedFields,
        ragContext: "",
        chapterMission: null,
        chapterWriteContext: null,
        chapterReviewContext: null,
        chapterRepairContext: null,
      },
    });

    // P0-1: Enrich writer/repair context with distant clue prose excerpts (F4)
    // and scoped character/reader epistemic boundaries (D2).
    const [distantProseEvidence, characterEpistemicBoundaries] = await Promise.all([
      resolveDistantProseEvidenceForWriter({
        novelId,
        chapterId: chapter.id,
        chapterOrder: chapter.order,
        hasPreviousChapterContent: Boolean(sharedFields.previousChapterContent?.trim()),
        chapterWriteContext,
        openConflictTitles: mappedOpenConflicts.map((item) => item.title),
        ...(options.extraDistantSceneQueries?.length ? { extraDistantSceneQueries: options.extraDistantSceneQueries } : {}),
      }),
      Promise.resolve(resolveCharacterEpistemicBoundariesForWriter({
        novelId,
        chapterOrder: chapter.order,
        participantCharacterIds: resourceCharacterIds.length > 0
          ? resourceCharacterIds
          : chapterWriteContext.participants.map((item) => item.id),
        characters: novel.characters.map((item) => ({
          id: item.id,
          name: item.name,
          aliases: characterAliases(item),
        })),
        characterMindRows: epistemicMindRows.length > 0 ? epistemicMindRows : characterMindRows,
        informationStateRows: epistemicInformationRows
          .slice()
          .reverse()
          .flatMap((row) => {
            const sourceChapterOrder = row.snapshot?.sourceChapter?.order;
            if (typeof sourceChapterOrder !== "number") return [];
            return [{
              holderType: row.holderType,
              holderRefId: row.holderRefId,
              fact: row.fact,
              status: row.status,
              summary: row.summary,
              sourceChapterOrder,
            }];
          }),
        characterStateRows: epistemicCharacterStateRows.flatMap((row) => {
          const sourceChapterOrder = row.snapshot?.sourceChapter?.order;
          if (typeof sourceChapterOrder !== "number") return [];
          return [{
            characterId: row.characterId,
            knownFactsJson: row.knownFactsJson,
            misbeliefsJson: row.misbeliefsJson,
            sourceChapterOrder,
          }];
        }),
        characterForwardAdjustments,
        publicKnowledge: canonicalState.narrative.publicKnowledge,
        hiddenKnowledge: canonicalState.narrative.hiddenKnowledge,
        protectedSecrets: resolvedStateDrivenContext.protectedSecrets,
      })),
    ]);
    const promptConstraintMode = normalizePromptConstraintMode(novel.promptConstraintMode);
    chapterWriteContext.promptConstraintMode = promptConstraintMode;
    if (distantProseEvidence.length > 0) {
      chapterWriteContext.distantProseEvidence = distantProseEvidence;
    }
    if (characterEpistemicBoundaries.length > 0) {
      chapterWriteContext.characterEpistemicBoundaries = characterEpistemicBoundaries;
    }
    const enrichedSharedFields = {
      ...sharedFields,
      promptConstraintMode,
      ...(distantProseEvidence.length > 0 ? { distantProseEvidence } : {}),
      ...(characterEpistemicBoundaries.length > 0 ? { characterEpistemicBoundaries } : {}),
    };

    // 填充事实账本：读取已发生不可逆事实，注入 completedMilestones
    try {
      const factEntries = await novelFactService.listForChapter({
        novelId,
        beforeChapterOrder: chapter.order,
      });
      if (factEntries.length > 0) {
        // Milestones and state changes arrive as separate category lists. The
        // prompt's recent window must follow chapter chronology across both.
        chapterWriteContext.completedMilestones = [...factEntries]
          .sort((left, right) => left.chapterOrder - right.chapterOrder)
          .map((entry) => entry.text);
      }
    } catch (error) {
      console.warn("[context-assembler] fact ledger read failed, completedMilestones will be empty", {
        novelId,
        chapterOrder: chapter.order,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const partialPackageForReview = {
      ...enrichedSharedFields,
      ragContext: "",
      chapterMission: chapterWriteContext.chapterMission,
      chapterWriteContext,
      chapterReviewContext: null,
      chapterRepairContext: null,
    };
    const chapterReviewContext = buildChapterReviewContext(chapterWriteContext, partialPackageForReview);
    const chapterRepairContext = buildChapterRepairContextFromPackage({
      ...partialPackageForReview,
      chapterReviewContext,
    }, []);

    // Retrieve knowledge-base context using a mission-aware query so the recall
    // matches what this chapter is actually trying to do. Built after the
    // chapter write context so the query can fold in the chapter mission and
    // the participating characters rather than only the outline title/summary.
    const ragQuery = buildChapterRagQuery({
      chapterOrder: chapter.order,
      novelTitle: novel.title,
      chapterTitle: chapterWriteContext.chapterMission.title,
      objective: chapterWriteContext.chapterMission.objective,
      expectation: chapterWriteContext.chapterMission.expectation,
      mustAdvance: chapterWriteContext.chapterMission.mustAdvance,
      targetConflicts: chapterWriteContext.chapterStateGoal?.targetConflicts ?? [],
      participantNames: chapterWriteContext.participants.map((participant) => participant.name),
      structuredOutline: novel.structuredOutline ?? null,
    });
    let ragText = "";
    let ragDiagnostic: RagRetrievalContextDiagnostic = { status: "empty", hitCount: 0 };
    try {
      const adjustedCharacterIds = canonicalState.characters.filter(item => item.forwardAdjustment).map(item => item.characterId).sort();
      const visibleChapters = adjustedCharacterIds.length ? await prisma.chapter.findMany({
        where: { novelId, order: { lte: chapter.order } }, select: { id: true }, orderBy: { order: "asc" },
      }) : null;
      const ragResult = await ragServices.hybridRetrievalService.buildContextBlockWithStatus(ragQuery, {
        novelId,
        currentChapterOrder: chapter.order,
        ...(visibleChapters ? { chapterCharacterScope: { adjustedCharacterIds, visibleChapterIds: visibleChapters.map(item => item.id) } } : {}),
      });
      ragText = ragResult.text;
      ragDiagnostic = {
        status: ragResult.status,
        hitCount: ragResult.hitCount,
        ...(ragResult.vectorError ? { errorMessage: ragResult.vectorError } : {}),
      };
      if (ragResult.status === "degraded_error") {
        console.warn("[context-assembler] rag retrieval degraded with vector error", {
          novelId,
          chapterOrder: chapter.order,
          error: ragResult.vectorError,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn("[context-assembler] rag retrieval failed, continuing without rag_context", {
        novelId,
        chapterOrder: chapter.order,
        error: message,
      });
      ragText = "";
      ragDiagnostic = {
        status: "degraded_error",
        hitCount: 0,
        errorMessage: message,
      };
    }

    // Phase 2 缺陷6：用 sharedFields 展开，只补充派生字段，消除两遍手抄
    const contextPackage: GenerationContextPackage = {
      ...enrichedSharedFields,
      ragContext: ragText,
      chapterMission: chapterWriteContext.chapterMission,
      chapterWriteContext,
      chapterReviewContext,
      chapterRepairContext,
    };
    contextPackage.contextGatingDecisions = evaluateChapterContextProviderContracts({
      stage: "write",
      chapterOrder: chapter.order,
      contextPackage,
      ragDiagnostic,
    });
    const compressionLog = buildCompressionLog(
      contextPackage.chapterWriteContext ? getAllContextBlocks(contextPackage) : [],
      NOVEL_PROMPT_BUDGETS.chapterWriter,
    );
    console.debug("[ctx-budget]", compressionLog);

    return {
      novel: { id: novel.id, title: novel.title },
      chapter: {
        id: chapter.id,
        title: chapter.title,
        order: chapter.order,
        content: chapter.content ?? null,
        expectation: chapter.expectation ?? null,
        targetWordCount: chapter.targetWordCount ?? novel.defaultChapterLength ?? null,
        conflictLevel: chapter.conflictLevel ?? null,
        revealLevel: chapter.revealLevel ?? null,
        mustAvoid: chapter.mustAvoid ?? null,
        taskSheet: chapter.taskSheet ?? null,
        sceneCards: chapter.sceneCards ?? null,
        hook: chapter.hook ?? null,
      },
      contextPackage,
    };
  }

  private async buildOpeningConstraintHint(novelId: string, chapterOrder: number): Promise<string> {
    const active = await readActiveManuscriptChapters(prisma as never, novelId);
    const recentChapters = await findRecentNonEmptyChapters({
      novelId,
      limit: OPENING_COMPARE_LIMIT,
      beforeOrder: chapterOrder,
      activeManuscriptChapters: active,
    });

    const openingList = recentChapters
      .map((item) => ({
        order: item.order,
        title: item.title,
        opening: extractChapterOpening(item.content ?? "", OPENING_SLICE_LENGTH),
      }))
      .filter((item) => item.opening.length > 0);

    if (openingList.length === 0) {
      return "Recent openings: none.";
    }

    const expressionEchoHint = buildRollingExpressionEchoHint(recentChapters);
    return [
      "近期章节开头与表达惯性（硬避重：严禁连续多章以同一主角姓名作为首句主语起手，也禁止复用相同的开场动作、地点或收尾余韵；请轮换对话先声、环境动静、配角行动、物件特写或冲突中段切入等不同起笔方式）：",
      ...openingList.map((item) => `- 第 ${item.order} 章《${item.title}》开头：${item.opening}`),
      ...(expressionEchoHint ? ["", expressionEchoHint] : []),
    ].join("\n");
  }
}
