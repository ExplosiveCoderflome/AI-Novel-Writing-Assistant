import { randomUUID } from "node:crypto";
import { normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";
import { getWritingLanguageScaleDefaults } from "@ai-novel/shared/types/writingLanguageDefaults";
import type { ShortStoryReferenceSelection, ShortStoryReferenceSnapshot } from "@ai-novel/shared/types/shortStoryReference";
import { shortStoryReferenceService, referenceContract } from "../reference";
import { latestStructuredDiagnostic, canRetryStructuredTask } from "../../../../platform/llm/diagnostics/StructuredDiagnosticStore";
import { Prisma } from "@prisma/client";
import type {
  CreationDirection,
  CreationIntentInterpretation,
  CreationStudioConfirmRequest,
  CreationStudioInterpretRequest,
  CreationStudioRegenerateRequest,
  CreationStudioTaskProjection,
  NarrativeForm,
} from "@ai-novel/shared/types/creationStudio";
import type { DirectorCandidate, DirectorConfirmRequest } from "@ai-novel/shared/types/novelDirector";
import type { CreativeCarryoverContract } from "@ai-novel/shared/types/creativeCarryoverContract";
import type { WritingPlatform, WritingPlatformPreference } from "@ai-novel/shared/types/writingPlatform";
import { prisma } from "../../../../db/prisma";
import { AppError } from "../../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import { creationIntentInterpretPrompt } from "../../../../prompting/prompts/creation/creationIntent.prompts";
import { NovelDirectorService } from "../../../../services/novel/director/NovelDirectorService";
import { novelCreateResourceRecommendationService } from "../../../../services/novel/NovelCreateResourceRecommendationService";
import { NovelWorkflowService } from "../../../../services/novel/workflow/NovelWorkflowService";
import { parseSeedPayload, resumeTargetToRoute } from "../../../../services/novel/workflow/novelWorkflow.shared";
import { shortStoryProductionService } from "../../short-story/application/ShortStoryProductionService";
import { supportsWritingPlatformForm, writingPlatformProfileService } from "../../writing-platform";

interface CreationStudioSeed {
  writingLanguage?: WritingLanguage;
  referenceSelection?: ShortStoryReferenceSelection;
  referenceSnapshot?: ShortStoryReferenceSnapshot;
  creativeCarryoverContract?: CreativeCarryoverContract | null;
  idea: string;
  derivedFromNovelId?: string;
  currentIntentVersionId?: string;
  selectedDirectionId?: string;
  productionTaskId?: string;
  confirmedNarrativeForm?: NarrativeForm;
  writingPlatformPreference?: WritingPlatformPreference;
  confirmedWritingPlatform?: WritingPlatform;
}

export interface CreationStudioConfirmationResult {
  taskId: string;
  novelId: string;
  productionTaskId: string;
  narrativeForm: NarrativeForm;
  resumeRoute: string;
}

function parseInterpretation(value: string): CreationIntentInterpretation {
  return JSON.parse(value) as CreationIntentInterpretation;
}

function targetChapterCount(targetWordCount: number, writingLanguage?: WritingLanguage): number {
  const defaults = getWritingLanguageScaleDefaults(writingLanguage);
  return Math.max(
    defaults.minEstimatedLongChapters,
    Math.min(2000, Math.ceil(targetWordCount / defaults.chapterDivisor)),
  );
}

function toDirectorCandidate(
  direction: CreationDirection,
  targetWordCount: number,
  writingPlatform: WritingPlatform,
  writingLanguage?: WritingLanguage,
): DirectorCandidate {
  const isEnglish = normalizeWritingLanguage(writingLanguage) === "en";
  return {
    id: direction.id,
    workingTitle: direction.title,
    logline: direction.premise,
    positioning: direction.coreExperience,
    sellingPoint: direction.coreExperience,
    coreConflict: direction.centralConflict,
    protagonistPath: direction.protagonist,
    endingDirection: direction.endingPromise,
    hookStrategy: isEnglish
      ? `Establish the core hook around "${direction.centralConflict}" right away.`
      : `围绕“${direction.centralConflict}”尽快建立第一轮追读问题。`,
    progressionLoop: isEnglish
      ? "Escalate stakes through character choices, mounting pressure, and clear payoffs."
      : "通过冲突升级、人物选择与阶段回报持续推进。",
    whyItFits: isEnglish
      ? "Selected from the direction confirmed in Creation Studio."
      : "该方向来自用户在创作工作室确认的意图。",
    recommendedWritingPlatform: writingPlatform === "zhihu_story" ? "fanqie_free" : writingPlatform,
    writingPlatformReason: isEnglish
      ? "Retained from the pacing preset confirmed in Creation Studio."
      : "平台已在创作工作室由用户确认，自动导演沿用该选择。",
    toneKeywords: direction.styleKeywords,
    targetChapterCount: targetChapterCount(targetWordCount, writingLanguage),
  };
}

export const CONFIRMATION_CLAIM_LEASE_MS = 2 * 60 * 1000;

export class CreationStudioService {
  private readonly workflowService = new NovelWorkflowService();
  private readonly directorService = new NovelDirectorService();
  private readonly claimLeaseMs: number;
  private longNovelLauncher?: (input: DirectorConfirmRequest, sourceTaskId: string, owner: { claimToken: string }) => Promise<{novel: {id: string}; workflowTaskId: string}>;
  constructor(deps: { claimLeaseMs?: number } = {}) {
    this.claimLeaseMs = deps.claimLeaseMs ?? CONFIRMATION_CLAIM_LEASE_MS;
  }
  configureLongNovelLauncher(launcher?: NonNullable<CreationStudioService["longNovelLauncher"]>): void {this.longNovelLauncher = launcher;}

  async interpret(input: CreationStudioInterpretRequest): Promise<CreationStudioTaskProjection> {
    const idea = input.idea?.trim()
      || (input.reference ? `创作目标：${input.reference.goal.trim()}` : "");
    if (!idea) {
      throw new AppError("请先写下你想创作的内容。", 400, { uiMessage: { key: "serviceErrors:describeWhatYoudLikeToWriteFirst" } });
    }
    if (input.reference && input.preferredNarrativeForm !== "short_story") throw new AppError("参考短篇请从短篇创作入口开始。", 400, { uiMessage: { key: "serviceErrors:startFromTheShortStoryWorkspaceToUseAShort" } });
    const task = await this.workflowService.bootstrapTask({
      lane: "creation_studio",
      title: "把想法写成作品",
      forceNew: true,
      seedPayload: { idea, writingLanguage: normalizeWritingLanguage(input.writingLanguage), referenceSelection: input.reference },
    });
    try { return await this.runInterpretation(task.id, {
      idea,
      writingLanguage: normalizeWritingLanguage(input.writingLanguage),
      referenceSelection: input.reference,
      preferredNarrativeForm: input.preferredNarrativeForm,
      targetWordCount: input.targetWordCount,
      writingPlatformPreference: input.writingPlatformPreference,
      source: "initial",
    }); } catch { return this.getProjection(task.id); }
  }

  async createDerivedLongForm(sourceNovelId: string): Promise<CreationStudioTaskProjection> {
    const source = await prisma.novel.findUnique({
      where: { id: sourceNovelId },
      include: {
        shortStorySegments: { orderBy: { order: "asc" } },
        intentVersions: {
          where: { status: "active" },
          orderBy: { version: "desc" },
          take: 1,
        },
      },
    });
    if (!source || source.narrativeForm !== "short_story") {
      throw new AppError("只能从短篇作品发展成长篇。", 400, { uiMessage: { key: "serviceErrors:onlyShortStoriesCanBeExpandedIntoNovels" } });
    }
    const activeIntent = source.intentVersions[0];
    const storyDigest = source.shortStorySegments
      .map((segment) => segment.content.trim())
      .join("\n\n")
      .slice(0, 8000);
    const idea = [
      `请把短篇《${source.title}》发展成一部长篇，同时保留原作的核心人物、核心冲突和结尾意义。`,
      activeIntent ? `原始创作意图：${activeIntent.originalExpression}` : "",
      `短篇成稿摘要素材：${storyDigest}`,
    ].filter(Boolean).join("\n\n");
    const task = await this.workflowService.bootstrapTask({
      lane: "creation_studio",
      title: `发展《${source.title}》成长篇`,
      forceNew: true,
      seedPayload: { idea, writingLanguage: normalizeWritingLanguage(source.writingLanguage), derivedFromNovelId: source.id },
    });
    return this.runInterpretation(task.id, {
      idea,
      writingLanguage: normalizeWritingLanguage(source.writingLanguage),
      preferredNarrativeForm: "long_novel",
      targetWordCount: 200000,
      source: "derived",
    });
  }

  async regenerate(taskId: string, input: CreationStudioRegenerateRequest): Promise<CreationStudioTaskProjection> {
    const task = await this.requireCreationTask(taskId);
    if (!await canRetryStructuredTask(taskId)) throw new AppError("模型服务要求稍后再试，请等待后继续。", 429, { uiMessage: { key: "serviceErrors:theModelServiceAskedYouToWaitTryAgainLater" } });
    const seed = parseSeedPayload<CreationStudioSeed>(task.seedPayloadJson);
    if (!seed?.idea) {
      throw new AppError("当前创作任务缺少原始想法，请重新开始。", 409, { uiMessage: { key: "serviceErrors:theOriginalIdeaIsMissingRestartThisWritingTask" } });
    }
    if (task.novelId) {
      throw new AppError("作品已开始生成，不能再替换确认前方向。", 409, { uiMessage: { key: "serviceErrors:writingHasStartedTheInitialDirectionCanNoLongerBe" } });
    }
    return this.runInterpretation(task.id, {
      idea: seed.idea,
      writingLanguage: normalizeWritingLanguage(input.writingLanguage ?? seed.writingLanguage),
      referenceSelection: input.reference ?? seed.referenceSelection,
      preferredNarrativeForm: input.narrativeForm,
      targetWordCount: input.targetWordCount,
      feedback: input.feedback,
      writingPlatformPreference: input.writingPlatformPreference,
      source: "regenerated",
    });
  }

  async getProjection(taskId: string): Promise<CreationStudioTaskProjection> {
    const task = await this.requireCreationTask(taskId);
    const seed = parseSeedPayload<CreationStudioSeed>(task.seedPayloadJson) ?? { idea: "" };
    const intent = seed.currentIntentVersionId
      ? await prisma.novelIntentVersion.findUnique({ where: { id: seed.currentIntentVersionId } })
      : await prisma.novelIntentVersion.findFirst({
        where: { workflowTaskId: task.id },
        orderBy: { version: "desc" },
      });
    const interpretation = intent ? parseInterpretation(intent.structuredIntentJson) : null;
    const confirmation = await prisma.creationStudioConfirmation.findUnique({
      where: { workflowTaskId: task.id },
    });
    const resumeTarget = task.resumeTargetJson
      ? JSON.parse(task.resumeTargetJson) as Parameters<typeof resumeTargetToRoute>[0]
      : null;
    const resumeRoute = confirmation?.narrativeForm === "long_novel" && confirmation.novelId
      ? this.longNovelLauncher ? `/lab/director/${confirmation.novelId}` : `/novels/${confirmation.novelId}/edit`
      : resumeTargetToRoute(resumeTarget);
    return {
      taskId: task.id,
      writingLanguage: normalizeWritingLanguage(seed.writingLanguage),
      referenceSelection: seed.referenceSelection,
      reference: await shortStoryReferenceService.view(seed.referenceSnapshot ?? null),
      status: task.status,
      progress: task.progress,
      currentAction: task.currentItemLabel,
      idea: seed.idea,
      interpretation,
      selectedDirectionId: seed.selectedDirectionId ?? null,
      novelId: confirmation?.novelId ?? task.novelId,
      productionTaskId: confirmation?.productionTaskId ?? seed.productionTaskId ?? null,
      resumeRoute,
      error: task.lastError,
      diagnostic: task.status === "failed" ? await latestStructuredDiagnostic(task.id, true) : null,
    };
  }

  async confirm(taskId: string, input: CreationStudioConfirmRequest): Promise<CreationStudioConfirmationResult> {
    const task = await this.requireCreationTask(taskId);
    const existing = await prisma.creationStudioConfirmation.findUnique({ where: { workflowTaskId: task.id } });
    if (existing) {
      if (existing.idempotencyKey !== input.idempotencyKey || existing.narrativeForm !== input.narrativeForm) {
        throw new AppError("该创作方向已确认，请继续原有作品。", 409, { uiMessage: { key: "serviceErrors:thisDirectionIsConfirmedContinueWithTheExistingWork" } });
      }
      if (existing.novelId && existing.productionTaskId) {
        if (existing.narrativeForm === "short_story") {
          await this.completeShortStoryConfirmation(task.id, existing.novelId, existing.productionTaskId);
        }
        return this.buildConfirmationResult(task.id, existing.narrativeForm, existing.novelId, existing.productionTaskId);
      }
      const now = new Date();
      const staleBefore = new Date(now.getTime() - this.claimLeaseMs);
      const leaseExpired = existing.leaseExpiresAt
        ? existing.leaseExpiresAt <= now
        : existing.updatedAt <= staleBefore;
      const reclaimable = existing.status === "failed"
        || (existing.status === "claimed" && leaseExpired);
      if (!reclaimable) {
        throw new AppError("确认请求正在处理中，请稍后重试。", 409, { uiMessage: { key: "serviceErrors:confirmationIsBeingProcessedTryAgainLater" } });
      }
    }

    const seed = parseSeedPayload<CreationStudioSeed>(task.seedPayloadJson);
    const intent = seed?.currentIntentVersionId
      ? await prisma.novelIntentVersion.findUnique({ where: { id: seed.currentIntentVersionId } })
      : null;
    if (task.status !== "waiting_approval") throw new AppError("请先完成方向整理后再确认创作。", 409, { uiMessage: { key: "serviceErrors:finishDevelopingTheDirectionBeforeConfirming" } });
    if (!seed?.idea || !intent) {
      throw new AppError("请先完成想法理解并选择一个方向。", 409, { uiMessage: { key: "serviceErrors:finishExploringTheIdeaAndChooseADirection" } });
    }
    const interpretation = parseInterpretation(intent.structuredIntentJson);
    const direction = interpretation.directions.find((item) => item.id === input.directionId);
    if (!direction) {
      throw new AppError("所选方向已失效，请重新选择。", 400, { uiMessage: { key: "serviceErrors:thisDirectionExpiredChooseAgain" } });
    }
    if (seed.referenceSnapshot) {
      if (input.narrativeForm !== "short_story") throw new AppError("参考短篇请保持短篇规模；长篇参考请从参考小说入口开始。", 400, { uiMessage: { key: "serviceErrors:keepShortStoryReferencesAtShortStoryLengthUseThe" } });
      await shortStoryReferenceService.validate(seed.referenceSnapshot);
    }
    const resolvedWritingLanguage = normalizeWritingLanguage(input.writingLanguage ?? seed.writingLanguage);
    this.assertTarget(input.narrativeForm, input.targetWordCount, resolvedWritingLanguage);
    if (!supportsWritingPlatformForm(input.writingPlatform, input.narrativeForm)) {
      throw new AppError("所选平台不支持当前作品规模，请重新选择。", 400, { uiMessage: { key: "serviceErrors:chooseAPlatformThatSupportsThisLength" } });
    }

    const claimToken = randomUUID();
    const claimNow = new Date();
    const claimLeaseExpiresAt = new Date(claimNow.getTime() + this.claimLeaseMs);
    let ownsClaim = false;
    if (existing) {
      const staleBefore = new Date(claimNow.getTime() - this.claimLeaseMs);
      const reclaimed = await prisma.creationStudioConfirmation.updateMany({
        where: {
          id: existing.id,
          narrativeForm: input.narrativeForm,
          novelId: input.narrativeForm === "long_novel" && this.longNovelLauncher ? existing.novelId : null,
          productionTaskId: null,
          OR: [
            { status: "failed" },
            { status: "claimed", leaseExpiresAt: { lte: claimNow } },
            { status: "claimed", leaseExpiresAt: null, updatedAt: { lte: staleBefore } },
          ],
        },
        data: {
          status: "claimed",
          leaseToken: claimToken,
          leaseExpiresAt: claimLeaseExpiresAt,
          updatedAt: claimNow,
        },
      });
      if (reclaimed.count !== 1) {
        throw new AppError("确认请求正在处理中，请稍后重试。", 409, { uiMessage: { key: "serviceErrors:confirmationIsBeingProcessedTryAgainLater" } });
      }
      ownsClaim = true;
    } else {
      try {
        await prisma.creationStudioConfirmation.create({
          data: {
            workflowTaskId: task.id,
            idempotencyKey: input.idempotencyKey,
            narrativeForm: input.narrativeForm,
            leaseToken: claimToken,
            leaseExpiresAt: claimLeaseExpiresAt,
          },
        });
        ownsClaim = true;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          return this.confirm(taskId, input);
        }
        throw error;
      }
    }

    try {
      const confirmedInput = { ...input, writingLanguage: resolvedWritingLanguage };
      if (input.narrativeForm === "short_story") {
        return await this.confirmShortStory(task.id, seed, intent.id, direction, confirmedInput, claimToken);
      }
      return await this.confirmLongNovel(task.id, seed, intent.id, direction, confirmedInput, claimToken);
    } catch (error) {
      if (ownsClaim && input.narrativeForm === "short_story") {
        await prisma.creationStudioConfirmation.updateMany({
          where: { workflowTaskId: task.id, status: "claimed", leaseToken: claimToken, novelId: null },
          data: { status: "failed", leaseToken: null, leaseExpiresAt: null },
        });
      }
      throw error;
    }
  }

  private async runInterpretation(taskId: string, input: {
    writingLanguage: WritingLanguage;
    idea: string;
    preferredNarrativeForm?: NarrativeForm;
    targetWordCount?: number;
    feedback?: string;
    writingPlatformPreference?: WritingPlatformPreference;
    source: "initial" | "regenerated" | "derived";
    referenceSelection?: ShortStoryReferenceSelection;
  }): Promise<CreationStudioTaskProjection> {
    if (input.targetWordCount !== undefined) {
      const defaults = getWritingLanguageScaleDefaults(input.writingLanguage);
      const inferredForm = input.preferredNarrativeForm
        ?? (input.targetWordCount > defaults.shortStoryMaxWords ? "long_novel" : "short_story");
      this.assertTarget(inferredForm, input.targetWordCount, input.writingLanguage);
    }
    await this.workflowService.markTaskRunning(taskId, {
      stage: "creation_intent",
      itemKey: "interpret",
      itemLabel: "正在理解你的想法",
      progress: 0.04,
      seedPayload: { idea: input.idea, writingLanguage: input.writingLanguage, referenceSelection: input.referenceSelection },
    });
    try {
      const referenceSnapshot = input.referenceSelection
        ? await shortStoryReferenceService.create(input.referenceSelection, input.idea, taskId, input.writingLanguage) : undefined;
      const generated = await runStructuredPrompt({
        asset: creationIntentInterpretPrompt,
        promptInput: { ...input, reference: referenceContract(referenceSnapshot ?? null) },
        options: {
          taskId,
          stage: "creation_intent",
          writingLanguage: input.writingLanguage,
          itemKey: "interpret",
          entrypoint: "creation_studio",
          temperature: 0.7,
        },
      });
      if (referenceSnapshot && generated.output.recommendedNarrativeForm !== "short_story") throw new AppError("参考方向未适配短篇规模，请重新生成。", 502, { uiMessage: { key: "serviceErrors:thisReferenceDirectionDoesntFitAShortStoryRegenerateIt" } });
      const productionFoundation = await novelCreateResourceRecommendationService.resolveRequired({
        title: generated.output.directions[0].title,
        description: [
          generated.output.understanding,
          ...generated.output.directions.map((item) => `${item.title}：${item.premise}`),
        ].join("\n"),
        targetAudience: generated.output.directions[0].coreExperience,
        bookSellingPoint: generated.output.directions[0].coreExperience,
        styleTone: generated.output.directions[0].styleKeywords.join("、"),
        projectMode: "auto_pipeline",
        writingMode: "original",
        writingLanguage: input.writingLanguage,
      });
      const interpretedOutput: CreationIntentInterpretation = {
        ...generated.output,
        productionFoundation: productionFoundation.recommendation,
      };
      const latest = await prisma.novelIntentVersion.findFirst({
        where: { workflowTaskId: taskId },
        orderBy: { version: "desc" },
      });
      const version = (latest?.version ?? 0) + 1;
      const created = await prisma.$transaction(async (tx) => {
        if (latest) {
          await tx.novelIntentVersion.update({
            where: { id: latest.id },
            data: { status: "superseded" },
          });
        }
        return tx.novelIntentVersion.create({
          data: {
            workflowTaskId: taskId,
            previousVersionId: latest?.id,
            version,
            status: "proposed",
            source: input.source,
            originalExpression: input.idea,
            structuredIntentJson: JSON.stringify(interpretedOutput),
            impactScopeJson: JSON.stringify({referenceSnapshot}),
          },
        });
      });
      await this.workflowService.markTaskWaitingApproval(taskId, {
        stage: "creation_intent",
        itemKey: "direction_confirmation",
        itemLabel: "方向已准备好，请选择一个继续",
        progress: 0.12,
        seedPayload: {
          writingLanguage: input.writingLanguage,
          idea: input.idea,
          referenceSelection: input.referenceSelection,
          referenceSnapshot,
          currentIntentVersionId: created.id,
          writingPlatformPreference: input.writingPlatformPreference,
        },
      });
      return this.getProjection(taskId);
    } catch (error) {
      const message = error instanceof Error ? error.message : "AI 暂时无法理解这个想法，请重试。";
      await this.workflowService.markTaskFailed(taskId, message, {
        stage: "creation_intent",
        itemKey: "interpret",
        itemLabel: "想法理解未完成，可以重试",
      });
      throw error;
    }
  }

  private async confirmShortStory(
    taskId: string,
    seed: CreationStudioSeed,
    intentVersionId: string,
    direction: CreationDirection,
    input: CreationStudioConfirmRequest,
    claimToken: string,
  ): Promise<CreationStudioConfirmationResult> {
    const platformSnapshot = await writingPlatformProfileService.snapshot(input.writingPlatform, "short_story");
    const intent = await prisma.novelIntentVersion.findUnique({ where: { id: intentVersionId } });
    const interpretation = intent ? parseInterpretation(intent.structuredIntentJson) : null;
    const foundation = interpretation?.productionFoundation
      ? {
        genreId: interpretation.productionFoundation.genre.id,
        primaryStoryModeId: interpretation.productionFoundation.primaryStoryMode.id,
        secondaryStoryModeId: interpretation.productionFoundation.secondaryStoryMode?.id,
      }
      : await novelCreateResourceRecommendationService.resolveRequired({
        title: direction.title,
        description: direction.premise,
        bookSellingPoint: direction.coreExperience,
        styleTone: direction.styleKeywords.join("、"),
        writingMode: "original",
        writingLanguage: input.writingLanguage,
        projectMode: "ai_led",
      });
    const novel = await prisma.$transaction(async (tx) => {
      const owned = await tx.creationStudioConfirmation.findFirst({
        where: { workflowTaskId: taskId, status: "claimed", leaseToken: claimToken, novelId: null },
        select: { id: true },
      });
      if (!owned) {
        throw new AppError("确认请求正在处理中，请稍后重试。", 409, {
          uiMessage: { key: "serviceErrors:confirmationIsBeingProcessedTryAgainLater" },
        });
      }
      const created = await tx.novel.create({
        data: {
          title: direction.title,
          description: direction.premise,
          bookSellingPoint: direction.coreExperience,
          narrativeForm: "short_story",
          shortStoryReferenceJson: seed.referenceSnapshot ? JSON.stringify(seed.referenceSnapshot) : null,
          referenceBookAnalysisId: seed.referenceSnapshot?.analysisId,
          targetWordCount: input.targetWordCount,
          creationExperience: "professional",
          writingMode: "original",
          writingLanguage: input.writingLanguage,
          projectMode: "ai_led",
          genreId: foundation.genreId,
          primaryStoryModeId: foundation.primaryStoryModeId,
          secondaryStoryModeId: foundation.secondaryStoryModeId,
          writingPlatform: input.writingPlatform,
          writingPlatformProfileVersion: platformSnapshot.profileVersion,
          writingPlatformSnapshotJson: JSON.stringify(platformSnapshot),
        },
      });
      await tx.novelIntentVersion.update({
        where: { id: intentVersionId },
        data: {
          novelId: created.id,
          status: "active",
          impactScopeJson: JSON.stringify({ selectedDirectionId: direction.id }),
        },
      });
      const finalized = await tx.creationStudioConfirmation.updateMany({
        where: { workflowTaskId: taskId, status: "claimed", leaseToken: claimToken, novelId: null },
        data: {
          novelId: created.id,
          productionTaskId: taskId,
          status: "confirmed",
          leaseToken: null,
          leaseExpiresAt: null,
        },
      });
      if (finalized.count !== 1) {
        throw new AppError("确认请求正在处理中，请稍后重试。", 409, {
          uiMessage: { key: "serviceErrors:confirmationIsBeingProcessedTryAgainLater" },
        });
      }
      return created;
    }, { isolationLevel: "Serializable" });
    await this.completeShortStoryConfirmation(taskId, novel.id, taskId, {
      ...seed,
      selectedDirectionId: direction.id,
      productionTaskId: taskId,
      confirmedNarrativeForm: "short_story",
      confirmedWritingPlatform: input.writingPlatform,
      writingLanguage: input.writingLanguage,
    });
    return this.buildConfirmationResult(taskId, "short_story", novel.id, taskId);
  }

  async completeShortStoryConfirmation(
    taskId: string,
    novelId: string,
    productionTaskId: string,
    seedPayload?: CreationStudioSeed,
  ): Promise<void> {
    const [task, novel, activeIntent] = await Promise.all([
      prisma.novelWorkflowTask.findUnique({ where: { id: productionTaskId } }),
      prisma.novel.findUnique({
        where: { id: novelId },
        select: { id: true, narrativeForm: true, writingLanguage: true, writingPlatform: true },
      }),
      seedPayload
        ? Promise.resolve(null)
        : prisma.novelIntentVersion.findFirst({
          where: { workflowTaskId: productionTaskId, status: "active" },
          orderBy: { version: "desc" },
          select: { impactScopeJson: true },
        }),
    ]);
    if (!task || !novel || task.lane !== "creation_studio" || novel.narrativeForm !== "short_story"
      || task.checkpointType || task.cancelRequestedAt || task.pendingManualRecovery
      || (task.novelId && task.novelId !== novelId)) return;
    if (!task.novelId) await this.workflowService.attachNovelToTask(productionTaskId, novelId, "short_story_plan");
    if (task.status !== "waiting_approval") return;
    let resolvedSeed = seedPayload;
    if (!resolvedSeed) {
      const existingSeed = parseSeedPayload<CreationStudioSeed>(task.seedPayloadJson) ?? { idea: "" };
      let selectedDirectionId = existingSeed.selectedDirectionId;
      if (activeIntent?.impactScopeJson) {
        try {
          const parsedImpact = JSON.parse(activeIntent.impactScopeJson) as { selectedDirectionId?: string };
          if (parsedImpact.selectedDirectionId) selectedDirectionId = parsedImpact.selectedDirectionId;
        } catch {
          // Keep existing seed direction if impact JSON is malformed.
        }
      }
      resolvedSeed = {
        ...existingSeed,
        ...(selectedDirectionId ? { selectedDirectionId } : {}),
        productionTaskId,
        confirmedNarrativeForm: "short_story",
        ...(novel.writingPlatform ? { confirmedWritingPlatform: novel.writingPlatform as WritingPlatform } : {}),
        writingLanguage: normalizeWritingLanguage(novel.writingLanguage ?? existingSeed.writingLanguage),
      };
    }
    await this.workflowService.markTaskRunning(productionTaskId, {
      stage: "short_story_plan",
      itemKey: "short_story_plan",
      itemLabel: "正在规划完整短篇",
      progress: 0.16,
      seedPayload: resolvedSeed as unknown as Record<string, unknown>,
    });
    shortStoryProductionService.schedule(productionTaskId);
  }

  private async confirmLongNovel(
    taskId: string,
    seed: CreationStudioSeed,
    intentVersionId: string,
    direction: CreationDirection,
    input: CreationStudioConfirmRequest,
    claimToken: string,
  ): Promise<CreationStudioConfirmationResult> {
    try {
      const platformSnapshot = await writingPlatformProfileService.snapshot(input.writingPlatform, "long_novel");
      const intent = await prisma.novelIntentVersion.findUnique({ where: { id: intentVersionId } });
      const interpretation = intent ? parseInterpretation(intent.structuredIntentJson) : null;
      const foundation = interpretation?.productionFoundation
        ? {
          genreId: interpretation.productionFoundation.genre.id,
          primaryStoryModeId: interpretation.productionFoundation.primaryStoryMode.id,
          secondaryStoryModeId: interpretation.productionFoundation.secondaryStoryMode?.id,
        }
        : await novelCreateResourceRecommendationService.resolveRequired({
          title: direction.title,
          description: direction.premise,
          bookSellingPoint: direction.coreExperience,
          styleTone: direction.styleKeywords.join("、"),
          writingMode: "original",
          writingLanguage: input.writingLanguage,
          projectMode: "auto_pipeline",
        });
      const scaleDefaults = getWritingLanguageScaleDefaults(input.writingLanguage);
      const confirmInput: DirectorConfirmRequest = {
        idea: seed.idea,
        candidate: toDirectorCandidate(direction, input.targetWordCount, input.writingPlatform, input.writingLanguage),
        title: direction.title,
        description: direction.premise,
        bookSellingPoint: direction.coreExperience,
        styleTone: direction.styleKeywords.join(input.writingLanguage === "en" ? ", " : "、"),
        estimatedChapterCount: targetChapterCount(input.targetWordCount, input.writingLanguage),
        defaultChapterLength: input.writingLanguage === "en" ? scaleDefaults.defaultChapterLength : 2500,
        projectMode: "auto_pipeline",
        writingMode: "original",
        writingLanguage: input.writingLanguage,
        writingPlatformPreference: input.writingPlatform,
        genreId: foundation.genreId,
        primaryStoryModeId: foundation.primaryStoryModeId,
        secondaryStoryModeId: foundation.secondaryStoryModeId,
        creativeCarryoverContract: seed.creativeCarryoverContract ?? null,
      };
      const stillOwned = await prisma.creationStudioConfirmation.findFirst({
        where: {
          workflowTaskId: taskId, status: "claimed", leaseToken: claimToken,
          narrativeForm: "long_novel", productionTaskId: null,
          ...(!this.longNovelLauncher ? { novelId: null } : {}),
        },
        select: { novelId: true },
      });
      if (!stillOwned) {
        throw new AppError("确认请求正在处理中，请稍后重试。", 409, {
          uiMessage: { key: "serviceErrors:confirmationIsBeingProcessedTryAgainLater" },
        });
      }
      const result = this.longNovelLauncher
        ? await this.longNovelLauncher(confirmInput, taskId, { claimToken })
        : await this.directorService.confirmCandidate(confirmInput);
      const productionTaskId = result.workflowTaskId;
      if (!productionTaskId) {
        throw new Error("长篇自动导演未返回生产任务。");
      }
      await prisma.$transaction(async (tx) => {
        const finalized = await tx.creationStudioConfirmation.updateMany({
          where: {
            workflowTaskId: taskId, status: "claimed", leaseToken: claimToken,
            narrativeForm: "long_novel", productionTaskId: null,
            OR: [{ novelId: null }, { novelId: result.novel.id }],
          },
          data: {
            novelId: result.novel.id,
            productionTaskId,
            status: "handed_off",
            leaseToken: null,
            leaseExpiresAt: null,
          },
        });
        if (finalized.count !== 1) {
          throw new AppError("确认请求正在处理中，请稍后重试。", 409, {
            uiMessage: { key: "serviceErrors:confirmationIsBeingProcessedTryAgainLater" },
          });
        }
        await tx.novelIntentVersion.update({
          where: { id: intentVersionId },
          data: {
            novelId: result.novel.id,
            status: "active",
            impactScopeJson: JSON.stringify({ selectedDirectionId: direction.id }),
          },
        });
      }, { isolationLevel: "Serializable" });
      if (seed.derivedFromNovelId) {
        await prisma.novel.update({
          where: { id: result.novel.id },
          data: { derivedFromNovelId: seed.derivedFromNovelId },
        });
      }
      await prisma.novel.update({
        where: { id: result.novel.id },
        data: {
          writingPlatform: input.writingPlatform,
          writingPlatformProfileVersion: platformSnapshot.profileVersion,
          writingPlatformSnapshotJson: JSON.stringify(platformSnapshot),
        },
      });
      await this.workflowService.recordCheckpoint(taskId, {
        stage: "creation_intent",
        checkpointType: "workflow_completed",
        checkpointSummary: "创作方向已交给长篇自动导演继续完成。",
        itemLabel: "长篇创作已开始",
        progress: 1,
        seedPayload: {
          ...seed,
          selectedDirectionId: direction.id,
          productionTaskId,
          confirmedNarrativeForm: "long_novel",
          confirmedWritingPlatform: input.writingPlatform,
          writingLanguage: input.writingLanguage,
        },
      });
      return this.buildConfirmationResult(
        taskId,
        "long_novel",
        result.novel.id,
        productionTaskId,
      );
    } catch (error) {
      await prisma.creationStudioConfirmation.updateMany({
        where: { workflowTaskId: taskId, status: "claimed", leaseToken: claimToken, productionTaskId: null },
        data: { status: "failed", leaseToken: null, leaseExpiresAt: null },
      });
      throw error;
    }
  }

  private async requireCreationTask(taskId: string) {
    const task = await this.workflowService.getTaskByIdWithoutHealing(taskId);
    if (!task || task.lane !== "creation_studio") {
      throw new AppError("创作任务不存在。", 404, { uiMessage: { key: "serviceErrors:writingTaskUnavailable" } });
    }
    return task;
  }

  private assertTarget(form: NarrativeForm, targetWordCount: number, writingLanguage?: WritingLanguage): void {
    if (!Number.isInteger(targetWordCount)) {
      throw new AppError("目标字数必须是整数。", 400, { uiMessage: { key: "serviceErrors:enterAWholeNumberForTheTargetLength" } });
    }
    const defaults = getWritingLanguageScaleDefaults(writingLanguage);
    if (form === "short_story" && (targetWordCount < defaults.shortStoryMinWords || targetWordCount > defaults.shortStoryMaxWords)) {
      throw new AppError(
        `短篇目标字数需在 ${defaults.shortStoryMinWords}～${defaults.shortStoryMaxWords} 字之间。`,
        400,
        { uiMessage: { key: "serviceErrors:shortStoryLengthMustBeBetweenAnd", params: { value: String(defaults.shortStoryMinWords), second: String(defaults.shortStoryMaxWords) } } },
      );
    }
    if (form === "long_novel" && (targetWordCount < defaults.longNovelMinWords || targetWordCount > defaults.longNovelMaxWords)) {
      throw new AppError(`长篇目标字数需高于 ${defaults.longNovelMinWords - 1} 字。`, 400, { uiMessage: { key: "serviceErrors:novelLengthMustExceed", params: { value: String(defaults.longNovelMinWords - 1) } } });
    }
  }

  private buildConfirmationResult(
    taskId: string,
    form: NarrativeForm,
    novelId: string,
    productionTaskId: string,
  ): CreationStudioConfirmationResult {
    return {
      taskId,
      novelId,
      productionTaskId,
      narrativeForm: form,
      resumeRoute: form === "short_story"
        ? `/novels/${novelId}/story`
        : this.longNovelLauncher ? `/lab/director/${novelId}` : `/novels/${novelId}/edit`,
    };
  }
}

export const creationStudioService = new CreationStudioService();
