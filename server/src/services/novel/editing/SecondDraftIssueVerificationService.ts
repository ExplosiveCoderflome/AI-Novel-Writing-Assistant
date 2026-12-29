import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { SecondDraftIssueSemanticVerificationResult } from "@ai-novel/shared/types/novel/secondDraftEdit";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { SECOND_DRAFT_ISSUE_VERIFY_TYPE } from "../../../modules/director";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { issueSemanticVerifyPrompt } from "../../../prompting/prompts/novel/editing/issueSemanticVerify.prompts";
import { computeExactProseHash, computeProseHash } from "../context";
import { verifyExactQuoteInProse } from "../reader";
import { readSecondDraftPendingSession } from "./SecondDraftSessionService";

function buildCacheScope(input: {
  proposalId: string;
  exactHash: string;
  promptVersion: string;
  provider: string;
  model: string;
}): string {
  return `${input.proposalId}:${input.exactHash}:${input.promptVersion}:${input.provider}:${input.model}`;
}

function parseCachedVerification(raw: string): SecondDraftIssueSemanticVerificationResult | null {
  try {
    const parsed = JSON.parse(raw) as Partial<SecondDraftIssueSemanticVerificationResult> | null;
    if (
      parsed
      && typeof parsed.proposalId === "string"
      && typeof parsed.verdict === "string"
      && typeof parsed.summary === "string"
      && typeof parsed.verifiedExactContentHash === "string"
    ) {
      return {
        ...parsed,
        cached: true,
        advisoryOnly: true,
      } as SecondDraftIssueSemanticVerificationResult;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * On-demand AI semantic verification for a revision issue (Stage A · A9).
 * - Never auto-triggered on save.
 * - Caches by (proposalId, currentExactHash, promptVersion, provider, model) in DirectorNextArtifact.
 * - Strictly advisory (`advisoryOnly: true`); never mutates chapter prose or auto-closes the proposal.
 */
export async function verifySecondDraftIssueSemantically(input: {
  novelId: string;
  proposalId: string;
  provider?: LLMProvider;
  model?: string;
  forceRefresh?: boolean;
}): Promise<SecondDraftIssueSemanticVerificationResult> {
  const session = await readSecondDraftPendingSession(input.novelId);
  const proposal = session?.plan.proposals.find((item) => item.proposalId === input.proposalId);
  if (!proposal) {
    throw new AppError("未找到对应的精修问题，可能已被清理或替换。", 404, {
      uiMessage: { key: "serviceErrors:secondDraftIssueNotFound" },
    });
  }

  const [novel, chapter] = await Promise.all([
    prisma.novel.findUnique({
      where: { id: input.novelId },
      select: { id: true, title: true },
    }),
    prisma.chapter.findFirst({
      where: { id: proposal.chapterId, novelId: input.novelId },
      select: { id: true, order: true, title: true, content: true },
    }),
  ]);
  if (!chapter) {
    throw new AppError("目标章节不存在", 404, {
      uiMessage: { key: "serviceErrors:secondDraftChapterNotFound" },
    });
  }
  const prose = chapter.content ?? "";
  if (!prose.trim()) {
    throw new AppError("该章节暂无已保存正文，无法执行语义核验。", 409, {
      uiMessage: { key: "serviceErrors:secondDraftIssueChapterEmpty" },
    });
  }

  const currentHash = computeProseHash(prose);
  const currentExactHash = computeExactProseHash(prose);
  const providerKey = input.provider ?? "default";
  const modelKey = input.model?.trim() || "default";
  const promptVersion = `${issueSemanticVerifyPrompt.id}@${issueSemanticVerifyPrompt.version}`;
  const scope = buildCacheScope({
    proposalId: proposal.proposalId,
    exactHash: currentExactHash,
    promptVersion,
    provider: providerKey,
    model: modelKey,
  });
  const cacheId = `${input.novelId}:${SECOND_DRAFT_ISSUE_VERIFY_TYPE}:${scope}`;

  if (!input.forceRefresh) {
    const cachedRow = await prisma.directorNextArtifact.findUnique({
      where: { id: cacheId },
      select: { contentRef: true },
    });
    const parsed = cachedRow ? parseCachedVerification(cachedRow.contentRef) : null;
    if (parsed) {
      return parsed;
    }
  }

  const proseChangedSinceBaseline = proposal.sourceExactContentHash
    ? proposal.sourceExactContentHash !== currentExactHash
    : proposal.sourceContentHash !== currentHash;

  const { output } = await runStructuredPrompt({
    asset: issueSemanticVerifyPrompt,
    promptInput: {
      bookTitle: novel?.title ?? "未命名作品",
      chapterOrder: chapter.order,
      chapterTitle: chapter.title,
      issueSource: proposal.source ?? "second_draft_scan",
      issueReason: proposal.reason,
      readerFeedback: proposal.handoff?.readerFeedback ?? null,
      originalTargetQuote: proposal.targetQuote || null,
      keepFacts: proposal.handoff?.keepFacts ?? [],
      proseChangedSinceBaseline,
      currentChapterContent: prose,
    },
    options: {
      novelId: input.novelId,
      chapterId: chapter.id,
      provider: input.provider,
      model: input.model,
      temperature: 0.2,
    },
  });

  const rawQuote = output.evidenceQuote?.trim() || null;
  const quoteCheck = rawQuote
    ? verifyExactQuoteInProse({
      chapterId: chapter.id,
      chapterOrder: chapter.order,
      prose,
      exactQuote: rawQuote,
    })
    : null;

  const result: SecondDraftIssueSemanticVerificationResult = {
    proposalId: proposal.proposalId,
    novelId: input.novelId,
    chapterId: chapter.id,
    chapterOrder: chapter.order,
    verifiedContentHash: currentHash,
    verifiedExactContentHash: currentExactHash,
    promptVersion,
    provider: providerKey,
    model: modelKey,
    cached: false,
    verifiedAt: new Date().toISOString(),
    verdict: output.verdict,
    confidence: output.confidence,
    summary: output.summary.trim(),
    evidenceQuote: rawQuote,
    evidenceQuoteVerified: Boolean(quoteCheck?.verified),
    remainingGap: output.verdict === "resolved" ? null : (output.remainingGap?.trim() || null),
    suggestedNextStep: output.suggestedNextStep.trim(),
    advisoryOnly: true,
  };

  const payload = JSON.stringify(result);
  await prisma.directorNextArtifact.upsert({
    where: { id: cacheId },
    create: {
      id: cacheId,
      novelId: input.novelId,
      type: SECOND_DRAFT_ISSUE_VERIFY_TYPE,
      scope,
      version: 1,
      status: "confirmed",
      protectedUserContent: false,
      contentRef: payload,
      contentHash: currentExactHash,
    },
    update: {
      status: "confirmed",
      contentRef: payload,
      contentHash: currentExactHash,
    },
  });

  return result;
}
