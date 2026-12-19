import type { UiMessage } from "@ai-novel/shared/types/api";
import { explainModelError } from "@ai-novel/shared/errors";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {
  MAX_BATCH_STAGE_SUMMARY_SPAN,
  batchStageSummarySettingsSchema,
  normalizeBatchStageSummaryRange,
  type BatchStageSummaryModelOutput,
  type BatchStageSummaryRange,
  type BatchStageSummaryRecord,
  type BatchStageSummarySettings,
  type BatchStageSummaryStoredPayload,
  type DirectorBatchStageSummaryProjection,
} from "@ai-novel/shared/types/director/batchStageSummary";
import { prisma } from "../../../../db/prisma";
import { AppError, publicErrorMessage } from "../../../../middleware/errorHandler";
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
  buildPreviousBoundaryFingerprint,
  evaluateBatchStageSummaryFreshness,
  verifySummaryEvidenceQuotes,
  type ActiveBatchChapterSnapshot,
} from "./fingerprint";
import {
  loadActiveWrittenChapterMeta,
  loadBatchStageSummaryContext,
  loadFreshnessSnapshotsForRecords,
  loadScopedRangeAndBoundaryChapters,
  pickRangeAndPreviousMeta,
  type WrittenActiveChapterMeta,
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
  windowNotice?: string | null;
  originalSpan?: number;
}

