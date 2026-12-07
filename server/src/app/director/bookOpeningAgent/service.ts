import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type {
  BookOpeningBrief,
  BookOpeningSessionState,
  BookOpeningSessionSummary,
  BookOpeningTurn,
  BookOpeningTurnPayload,
  LaunchBookOpeningInput,
  LaunchBookOpeningResult,
  SendBookOpeningMessageInput,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import { z } from "zod";
import { prisma } from "../../../db/prisma";
import { runWithLlmUsageTracking } from "../../../llm/usageTracking";
import { AppError } from "../../../middleware/errorHandler";
import { AgentConversationStore, agentReplyLive, recentAgentDiscussion } from "../../../modules/agentConversation";
import { artifactContentHash } from "../../../modules/director";
import { streamStructuredPrompt } from "../../../prompting/core/promptRunner";
import { bookOpeningAgentPrompt } from "../../../prompting/prompts/novel/director/bookOpeningAgent.prompt";
import { getLLMSelectionSettings } from "../../../services/settings/LLMSelectionSettingsService";
import { novelReferenceService } from "../../../services/novel/NovelReferenceService";
import {
  isOpeningBriefLaunchable,
  loadOpeningCatalog,
  mergeBookOpeningBrief,
  parseOpeningTurnPayload,
  renderCurrentBriefText,
  renderOpeningCatalogText,
  type OpeningReferenceBinding,
} from "./brief";
import { launchBookFromOpeningSession } from "./launch";

const SCOPE_PREFIX = '["director-book-opening",';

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
    const rows = await this.db.agentConversationTurn.findMany({
      where: { scopeKey: { startsWith: SCOPE_PREFIX } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 120,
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
      .slice(0, 15)
      .map(item => {
        const title = item.latestPayload?.launchedTitle
          || item.latestPayload?.brief.workingTitle
          || item.firstRequestText.slice(0, 28);
        const previewText = item.latestPayload?.brief.logline
          || item.latestRow.requestText.slice(0, 80);
        return {
          sessionId: item.sessionId,
          title,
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
    const rows = await this.store.history(scopeKey);
    const turns: BookOpeningTurn[] = rows.map(row => ({
      id: row.id,
      requestText: row.requestText,
      replyText: row.replyText,
      status: z.enum(["running", "completed", "failed", "interrupted"]).parse(row.status),
      createdAt: row.createdAt.toISOString(),
      payload: parseOpeningTurnPayload(row.resultPayloadJson),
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
      turns,
      brief: latestPayload?.brief ?? null,
      quickReplies: launchedNovelId ? [] : (latestPayload?.quickReplies ?? []),
      readyToLaunch: Boolean(latestPayload?.readyToLaunch),
      missingNotes: latestPayload?.missingNotes ?? [],
      launchedNovelId,
      launchedTitle,
    };
  }

  async sendMessage(sessionId: string, input: SendBookOpeningMessageInput): Promise<{ turnId: string }> {
    const scopeKey = bookOpeningScopeKey(sessionId);
    const selection = await getLLMSelectionSettings();
    const provider = (input.provider ?? selection?.provider) as LLMProvider | undefined;
    const model = input.model ?? selection?.model;
    if (!provider || !model) {
      throw new AppError("请先在模型设置中选择可用模型，再开始对话开书。", 400);
    }

    const existingRows = await this.store.history(scopeKey);
    let previousBrief: BookOpeningBrief | null = null;
    for (let i = existingRows.length - 1; i >= 0; i -= 1) {
      const payload = parseOpeningTurnPayload(existingRows[i].resultPayloadJson);
      if (payload?.launchedNovelId) {
        throw new AppError("该开书方案已完成立项，请直接进入导演台或新建一场开书对话。", 409);
      }
      if (!previousBrief && payload?.brief) {
        previousBrief = payload.brief;
      }
    }

    const writingLanguage: WritingLanguage = input.writingLanguage ?? previousBrief?.writingLanguage ?? "zh-CN";
    const resolvedReferenceAnalysisId = input.referenceBookAnalysisId !== undefined
      ? (input.referenceBookAnalysisId?.trim() || null)
      : (previousBrief?.referenceBookAnalysisId?.trim() || null);
    const resolvedClosenessMode = input.referenceClosenessMode
      ?? previousBrief?.referenceClosenessMode
      ?? "same_genre_skeleton";

    const explicitDetachReference = input.referenceBookAnalysisId === null || input.referenceBookAnalysisId === "";
    let referenceBinding: OpeningReferenceBinding | null | undefined = explicitDetachReference ? null : undefined;
    let referenceContextText = "";
    if (resolvedReferenceAnalysisId) {
      const [meta, refText] = await Promise.all([
        novelReferenceService.getAnalysisSummaryMeta(resolvedReferenceAnalysisId),
        novelReferenceService.buildFramingReferenceFromAnalysisId(resolvedReferenceAnalysisId, "adaptation"),
      ]);
      if (meta) {
        referenceBinding = {
          analysisId: meta.id,
          title: meta.documentTitle || meta.title,
          closenessMode: resolvedClosenessMode,
        };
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
    }

    const contextVersion = artifactContentHash([
      sessionId,
      existingRows.length,
      writingLanguage,
      previousBrief?.workingTitle ?? "",
      referenceBinding?.analysisId ?? "",
      referenceBinding?.closenessMode ?? "",
    ]);

    const progressLabel = writingLanguage === "en"
      ? "Shaping your story concept and updating the Book Opening Brief…"
      : "正在构思你的开书方向，并同步整理右侧开书方案…";

    return this.store.startReply(
      {
        scopeKey,
        requestId: input.requestId,
        requestText: input.requestText,
        contextVersion,
      },
      async () => {
        const [catalog, historyRows] = await Promise.all([
          loadOpeningCatalog(this.db),
          this.store.history(scopeKey),
        ]);
        const history = recentAgentDiscussion(historyRows).map(item => ({
          requestText: item.author,
          replyText: item.assistant ?? null,
        }));
        const catalogText = renderOpeningCatalogText(catalog, writingLanguage);
        const currentBriefText = renderCurrentBriefText(previousBrief, writingLanguage);

        const rawOutput = await agentReplyLive.during(input.requestId, progressLabel, true, itemKey =>
          runWithLlmUsageTracking({ stage: "book_opening_agent" }, async () => {
            const streamed = await streamStructuredPrompt({
              asset: bookOpeningAgentPrompt,
              promptInput: {
                catalogText,
                currentBriefText,
                referenceContextText: referenceContextText || undefined,
                history,
                requestText: input.requestText,
              },
              options: {
                writingLanguage,
                provider,
                model,
                reasoningEnabled: input.reasoningEnabled ?? true,
                temperature: 0.45,
                stage: "book_opening_agent",
                itemKey,
                scope: "book_opening_agent",
                entrypoint: "director_next",
              },
            });
            for await (const _ of streamed.stream) {
              // Drain stream so llmLiveBroker emits live reply/reasoning deltas.
            }
            const result = await streamed.complete;
            return result.output;
          }),
        );

        const mergedBrief = mergeBookOpeningBrief(
          previousBrief,
          rawOutput.brief,
          catalog,
          writingLanguage,
          referenceBinding,
        );
        const payload: BookOpeningTurnPayload = {
          brief: mergedBrief,
          quickReplies: rawOutput.quickReplies,
          readyToLaunch: rawOutput.readyToLaunch && isOpeningBriefLaunchable(mergedBrief),
          missingNotes: rawOutput.missingNotes,
        };

        await this.db.$transaction(async tx => {
          await AgentConversationStore.complete(
            tx,
            scopeKey,
            input.requestId,
            input.requestId,
            rawOutput.replyText,
            JSON.stringify(payload),
          );
        });
      },
      error => (error instanceof AppError ? error.message : "本轮开书构思未完成，可以用这句话再试一次。"),
    );
  }

  async turnStatus(sessionId: string, turnId: string): Promise<"running" | "completed" | "failed" | "interrupted"> {
    const turn = await this.db.agentConversationTurn.findFirst({
      where: { scopeKey: bookOpeningScopeKey(sessionId), id: turnId },
      select: { status: true },
    });
    if (!turn) throw new AppError("找不到这条开书对话记录。", 404);
    return z.enum(["running", "completed", "failed", "interrupted"]).parse(turn.status);
  }

  async interruptTurn(sessionId: string, turnId: string): Promise<void> {
    await this.store.stop(bookOpeningScopeKey(sessionId), turnId, "interrupted", "本轮开书构思已停止。");
    agentReplyLive.end(turnId);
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
      throw new AppError("还没有生成可开书的方案，请先和 AI 聊一轮你的故事想法。", 400);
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
