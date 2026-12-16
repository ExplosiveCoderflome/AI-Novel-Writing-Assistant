import { formatModelError } from "@ai-novel/shared/errors";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {
  batchStageSummarySettingsSchema,
  type BatchStageSummaryModelOutput,
  type BatchStageSummaryRange,
  type BatchStageSummaryRecord,
  type BatchStageSummarySettings,
  type BatchStageSummaryStoredPayload,
  type DirectorBatchStageSummaryProjection,
} from "@ai-novel/shared/types/director/batchStageSummary";
import { prisma } from "../../../../db/prisma";
import { AppError } from "../../../../middleware/errorHandler";
import { PrismaRunRepository } from "../../../../modules/director";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import type { PromptExecutionOptions } from "../../../../prompting/core/promptTypes";
import {
  batchStageSummaryPrompt,
  type BatchStageSummaryPromptInput,
} from "../../../../prompting/prompts/novel/director/batchStageSummary.prompt";
import { readNovelBookDirector } from "../../../../services/novel/catalog";
import {
  buildBatchStageSummaryScope,
  evaluateBatchStageSummaryFreshness,
  verifySummaryEvidenceQuotes,
  type ActiveBatchChapterSnapshot,
} from "./fingerprint";
import {
  loadActiveWrittenChaptersForNovel,
  loadBatchStageSummaryContext,
} from "./loader";
import {
  persistBatchStageSummaryGuarded,
  readBatchStageSummarySettings,
  readStoredBatchStageSummaries,
  writeBatchStageSummarySettings,
} from "./store";

export type BatchStageSummaryLlmRunner = (input: {
  promptInput: BatchStageSummaryPromptInput;
  options: PromptExecutionOptions;
}) => Promise<BatchStageSummaryModelOutput>;

export interface GenerateBatchStageSummaryInput {
  from: number;
  to: number;
  runId?: string | null;
  triggerMode?: "auto" | "manual";
  provider?: string;
  model?: string;
  temperature?: number;
}

export interface GenerateBatchStageSummaryResult {
  record: BatchStageSummaryRecord | null;
  staleDiscarded: boolean;
  skippedReason: "stale_version" | "existing_completed_same_version" | null;
  deduplicated: boolean;
}

export interface TriggerBatchStageSummaryIfEnabledInput {
  novelId: string;
  runId?: string | null;
  range: BatchStageSummaryRange;
  provider?: string;
  model?: string;
  temperature?: number;
}

export interface TriggerBatchStageSummaryIfEnabledResult {
  triggered: boolean;
  reason: "disabled" | "triggered" | "failed_non_blocking";
  result?: GenerateBatchStageSummaryResult;
  error?: string;
}

const defaultLlmRunner: BatchStageSummaryLlmRunner = async ({ promptInput, options }) => {
  const { output } = await runStructuredPrompt({
    asset: batchStageSummaryPrompt,
    promptInput,
    options,
  });
  return output;
};

const inFlightGenerations = new Map<string, Promise<GenerateBatchStageSummaryResult>>();

function attachFreshness(
  payload: BatchStageSummaryStoredPayload,
  liveActiveChapters: ActiveBatchChapterSnapshot[],
): BatchStageSummaryRecord {
  return {
    ...payload,
    freshness: evaluateBatchStageSummaryFreshness(payload, liveActiveChapters),
  };
}

function normalizeProvider(raw: string | null | undefined): LLMProvider | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === "default") return undefined;
  return trimmed as LLMProvider;
}

function normalizeModel(raw: string | null | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === "default") return undefined;
  return trimmed;
}

