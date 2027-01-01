import { createHash, randomUUID } from "node:crypto";
import type {
  AuditIssue,
  AuditReport,
  ChapterEditorDiagnosticCard,
  ChapterEditorMacroContext,
  ChapterEditorRecommendedTask,
  ChapterEditorWorkspaceResponse,
  StoryPlan,
  StoryStateSnapshot,
  VolumeChapterPlan,
  VolumePlan,
} from "@ai-novel/shared/types/novel";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { resolveModel } from "../../../llm/modelRouter";
import {
  chapterEditorWorkspaceDiagnosisPrompt,
  type ChapterEditorWorkspaceDiagnosisPromptInput,
} from "../../../prompting/prompts/novel/chapterEditor/workspaceDiagnosis.prompts";
import { chapterRedLineTexts } from "../state/chapterRedLines";
import { NovelCoreService } from "../NovelCoreService";
import { NovelVolumeService } from "../volume/NovelVolumeService";
import { readActiveManuscriptChapters } from "../../../modules/novel/manuscript/application/ManuscriptIsolation";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { StyleBindingService } from "../../styleEngine/StyleBindingService";
import { buildWriterStyleContractText } from "../../styleEngine/styleContractText";
import {
  buildAnchorRangeFromParagraphBounds,
  buildCharacterStateSummary,
  buildMustKeepConstraints,
  type BookContractLike,
  buildPaceDirective,
  buildStyleSummary,
  buildWorldConstraintSummary,
  countEditorWords,
  findVolumeLocation,
  normalizeChapterContent,
  parseLooseTextList,
  splitParagraphsWithRanges,
  type ChapterEditorParagraph,
} from "./context";

type LoadedWorkspaceNovel = NonNullable<Awaited<ReturnType<NovelCoreService["getNovelById"]>>>;

export interface ChapterEditorWorkspaceContext {
  novel: LoadedWorkspaceNovel;
  chapter: LoadedWorkspaceNovel["chapters"][number];
  chapterPlan: StoryPlan | null;
  auditReports: AuditReport[];
  latestStateSnapshot: StoryStateSnapshot | null;
  volumes: VolumePlan[];
  normalizedContent: string;
  paragraphs: ChapterEditorParagraph[];
  styleSummary: string;
  chapterSummary: string;
  openAuditIssues: AuditIssue[];
  macroContext: ChapterEditorMacroContext;
}

function toRoleLabel(planRole?: StoryPlan["planRole"] | null): string | null {
  return ({
    setup: "负责建立局面与预期",
    progress: "负责推动目标前进",
    pressure: "负责抬高压迫与难度",
    turn: "负责形成转折或方向变化",
    payoff: "负责兑现前文承诺",
    cooldown: "负责收束余波并转场",
  } as Record<string, string | undefined>)[planRole ?? ""] ?? null;
}

