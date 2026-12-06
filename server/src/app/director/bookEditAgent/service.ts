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
import { artifactContentHash, PrismaRunRepository } from "../../../modules/director";
import { assertNovelDirectorVersion } from "../../../modules/novel/director-routing";
import { streamStructuredPrompt } from "../../../prompting/core/promptRunner";
import { resolveNovelWritingLanguage } from "../../../prompting/execution/writingLanguage";
import { bookEditAgentPrompt } from "../../../prompting/prompts/novel/director/bookEditAgent.prompt";
import { readCharacterEditBoundary } from "../../../services/novel/characters/characterEditBoundary";
import { drainQueuedBookEdits, executeBookEditOperations } from "./applyPlan";
import { cancelQueuedBookEditBatch, readQueuedBookEditBatches } from "./deferredQueue";
import { prepareWrittenChapterProseReview } from "./proseReviewHandoff";
import { loadBookEditSnapshot, renderBookEditSnapshotText, resolveRawOutputToBookEditPlan } from "./snapshot";
import {
  readBookSteeringDirectives,
  removeBookSteeringDirective,
  toggleBookSteeringDirective,
} from "./steeringDirectives";

export function bookEditScopeKey(novelId: string): string {
  return JSON.stringify(["director-book-edit", novelId]);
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

  async getState(novelId: string): Promise<BookEditAgentState> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    const scopeKey = bookEditScopeKey(novelId);
    const boundary = await readCharacterEditBoundary(this.db, novelId, false);
    let queuedBatches = await readQueuedBookEditBatches(novelId, this.db);

    // Opportunistically drain queued edits whenever the novel is at an idle/safe boundary.
    if (!boundary.reason && queuedBatches.some(batch => batch.status === "queued")) {
      const drained = await drainQueuedBookEdits(novelId);
      queuedBatches = drained.batches;
    }

    const [directives, rows] = await Promise.all([
      readBookSteeringDirectives(novelId, this.db),
      this.store.history(scopeKey),
    ]);

    const turns: BookEditTurn[] = rows.map(row => ({
      id: row.id,
      requestText: row.requestText,
      replyText: row.replyText,
      status: z.enum(["running", "completed", "failed", "interrupted"]).parse(row.status),
      createdAt: row.createdAt.toISOString(),
      plan: parsePlan(row.resultPayloadJson),
    }));

    return {
      novelId,
      editBlockedReason: boundary.reason,
      runStatus: boundary.run?.status ?? null,
      directives,
      queuedBatches,
      turns,
    };
  }

  async sendMessage(novelId: string, input: SendBookEditMessageInput): Promise<{ turnId: string }> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    const scopeKey = bookEditScopeKey(novelId);
    const snapshot = await loadBookEditSnapshot(novelId, this.db);
    const contextVersion = artifactContentHash([
      snapshot.title,
      snapshot.bookContract,
      snapshot.directives.length,
      snapshot.characters.length,
      snapshot.volumes.length,
      snapshot.chapterPlans.length,
      snapshot.writtenChapters.length,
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
    const progressLabel = writingLanguage === "en"
      ? "Reading book settings, outlines, and drafting your change plan…"
      : "正在通读全书设定与大纲，整理可确认的修改方案…";

    return this.store.startReply(
      {
        scopeKey,
        requestId: input.requestId,
        requestText: input.requestText,
        contextVersion,
      },
      async () => {
        const historyRows = await this.store.history(scopeKey);
        const history = recentAgentDiscussion(historyRows).map(item => ({
          requestText: item.author,
          replyText: item.assistant ?? null,
        }));
        const snapshotText = renderBookEditSnapshotText(snapshot);

        const rawOutput = await agentReplyLive.during(input.requestId, progressLabel, true, itemKey =>
          runWithLlmUsageTracking({ directorNextRunId: activeRunId ?? undefined, novelId, stage: "book_edit_agent" }, async () => {
            const streamed = await streamStructuredPrompt({
              asset: bookEditAgentPrompt,
              promptInput: {
                snapshotText,
                history,
                focusContext: input.focusContext,
                requestText: input.requestText,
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

        const plan = resolveRawOutputToBookEditPlan(rawOutput, snapshot, input.requestId);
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
      error => (error instanceof AppError ? error.message : "本轮改书分析未完成，可以用这条要求重试。"),
    );
  }

  async turnStatus(novelId: string, turnId: string): Promise<"running" | "completed" | "failed" | "interrupted"> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    const turn = await this.db.agentConversationTurn.findFirst({
      where: { scopeKey: bookEditScopeKey(novelId), id: turnId },
      select: { status: true },
    });
    if (!turn) throw new AppError("找不到这条对话记录。", 404);
    return z.enum(["running", "completed", "failed", "interrupted"]).parse(turn.status);
  }

  async interruptTurn(novelId: string, turnId: string): Promise<void> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    await this.store.stop(bookEditScopeKey(novelId), turnId, "interrupted", "本轮改书分析已停止。");
    agentReplyLive.end(turnId);
  }

  async applyPlan(novelId: string, input: ApplyBookEditPlanInput): Promise<ApplyBookEditPlanResult> {
    await assertNovelDirectorVersion(novelId, "v2", undefined, this.db);
    const scopeKey = bookEditScopeKey(novelId);
    const turn = await this.db.agentConversationTurn.findFirst({
      where: { id: input.turnId, scopeKey, status: "completed" },
      select: { resultPayloadJson: true },
    });
    const plan = parsePlan(turn?.resultPayloadJson);
    if (!plan) {
      throw new AppError("找不到可应用的修改方案，请重新生成方案。", 404);
    }
    return executeBookEditOperations({
      novelId,
      turnId: input.turnId,
      scopeKey,
      plan,
      operationIds: input.operationIds,
      mode: input.mode,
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
