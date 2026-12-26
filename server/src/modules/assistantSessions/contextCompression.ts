import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type {
  AssistantCompressedSummary,
  AssistantContextConfig,
  AssistantKind,
} from "@ai-novel/shared/types/assistantEnhancements";
import { runWithLlmUsageTracking } from "../../llm/usageTracking";
import { AppError } from "../../middleware/errorHandler";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import { conversationSummaryPrompt } from "../../prompting/prompts/agent/conversationSummary.prompt";
import { AssistantSessionStore } from "./store";

export interface ConversationRowLike {
  id: string;
  status: string;
  requestText: string;
  replyText: string | null;
}

const ASSISTANT_KIND_LABELS: Record<AssistantKind, { zh: string; en: string }> = {
  book_opening: { zh: "开书助手", en: "Book Opening Assistant" },
  book_edit: { zh: "改书助手", en: "Book Edit Assistant" },
  outline_workbench: { zh: "大纲助手", en: "Outline Assistant" },
};

export function formatCompressedSummaryForPrompt(
  summary: AssistantCompressedSummary | null | undefined,
  writingLanguage: WritingLanguage = "zh-CN",
): string {
  if (!summary?.summaryText?.trim()) return "";
  const isEn = writingLanguage === "en";
  const parts: string[] = [summary.summaryText.trim()];
  if (summary.keyDecisions.length > 0) {
    parts.push(
      isEn ? "Key Decisions:" : "已敲定关键结论：",
      ...summary.keyDecisions.map((item) => `- ${item}`),
    );
  }
  if (summary.openQuestions.length > 0) {
    parts.push(
      isEn ? "Open Questions:" : "待继续确认：",
      ...summary.openQuestions.map((item) => `- ${item}`),
    );
  }
  return parts.join("\n");
}

function resolveSummaryCursor<T extends ConversationRowLike>(
  completed: readonly T[],
  summary: AssistantCompressedSummary | null | undefined,
): {
  cursorIndex: number;
  hasValidCursor: boolean;
  summarizedEnd: number;
  priorCount: number;
} {
  const cursorId = summary?.summarizedUpToTurnId;
  if (!cursorId || !summary) {
    return { cursorIndex: -1, hasValidCursor: false, summarizedEnd: 0, priorCount: 0 };
  }
  const cursorIndex = completed.findIndex((turn) => turn.id === cursorId);
  if (cursorIndex < 0) {
    return { cursorIndex: -1, hasValidCursor: false, summarizedEnd: 0, priorCount: 0 };
  }
  const summarizedEnd = cursorIndex + 1;
  return {
    cursorIndex,
    hasValidCursor: true,
    summarizedEnd,
    priorCount: Math.max(summary.summarizedTurnCount, summarizedEnd),
  };
}

function hasAppSetting(db: Partial<Pick<PrismaClient, "appSetting">>): boolean {
  return Boolean(db && db.appSetting && typeof db.appSetting.findUnique === "function");
}

async function generateCompressedSummary(input: {
  assistantKind: AssistantKind;
  turnsToCompress: readonly ConversationRowLike[];
  previousSummary: AssistantCompressedSummary | null;
  priorTotalSummarizedCount: number;
  provider?: LLMProvider;
  model?: string;
  writingLanguage: WritingLanguage;
  novelId?: string;
}): Promise<AssistantCompressedSummary> {
  const isEn = input.writingLanguage === "en";
  const label = ASSISTANT_KIND_LABELS[input.assistantKind][isEn ? "en" : "zh"];
  const previousText = formatCompressedSummaryForPrompt(input.previousSummary, input.writingLanguage);
  const result = await runWithLlmUsageTracking(
    { novelId: input.novelId, stage: "assistant_history_summary" },
    () => runStructuredPrompt({
      asset: conversationSummaryPrompt,
      promptInput: {
        assistantKindLabel: label,
        previousSummary: previousText || undefined,
        turns: input.turnsToCompress.map((turn) => ({
          requestText: turn.requestText,
          replyText: turn.replyText ? turn.replyText.slice(0, 1200) : null,
        })),
      },
      options: {
        novelId: input.novelId,
        writingLanguage: input.writingLanguage,
        provider: input.provider,
        model: input.model,
        reasoningEnabled: false,
        temperature: 0.2,
        stage: "assistant_history_summary",
        scope: "assistant_sessions",
        entrypoint: "assistant_history_summary",
      },
    }),
  );

  const lastTurn = input.turnsToCompress[input.turnsToCompress.length - 1];
  return {
    summaryText: result.output.summary.trim(),
    keyDecisions: result.output.keyDecisions.slice(0, 8),
    openQuestions: result.output.openQuestions.slice(0, 5),
    summarizedUpToTurnId: lastTurn.id,
    summarizedTurnCount: input.priorTotalSummarizedCount + input.turnsToCompress.length,
    updatedAt: new Date().toISOString(),
  };
}