async function resolveModelOptions(
  novelId: string,
  input: Pick<GenerateBatchStageSummaryInput, "provider" | "model" | "temperature">,
): Promise<PromptExecutionOptions> {
  let provider = normalizeProvider(input.provider);
  let model = normalizeModel(input.model);

  if (!provider || !model) {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      select: { id: true, directorVersion: true, directorEpoch: true, narrativeForm: true },
    });
    if (novel) {
      const director = await readNovelBookDirector(novel);
      const contract = director ? await new PrismaRunRepository().getContract(director.runId) : null;
      provider = provider ?? normalizeProvider(contract?.modelConfig?.route);
      model = model ?? normalizeModel(contract?.modelConfig?.model);
    }
  }

  return {
    novelId,
    entrypoint: "director_next",
    stage: "batch_stage_summary",
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    temperature: typeof input.temperature === "number" ? input.temperature : 0.2,
  };
}

function formatStageSummaryError(error: unknown): string {
  try {
    const formatted = formatModelError(error);
    if (typeof formatted === "string" && formatted.trim()) {
      return formatted.trim();
    }
  } catch {
    // Fall through to generic Error message extraction.
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return "阶段复盘生成失败，请稍后重试。";
}

export async function readDirectorBatchStageSummary(
  novelId: string,
  options?: { from?: number; to?: number },
): Promise<DirectorBatchStageSummaryProjection> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: { id: true },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404);
  }

  const filterRange =
    typeof options?.from === "number" && typeof options?.to === "number"
      ? { from: options.from, to: options.to }
      : undefined;
  if (filterRange && filterRange.to < filterRange.from) {
    throw new AppError("结束章节不能早于起始章节。", 400);
  }

  const [settings, storedHistory, liveActiveChapters] = await Promise.all([
    readBatchStageSummarySettings(novelId),
    readStoredBatchStageSummaries(novelId, { limit: 20 }),
    loadActiveWrittenChaptersForNovel(novelId),
  ]);

  const history = storedHistory.map((item) => attachFreshness(item, liveActiveChapters));
  const targetScope = filterRange ? buildBatchStageSummaryScope(filterRange) : null;
  const latest = targetScope
    ? history.find((item) => item.scope === targetScope) ?? null
    : history[0] ?? null;

  const availableRange = liveActiveChapters.length > 0
    ? {
        from: liveActiveChapters[0].order,
        to: liveActiveChapters[liveActiveChapters.length - 1].order,
      }
    : null;

  return {
    novelId,
    settings,
    latest,
    history,
    availableRange,
  };
}

export async function updateDirectorBatchStageSummarySettings(
  novelId: string,
  input: unknown,
): Promise<BatchStageSummarySettings> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: { id: true },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404);
  }
  const parsed = batchStageSummarySettingsSchema.parse(input);
  return writeBatchStageSummarySettings(novelId, parsed);
}

