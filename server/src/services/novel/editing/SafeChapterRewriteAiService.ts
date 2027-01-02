import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { UiMessage } from "@ai-novel/shared/types/api";
import type { SafeChapterRewritePreviewResult } from "@ai-novel/shared/types/novel/secondDraftEdit";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { safeChapterRewritePrompt } from "../../../prompting/prompts/novel/editing/safeChapterRewrite.prompts";
import { prisma } from "../../../db/prisma";
import {
  collectCreativeIntentForbiddenRules,
  computeExactProseHash,
  computeProseHash,
  novelContextReader,
} from "../context";
import {
  formatResolvedAuthorPreferencesForPrompt,
  resolveEffectiveAuthorPreferences,
} from "../personalization";
import {
  prepareSafeChapterRewriteCandidate,
  resolveSecondDraftImpactAnalyzer,
} from "./SecondDraftService";

export function trimChapterTailSnippet(content: string | null | undefined, maxChars = 600): string | null {
  const text = content?.trim() ?? "";
  if (!text) return null;
  return text.length > maxChars ? text.slice(-maxChars) : text;
}

export function trimChapterHeadSnippet(content: string | null | undefined, maxChars = 600): string | null {
  const text = content?.trim() ?? "";
  if (!text) return null;
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

/**
 * AI whole-chapter safe rewrite (#647):
 * 1. Block `human_locked` before calling the model.
 * 2. Generate a candidate via registered PromptAsset with controlled context.
 * 3. Bind `sourceContentHash` and build author-reviewable proposal (no write yet).
 * 4. Attach a read-only three-layer impact preview (`persistInvalidation: false`).
 *
 * Final commit still goes through `applySecondDraftProposals` (Batch 0 atomic write + Batch 1 ledger).
 */
export async function generateAiSafeChapterRewrite(input: {
  novelId: string;
  chapterId: string;
  reason: string;
  provider?: LLMProvider;
  model?: string;
}): Promise<
  | { ok: true; preview: SafeChapterRewritePreviewResult }
  | { ok: false; reason: string; uiMessage: UiMessage }
> {
  const chapter = await prisma.chapter.findFirst({
    where: { id: input.chapterId, novelId: input.novelId },
    select: {
      id: true,
      order: true,
      title: true,
      content: true,
      authorProvenance: true,
    },
  });
  if (!chapter) {
    return {
      ok: false,
      reason: "章节不存在",
      uiMessage: { key: "serviceErrors:secondDraftChapterNotFound" },
    };
  }
  if (chapter.authorProvenance === "human_locked") {
    return {
      ok: false,
      reason: "该章节已被作者定稿锁定，禁止发起整章重写，请先手动解锁",
      uiMessage: { key: "serviceErrors:secondDraftSafeRewriteChapterLocked" },
    };
  }
  const previousContent = chapter.content ?? "";
  if (!previousContent.trim()) {
    return {
      ok: false,
      reason: "章节尚未有可阅读正文，不能执行整章重写",
      uiMessage: { key: "serviceErrors:secondDraftSafeRewriteEmptyProse" },
    };
  }
  const initialContentHash = computeProseHash(previousContent);
  const initialExactContentHash = computeExactProseHash(previousContent);

  const [novel, neighbors, intentRes, prefsRes] = await Promise.all([
    prisma.novel.findUnique({ where: { id: input.novelId }, select: { title: true } }),
    prisma.chapter.findMany({
      where: {
        novelId: input.novelId,
        order: { in: [chapter.order - 1, chapter.order + 1].filter((n) => n >= 1) },
      },
      select: { order: true, content: true },
    }),
    novelContextReader.readCreativeIntent({ novelId: input.novelId, chapterOrder: chapter.order }),
    resolveEffectiveAuthorPreferences({ novelId: input.novelId, chapterOrder: chapter.order }),
  ]);

  const prevNeighbor = neighbors.find((row) => row.order === chapter.order - 1);
  const nextNeighbor = neighbors.find((row) => row.order === chapter.order + 1);

  const result = await runStructuredPrompt({
    asset: safeChapterRewritePrompt,
    promptInput: {
      bookTitle: novel?.title ?? "当前作品",
      chapterOrder: chapter.order,
      chapterTitle: chapter.title,
      reason: input.reason.trim() || "整理可读性并改善表达",
      hardForbiddenRules: collectCreativeIntentForbiddenRules(intentRes.data),
      authorPreferences: formatResolvedAuthorPreferencesForPrompt(prefsRes),
      previousChapterTail: trimChapterTailSnippet(prevNeighbor?.content),
      nextChapterHead: trimChapterHeadSnippet(nextNeighbor?.content),
      chapterContent: previousContent,
    },
    options: {
      novelId: input.novelId,
      provider: input.provider,
      model: input.model,
      temperature: 0.35,
    },
  });

  const candidateContent = result.output.rewrittenContent?.trim() ?? "";
  if (!candidateContent) {
    return {
      ok: false,
      reason: "AI 未返回可用的整章重写正文",
      uiMessage: { key: "serviceErrors:secondDraftSafeRewriteAiEmpty" },
    };
  }

  const latestChapter = await prisma.chapter.findFirst({
    where: { id: input.chapterId, novelId: input.novelId },
    select: { content: true, authorProvenance: true },
  });
  if (!latestChapter) {
    return {
      ok: false,
      reason: "章节不存在",
      uiMessage: { key: "serviceErrors:secondDraftChapterNotFound" },
    };
  }
  if (latestChapter.authorProvenance === "human_locked") {
    return {
      ok: false,
      reason: "该章节已被作者定稿锁定，禁止发起整章重写，请先手动解锁",
      uiMessage: { key: "serviceErrors:secondDraftSafeRewriteChapterLocked" },
    };
  }
  const currentContentHash = computeProseHash(latestChapter.content ?? "");
  const currentExactContentHash = computeExactProseHash(latestChapter.content ?? "");
  if (currentContentHash !== initialContentHash || currentExactContentHash !== initialExactContentHash) {
    return {
      ok: false,
      reason: `章节基线已过期（提案基于 ${initialExactContentHash}，当前为 ${currentExactContentHash}），拒绝强写`,
      uiMessage: {
        key: "serviceErrors:secondDraftApplyBaselineStale",
        params: {
          expectedHash: initialExactContentHash,
          currentHash: currentExactContentHash,
        },
      },
    };
  }

  const prepared = await prepareSafeChapterRewriteCandidate({
    novelId: input.novelId,
    chapterId: input.chapterId,
    candidateContent,
    reason: input.reason.trim() || result.output.summary || "AI 整章重写",
  });
  if (!prepared.ok) {
    return prepared;
  }
  if (
    prepared.candidate.sourceContentHash !== initialContentHash
    || (prepared.candidate.sourceExactContentHash && prepared.candidate.sourceExactContentHash !== initialExactContentHash)
  ) {
    return {
      ok: false,
      reason: `章节基线已过期（提案基于 ${initialContentHash}，当前为 ${prepared.candidate.sourceContentHash}），拒绝强写`,
      uiMessage: {
        key: "serviceErrors:secondDraftApplyBaselineStale",
        params: {
          expectedHash: initialContentHash,
          currentHash: prepared.candidate.sourceContentHash,
        },
      },
    };
  }

  let impactReport: SafeChapterRewritePreviewResult["impactReport"] = null;
  try {
    const analyzer = resolveSecondDraftImpactAnalyzer();
    impactReport = await analyzer({
      novelId: input.novelId,
      sourceChapterId: prepared.candidate.chapterId,
      sourceChapterOrder: prepared.candidate.chapterOrder,
      previousContent: prepared.candidate.previousContent,
      nextContent: prepared.candidate.candidateContent,
      changeKind: "edit",
      persistInvalidation: false,
    });
  } catch (error) {
    console.warn(
      `[safeRewrite.impactPreview] degraded novelId=${input.novelId} chapterId=${input.chapterId} error=${error instanceof Error ? error.message : String(error)}`,
    );
  }

  return {
    ok: true,
    preview: {
      candidate: prepared.candidate,
      proposal: prepared.proposal,
      impactReport,
    },
  };
}

/**
 * Manual candidate submission with the same impact preview contract as AI generation.
 */
export async function previewSafeChapterRewriteWithImpact(input: {
  novelId: string;
  chapterId: string;
  candidateContent: string;
  reason: string;
}): Promise<
  | { ok: true; preview: SafeChapterRewritePreviewResult }
  | { ok: false; reason: string; uiMessage: UiMessage }
> {
  const prepared = await prepareSafeChapterRewriteCandidate(input);
  if (!prepared.ok) {
    return prepared;
  }

  let impactReport: SafeChapterRewritePreviewResult["impactReport"] = null;
  try {
    const analyzer = resolveSecondDraftImpactAnalyzer();
    impactReport = await analyzer({
      novelId: input.novelId,
      sourceChapterId: prepared.candidate.chapterId,
      sourceChapterOrder: prepared.candidate.chapterOrder,
      previousContent: prepared.candidate.previousContent,
      nextContent: prepared.candidate.candidateContent,
      changeKind: "edit",
      persistInvalidation: false,
    });
  } catch (error) {
    console.warn(
      `[safeRewrite.impactPreview] degraded novelId=${input.novelId} chapterId=${input.chapterId} error=${error instanceof Error ? error.message : String(error)}`,
    );
  }

  return {
    ok: true,
    preview: {
      candidate: prepared.candidate,
      proposal: prepared.proposal,
      impactReport,
    },
  };
}