export async function prepareConversationHistoryWindow<T extends ConversationRowLike>(input: {
  db: Partial<Pick<PrismaClient, "appSetting">>;
  assistantKind: AssistantKind;
  scopeKey: string;
  rows: readonly T[];
  contextConfig: AssistantContextConfig;
  existingSummary: AssistantCompressedSummary | null;
  provider?: LLMProvider;
  model?: string;
  writingLanguage: WritingLanguage;
  novelId?: string;
  allowAutoSummarize?: boolean;
}): Promise<{
  recentRows: T[];
  compressedSummary: AssistantCompressedSummary | null;
  summaryText: string;
}> {
  const completed = input.rows.filter((row) => row.status === "completed");
  const maxHistoryTurns = Math.max(1, input.contextConfig.maxHistoryTurns);
  const overflowEnd = Math.max(0, completed.length - maxHistoryTurns);

  let compressedSummary = input.existingSummary;
  let cursor = resolveSummaryCursor(completed, compressedSummary);
  const canPersist = hasAppSetting(input.db);
  const allowAuto = input.allowAutoSummarize !== false && canPersist && input.contextConfig.autoSummarize;

  if (allowAuto && overflowEnd > cursor.summarizedEnd) {
    const unsummarized = completed.slice(cursor.summarizedEnd, overflowEnd);
    const threshold = Math.max(1, input.contextConfig.summarizeThresholdTurns);
    if (unsummarized.length >= threshold) {
      try {
        const nextSummary = await generateCompressedSummary({
          assistantKind: input.assistantKind,
          turnsToCompress: unsummarized,
          previousSummary: cursor.hasValidCursor ? compressedSummary : null,
          priorTotalSummarizedCount: cursor.priorCount,
          provider: input.provider,
          model: input.model,
          writingLanguage: input.writingLanguage,
          novelId: input.novelId,
        });
        const store = new AssistantSessionStore(input.db);
        await store.patchSessionMeta(input.assistantKind, input.scopeKey, {
          compressedSummary: nextSummary,
        });
        compressedSummary = nextSummary;
        cursor = resolveSummaryCursor(completed, compressedSummary);
      } catch (error) {
        console.warn("[assistant-sessions] auto history summarization skipped:", error);
      }
    }
  }

  const recentStart = Math.max(overflowEnd, cursor.summarizedEnd);
  const recentRows = completed.slice(recentStart);

  return {
    recentRows,
    compressedSummary,
    summaryText: formatCompressedSummaryForPrompt(compressedSummary, input.writingLanguage),
  };
}

export async function compressSessionHistoryNow(input: {
  db: PrismaClient;
  assistantKind: AssistantKind;
  scopeKey: string;
  rows: readonly ConversationRowLike[];
  existingSummary: AssistantCompressedSummary | null;
  keepRecentTurns: number;
  provider?: LLMProvider;
  model?: string;
  writingLanguage: WritingLanguage;
  novelId?: string;
}): Promise<AssistantCompressedSummary> {
  const completed = input.rows.filter((row) => row.status === "completed");
  if (completed.length < 2) {
    throw new AppError("当前会话已完成的对话轮次不足 2 轮，暂时无需压缩摘要。", 400, {
      uiMessage: { key: "serviceErrors:assistantNotEnoughTurnsToCompress" },
    });
  }
  const keepCount = Math.max(1, Math.min(completed.length - 1, input.keepRecentTurns));
  const targetEnd = completed.length - keepCount;
  const cursor = resolveSummaryCursor(completed, input.existingSummary);
  const unsummarized = targetEnd > cursor.summarizedEnd
    ? completed.slice(cursor.summarizedEnd, targetEnd)
    : [];

  if (unsummarized.length === 0) {
    if (cursor.hasValidCursor && input.existingSummary) {
      return input.existingSummary;
    }
    throw new AppError("当前没有新的可压缩历史轮次。", 400, {
      uiMessage: { key: "serviceErrors:assistantNotEnoughTurnsToCompress" },
    });
  }

  const nextSummary = await generateCompressedSummary({
    assistantKind: input.assistantKind,
    turnsToCompress: unsummarized,
    previousSummary: cursor.hasValidCursor ? input.existingSummary : null,
    priorTotalSummarizedCount: cursor.priorCount,
    provider: input.provider,
    model: input.model,
    writingLanguage: input.writingLanguage,
    novelId: input.novelId,
  });

  const store = new AssistantSessionStore(input.db);
  await store.patchSessionMeta(input.assistantKind, input.scopeKey, {
    compressedSummary: nextSummary,
  });
  return nextSummary;
}
