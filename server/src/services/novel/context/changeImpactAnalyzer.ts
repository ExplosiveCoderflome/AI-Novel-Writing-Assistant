import type { UiMessage } from "@ai-novel/shared/types/api";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  ChangeImpactFactualConflict,
  ChangeImpactInvalidationItem,
  ChangeImpactMotivationCandidate,
  ThreeLayerChapterChangeImpactReport,
} from "@ai-novel/shared/types/novel/storyReadScope";
import { prisma } from "../../../db/prisma";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { changeImpactCausalPrompt } from "../../../prompting/prompts/novel/context/historicalContext.prompts";
import { persistDerivedArtifactInvalidation } from "./derivedArtifactInvalidation";
import { computeProseHash } from "./storyStateReader";

export interface AnalyzeChapterChangeImpactInput {
  novelId: string;
  sourceChapterId: string;
  sourceChapterOrder: number;
  previousContent: string;
  nextContent: string;
  changeKind: "edit" | "delete" | "reorder" | "rename" | "undo";
  /** Explicit changed entity/fact/event anchors (e.g., ["青铜钥匙", "救下林母", "旧名阿木"]). */
  changedFactTerms?: string[];
  /** Character names whose motivation or trust arc may depend on the changed chapter. */
  affectedCharacterNames?: string[];
  /** Persist Layer 1 derived-artifact stale markers to ChapterArtifactSyncCheckpoint. */
  persistInvalidation?: boolean;
  /** Optional AI-assisted causal/motivation review via registered PromptAsset `novel.context.change_impact_causal@v1`. */
  enableSemanticCausalAssessment?: boolean;
  provider?: LLMProvider;
  model?: string;
}

function buildQuoteSnippet(content: string, term: string): {
  quote: string;
  startOffset: number;
  endOffset: number;
} | null {
  const index = content.indexOf(term);
  if (index < 0) return null;
  const start = Math.max(0, index - 30);
  const end = Math.min(content.length, index + term.length + 50);
  return {
    quote: content.slice(start, end).replace(/\s+/g, " ").trim(),
    startOffset: start,
    endOffset: end,
  };
}

/**
 * Three-layer chapter change impact analyzer (F4).
 *
 * - Layer 1 (Deterministic): Derived data invalidation scope (summaries, mind snapshots,
 *   timelines, reader memories, RAG chunks for source & downstream chapters). When
 *   `persistInvalidation: true`, writes real `stale` checkpoints to `ChapterArtifactSyncCheckpoint`.
 * - Layer 2 (Evidence-anchored): Downstream chapters directly referencing changed facts/terms,
 *   with exact source quote, offset, and certainty level.
 * - Layer 3 (Narrative / Motivation): Candidate chapters involving affected characters (or
 *   optionally refined by AI via `novel.context.change_impact_causal@v1`), always marked
 *   `needs_review` with `authorDecisionRequired: true` — NEVER silently rewrites downstream prose!
 */
