import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type {
  BookOpeningBrief,
  BookOpeningSessionState,
  BookOpeningSessionSummary,
  BookOpeningTrialPreference,
  BookOpeningTurn,
  BookOpeningTurnPayload,
  CreateBookOpeningTrialSceneInput,
  LaunchBookOpeningInput,
  LaunchBookOpeningResult,
  SendBookOpeningMessageInput,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import { z } from "zod";
import { prisma } from "../../../db/prisma";
import { runWithLlmUsageTracking } from "../../../llm/usageTracking";
import { AppError } from "../../../middleware/errorHandler";
import { AgentConversationStore, agentReplyLive } from "../../../modules/agentConversation";
import {
  AssistantSessionStore,
  formatVisionRejectionError,
  normalizeAssistantContextConfig,
  prepareConversationHistoryWindow,
  resolveAssistantVisionCapability,
  resolveTurnImageDelivery,
  toTurnAttachmentSummaries,
  validateTurnAttachments,
} from "../../../modules/assistantSessions";
import { artifactContentHash } from "../../../modules/director";
import { resolveDefaultLlmRequestTimeoutMs } from "../../../llm/invokeTimeout";
import { streamStructuredPrompt } from "../../../prompting/core/promptRunner";
import { runBookOpeningObservedTurn } from "./turnTelemetry";
import { selectBookOpeningAgentPrompt } from "../../../prompting/prompts/novel/director/bookOpeningAgent.prompt";
import { getLLMSelectionSettings } from "../../../services/settings/LLMSelectionSettingsService";
import { novelReferenceService } from "../../../services/novel/NovelReferenceService";
import { resolvePreBookAssistantAuthorMemoryText } from "../../../services/novel/personalization";
import { buildBookOpeningHistory } from "./history";
import {
  buildOpeningTurnPayload,
  createEmptyOpeningBrief,
  formatBookOpeningTurnFailure,
  loadOpeningCatalog,
  mergeBookOpeningBrief,
  parseOpeningTurnPayload,
  renderCurrentBriefText,
  renderOpeningCatalogText,
} from "./brief";
import type {
  BookEndingOptionsResult,
  SuggestBookEndingOptionsInput,
} from "@ai-novel/shared/types/director/bookGoal";
import {
  buildOpeningBriefBookGoalContext,
  resolveSuppliedEndingIdea,
  suggestBookEndingOptionsFromContext,
} from "../bookGoal";
import { launchBookFromOpeningSession } from "./launch";
import { resolveOpeningReferenceBrief } from "./reference";
import {
  adoptOpeningTrialScene,
  bookOpeningTrialScopeKey,
  clearAdoptedOpeningTrialScene,
  deleteOpeningTrialScene,
  discardAllOpeningTrialScenes,
  listOpeningTrialScenes,
  startOpeningTrialScene,
} from "./trial";

const SCOPE_PREFIX = '["director-book-opening",';
export const BOOK_OPENING_LIST_SESSIONS_LIMIT = 30;

export function bookOpeningScopeKey(sessionId: string): string {
  return JSON.stringify(["director-book-opening", sessionId]);
}

function extractSessionId(scopeKey: string): string | null {
  try {
    const parsed = JSON.parse(scopeKey);
    if (Array.isArray(parsed) && parsed[0] === "director-book-opening" && typeof parsed[1] === "string" && parsed[1].trim()) {
      return parsed[1].trim();
    }
    return null;
  } catch {
    return null;
  }
}

export class BookOpeningAgentService {
  private readonly store: AgentConversationStore;

  constructor(private readonly db: PrismaClient = prisma) {
    this.store = new AgentConversationStore(db);
  }

  async listSessions(): Promise<BookOpeningSessionSummary[]> {
    const sessionStore = new AssistantSessionStore(this.db);
    const [recentScopes, metaMap] = await Promise.all([
      this.db.agentConversationTurn.groupBy({
        by: ["scopeKey"],
        where: { scopeKey: { startsWith: SCOPE_PREFIX } },
        _max: { createdAt: true },
        orderBy: [{ _max: { createdAt: "desc" } }, { scopeKey: "desc" }],
        take: BOOK_OPENING_LIST_SESSIONS_LIMIT,
      }),
      sessionStore.listSessionMetaByPrefix(SCOPE_PREFIX),
    ]);
    const rows = recentScopes.length === 0
      ? []
      : await this.db.agentConversationTurn.findMany({
        where: { scopeKey: { in: recentScopes.map(scope => scope.scopeKey) } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });

    const grouped = new Map<string, {
      sessionId: string;
      turnCount: number;
      latestRow: typeof rows[number];
      latestPayload: BookOpeningTurnPayload | null;
      firstRequestText: string;
    }>();

    for (const row of rows) {
      const sessionId = extractSessionId(row.scopeKey);
      if (!sessionId) continue;
      const payload = parseOpeningTurnPayload(row.resultPayloadJson);
      const existing = grouped.get(sessionId);
      if (!existing) {
        grouped.set(sessionId, {
          sessionId,
          turnCount: 1,
          latestRow: row,
          latestPayload: payload,
          firstRequestText: row.requestText,
        });
      } else {
        existing.turnCount += 1;
        existing.firstRequestText = row.requestText;
        if (!existing.latestPayload && payload) {
          existing.latestPayload = payload;
        }
      }
    }

    return Array.from(grouped.values())
      .map(item => {
        const meta = metaMap.get(bookOpeningScopeKey(item.sessionId));
        const customTitle = meta?.title ?? null;
        const fallbackTitle = item.latestPayload?.launchedTitle
          || item.latestPayload?.brief.workingTitle
          || item.firstRequestText.slice(0, 28);
        const previewText = item.latestPayload?.brief.logline
          || item.latestRow.requestText.slice(0, 80);
        return {
          sessionId: item.sessionId,
          title: customTitle || fallbackTitle,
          customTitle,
          previewText,
          turnCount: item.turnCount,
          readyToLaunch: Boolean(item.latestPayload?.readyToLaunch),
          launchedNovelId: item.latestPayload?.launchedNovelId ?? null,
          referenceBookTitle: item.latestPayload?.brief.referenceBookTitle || null,
          updatedAt: item.latestRow.createdAt.toISOString(),
        };
      });
  }

  async getSession(sessionId: string): Promise<BookOpeningSessionState> {
    const scopeKey = bookOpeningScopeKey(sessionId);
    const sessionStore = new AssistantSessionStore(this.db);
    const [rows, trialState, meta] = await Promise.all([
      this.store.history(scopeKey),
      listOpeningTrialScenes(this.db, sessionId),
      sessionStore.readSessionMeta(scopeKey),
    ]);
    const attachmentMap = await sessionStore.readTurnAttachmentsMap(rows.map(row => row.id));
    const turns: BookOpeningTurn[] = rows.map(row => ({
      id: row.id,
      requestText: row.requestText,
      replyText: row.replyText,
      status: z.enum(["running", "completed", "failed", "interrupted"]).parse(row.status),
      createdAt: row.createdAt.toISOString(),
      payload: parseOpeningTurnPayload(row.resultPayloadJson),
      ...(attachmentMap.has(row.id) ? { attachments: attachmentMap.get(row.id) } : {}),
    }));

    let latestPayload: BookOpeningTurnPayload | null = null;
    let launchedNovelId: string | null = null;
    let launchedTitle: string | null = null;
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      const payload = turns[i].payload;
      if (!payload) continue;
      if (!latestPayload) latestPayload = payload;
      if (!launchedNovelId && payload.launchedNovelId) {
        launchedNovelId = payload.launchedNovelId;
        launchedTitle = payload.launchedTitle ?? payload.brief.workingTitle ?? null;
      }
    }

    return {
      sessionId,
      customTitle: meta?.title ?? null,
      contextConfig: normalizeAssistantContextConfig("book_opening", meta?.contextConfig),
      compressedSummary: meta?.compressedSummary ?? null,
      turns,
      brief: latestPayload?.brief ?? null,
      quickReplies: launchedNovelId ? [] : (latestPayload?.quickReplies ?? []),
      readyToLaunch: Boolean(latestPayload?.readyToLaunch),
      missingNotes: latestPayload?.missingNotes ?? [],
      launchedNovelId,
      launchedTitle,
      trialScenes: trialState.trialScenes,
      adoptedTrialPreference: trialState.adoptedTrialPreference,
    };
  }

  async sendMessage(sessionId: string, input: SendBookOpeningMessageInput): Promise<{ turnId: string }> {
    const scopeKey = bookOpeningScopeKey(sessionId);
    const sessionStore = new AssistantSessionStore(this.db);
    const selection = await getLLMSelectionSettings(this.db, { taskType: "planner" });
    const provider = (input.provider ?? selection?.provider) as LLMProvider | undefined;
    const model = input.model ?? selection?.model;
    if (!provider || !model) {
      throw new AppError("请先在模型设置中选择可用模型，再开始对话开书。", 400, { uiMessage: { key: "serviceErrors:chooseAnAvailableModelInSettingsBeforeStartingABook" } });
    }

    const { documents, images } = validateTurnAttachments(input.attachments);
    const imageDelivery = images.length > 0
      ? resolveTurnImageDelivery({
        images,
        vision: await resolveAssistantVisionCapability({
          assistantKind: "book_opening",
          provider,
          model,
          db: this.db,
        }),
        imageFallbackMode: input.imageFallbackMode,
      })
      : { promptImages: [], degradedNote: null, visionDegraded: false };

    const existingRows = await this.store.history(scopeKey);
    const existingMeta = await sessionStore.readSessionMeta(scopeKey);
    const contextConfig = input.contextConfig
      ? (await sessionStore.patchSessionMeta("book_opening", scopeKey, { contextConfig: input.contextConfig })).contextConfig!
      : normalizeAssistantContextConfig("book_opening", existingMeta?.contextConfig);
    const includedSections = new Set(contextConfig.includedSections ?? ["catalog", "current_brief", "reference_book"]);

    let previousBrief: BookOpeningBrief | null = null;
    for (let i = existingRows.length - 1; i >= 0; i -= 1) {
      const payload = parseOpeningTurnPayload(existingRows[i].resultPayloadJson);
      if (payload?.launchedNovelId) {
        throw new AppError("该开书方案已完成立项，请直接进入导演台或新建一场开书对话。", 409, { uiMessage: { key: "serviceErrors:thisProposalAlreadyBecameABookOpenTheDirectorWorkspace" } });
      }
      if (!previousBrief && payload?.brief) {
        previousBrief = payload.brief;
      }
    }

    const writingLanguage: WritingLanguage = input.writingLanguage ?? previousBrief?.writingLanguage ?? "zh-CN";
    const { brief: referenceBrief, binding: referenceBinding } = await resolveOpeningReferenceBrief(
      previousBrief ?? createEmptyOpeningBrief(writingLanguage),
      input,
    );
    let referenceContextText = "";
    if (referenceBinding && includedSections.has("reference_book")) {
      const refText = await novelReferenceService.buildFramingReferenceFromAnalysisId(referenceBinding.analysisId, "adaptation");
      const resolvedClosenessMode = referenceBinding.closenessMode;
      const closenessLine = writingLanguage === "en"
        ? (resolvedClosenessMode === "structure_only"
          ? "Closeness mode: structure_only (learn structure, hooks, and pacing; genre and plot may diverge freely)."
          : "Closeness mode: same_genre_skeleton (match the reference book's genre track, selling points, and mainline skeleton while replacing characters, setting, and proper nouns).")
        : (resolvedClosenessMode === "structure_only"
          ? "当前贴近方式：structure_only（结构借鉴——学习节奏、钩子机制与叙事写法，题材和剧情可自由发挥）。"
          : "当前贴近方式：same_genre_skeleton（同题仿写——保持同题材赛道、核心卖点与主线阶段骨架，替换为全新人物、世界观与专名）。");
      referenceContextText = [
        `${writingLanguage === "en" ? "Reference Book" : "参考作品"}：${referenceBinding.title}`,
        closenessLine,
        refText ? `\n${refText}` : "",
      ].filter(Boolean).join("\n");
    }

    const contextVersion = artifactContentHash([
      sessionId,
      existingRows.length,
      writingLanguage,
      previousBrief?.workingTitle ?? "",
      referenceBinding?.analysisId ?? "",
      referenceBinding?.closenessMode ?? "",
      documents.map(doc => doc.id),
      images.map(img => img.id),
    ]);

    const progressLabel = writingLanguage === "en"
      ? "Shaping your story concept and updating the Book Opening Brief…"
      : "正在构思你的开书方向，并同步整理右侧开书方案…";

    const result = await this.store.startReply(
      {
        scopeKey,
        requestId: input.requestId,
        requestText: input.requestText,
        contextVersion,
      },
      async (signal) => {
        const catalog = await loadOpeningCatalog(this.db);
        const authorMemoryText = await resolvePreBookAssistantAuthorMemoryText({
          db: this.db,
          writingLanguage,
          genreName: referenceBrief.genreName || null,
          allowedKinds: ["collaboration", "taste", "craft"],
          includeGenreTaggedWhenGenreUnknown: true,
        });
        const windowed = await prepareConversationHistoryWindow({
          db: this.db,
          assistantKind: "book_opening",
          scopeKey,
          rows: existingRows,
          contextConfig,
          existingSummary: existingMeta?.compressedSummary ?? null,
          provider,
          model,
          writingLanguage,
        });
        const history = buildBookOpeningHistory(windowed.recentRows);
        const catalogText = includedSections.has("catalog")
          ? renderOpeningCatalogText(catalog, writingLanguage)
          : (writingLanguage === "en"
            ? "(Catalog omitted by author context setting; leave genreId/primaryStoryModeId null if unsure.)"
            : "（作者在上下文范围中已取消勾选参考题材库；不确定时请将 ID 留空，仅填自然语言名称。）");
        const currentBriefText = includedSections.has("current_brief")
          ? renderCurrentBriefText(previousBrief ? referenceBrief : null, writingLanguage)
          : (writingLanguage === "en"
            ? "(Current brief context omitted by author setting for a fresh pass.)"
            : "（作者已取消勾选当前方案草稿上下文，请按本轮要求构思。）");
        const effectiveRequestText = imageDelivery.degradedNote
          ? `${input.requestText}\n\n[Note: ${imageDelivery.degradedNote}]`
          : input.requestText;

        await agentReplyLive.during(input.requestId, progressLabel, true, itemKey =>
          runBookOpeningObservedTurn(
            { sessionId, turnId: input.requestId, kind: "dialogue", signal, provider, model },
            () => runWithLlmUsageTracking({ stage: "book_opening_agent" }, async () => {
              const streamed = await streamStructuredPrompt({
                asset: selectBookOpeningAgentPrompt(),
                promptInput: {
                  catalogText,
                  currentBriefText,
                  authorMemoryText: authorMemoryText || undefined,
                  referenceContextText: referenceContextText || undefined,
                  conversationSummary: windowed.summaryText || undefined,
                  documentAttachments: documents.length > 0 ? documents : undefined,
                  imageAttachments: imageDelivery.promptImages.length > 0 ? imageDelivery.promptImages : undefined,
                  history,
                  requestText: effectiveRequestText,
                },
                options: {
                  writingLanguage,
                  provider,
                  model,
                  reasoningEnabled: input.reasoningEnabled ?? true,
                  temperature: 0.45,
                  timeoutMs: resolveDefaultLlmRequestTimeoutMs(),
                  signal,
                  stage: "book_opening_agent",
                  taskId: sessionId,
                  itemKey,
                  scope: "book_opening_agent",
                  entrypoint: "director_next",
                },
              });
              for await (const _ of streamed.stream) {
                // Drain stream so llmLiveBroker emits live reply/reasoning deltas.
              }
              const result = await streamed.complete;
              const rawOutput = result.output;
              const mergedBrief = mergeBookOpeningBrief(
                referenceBrief,
                rawOutput.brief,
                catalog,
                writingLanguage,
                referenceBinding,
              );
              const payload = buildOpeningTurnPayload({
                brief: mergedBrief,
                quickReplies: rawOutput.quickReplies,
                readyToLaunch: rawOutput.readyToLaunch,
                missingNotes: rawOutput.missingNotes,
              });
              const replyText = rawOutput.replyText.trim() || (
                writingLanguage === "en"
                  ? "I have updated the Book Opening Brief on the right."
                  : "已为你同步更新右侧的开书方案。"
              );

              // The terminal SSE frame must follow the commit: it tells clients to read this brief.
              await this.db.$transaction(async tx => {
                await AgentConversationStore.complete(
                  tx, scopeKey, input.requestId, input.requestId,
                  replyText, JSON.stringify(payload),
                );
              });
            }),
          ),
        );
      },
      error => {
        console.error("[book-opening-agent] turn failed", {
          sessionId,
          requestId: input.requestId,
          error,
        });
        const visionError = formatVisionRejectionError(error, writingLanguage);
        if (visionError) return visionError;
        return formatBookOpeningTurnFailure(error, writingLanguage);
      },
    );

    if (input.attachments?.length) {
      await sessionStore.saveTurnAttachments(
        result.turnId,
        toTurnAttachmentSummaries(input.attachments, imageDelivery.visionDegraded),
      );
    }
    return result;
  }

  async turnStatus(sessionId: string, turnId: string): Promise<"running" | "completed" | "failed" | "interrupted"> {
    const turn = await this.db.agentConversationTurn.findFirst({
      where: { scopeKey: bookOpeningScopeKey(sessionId), id: turnId },
      select: { status: true },
    });
    if (!turn) throw new AppError("找不到这条开书对话记录。", 404, { uiMessage: { key: "serviceErrors:bookPlanningConversationNotFound" } });
    return z.enum(["running", "completed", "failed", "interrupted"]).parse(turn.status);
  }

  async interruptTurn(sessionId: string, turnId: string): Promise<void> {
    await this.store.stop(bookOpeningScopeKey(sessionId), turnId, "interrupted", "本轮开书构思已停止。");
    agentReplyLive.end(turnId);
  }

  private async readSessionBriefForTrial(sessionId: string): Promise<{
    brief: BookOpeningBrief;
    launchedNovelId: string | null;
  }> {
    const rows = await this.store.history(bookOpeningScopeKey(sessionId));
    let latestBrief: BookOpeningBrief | null = null;
    let launchedNovelId: string | null = null;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const payload = parseOpeningTurnPayload(rows[i].resultPayloadJson);
      if (!payload) continue;
      if (!latestBrief) latestBrief = payload.brief;
      if (!launchedNovelId && payload.launchedNovelId) {
        launchedNovelId = payload.launchedNovelId;
      }
    }
    if (launchedNovelId) {
      throw new AppError("该开书方案已完成立项，请在导演台或新开书会话中继续创作。", 409, { uiMessage: { key: "serviceErrors:thisProposalIsAlreadyAProjectContinueInTheDirector" } });
    }
    if (!latestBrief) {
      throw new AppError("请先和 AI 聊出书名与故事核心，再试写关键场景。", 400, { uiMessage: { key: "serviceErrors:developATitleAndPremiseWithAiBeforeDraftingA" } });
    }
    return { brief: latestBrief, launchedNovelId };
  }

  async createTrialScene(
    sessionId: string,
    input: CreateBookOpeningTrialSceneInput,
  ): Promise<{ trialId: string }> {
    const { brief } = await this.readSessionBriefForTrial(sessionId);
    return startOpeningTrialScene({
      db: this.db,
      store: this.store,
      sessionId,
      brief,
      input,
    });
  }

  async trialTurnStatus(
    sessionId: string,
    trialId: string,
  ): Promise<"running" | "completed" | "failed" | "interrupted"> {
    const turn = await this.db.agentConversationTurn.findFirst({
      where: { scopeKey: bookOpeningTrialScopeKey(sessionId), id: trialId },
      select: { status: true },
    });
    if (!turn) throw new AppError("找不到这条试写记录。", 404, { uiMessage: { key: "serviceErrors:sampleSceneNotFound" } });
    return z.enum(["running", "completed", "failed", "interrupted"]).parse(turn.status);
  }

  async interruptTrialScene(sessionId: string, trialId: string): Promise<void> {
    await this.store.stop(bookOpeningTrialScopeKey(sessionId), trialId, "interrupted", "本次试写已停止。");
    agentReplyLive.end(trialId);
  }

  async adoptTrialScene(
    sessionId: string,
    trialId: string,
  ): Promise<{ adoptedTrialPreference: BookOpeningTrialPreference }> {
    await this.readSessionBriefForTrial(sessionId);
    const adoptedTrialPreference = await adoptOpeningTrialScene(this.db, sessionId, trialId);
    return { adoptedTrialPreference };
  }

  async clearAdoptedTrialScene(sessionId: string): Promise<void> {
    await this.readSessionBriefForTrial(sessionId);
    await clearAdoptedOpeningTrialScene(this.db, sessionId);
  }

  async deleteTrialScene(sessionId: string, trialId: string): Promise<void> {
    await deleteOpeningTrialScene(this.db, sessionId, trialId);
  }

  async discardAllTrialScenes(sessionId: string): Promise<void> {
    await discardAllOpeningTrialScenes(this.db, sessionId);
  }

  async suggestEndingOptions(
    sessionId: string,
    input: SuggestBookEndingOptionsInput,
  ): Promise<BookEndingOptionsResult> {
    const scopeKey = bookOpeningScopeKey(sessionId);
    const rows = await this.store.history(scopeKey);
    let latestBrief: BookOpeningBrief | null = null;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (rows[i].status !== "completed") continue;
      const payload = parseOpeningTurnPayload(rows[i].resultPayloadJson);
      if (payload?.brief) {
        latestBrief = payload.brief;
        break;
      }
    }
    if (!latestBrief || (!latestBrief.workingTitle.trim() && !latestBrief.logline.trim())) {
      throw new AppError("还没有形成开书方案，请先和 AI 聊一轮故事核心，再来推荐结局方向。", 400, {
        uiMessage: { key: "errors:bookOpeningEndingNeedsBrief" },
      });
    }
    if (latestBrief.narrativeForm === "short_story") {
      throw new AppError("短篇故事请直接在短篇创作页控制结尾，无需使用长篇全书目标推荐。", 400, {
        uiMessage: { key: "errors:bookOpeningEndingShortStory" },
      });
    }

    const writingLanguage: WritingLanguage = input.writingLanguage ?? latestBrief.writingLanguage ?? "zh-CN";
    const bookContextText = buildOpeningBriefBookGoalContext(latestBrief, {
      estimatedChapterCount: input.estimatedChapterCount,
      writingLanguage,
    });
    return suggestBookEndingOptionsFromContext({
      bookContextText,
      currentEndingIdea: resolveSuppliedEndingIdea(input.currentEndingIdea, latestBrief.endingDirection),
      writingLanguage,
      provider: input.provider,
      model: input.model,
    });
  }

  async launch(sessionId: string, input: LaunchBookOpeningInput): Promise<LaunchBookOpeningResult> {
    const scopeKey = bookOpeningScopeKey(sessionId);
    const rows = await this.store.history(scopeKey);
    let latestCompletedRow: typeof rows[number] | null = null;
    let latestPayload: BookOpeningTurnPayload | null = null;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (rows[i].status !== "completed") continue;
      const payload = parseOpeningTurnPayload(rows[i].resultPayloadJson);
      if (payload) {
        latestCompletedRow = rows[i];
        latestPayload = payload;
        break;
      }
    }
    if (!latestCompletedRow || !latestPayload) {
      throw new AppError("还没有生成可开书的方案，请先和 AI 聊一轮你的故事想法。", 400, { uiMessage: { key: "serviceErrors:discussYourIdeaWithAiToGetAProposalYou" } });
    }

    const conversationSummary = rows
      .filter(r => r.status === "completed")
      .slice(-6)
      .map(r => r.requestText.trim())
      .filter(Boolean)
      .join(" / ")
      .slice(0, 600);

    return launchBookFromOpeningSession({
      db: this.db,
      sessionId,
      latestCompletedTurnId: latestCompletedRow.id,
      latestPayload,
      conversationSummary,
      overrides: input,
    });
  }
}

export const bookOpeningAgentService = new BookOpeningAgentService();