export interface GenerateBatchStageSummaryResult {
  record: BatchStageSummaryRecord | null;
  staleDiscarded: boolean;
  skippedReason: "stale_version" | "existing_completed_same_version" | "existing_partial_same_version" | null;
  deduplicated: boolean;
  error: string | null;
  errorUiMessage?: UiMessage;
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
  errorUiMessage?: UiMessage;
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
const inFlightMeta = new Map<string, { novelId: string; scope: string; range: BatchStageSummaryRange }>();

function findActiveInFlight(
  novelId: string,
  filterRange?: BatchStageSummaryRange,
): { inFlight: boolean; inFlightRange: BatchStageSummaryRange | null } {
  const targetScope = filterRange ? buildBatchStageSummaryScope(filterRange) : null;
  for (const entry of inFlightMeta.values()) {
    if (entry.novelId !== novelId) continue;
    if (targetScope && entry.scope !== targetScope) continue;
    return { inFlight: true, inFlightRange: entry.range };
  }
  return { inFlight: false, inFlightRange: null };
}

function attachFreshnessFromScopedMap(
  payload: BatchStageSummaryStoredPayload,
  writtenMeta: WrittenActiveChapterMeta[],
  snapshotsById: Map<string, ActiveBatchChapterSnapshot>,
): BatchStageSummaryRecord {
  const { inRangeIds, previousId } = pickRangeAndPreviousMeta(writtenMeta, payload.range);
  const liveInRange = inRangeIds
    .map((id) => snapshotsById.get(id))
    .filter((item): item is ActiveBatchChapterSnapshot => Boolean(item));
  const livePrevChapter = previousId ? snapshotsById.get(previousId) ?? null : null;
  const livePrevBoundary = buildPreviousBoundaryFingerprint(livePrevChapter);

  return {
    ...payload,
    freshness: evaluateBatchStageSummaryFreshness(payload, liveInRange, livePrevBoundary),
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

function stageSummaryFailure(error: unknown): { error: string; errorUiMessage?: UiMessage } {
  if (!(error instanceof AppError)) {
    const model = explainModelError(error);
    if (model) return { error: `${model.title}。${model.description}`, errorUiMessage: model.uiMessage };
  }
  const { error: message, uiMessage } = publicErrorMessage(
    error instanceof Error && !error.message.trim() ? undefined : error, "阶段复盘生成失败，请稍后重试。", "serviceErrors:batchRecapFailed",
  );
  return { error: message, ...(uiMessage ? { errorUiMessage: uiMessage } : {}) };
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
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }

  const filterRange =
    typeof options?.from === "number" && typeof options?.to === "number"
      ? { from: options.from, to: options.to }
      : undefined;
  if (filterRange && filterRange.to < filterRange.from) {
    throw new AppError("结束章节不能早于起始章节。", 400, { uiMessage: { key: "serviceErrors:theLastChapterMustBeAtOrAfterTheFirst" } });
  }

  // When filterRange is supplied, scope both stored lookup and prose freshness reads strictly to that range.
  const [settings, storedHistory, scopedLatestList, writtenMeta] = await Promise.all([
    readBatchStageSummarySettings(novelId),
    filterRange
      ? Promise.resolve<BatchStageSummaryStoredPayload[]>([])
      : readStoredBatchStageSummaries(novelId, { limit: 20 }),
    filterRange
      ? readStoredBatchStageSummaries(novelId, { range: filterRange, limit: 1 })
      : Promise.resolve<BatchStageSummaryStoredPayload[]>([]),
    loadActiveWrittenChapterMeta(novelId),
  ]);

  const rawLatest = filterRange
    ? (scopedLatestList[0] ?? null)
    : (storedHistory[0] ?? null);

  const recordsToCheck: BatchStageSummaryStoredPayload[] = filterRange
    ? (rawLatest ? [rawLatest] : [])
    : storedHistory;
  const snapshotsById = await loadFreshnessSnapshotsForRecords(
    novelId,
    recordsToCheck,
    writtenMeta,
  );

  const latest = rawLatest
    ? attachFreshnessFromScopedMap(rawLatest, writtenMeta, snapshotsById)
    : null;
  const history = filterRange
    ? (latest ? [latest] : [])
    : storedHistory.map((item) =>
        attachFreshnessFromScopedMap(item, writtenMeta, snapshotsById),
      );

  const availableRange = writtenMeta.length > 0
    ? {
        from: writtenMeta[0].order,
        to: writtenMeta[writtenMeta.length - 1].order,
      }
    : null;
  const activeInFlight = findActiveInFlight(novelId, filterRange);

  return {
    novelId,
    settings,
    latest,
    history,
    availableRange,
    inFlight: activeInFlight.inFlight,
    inFlightRange: activeInFlight.inFlightRange,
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
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }
  const parsed = batchStageSummarySettingsSchema.parse(input);
  return writeBatchStageSummarySettings(novelId, parsed);
}

function buildSupplementInput(
  input: BatchStageSummaryPromptInput,
  prior: BatchStageSummaryModelOutput,
): BatchStageSummaryPromptInput {
  const checked = new Map(prior.chapterChecks.map((item) => [item.chapterOrder, item]));
  return {
    ...input,
    chapters: input.chapters.filter((chapter) => !checked.has(chapter.order)),
    checkedChapters: input.chapters.flatMap(({ order, title, prose }) => {
      const check = checked.get(order);
      return check ? [{
        order, title, alignmentNote: check.alignmentNote, highlightOrGap: check.highlightOrGap,
        opening: prose.slice(0, 180), ending: prose.slice(-180),
      }] : [];
    }),
  };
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
  const context = await loadBatchStageSummaryContext(novelId, range, {
    windowNotice: input.windowNotice ?? null,
    originalSpan: input.originalSpan,
  });

  const existing = (await readStoredBatchStageSummaries(novelId, { range, limit: 1 }))[0] ?? null;
  if (triggerMode === "auto") {
    if (existing && existing.status === "completed" && existing.fingerprint === context.fingerprint) {
      return {
        record: {
          ...existing,
          freshness: evaluateBatchStageSummaryFreshness(
            existing,
            context.activeChaptersInRange,
            context.previousBoundary,
          ),
        },
        staleDiscarded: false,
        skippedReason: null,
        deduplicated: true,
        error: null,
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
      const prior = existing?.status === "partial" && existing.fingerprint === context.fingerprint
        ? existing.summary : null;
      const promptInput = prior ? buildSupplementInput(context.promptInput, prior) : context.promptInput;
      const rawOutput = await llmRunner({ promptInput, options });
      const verifiedOutput = verifySummaryEvidenceQuotes(
        prior ? {
          ...rawOutput,
          chapterChecks: [...prior.chapterChecks, ...rawOutput.chapterChecks],
          transitions: [...rawOutput.transitions, ...prior.transitions],
        } : rawOutput,
        context.proseByOrder,
        context.validOrders,
        context.previousChapterOrder,
      );
      if (verifiedOutput.chapterChecks.length === 0) {
        throw new AppError(
          `模型返回的阶段复盘未覆盖第 ${range.from}-${range.to} 章内的任何有效章节，已拦截无效结果，请重试。`,
          502,
          { uiMessage: { key: "serviceErrors:theReviewCoveredNoValidChaptersInAndWasRejected", params: { value: String(range.from), second: String(range.to) } } },
        );
      }
      if (prior && verifiedOutput.chapterChecks.length <= prior.chapterChecks.length) {
        throw new AppError("本次没有补查到缺少的章节，已保留原复盘。", 502, {
          uiMessage: { key: "serviceErrors:batchRecapNoNewChecks" },
        });
      }
      const persisted = await persistBatchStageSummaryGuarded({
        novelId,
        runId: input.runId ?? null,
        range,
        status: verifiedOutput.chapterChecks.length === context.validOrders.size ? "completed" : "partial",
        triggerMode,
        fingerprint: context.fingerprint,
        chapterHashes: context.chapterHashes,
        chapterOrdersById: context.chapterOrdersById,
        planHashes: context.planHashes,
        previousBoundary: context.previousBoundary,
        coverageNote: context.coverageNote,
        coverageDetails: context.coverageDetails,
        error: null,
        summary: verifiedOutput,
      });

      if (!persisted.persisted || !persisted.record) {
        const [scopedLive, latestStoredList] = await Promise.all([
          loadScopedRangeAndBoundaryChapters(novelId, range),
          readStoredBatchStageSummaries(novelId, { range, limit: 1 }),
        ]);
        const latestStored = latestStoredList[0] ?? null;
        return {
          record: latestStored
            ? {
                ...latestStored,
                freshness: evaluateBatchStageSummaryFreshness(
                  latestStored,
                  scopedLive.chaptersInRange,
                  scopedLive.previousBoundary,
                ),
              }
            : null,
          staleDiscarded: persisted.skippedReason === "stale_version",
          skippedReason: persisted.skippedReason,
          deduplicated: false,
          ...(persisted.skippedReason === "existing_completed_same_version" || persisted.skippedReason === "existing_partial_same_version"
            ? { error: "本次复盘覆盖的章节不全，已保留原复盘。", errorUiMessage: { key: "serviceErrors:batchRecapKeptPrevious" } }
            : { error: null }),
        };
      }

      return {
        record: {
          ...persisted.record,
          freshness: {
            status: "fresh",
            changedChapterOrders: [],
            reason: null,
          },
        },
        staleDiscarded: false,
        skippedReason: null,
        deduplicated: false,
        error: null,
      };
    } catch (error) {
      const failure = stageSummaryFailure(error);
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
        previousBoundary: context.previousBoundary,
        coverageNote: context.coverageNote,
        coverageDetails: context.coverageDetails,
        ...failure,
        summary: null,
      }).catch(() => ({
        persisted: false,
        skippedReason: null as "stale_version" | "existing_completed_same_version" | "existing_partial_same_version" | null,
        record: null,
      }));

      const scopedLive = await loadScopedRangeAndBoundaryChapters(novelId, range).catch(() => ({
        chaptersInRange: [] as ActiveBatchChapterSnapshot[],
        previousChapter: null,
        previousBoundary: null,
      }));
      if (persistedFailure.persisted && persistedFailure.record) {
        return {
          record: {
            ...persistedFailure.record,
            freshness: evaluateBatchStageSummaryFreshness(
              persistedFailure.record,
              scopedLive.chaptersInRange,
              scopedLive.previousBoundary,
            ),
          },
          staleDiscarded: false,
          skippedReason: null,
          deduplicated: false,
          ...failure,
        };
      }

      const latestStored = (await readStoredBatchStageSummaries(novelId, { range, limit: 1 }).catch(() => []))[0] ?? null;
      return {
        record: latestStored
          ? {
              ...latestStored,
              freshness: evaluateBatchStageSummaryFreshness(
                latestStored,
                scopedLive.chaptersInRange,
                scopedLive.previousBoundary,
              ),
            }
          : null,
        staleDiscarded: persistedFailure.skippedReason === "stale_version",
        skippedReason: persistedFailure.skippedReason,
        deduplicated: false,
        ...failure,
      };
    }
  })();

