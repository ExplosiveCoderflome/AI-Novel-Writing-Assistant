import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  IndependentReaderChapterMemory,
  IndependentReaderRunResult,
  IndependentReaderSavedMemories,
  ReaderPersonaType,
  ReadingCurvePoint,
  ReadingFatigueDropZone,
} from "@ai-novel/shared/types/novel/independentReader";
import type { UiMessage } from "@ai-novel/shared/types/api";
import { prisma } from "../../../db/prisma";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  independentReaderChapterPrompt,
  readingCurveDiagnosisPrompt,
} from "../../../prompting/prompts/novel/reader/independentReader.prompts";
import { clearDerivedArtifactInvalidation, MAINLINE_BRANCH_ID, readScopedStoryState } from "../context";
import { AppError } from "../../../middleware/errorHandler";
import { verifyReaderEvidenceQuotes } from "./quoteVerification";
import { assertReaderRange, planReaderContinuity } from "./readerContinuity";
import { computeUpstreamChainHash, evaluateReaderMemoryStaleness } from "./readerMemoryStaleness";
import { loadPersistedReaderMemories, persistReaderMemories } from "./readerMemoryStore";

export const INDEPENDENT_READER_DISCLAIMER =
  "本结果由独立 AI 模拟读者仅凭已保存正文生成，用于辅助发现理解偏差与阅读疲劳，不代表真实读者留存率、签约概率或市场表现。";

export const INDEPENDENT_READER_DISCLAIMER_UI_MESSAGE = {
  key: "serviceErrors:independentReaderDisclaimer",
};

export async function readSavedReaderMemories(input: {
  novelId: string;
  persona: ReaderPersonaType;
}): Promise<IndependentReaderSavedMemories> {
  const memories = await loadPersistedReaderMemories(input);
  return {
    novelId: input.novelId,
    persona: input.persona,
    disclaimer: INDEPENDENT_READER_DISCLAIMER,
    disclaimerUiMessage: INDEPENDENT_READER_DISCLAIMER_UI_MESSAGE,
    memories,
    staleChapterOrders: [...new Set(
      memories.filter((memory) => memory.stale).map((memory) => memory.chapterOrder),
    )],
  };
}

export interface RunIndependentReaderInput {
  novelId: string;
  fromChapterOrder?: number;
  toChapterOrder: number;
  persona?: ReaderPersonaType;
  mode?: "d1_mini_cold_read" | "cumulative_chapter_read";
  revisionId?: string;
  branchId?: string;
  /** Previously cached chapter memories; only version-matched entries whose chapter & prior hash match are reused. */
  existingMemories?: IndependentReaderChapterMemory[];
  /** Whether to invoke AI curve diagnosis when >= 3 chapters are present. */
  includeCurveDiagnosis?: boolean;
  /** Read one chapter on its own, without inheriting any prior reading memory. */
  standaloneMode?: boolean;
  allowStandaloneSingleChapter?: boolean;
  provider?: LLMProvider;
  model?: string;
}

/**
 * Independent AI Reader Service (D1 / D1-mini).
 *
 * Hard Guarantees:
 * 1. Reads prose EXCLUSIVELY through `readScopedStoryState({ perspective: "reader" })`
 *    so outline, bookContract, taskSheet, sceneCards, authorIntent, character secrets,
 *    and chapters > `toChapterOrder` NEVER enter the prompt.
 * 2. NEVER writes to chapter prose, audit issues, conflicts, or payoff ledgers. The only write is
 *    the reader's own memory of the current manuscript; historical snapshot reads write nothing.
 * 3. Every quoted evidence snippet is verified deterministically against the exact chapter prose.
 * 4. Cumulative memory is never carried across a chapter without saved prose.
 */
