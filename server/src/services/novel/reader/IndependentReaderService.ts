import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  IndependentReaderChapterMemory,
  IndependentReaderRunResult,
  ReaderPersonaType,
  ReadingCurvePoint,
  ReadingFatigueDropZone,
} from "@ai-novel/shared/types/novel/independentReader";
import { prisma } from "../../../db/prisma";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  independentReaderChapterPrompt,
  readingCurveDiagnosisPrompt,
} from "../../../prompting/prompts/novel/reader/independentReader.prompts";
import { clearDerivedArtifactInvalidation, readScopedStoryState } from "../context";
import { verifyReaderEvidenceQuotes } from "./quoteVerification";

export const INDEPENDENT_READER_DISCLAIMER =
  "本结果由独立 AI 模拟读者仅凭已保存正文生成，用于辅助发现理解偏差与阅读疲劳，不代表真实读者留存率、签约概率或市场表现。";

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
  provider?: LLMProvider;
  model?: string;
}

/**
 * Checks whether a previously saved chapter memory is still valid against current chapter hashes.
 * If chapter N-1 or chapter N prose changed, chapter N memory is marked stale!
 */
export function evaluateReaderMemoryStaleness(
  memories: IndependentReaderChapterMemory[],
  currentChapterHashes: Record<number, string>,
): IndependentReaderChapterMemory[] {
  let upstreamChanged = false;
  return memories
    .slice()
    .sort((a, b) => a.chapterOrder - b.chapterOrder)
    .map((mem) => {
      const currentHash = currentChapterHashes[mem.chapterOrder];
      if (!currentHash) {
        upstreamChanged = true;
        return {
          ...mem,
          stale: true,
          staleReason: `第 ${mem.chapterOrder} 章正文缺失或已移除，该章阅读记忆已过期`,
        };
      }
      if (mem.sourceContentHash !== currentHash) {
        upstreamChanged = true;
        return {
          ...mem,
          stale: true,
          staleReason: `第 ${mem.chapterOrder} 章正文内容已修改（${mem.sourceContentHash} -> ${currentHash}），需重新冷读`,
        };
      }
      if (upstreamChanged) {
        return {
          ...mem,
          stale: true,
          staleReason: `前序章节正文已修改，第 ${mem.chapterOrder} 章的累积阅读记忆已过期，建议从变更章起重新阅读或单章重读`,
        };
      }
      return { ...mem, stale: false, staleReason: undefined };
    });
}

/**
 * Independent AI Reader Service (D1 / D1-mini).
 *
 * Hard Guarantees:
 * 1. Reads prose EXCLUSIVELY through `readScopedStoryState({ perspective: "reader" })`
 *    so outline, bookContract, taskSheet, sceneCards, authorIntent, character secrets,
 *    and chapters > `toChapterOrder` NEVER enter the prompt.
 * 2. Strictly read-only: NEVER writes to chapter prose, audit issues, conflicts, or payoff ledgers.
 * 3. Every quoted evidence snippet is verified deterministically against the exact chapter prose.
 */
export async function runIndependentReaderColdRead(
  input: RunIndependentReaderInput,
): Promise<IndependentReaderRunResult> {
  const persona: ReaderPersonaType = input.persona ?? "target_reader";
  const mode = input.mode ?? "cumulative_chapter_read";
  const fromOrder = Math.max(1, Math.floor(input.fromChapterOrder ?? 1));
  const toOrder = Math.max(fromOrder, Math.floor(input.toChapterOrder));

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

  const bookTitle = novelRow?.title ?? "未命名作品";
  const chaptersToRead = scopedState.proseChapters.filter(
    (ch) => ch.chapterOrder >= fromOrder && ch.chapterOrder <= toOrder,
  );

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
  let priorMemory: IndependentReaderChapterMemory | null = null;

  for (const ch of chaptersToRead) {
    const cached = reusableByOrder.get(ch.chapterOrder);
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

    const memory: IndependentReaderChapterMemory = {
      chapterId: ch.chapterId,
      chapterOrder: ch.chapterOrder,
      chapterTitle: ch.title,
      sourceContentHash: ch.contentHash,
      previousChapterContentHash: priorMemory?.sourceContentHash ?? null,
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
    priorMemory = memory;
  }

  if (chapterMemories.length > 0) {
    await clearDerivedArtifactInvalidation({
      novelId: input.novelId,
      chapterIds: chapterMemories.map((memory) => memory.chapterId),
      artifactKinds: ["reader_memory"],
    });
  }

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

  if (chapterMemories.length < 3) {
    curveInsufficientDataReason = `当前仅有 ${chapterMemories.length} 章独立阅读记录（少于 3 章），不强行绘制趋势曲线或下降区间`;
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
    strictZeroPlanningInput: true,
    blockedSpoilerCategories: scopedState.blockedCategories,
    chapterMemories,
    readingCurve,
    dropZones,
    staleChapterOrders: checkedExisting.filter((m) => m.stale).map((m) => m.chapterOrder),
    curveInsufficientDataReason,
  };
}
