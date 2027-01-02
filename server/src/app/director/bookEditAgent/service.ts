import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {
  bookEditPlanSchema,
  type ApplyBookEditPlanInput,
  type ApplyBookEditPlanResult,
  type BookEditAgentState,
  type BookEditPlan,
  type BookEditProseReviewItem,
  type BookEditTurn,
  type PrepareBookEditProseReviewInput,
  type SendBookEditMessageInput,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { z } from "zod";
import { prisma } from "../../../db/prisma";
import { runWithLlmUsageTracking } from "../../../llm/usageTracking";
import { AppError } from "../../../middleware/errorHandler";
import { AgentConversationStore, agentReplyLive, recentAgentDiscussion } from "../../../modules/agentConversation";
import {
  AssistantSessionStore,
  buildAssistantScopeKey,
  formatVisionRejectionError,
  normalizeAssistantContextConfig,
  normalizeSessionId,
  parseAssistantScopeKey,
  prepareConversationHistoryWindow,
  resolveAssistantVisionCapability,
  resolveTurnImageDelivery,
  toTurnAttachmentSummaries,
  validateTurnAttachments,
} from "../../../modules/assistantSessions";
import { artifactContentHash, PrismaRunRepository } from "../../../modules/director";
import { assertNovelDirectorVersion } from "../../../modules/novel/director-routing";
import { runStructuredPrompt, streamStructuredPrompt } from "../../../prompting/core/promptRunner";
import { resolveNovelWritingLanguage } from "../../../prompting/execution/writingLanguage";
import { bookEditAgentPrompt } from "../../../prompting/prompts/novel/director/bookEditAgent.prompt";
import { bookEditResearchPrompt } from "../../../prompting/prompts/novel/director/bookEditResearch.prompt";
import { readCharacterEditBoundary } from "../../../services/novel/characters/characterEditBoundary";
import { resolveNovelAssistantAuthorMemoryText } from "../../../services/novel/personalization";
import { drainQueuedBookEdits, executeBookEditOperations } from "./applyPlan";
import { cancelQueuedBookEditBatch, readQueuedBookEditBatches } from "./deferredQueue";
import { prepareWrittenChapterProseReview } from "./proseReviewHandoff";
import { executeBookEditResearchTools } from "./researchTools";
import { loadBookEditSnapshot, renderBookEditSnapshotText, resolveRawOutputToBookEditPlan } from "./snapshot";
import {
  readBookSteeringDirectives,
  removeBookSteeringDirective,
  toggleBookSteeringDirective,
} from "./steeringDirectives";

export function bookEditScopeKey(novelId: string, sessionId?: string | null): string {
  return buildAssistantScopeKey("book_edit", novelId, sessionId);
}

function parsePlan(raw: string | null | undefined): BookEditPlan | null {
  if (!raw?.trim()) return null;
  try {
    const checked = bookEditPlanSchema.safeParse(JSON.parse(raw));
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

export class BookEditAgentService {
  private readonly store: AgentConversationStore;

  constructor(private readonly db: PrismaClient = prisma) {
    this.store = new AgentConversationStore(db);
  }

  async getState(novelId: string, sessionId?: string | null): Promise<BookEditAgentState> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    const normalizedSessionId = normalizeSessionId(sessionId);
    const scopeKey = bookEditScopeKey(novelId, normalizedSessionId);
    const sessionStore = new AssistantSessionStore(this.db);
    const boundary = await readCharacterEditBoundary(this.db, novelId, false);
    let queuedBatches = await readQueuedBookEditBatches(novelId, this.db);

    // Opportunistically drain queued edits whenever the novel is at an idle/safe boundary.
    if (!boundary.reason && queuedBatches.some(batch => batch.status === "queued")) {
      const drained = await drainQueuedBookEdits(novelId);
      queuedBatches = drained.batches;
    }

    const [directives, rows, meta] = await Promise.all([
      readBookSteeringDirectives(novelId, this.db),
      this.store.history(scopeKey),
      sessionStore.readSessionMeta(scopeKey),
    ]);
    const attachmentMap = await sessionStore.readTurnAttachmentsMap(rows.map(row => row.id));

    const turns: BookEditTurn[] = rows.map(row => ({
      id: row.id,
      requestText: row.requestText,
      replyText: row.replyText,
      status: z.enum(["running", "completed", "failed", "interrupted"]).parse(row.status),
      createdAt: row.createdAt.toISOString(),
      plan: parsePlan(row.resultPayloadJson),
      ...(attachmentMap.has(row.id) ? { attachments: attachmentMap.get(row.id) } : {}),
    }));

    return {
      novelId,
      sessionId: normalizedSessionId,
      customTitle: meta?.title ?? null,
      contextConfig: normalizeAssistantContextConfig("book_edit", meta?.contextConfig),
      compressedSummary: meta?.compressedSummary ?? null,
      editBlockedReason: boundary.reason,
      runStatus: boundary.run?.status ?? null,
      directives,
      queuedBatches,
      turns,
    };
  }

  async sendMessage(novelId: string, input: SendBookEditMessageInput): Promise<{ turnId: string }> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    const normalizedSessionId = normalizeSessionId(input.sessionId);
    const scopeKey = bookEditScopeKey(novelId, normalizedSessionId);
    const sessionStore = new AssistantSessionStore(this.db);
    const snapshot = await loadBookEditSnapshot(novelId, this.db);
    const contextVersion = artifactContentHash([
      snapshot.title,
      snapshot.bookContract,
      snapshot.crossStageContext?.bookGoal?.updatedAt ?? null,
      snapshot.directives.length,
      snapshot.characters.length,
      snapshot.volumes.length,
      snapshot.chapterPlans.length,
      snapshot.writtenChapters.length,
      input.attachments?.map(att => att.id) ?? [],
    ]);

    const runRepo = new PrismaRunRepository(this.db);
    const activeRunId = await runRepo.findActiveRunIdByNovel(novelId);
    const activeContract = activeRunId ? await runRepo.getContract(activeRunId) : null;
    const writingLanguage = await resolveNovelWritingLanguage({
      novelId,
      writingLanguage: snapshot.writingLanguage,
    });

    const provider = (input.provider ?? activeContract?.modelConfig?.route) as LLMProvider | undefined;
    const model = input.model ?? activeContract?.modelConfig?.model;

    const { documents, images } = validateTurnAttachments(input.attachments);
    const imageDelivery = images.length > 0
      ? resolveTurnImageDelivery({
        images,
        vision: await resolveAssistantVisionCapability({
          assistantKind: "book_edit",
          novelId,
          provider,
          model,
          db: this.db,
        }),
        imageFallbackMode: input.imageFallbackMode,
      })
      : { promptImages: [], degradedNote: null, visionDegraded: false };

    const existingMeta = await sessionStore.readSessionMeta(scopeKey);
    const contextConfig = input.contextConfig
      ? (await sessionStore.patchSessionMeta("book_edit", scopeKey, { contextConfig: input.contextConfig })).contextConfig!
      : normalizeAssistantContextConfig("book_edit", existingMeta?.contextConfig);
    const includedSections = new Set(contextConfig.includedSections ?? [
      "book_contract", "world", "directives", "characters", "volumes", "chapter_plans", "ledgers", "on_demand_research",
    ]);

    const progressLabel = writingLanguage === "en"
      ? "Reading book settings, outlines, and drafting your change plan…"
      : "正在通读全书设定与大纲，整理可确认的修改方案…";

    const reply = await this.store.startReply(
      {
        scopeKey,
        requestId: input.requestId,
        requestText: input.requestText,
        contextVersion,
      },
      async () => {
        const historyRows = await this.store.history(scopeKey);
        const windowed = await prepareConversationHistoryWindow({
          db: this.db,
          assistantKind: "book_edit",
          scopeKey,
          rows: historyRows,
          contextConfig,
          existingSummary: existingMeta?.compressedSummary ?? null,
          provider,
          model,
          writingLanguage: writingLanguage ?? "zh-CN",
          novelId,
        });
        const history = recentAgentDiscussion(windowed.recentRows).map(item => ({
          requestText: item.author,
          replyText: item.assistant ?? null,
        }));
        const snapshotText = renderBookEditSnapshotText(snapshot, {
          includedSections: contextConfig.includedSections,
          chapterRange: contextConfig.chapterRange,
        });
        const effectiveRequestText = imageDelivery.degradedNote
          ? `${input.requestText}\n\n[Note: ${imageDelivery.degradedNote}]`
          : input.requestText;
        const researchStageLabel = writingLanguage === "en"
          ? "Checking whether chapter prose, foreshadowing, or relations need inspection…"
          : "正在判断是否需要查阅正文、伏笔台账或人物关系…";

        let researchContext = "";
        let inspectedSources: Awaited<ReturnType<typeof executeBookEditResearchTools>>["sources"] = [];

        if (includedSections.has("on_demand_research")) {
          try {
            const researchPlan = await agentReplyLive.during(input.requestId, researchStageLabel, false, itemKey =>
              runWithLlmUsageTracking({ directorNextRunId: activeRunId ?? undefined, novelId, stage: "book_edit_research" }, async () => {
                const res = await runStructuredPrompt({
                  asset: bookEditResearchPrompt,
                  promptInput: {
                    snapshotText,
                    conversationSummary: windowed.summaryText || undefined,
                    documentAttachments: documents.length > 0 ? documents : undefined,
                    history,
                    focusContext: input.focusContext,
                    requestText: effectiveRequestText,
                  },
                  options: {
                    novelId,
                    writingLanguage,
                    provider,
                    model,
                    reasoningEnabled: false,
                    temperature: 0.1,
                    maxTokens: 600,
                    stage: "book_edit_research",
                    itemKey,
                    scope: "book_edit_research",
                    entrypoint: "director_next",
                  },
                });
                return res.output;
              }),
            );

            if (researchPlan.needsResearch && researchPlan.toolCalls.length > 0) {
              const executed = await executeBookEditResearchTools(
                novelId,
                researchPlan.toolCalls,
                writingLanguage,
                { db: this.db },
              );
              researchContext = executed.contextText;
              inspectedSources = executed.sources;
            }
          } catch (error) {
            // Never block the primary edit assistant if optional on-demand research fails.
            console.warn("[book-edit-agent] optional research phase skipped:", error);
          }
        }

        const effectiveProgressLabel = inspectedSources.length > 0
          ? (writingLanguage === "en"
            ? `Inspected ${inspectedSources.map(s => s.label).join(", ")}; drafting your change plan…`
            : `已查阅${inspectedSources.map(s => s.label).join("、")}，正在整理回复与修改方案…`)
          : progressLabel;

        const rawOutput = await agentReplyLive.during(input.requestId, effectiveProgressLabel, true, itemKey =>
          runWithLlmUsageTracking({ directorNextRunId: activeRunId ?? undefined, novelId, stage: "book_edit_agent" }, async () => {
            const authorMemoryText = await resolveNovelAssistantAuthorMemoryText({
              novelId,
              writingLanguage,
              db: this.db,
            });
            const streamed = await streamStructuredPrompt({
              asset: bookEditAgentPrompt,
              promptInput: {
                snapshotText,
                authorMemoryText: authorMemoryText || undefined,
                researchContext: researchContext || undefined,
                conversationSummary: windowed.summaryText || undefined,
                documentAttachments: documents.length > 0 ? documents : undefined,
                imageAttachments: imageDelivery.promptImages.length > 0 ? imageDelivery.promptImages : undefined,
                history,
                focusContext: input.focusContext,
                requestText: effectiveRequestText,
              },
              options: {
                novelId,
                writingLanguage,
                provider,
                model,
                reasoningEnabled: input.reasoningEnabled ?? true,
                temperature: 0.3,
                stage: "book_edit_agent",
                itemKey,
                scope: "book_edit_agent",
                entrypoint: "director_next",
              },
            });
            for await (const _ of streamed.stream) {
              // Drain stream so llmLiveBroker emits output_delta & reasoning_delta to agentReplyLive.
            }
            const result = await streamed.complete;
            return result.output;
          }),
        );

        const plan = resolveRawOutputToBookEditPlan(rawOutput, snapshot, input.requestId, inspectedSources);
        if (rawOutput.operations.length > 0 && (!plan || plan.operations.length < rawOutput.operations.length)) {
          console.warn(
            "[book-edit-agent] some raw operations were filtered out:",
            {
              novelId,
              turnId: input.requestId,
              rawCount: rawOutput.operations.length,
              resolvedCount: plan?.operations.length ?? 0,
              rawTypes: rawOutput.operations.map(op => op.targetType),
            },
          );
        }
        await this.db.$transaction(async tx => {
          await AgentConversationStore.complete(
            tx,
            scopeKey,
            input.requestId,
            plan ? input.requestId : null,
            rawOutput.replyText,
            plan ? JSON.stringify(plan) : undefined,
          );
        });
      },
      error => {
        const visionError = formatVisionRejectionError(error, writingLanguage ?? "zh-CN");
        if (visionError) return visionError;
        return error instanceof AppError ? error.message : "本轮改书分析未完成，可以用这条要求重试。";
      },
    );

    if (input.attachments?.length) {
      await sessionStore.saveTurnAttachments(
        reply.turnId,
        toTurnAttachmentSummaries(input.attachments, imageDelivery.visionDegraded),
      );
    }
    return reply;
  }

  private async resolveTurnScope(novelId: string, turnId: string, sessionId?: string | null): Promise<string> {
    if (sessionId) {
      return bookEditScopeKey(novelId, sessionId);
    }
    const turn = await this.db.agentConversationTurn.findUnique({
      where: { id: turnId },
      select: { scopeKey: true },
    });
    if (turn) {
      const prefix = `["director-book-edit",${JSON.stringify(novelId)}`;
      if (turn.scopeKey === `${prefix}]` || turn.scopeKey.startsWith(`${prefix},`)) {
        return turn.scopeKey;
      }
    }
    return bookEditScopeKey(novelId);
  }

  async turnStatus(novelId: string, turnId: string, sessionId?: string | null): Promise<"running" | "completed" | "failed" | "interrupted"> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    const scopeKey = await this.resolveTurnScope(novelId, turnId, sessionId);
    const turn = await this.db.agentConversationTurn.findFirst({
      where: { scopeKey, id: turnId },
      select: { status: true },
    });
    if (!turn) throw new AppError("找不到这条对话记录。", 404, { uiMessage: { key: "serviceErrors:conversationNotFound" } });
    return z.enum(["running", "completed", "failed", "interrupted"]).parse(turn.status);
  }

  async interruptTurn(novelId: string, turnId: string, sessionId?: string | null): Promise<void> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    const scopeKey = await this.resolveTurnScope(novelId, turnId, sessionId);
    await this.store.stop(scopeKey, turnId, "interrupted", "本轮改书分析已停止。");
    agentReplyLive.end(turnId);
  }

  async applyPlan(novelId: string, input: ApplyBookEditPlanInput): Promise<ApplyBookEditPlanResult> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    const scopeKey = await this.resolveTurnScope(novelId, input.turnId, input.sessionId);
    const resolvedSessionId = input.sessionId ?? parseAssistantScopeKey(scopeKey)?.sessionId;
    return executeBookEditOperations({
      novelId,
      turnId: input.turnId,
      scopeKey,
      sessionId: resolvedSessionId,
      operationIds: input.operationIds,
      mode: input.mode,
      allowMissingDependencies: input.allowMissingDependencies,
    });
  }

  async cancelQueuedBatch(novelId: string, batchId: string) {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    return cancelQueuedBookEditBatch(novelId, batchId, this.db);
  }

  async prepareProseReview(
    novelId: string,
    input: PrepareBookEditProseReviewInput,
  ): Promise<BookEditProseReviewItem[]> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    return prepareWrittenChapterProseReview(novelId, input.impacts, this.db);
  }

  async toggleDirective(novelId: string, directiveId: string, enabled: boolean) {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    return toggleBookSteeringDirective(novelId, directiveId, enabled, this.db);
  }

  async removeDirective(novelId: string, directiveId: string) {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    return removeBookSteeringDirective(novelId, directiveId, this.db);
  }
}

export const bookEditAgentService = new BookEditAgentService();