function trimPromptText(text: string, maxLength = 260): string {
  const normalized = text.trim().replace(/\s+/g, " ");
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}…` : normalized;
}

function buildBridgeLabel(chapter: { title?: string | null; expectation?: string | null; summary?: string | null } | null | undefined, fallback: string): string {
  if (!chapter) {
    return fallback;
  }
  const body = chapter.summary?.trim() || chapter.expectation?.trim() || chapter.title?.trim() || "";
  return body || fallback;
}

function buildVolumeChapterBridge(chapter: VolumeChapterPlan | null | undefined, fallback: string): string {
  if (!chapter) {
    return fallback;
  }
  return chapter.summary?.trim()
    || chapter.purpose?.trim()
    || chapter.endingState?.trim()
    || chapter.nextChapterEntryState?.trim()
    || chapter.title?.trim()
    || fallback;
}

function buildChapterSummary(chapter: LoadedWorkspaceNovel["chapters"][number], content: string): string {
  const chapterWithSummary = chapter as LoadedWorkspaceNovel["chapters"][number] & {
    chapterSummary?: { summary?: string | null } | null;
  };
  return chapterWithSummary.chapterSummary?.summary?.trim()
    || chapter.expectation?.trim()
    || content.slice(0, 180)
    || "暂无章节摘要。";
}

function buildActivePlotThreads(
  chapterPlan: StoryPlan | null,
  latestStateSnapshot: StoryStateSnapshot | null,
  volume: VolumePlan | null,
): string[] {
  const fromPlan = parseLooseTextList(chapterPlan?.mustAdvanceJson);
  const fromVolume = volume?.openPayoffs ?? [];
  const fromSnapshot = latestStateSnapshot?.foreshadowStates
    .filter((item) => item.status !== "paid_off")
    .map((item) => item.summary?.trim() || item.title?.trim() || "")
    .filter(Boolean) ?? [];
  return Array.from(new Set([
    ...fromPlan,
    ...fromVolume,
    ...fromSnapshot,
  ])).slice(0, 5);
}

function normalizeSnapshotDates(snapshot: Awaited<ReturnType<NovelCoreService["getLatestStateSnapshot"]>>): StoryStateSnapshot | null {
  if (!snapshot) {
    return null;
  }
  return {
    ...snapshot,
    createdAt: snapshot.createdAt instanceof Date ? snapshot.createdAt.toISOString() : snapshot.createdAt,
    updatedAt: snapshot.updatedAt instanceof Date ? snapshot.updatedAt.toISOString() : snapshot.updatedAt,
    characterStates: snapshot.characterStates.map((state) => ({
      ...state,
      createdAt: state.createdAt instanceof Date ? state.createdAt.toISOString() : state.createdAt,
      updatedAt: state.updatedAt instanceof Date ? state.updatedAt.toISOString() : state.updatedAt,
    })),
    relationStates: snapshot.relationStates.map((state) => ({
      ...state,
      createdAt: state.createdAt instanceof Date ? state.createdAt.toISOString() : state.createdAt,
      updatedAt: state.updatedAt instanceof Date ? state.updatedAt.toISOString() : state.updatedAt,
    })),
    informationStates: snapshot.informationStates.map((state) => ({
      ...state,
      createdAt: state.createdAt instanceof Date ? state.createdAt.toISOString() : state.createdAt,
      updatedAt: state.updatedAt instanceof Date ? state.updatedAt.toISOString() : state.updatedAt,
    })),
    foreshadowStates: snapshot.foreshadowStates.map((state) => ({
      ...state,
      createdAt: state.createdAt instanceof Date ? state.createdAt.toISOString() : state.createdAt,
      updatedAt: state.updatedAt instanceof Date ? state.updatedAt.toISOString() : state.updatedAt,
    })),
  };
}

function mapDiagnosticCard(
  card: {
    sourceIssueId?: string;
    title: string;
    problemSummary: string;
    whyItMatters: string;
    repairGoal?: string;
    repairApproach?: string;
    mustPreserve?: string[];
    recommendedAction: ChapterEditorDiagnosticCard["recommendedAction"];
    recommendedScope: ChapterEditorDiagnosticCard["recommendedScope"];
    paragraphStart?: number | null;
    paragraphEnd?: number | null;
    severity: ChapterEditorDiagnosticCard["severity"];
    sourceTags: string[];
  },
  paragraphs: ChapterEditorParagraph[],
  sourceIssueIds: ReadonlySet<string>,
): ChapterEditorDiagnosticCard {
  const start = card.paragraphStart ?? null;
  const end = card.paragraphEnd ?? start;
  return {
    id: randomUUID(),
    sourceIssueId: card.sourceIssueId && sourceIssueIds.has(card.sourceIssueId) ? card.sourceIssueId : null,
    title: card.title,
    problemSummary: card.problemSummary,
    whyItMatters: card.whyItMatters,
    repairGoal: card.repairGoal,
    repairApproach: card.repairApproach,
    mustPreserve: card.mustPreserve,
    recommendedAction: card.recommendedAction,
    recommendedScope: card.recommendedScope,
    anchorRange: buildAnchorRangeFromParagraphBounds(paragraphs, start, end),
    paragraphLabel: start && end ? (start === end ? `P${start}` : `P${start}-P${end}`) : null,
    severity: card.severity,
    sourceTags: card.sourceTags,
  };
}

function mapRecommendedTask(
  task: {
    title: string;
    summary: string;
    recommendedAction: ChapterEditorRecommendedTask["recommendedAction"];
    recommendedScope: ChapterEditorRecommendedTask["recommendedScope"];
    paragraphStart?: number | null;
    paragraphEnd?: number | null;
  } | undefined,
  cards: ChapterEditorDiagnosticCard[],
  paragraphs: ChapterEditorParagraph[],
): ChapterEditorRecommendedTask | null {
  if (task) {
    const start = task.paragraphStart ?? null;
    const end = task.paragraphEnd ?? start;
    return {
      title: task.title,
      summary: task.summary,
      recommendedAction: task.recommendedAction,
      recommendedScope: task.recommendedScope,
      anchorRange: buildAnchorRangeFromParagraphBounds(paragraphs, start, end),
      paragraphLabel: start && end ? (start === end ? `P${start}` : `P${start}-P${end}`) : null,
    };
  }
  const firstCard = cards[0];
  if (!firstCard) {
    return null;
  }
  return {
    title: firstCard.title,
    summary: firstCard.whyItMatters,
    recommendedAction: firstCard.recommendedAction,
    recommendedScope: firstCard.recommendedScope,
    anchorRange: firstCard.anchorRange ?? null,
    paragraphLabel: firstCard.paragraphLabel ?? null,
  };
}

const WORKSPACE_DIAGNOSIS_CACHE_ARTIFACT_TYPE = "chapter_editor_workspace_diagnosis:v1";
const WORKSPACE_DIAGNOSIS_CACHE_SYNC_MODE = "workspace";
const WORKSPACE_DIAGNOSIS_TIMEOUT_MS = 45_000;

interface CachedWorkspaceDiagnosisPayload {
  version: 1;
  diagnosticCards: ChapterEditorDiagnosticCard[];
  recommendedTask: ChapterEditorRecommendedTask | null;
}

const inFlightWorkspaceDiagnoses = new Map<string, Promise<ChapterEditorWorkspaceResponse>>();

function buildDiagnosisCacheHash(input: {
  promptInput: ChapterEditorWorkspaceDiagnosisPromptInput;
  normalizedContent: string;
  provider?: string | null;
  model?: string | null;
}): string {
  return createHash("sha256")
    .update(JSON.stringify({
      promptId: chapterEditorWorkspaceDiagnosisPrompt.id,
      promptVersion: chapterEditorWorkspaceDiagnosisPrompt.version,
      taskType: chapterEditorWorkspaceDiagnosisPrompt.taskType,
      provider: input.provider ?? null,
      model: input.model ?? null,
      normalizedContent: input.normalizedContent,
      chapterMission: input.promptInput.chapterMission,
      volumePositionLabel: input.promptInput.volumePositionLabel,
      volumePhaseLabel: input.promptInput.volumePhaseLabel,
      paceDirective: input.promptInput.paceDirective,
      previousChapterBridge: input.promptInput.previousChapterBridge,
      nextChapterBridge: input.promptInput.nextChapterBridge,
      activePlotThreads: input.promptInput.activePlotThreads,
      openIssues: input.promptInput.openIssues,
    }))
    .digest("hex");
}

function buildChapterMeta(context: ChapterEditorWorkspaceContext): ChapterEditorWorkspaceResponse["chapterMeta"] {
  return {
    chapterId: context.chapter.id,
    order: context.chapter.order,
    title: context.chapter.title?.trim() || "未命名章节",
    wordCount: countEditorWords(context.normalizedContent),
    openIssueCount: context.openAuditIssues.length,
    styleSummary: context.styleSummary || null,
    updatedAt: context.chapter.updatedAt instanceof Date ? context.chapter.updatedAt.toISOString() : context.chapter.updatedAt,
  };
}

export class ChapterEditorWorkspaceService {
  constructor(
    private readonly core: NovelCoreService = new NovelCoreService(),
    private readonly volumeService: NovelVolumeService = new NovelVolumeService(),
    private readonly promptRunner: typeof runStructuredPrompt = runStructuredPrompt,
  ) {}

  async loadContext(novelId: string, chapterId: string): Promise<ChapterEditorWorkspaceContext> {
    const [novel, volumeWorkspace, chapterPlan, auditReports, latestStateSnapshotRaw, resolvedStyle] = await Promise.all([
      this.core.getNovelById(novelId),
      this.volumeService.getVolumes(novelId).catch(() => null),
      this.core.getChapterPlan(novelId, chapterId).catch(() => null),
      this.core.listChapterAuditReports(novelId, chapterId).catch(() => []),
      this.core.getLatestStateSnapshot(novelId).catch(() => null),
      new StyleBindingService().resolveForGeneration({ novelId, chapterId }).catch(() => null),
    ]);

    if (!novel) {
      throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
    }

    const activeChapters = await readActiveManuscriptChapters(prisma as never, novelId);
    const effectiveChapters = activeChapters
      ? activeChapters.map(item => ({...item, chapterSummary: novel.chapters.find(row => row.id === item.id)?.chapterSummary ?? null}))
      : novel.chapters;
    const chapter = effectiveChapters.find((item) => item.id === chapterId);
    if (!chapter) {
      throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
    }

    let scopedStateSnapshotRaw = latestStateSnapshotRaw;
    if (scopedStateSnapshotRaw?.sourceChapterId && scopedStateSnapshotRaw.sourceChapterId !== chapter.id) {
      const snapshotChapterOrder = effectiveChapters.find((item) => item.id === scopedStateSnapshotRaw!.sourceChapterId)?.order
        ?? (await prisma.chapter.findUnique({
          where: { id: scopedStateSnapshotRaw.sourceChapterId },
          select: { order: true },
        }))?.order
        ?? null;
      if (snapshotChapterOrder !== null && snapshotChapterOrder > chapter.order) {
        scopedStateSnapshotRaw = typeof prisma.storyStateSnapshot?.findFirst === "function"
          ? await prisma.storyStateSnapshot.findFirst({
            where: {
              novelId,
              sourceChapter: { order: { lte: chapter.order } },
            },
            orderBy: [{ sourceChapter: { order: "desc" } }, { updatedAt: "desc" }],
            include: {
              characterStates: true,
              relationStates: true,
              informationStates: true,
              foreshadowStates: true,
            },
          })
          : null;
      }
    }
    const latestStateSnapshot = normalizeSnapshotDates(scopedStateSnapshotRaw);
    const normalizedContent = normalizeChapterContent(chapter.content ?? "");
    const paragraphs = splitParagraphsWithRanges(normalizedContent);
    const volumes = volumeWorkspace?.volumes ?? [];
    const location = findVolumeLocation(volumes, chapter.order);
    const volumeChapters = location.volume?.chapters.slice().sort((left, right) => left.chapterOrder - right.chapterOrder) ?? [];
    const currentVolumeChapter = volumeChapters.find((item) => item.chapterOrder === chapter.order) ?? null;
    const previousVolumeChapter = location.chapterIndex > 0 ? volumeChapters[location.chapterIndex - 1] ?? null : null;
    const nextVolumeChapter = location.chapterIndex >= 0 ? volumeChapters[location.chapterIndex + 1] ?? null : null;
    const effectiveOrder = activeChapters ? effectiveChapters.findIndex((item) => item.id === chapterId) + 1 : chapter.order;
    const previousChapter = activeChapters
      ? effectiveChapters[effectiveOrder - 2] ?? null
      : effectiveChapters.find((item) => item.order === chapter.order - 1) ?? null;
    const nextChapter = activeChapters
      ? effectiveChapters[effectiveOrder] ?? null
      : effectiveChapters.find((item) => item.order === chapter.order + 1) ?? null;
    const baseStyleSummary = buildStyleSummary(novel);
    const compiledStyleContract = buildWriterStyleContractText(
      resolvedStyle?.compiledBlocks?.contract ?? null,
      novel.narrativePov,
    );
    const styleSummary = [baseStyleSummary, compiledStyleContract]
      .filter((item) => Boolean(item && item.trim()))
      .join("\n\n");
    const chapterSummary = buildChapterSummary(chapter, normalizedContent);
    const openAuditIssues = auditReports.flatMap((report) => report.issues.filter((issue) => issue.status === "open"));
    const activePlotThreads = buildActivePlotThreads(chapterPlan, latestStateSnapshot, location.volume);
    const chapterMission = chapterPlan?.objective?.trim()
      || currentVolumeChapter?.purpose?.trim()
      || currentVolumeChapter?.summary?.trim()
      || chapter.expectation?.trim()
      || "当前重点是保证本章继续服务卷内推进。";
    const chapterRoleInVolume = currentVolumeChapter?.purpose?.trim()
      || toRoleLabel(chapterPlan?.planRole)
      || chapterPlan?.phaseLabel?.trim()
      || "负责承接本章在卷内的推进职责。";
    let contract: BookContractLike = novel.bookContract;
    const rules = contract?.scopedAbsoluteRedLines;
    if (contract && rules?.some((rule) => rule.scope !== "whole_book")) {
      const macro = await prisma.storyMacroPlan.findUnique({
        where: { novelId },
        select: { constraintEngineJson: true },
      });
      contract = {
        ...contract,
        absoluteRedLines: chapterRedLineTexts(rules, macro?.constraintEngineJson, effectiveOrder, novel.estimatedChapterCount),
      };
    }
    const macroContext: ChapterEditorMacroContext = {
      chapterRoleInVolume,
      volumeTitle: location.volume?.title?.trim() || "未识别所属卷",
      volumePositionLabel: location.volumePositionLabel,
      volumePhaseLabel: location.volumePhaseLabel,
      paceDirective: buildPaceDirective(location.volumePhaseLabel, novel.pacePreference),
      chapterMission,
      previousChapterBridge: buildVolumeChapterBridge(previousVolumeChapter, buildBridgeLabel(previousChapter, "本章前没有可承接的上一章摘要。")),
      nextChapterBridge: buildVolumeChapterBridge(nextVolumeChapter, buildBridgeLabel(nextChapter, "本章后没有可参考的下一章摘要。")),
      activePlotThreads: activePlotThreads.length > 0 ? activePlotThreads : ["当前没有明确抽取出的主线提醒。"],
      characterStateSummary: buildCharacterStateSummary(latestStateSnapshot),
      worldConstraintSummary: buildWorldConstraintSummary(novel.world),
      mustKeepConstraints: buildMustKeepConstraints(contract, chapterPlan),
    };

    return {
      novel,
      chapter,
      chapterPlan,
      auditReports,
      latestStateSnapshot,
      volumes,
      normalizedContent,
      paragraphs,
      styleSummary,
      chapterSummary,
      openAuditIssues,
      macroContext,
    };
  }

  private async readCachedDiagnosis(
    novelId: string,
    chapterId: string,
    cacheHash: string,
  ): Promise<CachedWorkspaceDiagnosisPayload | null> {
    try {
      const delegate = prisma?.chapterArtifactSyncCheckpoint;
      if (!delegate?.findUnique) return null;
      const row = await delegate.findUnique({
        where: {
          novelId_chapterId_contentHash_artifactType_syncMode: {
            novelId,
            chapterId,
            contentHash: cacheHash,
            artifactType: WORKSPACE_DIAGNOSIS_CACHE_ARTIFACT_TYPE,
            syncMode: WORKSPACE_DIAGNOSIS_CACHE_SYNC_MODE,
          },
        },
        select: { status: true, metadataJson: true },
      });
      if (!row || row.status !== "succeeded" || !row.metadataJson) return null;
      const parsed = JSON.parse(row.metadataJson) as Partial<CachedWorkspaceDiagnosisPayload>;
      if (parsed.version !== 1 || !Array.isArray(parsed.diagnosticCards)) return null;
      return {
        version: 1,
        diagnosticCards: parsed.diagnosticCards,
        recommendedTask: parsed.recommendedTask ?? null,
      };
    } catch {
      return null;
    }
  }

  private async writeCachedDiagnosis(
    novelId: string,
    chapterId: string,
    cacheHash: string,
    payload: CachedWorkspaceDiagnosisPayload,
  ): Promise<void> {
    try {
      const delegate = prisma?.chapterArtifactSyncCheckpoint;
      if (!delegate?.upsert) return;
      const metadataJson = JSON.stringify(payload);
      await delegate.upsert({
        where: {
          novelId_chapterId_contentHash_artifactType_syncMode: {
            novelId,
            chapterId,
            contentHash: cacheHash,
            artifactType: WORKSPACE_DIAGNOSIS_CACHE_ARTIFACT_TYPE,
            syncMode: WORKSPACE_DIAGNOSIS_CACHE_SYNC_MODE,
          },
        },
        create: {
          novelId,
          chapterId,
          contentHash: cacheHash,
          artifactType: WORKSPACE_DIAGNOSIS_CACHE_ARTIFACT_TYPE,
          syncMode: WORKSPACE_DIAGNOSIS_CACHE_SYNC_MODE,
          status: "succeeded",
          sourceType: "chapter_editor",
          sourceStage: "workspace_diagnosis",
          metadataJson,
        },
        update: {
          status: "succeeded",
          metadataJson,
        },
      });
    } catch {
      // Cache persistence must never break chapter editor workspace loading.
    }
  }

  async getWorkspace(
    novelId: string,
    chapterId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<ChapterEditorWorkspaceResponse> {
    const context = await this.loadContext(novelId, chapterId);
    const chapterMeta = buildChapterMeta(context);

    if (!context.normalizedContent.trim() || context.paragraphs.length === 0) {
      return {
        chapterMeta,
        macroContext: context.macroContext,
        diagnosticCards: [],
        recommendedTask: null,
        refreshReason: "当前章节正文为空，先补正文后再由 AI 生成修文建议。",
      };
    }

    const promptInput: ChapterEditorWorkspaceDiagnosisPromptInput = {
      chapterTitle: `第 ${context.chapter.order} 章 · ${context.chapter.title?.trim() || "未命名章节"}`,
      chapterMission: context.macroContext.chapterMission,
      volumePositionLabel: context.macroContext.volumePositionLabel,
      volumePhaseLabel: context.macroContext.volumePhaseLabel,
      paceDirective: context.macroContext.paceDirective,
      previousChapterBridge: context.macroContext.previousChapterBridge,
      nextChapterBridge: context.macroContext.nextChapterBridge,
      activePlotThreads: context.macroContext.activePlotThreads,
      paragraphs: context.paragraphs.map((paragraph) => ({
        index: paragraph.index,
        text: trimPromptText(paragraph.text),
      })),
      openIssues: context.openAuditIssues.slice(0, 8).map((issue) => ({
        id: issue.id,
        severity: issue.severity,
        auditType: issue.auditType,
        code: issue.code,
        evidence: trimPromptText(issue.evidence, 180),
        fixSuggestion: trimPromptText(issue.fixSuggestion, 180),
      })),
    };

    let resolvedModelTag: { provider?: string; model?: string } = {};
    try {
      const resolved = await resolveModel(chapterEditorWorkspaceDiagnosisPrompt.taskType);
      resolvedModelTag = { provider: resolved.provider, model: resolved.model };
    } catch {
      resolvedModelTag = {};
    }

    const cacheHash = buildDiagnosisCacheHash({
      promptInput,
      normalizedContent: context.normalizedContent,
      provider: resolvedModelTag.provider,
      model: resolvedModelTag.model,
    });

    if (!options?.forceRefresh) {
      const cached = await this.readCachedDiagnosis(novelId, chapterId, cacheHash);
      if (cached) {
        return {
          chapterMeta,
          macroContext: context.macroContext,
          diagnosticCards: cached.diagnosticCards,
          recommendedTask: cached.recommendedTask,
          refreshReason: "已复用当前内容版本的章节诊断结果（正文、问题或评审模型变更后自动刷新）。",
        };
      }
    }

    const inFlightKey = `${novelId}:${chapterId}:${cacheHash}`;
    if (!options?.forceRefresh) {
      const existing = inFlightWorkspaceDiagnoses.get(inFlightKey);
      if (existing) {
        return existing;
      }
    }

    const runDiagnosis = async (): Promise<ChapterEditorWorkspaceResponse> => {
      try {
        const result = await this.promptRunner({
          asset: chapterEditorWorkspaceDiagnosisPrompt,
          promptInput,
          options: {
            temperature: 0.2,
            timeoutMs: WORKSPACE_DIAGNOSIS_TIMEOUT_MS,
            novelId,
            chapterId,
            stage: "chapter_editor_workspace_diagnosis",
          },
        });

        const sourceIssueIds = new Set(context.openAuditIssues.map((issue) => issue.id));
        const diagnosticCards = result.output.cards.map((card) => mapDiagnosticCard(card, context.paragraphs, sourceIssueIds));
        const recommendedTask = mapRecommendedTask(result.output.recommendedTask, diagnosticCards, context.paragraphs);

        await this.writeCachedDiagnosis(novelId, chapterId, cacheHash, {
          version: 1,
          diagnosticCards,
          recommendedTask,
        });

        return {
          chapterMeta,
          macroContext: context.macroContext,
          diagnosticCards,
          recommendedTask,
          refreshReason: "已基于本章内容、卷内定位与开放问题实时生成修文建议。",
        };
      } catch (error) {
        console.warn("Failed to generate chapter editor workspace diagnosis.", error);
        return {
          chapterMeta,
          macroContext: context.macroContext,
          diagnosticCards: [],
          recommendedTask: null,
          refreshReason: "AI 暂未完成本章诊断，你仍可先手动定位片段或直接告诉 AI 怎么改。",
        };
      }
    };

    const promise = runDiagnosis().finally(() => {
      if (inFlightWorkspaceDiagnoses.get(inFlightKey) === promise) {
        inFlightWorkspaceDiagnoses.delete(inFlightKey);
      }
    });
    if (!options?.forceRefresh) {
      inFlightWorkspaceDiagnoses.set(inFlightKey, promise);
    }
    return promise;
  }
}