export async function generateDirectorBatchStageSummary(
  novelId: string,
  input: GenerateBatchStageSummaryInput,
  deps?: {
    llmRunner?: BatchStageSummaryLlmRunner;
  },
): Promise<GenerateBatchStageSummaryResult> {
  const range: BatchStageSummaryRange = { from: input.from, to: input.to };
  const triggerMode = input.triggerMode ?? "manual";
  const context = await loadBatchStageSummaryContext(novelId, range);

  if (triggerMode === "auto") {
    const existing = (await readStoredBatchStageSummaries(novelId, { range, limit: 1 }))[0] ?? null;
    if (existing && existing.status === "completed" && existing.fingerprint === context.fingerprint) {
      return {
        record: attachFreshness(existing, context.activeChaptersInRange),
        staleDiscarded: false,
        skippedReason: null,
        deduplicated: true,
      };
    }
  }

  const dedupeKey = `${novelId}:${context.scope}:${context.fingerprint}`;

  const existingInFlight = inFlightGenerations.get(dedupeKey);
  if (existingInFlight) {
    const shared = await existingInFlight;
    return {
      ...shared,
      deduplicated: true,
    };
  }

  const llmRunner = deps?.llmRunner ?? defaultLlmRunner;
  const job = (async (): Promise<GenerateBatchStageSummaryResult> => {
    const options = await resolveModelOptions(novelId, input);
    try {
      const rawOutput = await llmRunner({
        promptInput: context.promptInput,
        options,
      });
      const verifiedOutput = verifySummaryEvidenceQuotes(
        rawOutput,
        context.proseByOrder,
        context.validOrders,
      );
      const persisted = await persistBatchStageSummaryGuarded({
        novelId,
        runId: input.runId ?? null,
        range,
        status: "completed",
        triggerMode,
        fingerprint: context.fingerprint,
        chapterHashes: context.chapterHashes,
        chapterOrdersById: context.chapterOrdersById,
        planHashes: context.planHashes,
        coverageNote: context.coverageNote,
        error: null,
        summary: verifiedOutput,
      });

      const liveChapters = await loadActiveWrittenChaptersForNovel(novelId);
      if (!persisted.persisted || !persisted.record) {
        const latestStored = (await readStoredBatchStageSummaries(novelId, { range, limit: 1 }))[0] ?? null;
        return {
          record: latestStored ? attachFreshness(latestStored, liveChapters) : null,
          staleDiscarded: persisted.skippedReason === "stale_version",
          skippedReason: persisted.skippedReason,
          deduplicated: false,
        };
      }

      return {
        record: attachFreshness(persisted.record, liveChapters),
        staleDiscarded: false,
        skippedReason: null,
        deduplicated: false,
      };
    } catch (error) {
      const errorMessage = formatStageSummaryError(error);
      const persistedFailure = await persistBatchStageSummaryGuarded({
        novelId,
        runId: input.runId ?? null,
        range,
        status: "failed",
        triggerMode,
        fingerprint: context.fingerprint,
        chapterHashes: context.chapterHashes,
        chapterOrdersById: context.chapterOrdersById,
        planHashes: context.planHashes,
        coverageNote: context.coverageNote,
        error: errorMessage,
        summary: null,
      }).catch(() => ({
        persisted: false,
        skippedReason: null as "stale_version" | "existing_completed_same_version" | null,
        record: null,
      }));

      const liveChapters = await loadActiveWrittenChaptersForNovel(novelId).catch(() => []);
      if (persistedFailure.persisted && persistedFailure.record) {
        return {
          record: attachFreshness(persistedFailure.record, liveChapters),
          staleDiscarded: false,
          skippedReason: null,
          deduplicated: false,
        };
      }

      const latestStored = (await readStoredBatchStageSummaries(novelId, { range, limit: 1 }).catch(() => []))[0] ?? null;
      return {
        record: latestStored ? attachFreshness(latestStored, liveChapters) : null,
        staleDiscarded: persistedFailure.skippedReason === "stale_version",
        skippedReason: persistedFailure.skippedReason,
        deduplicated: false,
      };
    }
  })();

  inFlightGenerations.set(dedupeKey, job);
  try {
    return await job;
  } finally {
    if (inFlightGenerations.get(dedupeKey) === job) {
      inFlightGenerations.delete(dedupeKey);
    }
  }
}

export async function triggerBatchStageSummaryIfEnabled(
  input: TriggerBatchStageSummaryIfEnabledInput,
  deps?: {
    llmRunner?: BatchStageSummaryLlmRunner;
  },
): Promise<TriggerBatchStageSummaryIfEnabledResult> {
  try {
    const settings = await readBatchStageSummarySettings(input.novelId);
    if (!settings.autoRunOnBatchComplete) {
      return {
        triggered: false,
        reason: "disabled",
      };
    }

    const result = await generateDirectorBatchStageSummary(
      input.novelId,
      {
        from: input.range.from,
        to: input.range.to,
        runId: input.runId ?? null,
        triggerMode: "auto",
        provider: input.provider,
        model: input.model,
        temperature: input.temperature,
      },
      deps,
    );
    return {
      triggered: true,
      reason: "triggered",
      result,
    };
  } catch (error) {
    const message = formatStageSummaryError(error);
    console.warn(
      `[director.batch_stage_summary] non-blocking auto trigger skipped/failed novelId=${input.novelId} range=${input.range.from}-${input.range.to}: ${message}`,
    );
    return {
      triggered: false,
      reason: "failed_non_blocking",
      error: message,
    };
  }
}