export async function analyzeThreeLayerChapterImpact(
  input: AnalyzeChapterChangeImpactInput,
): Promise<ThreeLayerChapterChangeImpactReport> {
  const previousContentHash = computeProseHash(input.previousContent);
  const nextContentHash = computeProseHash(input.nextContent);
  const factTerms = Array.from(new Set(
    (input.changedFactTerms ?? []).map((t) => t.trim()).filter((t) => t.length >= 2),
  ));
  const charNames = Array.from(new Set(
    (input.affectedCharacterNames ?? []).map((n) => n.trim()).filter((n) => n.length >= 1),
  ));

  const [downstreamChapters, existingSummaries, existingMindSnapshots, existingTimelines] = await Promise.all([
    prisma.chapter.findMany({
      where: {
        novelId: input.novelId,
        order: { gt: input.sourceChapterOrder },
      },
      orderBy: { order: "asc" },
      select: {
        id: true,
        order: true,
        title: true,
        content: true,
      },
    }),
    prisma.chapterSummary.findMany({
      where: {
        novelId: input.novelId,
        chapter: { order: { gte: input.sourceChapterOrder } },
      },
      include: { chapter: { select: { id: true, order: true } } },
    }),
    prisma.characterMindSnapshot.findMany({
      where: {
        novelId: input.novelId,
        sourceChapter: { order: { gte: input.sourceChapterOrder } },
      },
      include: { sourceChapter: { select: { id: true, order: true } } },
    }),
    prisma.characterTimeline.findMany({
      where: {
        novelId: input.novelId,
        chapterOrder: { gte: input.sourceChapterOrder },
      },
      select: { chapterId: true, chapterOrder: true },
    }),
  ]);

  // Layer 1: Deterministic invalidation scope
  const layer1Invalidation: ChangeImpactInvalidationItem[] = [];
  const seenInvalidation = new Set<string>();
  const pushInvalidation = (item: ChangeImpactInvalidationItem) => {
    const key = `${item.artifactKind}:${item.chapterOrder}`;
    if (seenInvalidation.has(key)) return;
    seenInvalidation.add(key);
    layer1Invalidation.push({
      ...item,
      reasonUiMessage: item.reasonUiMessage ?? {
        key: "serviceErrors:derivedArtifactStaleNotice",
        params: { chapterOrder: item.chapterOrder, artifactKind: item.artifactKind },
      },
    });
  };

  pushInvalidation({
    artifactKind: "chapter_summary",
    chapterOrder: input.sourceChapterOrder,
    chapterId: input.sourceChapterId,
    reason: `第 ${input.sourceChapterOrder} 章发生 ${input.changeKind} 变更，本章摘要与检索分块失效`,
  });
  pushInvalidation({
    artifactKind: "rag_chunk",
    chapterOrder: input.sourceChapterOrder,
    chapterId: input.sourceChapterId,
    reason: `第 ${input.sourceChapterOrder} 章原文哈希变更（${previousContentHash} -> ${nextContentHash}），需重建章节向量索引`,
  });
  pushInvalidation({
    artifactKind: "reader_memory",
    chapterOrder: input.sourceChapterOrder,
    chapterId: input.sourceChapterId,
    reason: `从第 ${input.sourceChapterOrder} 章起的独立读者累积记忆已过期，需按新版本重算`,
  });

  for (const s of existingSummaries) {
    if (s.chapter) {
      pushInvalidation({
        artifactKind: "chapter_summary",
        chapterOrder: s.chapter.order,
        chapterId: s.chapter.id,
        reason: `依赖第 ${input.sourceChapterOrder} 章前情的派生摘要需校验或重算`,
      });
    }
  }
  for (const m of existingMindSnapshots) {
    if (m.sourceChapter) {
      pushInvalidation({
        artifactKind: "character_mind_snapshot",
        chapterOrder: m.sourceChapter.order,
        chapterId: m.sourceChapter.id,
        reason: `第 ${m.sourceChapter.order} 章角色认知投影晚于被修改的第 ${input.sourceChapterOrder} 章，已标过期`,
      });
    }
  }
  for (const t of existingTimelines) {
    if (typeof t.chapterOrder === "number") {
      pushInvalidation({
        artifactKind: "character_timeline",
        chapterOrder: t.chapterOrder,
        chapterId: t.chapterId ?? undefined,
        reason: `第 ${t.chapterOrder} 章角色时间线事件需复核前置因果`,
      });
    }
  }

  // Layer 2 & Layer 3: Downstream factual conflicts & motivation review candidates
  const layer2FactualConflicts: ChangeImpactFactualConflict[] = [];
  let layer3MotivationReview: ChangeImpactMotivationCandidate[] = [];
  const affectedOrders = new Set<number>();
  const chapterByOrder = new Map(downstreamChapters.map((ch) => [ch.order, ch]));

  for (const ch of downstreamChapters) {
    const content = ch.content ?? "";
    if (!content.trim()) continue;

    let hitFact = false;
    for (const term of factTerms) {
      const snippet = buildQuoteSnippet(content, term);
      if (!snippet) continue;
      hitFact = true;
      affectedOrders.add(ch.order);
      layer2FactualConflicts.push({
        chapterOrder: ch.order,
        chapterId: ch.id,
        chapterTitle: ch.title,
        matchedTerm: term,
        sourceQuote: snippet.quote,
        startOffset: snippet.startOffset,
        endOffset: snippet.endOffset,
        reason: `第 ${ch.order} 章正文直接引用了第 ${input.sourceChapterOrder} 章变更项“${term}”`,
        certainty: input.changeKind === "delete" || input.changeKind === "rename" ? "high" : "medium",
        suggestedAction: "核对原句事实前提，由作者确认是否进入改书预览调整",
      });
    }

    const matchedCharacters = charNames.filter((name) => content.includes(name));
    if (matchedCharacters.length > 0) {
      affectedOrders.add(ch.order);
      layer3MotivationReview.push({
        chapterOrder: ch.order,
        chapterId: ch.id,
        chapterTitle: ch.title,
        relatedCharacters: matchedCharacters,
        reason: hitFact
          ? `第 ${ch.order} 章既命中变更事实，又涉及相关角色（${matchedCharacters.join("、")}），需复核动机与立场连贯性`
          : `第 ${ch.order} 章出现受影响角色（${matchedCharacters.join("、")}），未发现直接事实冲突但需复核人物动机与信任关系`,
        certainty: hitFact ? "medium" : "low",
        assessmentSource: "literal_candidate",
        status: "needs_review",
        authorDecisionRequired: true,
      });
    }
  }

  // Optional Layer 3 AI causal & motivation review via registered PromptAsset
  if (input.enableSemanticCausalAssessment && layer3MotivationReview.length > 0) {
    try {
      const candidates = layer3MotivationReview.slice(0, 12).map((item) => {
        const ch = chapterByOrder.get(item.chapterOrder);
        return {
          chapterOrder: item.chapterOrder,
          chapterTitle: item.chapterTitle,
          excerpt: (ch?.content ?? "").slice(0, 1000),
        };
      });
      const aiRes = await runStructuredPrompt({
        asset: changeImpactCausalPrompt,
        promptInput: {
          sourceChapterOrder: input.sourceChapterOrder,
          changeKind: input.changeKind,
          previousExcerpt: input.previousContent.slice(0, 1200),
          nextExcerpt: input.nextContent.slice(0, 1200),
          changedFactTerms: factTerms,
          affectedCharacterNames: charNames,
          candidateChapters: candidates,
        },
        options: {
          novelId: input.novelId,
          chapterId: input.sourceChapterId,
          provider: input.provider,
          model: input.model,
          temperature: 0.2,
        },
      });
      const assessmentsByOrder = new Map(aiRes.output.assessments.map((a) => [a.chapterOrder, a]));
      const nextLayer3: ChangeImpactMotivationCandidate[] = [];
      for (const candidate of layer3MotivationReview) {
        const assessed = assessmentsByOrder.get(candidate.chapterOrder);
        if (!assessed) {
          nextLayer3.push(candidate);
          continue;
        }
        if (!assessed.isAffected) {
          // Only drop from affectedOrders if this chapter has no Layer 2 direct factual conflict
          if (!layer2FactualConflicts.some((c) => c.chapterOrder === candidate.chapterOrder)) {
            affectedOrders.delete(candidate.chapterOrder);
          }
          continue;
        }
        nextLayer3.push({
          ...candidate,
          relatedCharacters: assessed.relatedCharacters.length > 0
            ? assessed.relatedCharacters
            : candidate.relatedCharacters,
          reason: assessed.causalReason,
          certainty: assessed.certainty,
          suggestedAction: assessed.suggestedAction,
          assessmentSource: "ai_causal_review",
          status: "needs_review",
          authorDecisionRequired: true,
        });
      }
      layer3MotivationReview = nextLayer3;
    } catch (error) {
      console.warn("[change-impact] AI causal review degraded to literal candidates", {
        novelId: input.novelId,
        sourceChapterOrder: input.sourceChapterOrder,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // Mark reader_memory stale for downstream chapters that are affected
  for (const order of affectedOrders) {
    const ch = chapterByOrder.get(order);
    pushInvalidation({
      artifactKind: "reader_memory",
      chapterOrder: order,
      chapterId: ch?.id,
      reason: `受第 ${input.sourceChapterOrder} 章改动传导影响，第 ${order} 章读者理解需标脏待重读`,
    });
  }

  const unchangedDownstreamChapterCount = Math.max(0, downstreamChapters.length - affectedOrders.size);
  const notes: string[] = [
    "本分析仅输出失效范围、事实冲突证据与待复核建议，绝不静默改写任何后文正文。",
  ];
  const noteUiMessages: UiMessage[] = [
    { key: "serviceErrors:changeImpactReadOnlyNote" },
  ];
  if (factTerms.length === 0 && charNames.length === 0 && downstreamChapters.length > 0) {
    notes.push("未提供具体变更词或角色名，已保守标出第一层派生数据失效范围；后文叙事影响需人工或改书助手进一步复核。");
    noteUiMessages.push({ key: "serviceErrors:changeImpactMissingTermsNote" });
  }

  const report: ThreeLayerChapterChangeImpactReport = {
    novelId: input.novelId,
    sourceChapterId: input.sourceChapterId,
    sourceChapterOrder: input.sourceChapterOrder,
    previousContentHash,
    nextContentHash,
    changeKind: input.changeKind,
    scannedDownstreamChapterCount: downstreamChapters.length,
    unchangedDownstreamChapterCount,
    layer1Invalidation,
    layer2FactualConflicts,
    layer3MotivationReview,
    notes,
    noteUiMessages,
  };

  if (input.persistInvalidation) {
    const { persistedCount } = await persistDerivedArtifactInvalidation(report);
    report.persistedInvalidationCount = persistedCount;
  } else {
    // Preview / dry-run paths must never leave this ambiguous — authors and tests
    // rely on an explicit zero meaning "analyzed but not written to the ledger".
    report.persistedInvalidationCount = 0;
  }

  return report;
}