export async function runIndependentReaderColdRead(
  input: RunIndependentReaderInput,
): Promise<IndependentReaderRunResult> {
  const persona: ReaderPersonaType = input.persona ?? "target_reader";
  const mode = input.mode ?? "cumulative_chapter_read";
  const fromOrder = Math.max(1, Math.floor(input.fromChapterOrder ?? 1));
  const toOrder = Math.max(fromOrder, Math.floor(input.toChapterOrder));
  const standalone = Boolean(input.standaloneMode || input.allowStandaloneSingleChapter);
  const historical = Boolean(input.revisionId);
  assertReaderRange({ mode, fromChapterOrder: fromOrder, toChapterOrder: toOrder, standalone });

  const [novelRow, scopedState] = await Promise.all([
    prisma.novel.findUnique({
      where: { id: input.novelId },
      select: { id: true, title: true },
    }),
    readScopedStoryState({
      novelId: input.novelId,
      asOfChapter: toOrder,
      boundary: "after",
      revisionId: input.revisionId,
      branchId: input.branchId,
      perspective: "reader",
      purpose: mode,
    }),
  ]);

  if (input.branchId && input.branchId !== MAINLINE_BRANCH_ID && scopedState.proseChapters.length === 0) {
    throw new AppError("该实验分支没有可试读的正文草案，请改读主线正文。", 400, undefined, {
      uiMessage: { key: "serviceErrors:readerBranchDraftUnavailable" },
    });
  }
  // A snapshot that is missing or holds no prose is the only source of these reasons on a reader read.
  const revisionFailure = scopedState.missingReasonUiMessages?.[0];
  if (historical && scopedState.proseChapters.length === 0 && revisionFailure) {
    throw new AppError("无法读取所选历史版本的正文。", 404, undefined, { uiMessage: revisionFailure });
  }

  const bookTitle = novelRow?.title ?? "未命名作品";
  const continuity = planReaderContinuity({
    proseChapterOrders: scopedState.proseChapters.map((ch) => ch.chapterOrder),
    fromChapterOrder: fromOrder,
    toChapterOrder: toOrder,
    standalone,
  });
  const readableOrders = new Set(continuity.chapterOrdersToRead);
  const chaptersToRead = scopedState.proseChapters.filter((ch) => readableOrders.has(ch.chapterOrder));

  // Check staleness of caller-provided prior memories before deciding what can be reused
  const checkedExisting = evaluateReaderMemoryStaleness(
    (input.existingMemories ?? []).filter((m) => m.persona === persona),
    scopedState.sourceChapterHashes,
  );
  const reusableByOrder = new Map<number, IndependentReaderChapterMemory>();
  for (const mem of checkedExisting) {
    if (!mem.stale) {
      reusableByOrder.set(mem.chapterOrder, mem);
    }
  }

  const chapterMemories: IndependentReaderChapterMemory[] = [];
  const freshMemories: IndependentReaderChapterMemory[] = [];
  let priorMemory: IndependentReaderChapterMemory | null = null;
  let inheritedMemoryChapterOrder: number | undefined;

  const previousChapter = scopedState.proseChapters.find((ch) => ch.chapterOrder === fromOrder - 1);
  if (!standalone && !historical && previousChapter && chaptersToRead.length > 0) {
    const saved = await loadPersistedReaderMemories({ novelId: input.novelId, persona });
    priorMemory = saved.find(
      (memory) => memory.chapterId === previousChapter.chapterId && !memory.standalone && !memory.stale,
    ) ?? null;
    inheritedMemoryChapterOrder = priorMemory?.chapterOrder;
  }

  for (const ch of chaptersToRead) {
    const cached = standalone ? undefined : reusableByOrder.get(ch.chapterOrder);
    if (cached && cached.previousChapterContentHash === (priorMemory?.sourceContentHash ?? null)) {
      chapterMemories.push(cached);
      priorMemory = cached;
      continue;
    }

    const result = await runStructuredPrompt({
      asset: independentReaderChapterPrompt,
      promptInput: {
        bookTitle,
        persona,
        chapterOrder: ch.chapterOrder,
        chapterTitle: ch.title,
        prose: ch.content,
        priorMemorySummary: priorMemory
          ? {
            lastReadChapterOrder: priorMemory.chapterOrder,
            understoodEvents: priorMemory.understoodEvents,
            openQuestions: priorMemory.openQuestions,
            speculationsAndMisunderstandings: priorMemory.speculationsAndMisunderstandings,
          }
          : null,
      },
      options: {
        novelId: input.novelId,
        chapterId: ch.chapterId,
        provider: input.provider,
        model: input.model,
        temperature: 0.3,
      },
    });

    const out = result.output;
    const rawQuotes = [
      ...out.memorableMoments.map((m) => m.exactQuote),
      ...out.observations.map((o) => o.exactQuote),
    ];
    const quoteAudit = verifyReaderEvidenceQuotes({
      chapterId: ch.chapterId,
      chapterOrder: ch.chapterOrder,
      prose: ch.content,
      quotes: rawQuotes,
    });

    const chainStartChapterOrder = priorMemory
      ? priorMemory.chainStartChapterOrder ?? priorMemory.chapterOrder
      : ch.chapterOrder;
    const memory: IndependentReaderChapterMemory = {
      chapterId: ch.chapterId,
      chapterOrder: ch.chapterOrder,
      chapterTitle: ch.title,
      sourceContentHash: ch.contentHash,
      previousChapterContentHash: priorMemory?.sourceContentHash ?? null,
      chainStartChapterOrder,
      upstreamChainHash: computeUpstreamChainHash(
        scopedState.sourceChapterHashes,
        chainStartChapterOrder,
        ch.chapterOrder,
      ),
      ...(standalone ? { standalone: true } : {}),
      persona,
      stale: false,
      understoodEvents: out.understoodEvents,
      openQuestions: out.openQuestions,
      speculationsAndMisunderstandings: out.speculationsAndMisunderstandings,
      characterImpressions: out.characterImpressions,
      memorableMoments: out.memorableMoments,
      emotionalShift: out.emotionalShift,
      fatigueLevel: out.fatigueLevel,
      fatigueReasons: out.fatigueReasons,
      continueReadingInterest: out.continueReadingInterest,
      continueReadingReason: out.continueReadingReason,
      observations: out.observations,
      editorStructuralNotes: out.editorStructuralNotes ?? [],
      verifiedQuotes: quoteAudit.verified,
      rejectedUnverifiedQuotes: quoteAudit.rejected,
    };

    chapterMemories.push(memory);
    freshMemories.push(memory);
    priorMemory = memory;
  }

  if (!historical) {
    await persistReaderMemories(input.novelId, freshMemories);
    if (!standalone && chapterMemories.length > 0) {
      await clearDerivedArtifactInvalidation({
        novelId: input.novelId,
        chapterIds: chapterMemories.map((memory) => memory.chapterId),
        artifactKinds: ["reader_memory"],
      });
    }
  }

  const savedMemories = historical
    ? []
    : await loadPersistedReaderMemories({ novelId: input.novelId, persona });
  // Standalone reads write a separate memory and do not refresh the cumulative one,
  // so they must not hide a stale cumulative reading of the same chapter.
  const refreshedCumulativeOrders = new Set(
    chapterMemories.filter((memory) => !memory.standalone).map((memory) => memory.chapterOrder),
  );
  const staleChapterOrders = [...new Set(
    [...checkedExisting, ...savedMemories.filter((memory) => !memory.standalone)]
      .filter((memory) => memory.stale && !refreshedCumulativeOrders.has(memory.chapterOrder))
      .map((memory) => memory.chapterOrder),
  )].sort((a, b) => a - b);

  const readingCurve: ReadingCurvePoint[] = chapterMemories.map((m) => ({
    chapterOrder: m.chapterOrder,
    chapterId: m.chapterId,
    chapterTitle: m.chapterTitle,
    interestScore: m.continueReadingInterest,
    fatigueLevel: m.fatigueLevel,
    stale: m.stale,
  }));

  const dropZones: ReadingFatigueDropZone[] = [];
  let curveInsufficientDataReason: string | undefined;
  let curveInsufficientDataReasonUiMessage: UiMessage | undefined;

  if (chapterMemories.length < 3) {
    curveInsufficientDataReason = `当前仅有 ${chapterMemories.length} 章独立阅读记录（少于 3 章），不强行绘制趋势曲线或下降区间`;
    curveInsufficientDataReasonUiMessage = {
      key: "serviceErrors:readerCurveInsufficientData",
      params: { chapterCount: chapterMemories.length },
    };
  } else if (input.includeCurveDiagnosis) {
    const proseByOrder = new Map(chaptersToRead.map((c) => [c.chapterOrder, c]));
    const diagResult = await runStructuredPrompt({
      asset: readingCurveDiagnosisPrompt,
      promptInput: {
        bookTitle,
        persona,
        chapterSnapshots: chapterMemories.map((m) => ({
          chapterOrder: m.chapterOrder,
          chapterTitle: m.chapterTitle,
          interestScore: m.continueReadingInterest,
          fatigueLevel: m.fatigueLevel,
          fatigueReasons: m.fatigueReasons,
          openQuestions: m.openQuestions,
          sampleVerifiedQuotes: m.verifiedQuotes.slice(0, 3).map((q) => q.exactQuote),
        })),
      },
      options: {
        novelId: input.novelId,
        provider: input.provider,
        model: input.model,
        temperature: 0.2,
      },
    });

    for (const zone of diagResult.output.dropZones) {
      const inRange = chapterMemories.filter(
        (m) => m.chapterOrder >= zone.startChapterOrder && m.chapterOrder <= zone.endChapterOrder,
      );
      const avgInterest = inRange.length > 0
        ? Math.round(inRange.reduce((sum, m) => sum + m.continueReadingInterest, 0) / inRange.length)
        : 0;
      const verifiedZoneQuotes = [];
      for (const q of zone.evidenceQuotes) {
        const ch = proseByOrder.get(q.chapterOrder);
        if (!ch) continue;
        const checked = verifyReaderEvidenceQuotes({
          chapterId: ch.chapterId,
          chapterOrder: ch.chapterOrder,
          prose: ch.content,
          quotes: [q.exactQuote],
        });
        verifiedZoneQuotes.push(...checked.verified);
      }
      dropZones.push({
        startChapterOrder: zone.startChapterOrder,
        endChapterOrder: zone.endChapterOrder,
        severity: zone.severity,
        averageInterest: avgInterest,
        rootCauses: zone.rootCauses,
        suggestedBookEditBrief: zone.suggestedBookEditBrief,
        verifiedQuotes: verifiedZoneQuotes,
      });
    }
  }

  return {
    novelId: input.novelId,
    persona,
    mode,
    disclaimer: INDEPENDENT_READER_DISCLAIMER,
    disclaimerUiMessage: INDEPENDENT_READER_DISCLAIMER_UI_MESSAGE,
    strictZeroPlanningInput: true,
    blockedSpoilerCategories: scopedState.blockedCategories,
    chapterMemories,
    readingCurve,
    dropZones,
    staleChapterOrders,
    curveInsufficientDataReason,
    curveInsufficientDataReasonUiMessage,
    missingChapterOrders: continuity.missingChapterOrders,
    continuityBlocked: continuity.blockedChapterOrder !== undefined
      || (continuity.missingChapterOrders.length > 0 && continuity.chapterOrdersToRead.length > 0),
    blockedChapterOrder: continuity.blockedChapterOrder,
    continuityWarning: continuity.warning?.fallback,
    continuityWarningUiMessage: continuity.warning?.uiMessage,
    standaloneMode: standalone,
    inheritedMemoryChapterOrder,
    revisionId: input.revisionId,
  };
}