  inFlightGenerations.set(dedupeKey, job);
  inFlightMeta.set(dedupeKey, { novelId, scope: context.scope, range });
  try {
    return await job;
  } finally {
    if (inFlightGenerations.get(dedupeKey) === job) {
      inFlightGenerations.delete(dedupeKey);
      inFlightMeta.delete(dedupeKey);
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

    const normalized = normalizeBatchStageSummaryRange(input.range);
    const effectiveRange = normalized.range;
    const totalSpan = normalized.originalRange.to - normalized.originalRange.from + 1;
    const windowNotice = normalized.clamped
      ? `因本次完成批次共 ${totalSpan} 章（第 ${normalized.originalRange.from}-${normalized.originalRange.to} 章），超过单次复盘上限 ${MAX_BATCH_STAGE_SUMMARY_SPAN} 章，本次自动复盘已按批次末尾窗口覆盖第 ${effectiveRange.from}-${effectiveRange.to} 章。`
      : null;

    const result = await generateDirectorBatchStageSummary(
      input.novelId,
      {
        from: effectiveRange.from,
        to: effectiveRange.to,
        runId: input.runId ?? null,
        triggerMode: "auto",
        provider: input.provider,
        model: input.model,
        temperature: input.temperature,
        windowNotice,
        originalSpan: normalized.clamped ? totalSpan : undefined,
      },
      deps,
    );
    return {
      triggered: true,
      reason: "triggered",
      result,
    };
  } catch (error) {
    const failure = stageSummaryFailure(error);
    console.warn(
      `[director.batch_stage_summary] non-blocking auto trigger skipped/failed novelId=${input.novelId} range=${input.range.from}-${input.range.to}: ${failure.error}`,
    );
    return {
      triggered: false,
      reason: "failed_non_blocking",
      ...failure,
    };
  }
}
