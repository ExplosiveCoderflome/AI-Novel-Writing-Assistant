import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { FocusedReviewPlan } from "@ai-novel/shared/types/novel/manuscriptReview";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { focusedReviewPlanPrompt } from "../../../prompting/prompts/novel/review/manuscriptReview.prompts";
import { countReadableChars } from "./types";

export interface PlanFocusedReviewInput {
  novelId: string;
  userRequest: string;
  currentChapterOrder?: number | null;
  clarificationAnswers?: string;
  provider?: LLMProvider;
  model?: string;
}

export async function planFocusedReview(input: PlanFocusedReviewInput): Promise<FocusedReviewPlan> {
  const userRequest = input.userRequest.trim();
  if (!userRequest) {
    throw new AppError("请输入你想检查的专项审查要求。", 400, { uiMessage: { key: "serviceErrors:focusedReviewRequestRequired" } });
  }

  const novel = await prisma.novel.findUnique({
    where: { id: input.novelId },
    select: {
      id: true,
      title: true,
      chapters: {
        orderBy: { order: "asc" },
        select: { id: true, order: true, title: true, content: true },
      },
      characters: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 40,
        select: { name: true },
      },
    },
  });

  if (!novel) {
    throw new AppError("找不到对应作品。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }

  const chapterDirectory = novel.chapters.map((ch) => {
    const wordCount = countReadableChars(ch.content);
    return {
      order: ch.order,
      title: ch.title,
      wordCount,
      hasContent: wordCount > 0,
    };
  });

  const readableChapters = chapterDirectory.filter((ch) => ch.hasContent);
  if (readableChapters.length === 0) {
    throw new AppError("本书尚无已保存的正文章节，无法生成专项审查计划。", 409, { uiMessage: { key: "serviceErrors:focusedReviewNoReadableChapters" } });
  }

  const minOrder = readableChapters[0].order;
  const maxOrder = readableChapters[readableChapters.length - 1].order;

  const result = await runStructuredPrompt({
    asset: focusedReviewPlanPrompt,
    promptInput: {
      bookTitle: novel.title,
      userRequest,
      totalChapters: chapterDirectory.length,
      currentChapterOrder: input.currentChapterOrder ?? null,
      chapterDirectory,
      characterNames: [...new Set(novel.characters.map((c) => c.name.trim()).filter(Boolean))],
      ...(input.clarificationAnswers?.trim() ? { clarificationAnswers: input.clarificationAnswers.trim() } : {}),
    },
    options: {
      novelId: input.novelId,
      entrypoint: "manuscript_review",
      stage: "focused_review_plan",
      provider: input.provider,
      model: input.model,
      temperature: 0.2,
    },
  });

  const raw = result.output;
  const fromOrder = Math.max(minOrder, Math.min(maxOrder, Math.floor(raw.chapterRange.fromOrder || minOrder)));
  const toOrder = Math.max(fromOrder, Math.min(maxOrder, Math.floor(raw.chapterRange.toOrder || maxOrder)));

  const targetChapters = readableChapters.filter((ch) => ch.order >= fromOrder && ch.order <= toOrder);
  const totalChars = targetChapters.reduce((sum, ch) => sum + ch.wordCount, 0);
  const estimatedCalls = targetChapters.length > 0 ? targetChapters.length + 1 : 0;
  // Conservative token estimate for user planning visibility (prose + instructions + synthesis).
  const estimatedTokens = targetChapters.length > 0
    ? Math.round(totalChars * 1.4) + targetChapters.length * 600 + 1800
    : 0;

  return {
    objective: raw.objective,
    reviewMode: fromOrder === toOrder ? "single_chapter" : (raw.reviewMode ?? "cross_chapter"),
    targets: raw.targets,
    chapterRange: {
      fromOrder,
      toOrder,
      rationale: raw.chapterRange.rationale,
    },
    comparisonMethod: raw.comparisonMethod,
    requiredEvidence: raw.requiredEvidence,
    estimatedCalls,
    estimatedTokens,
    uncertainties: raw.uncertainties,
    needsClarification: raw.needsClarification && raw.clarificationQuestions.length > 0,
    clarificationQuestions: raw.needsClarification ? raw.clarificationQuestions.slice(0, 3) : [],
    focusDimensions: raw.focusDimensions,
  };
}
