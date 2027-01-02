import { storeBranchDraft } from "./BranchSceneService";
import { randomUUID } from "node:crypto";
import type { UiMessage } from "@ai-novel/shared/types/api";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  IsolatedStoryBranchRoute,
  StoryBranchMergePreview,
  StoryBranchMergeResult,
  StoryBranchSession,
} from "@ai-novel/shared/types/novel/storyBranching";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { storyBranchExplorePrompt } from "../../../prompting/prompts/novel/branching/storyBranching.prompts";
import {
  collectCreativeIntentForbiddenRules,
  computeProseHash,
  novelContextReader,
  readScopedStoryState,
} from "../context";

export const STORY_BRANCH_MERGE_DISABLED_CODE = "STORY_BRANCH_MERGE_DISABLED";
export const STORY_BRANCH_MERGE_DISABLED_MESSAGE =
  "整条路线不能直接写入正文。请从已保存的试演中选择一段原文，再核对试写内容。";
export const STORY_BRANCH_MERGE_DISABLED_UI_MESSAGE: UiMessage = {
  key: "serviceErrors:storyBranchMergeDisabled",
};

/**
 * Generates an isolated multi-route story branching draft session (D5 P1).
 *
 * Hard Guarantees:
 * - ZERO writes to mainline chapters, characters, RAG, reader memory, or tasks while in draft.
 * - Binds the session to the exact `baselineChapterHash` of `forkAfterChapterOrder`.
 * - Each route gets a unique `branchId` strictly isolated from mainline & sibling branches.
 */
export async function exploreIsolatedStoryBranches(input: {
  novelId: string;
  forkAfterChapterOrder: number;
  authorQuestion: string;
  projectionChapters?: number;
  includeTrialScene?: boolean;
  saveDraft?: boolean;
  provider?: LLMProvider;
  model?: string;
}): Promise<StoryBranchSession> {
  const projectionChapters = Math.max(1, Math.min(12, Math.floor(input.projectionChapters ?? 5)));
  const projectedChapterOrders = Array.from(
    { length: projectionChapters },
    (_, idx) => input.forkAfterChapterOrder + 1 + idx,
  );

  const [novel, forkChapter, intentRes] = await Promise.all([
    prisma.novel.findUnique({ where: { id: input.novelId }, select: { title: true } }),
    prisma.chapter.findFirst({
      where: { novelId: input.novelId, order: input.forkAfterChapterOrder },
      select: { id: true, order: true, title: true, content: true, updatedAt: true },
    }),
    novelContextReader.readCreativeIntent({
      novelId: input.novelId,
      chapterOrders: projectedChapterOrders,
    }),
  ]);

  if (!forkChapter || !(forkChapter.content ?? "").trim()) {
    throw new AppError(
      `第 ${input.forkAfterChapterOrder} 章尚无可用正文，无法以此作为剧情分支推演起点`,
      400,
      {
        uiMessage: {
          key: "serviceErrors:storyBranchForkChapterEmpty",
          params: { chapterOrder: input.forkAfterChapterOrder },
        },
      },
    );
  }

  const baselineChapterHash = computeProseHash(forkChapter.content);

  const result = await runStructuredPrompt({
    asset: storyBranchExplorePrompt,
    promptInput: {
      bookTitle: novel?.title ?? "当前作品",
      forkAfterChapterOrder: forkChapter.order,
      forkChapterExcerpt: (forkChapter.content ?? "").slice(-2500),
      authorQuestion: input.authorQuestion,
      projectionChapters,
      hardForbiddenRules: collectCreativeIntentForbiddenRules(intentRes.data),
      includeTrialScene: Boolean(input.includeTrialScene),
    },
    options: {
      novelId: input.novelId,
      provider: input.provider,
      model: input.model,
      temperature: 0.55,
    },
  });

  const sessionId = `branch-sess-${randomUUID()}`;
  const routes: IsolatedStoryBranchRoute[] = result.output.routes.map((r, index) => ({
    branchId: `${sessionId}:${index}`,
    routeKey: r.routeKey,
    label: r.label,
    summary: r.summary,
    advantages: r.advantages,
    risksAndCosts: r.risksAndCosts,
    requiredEarlierSetups: r.requiredEarlierSetups,
    futureChapterProjections: r.futureChapterProjections,
    endingImpact: r.endingImpact,
    trialSceneDraft: input.includeTrialScene === false ? null : r.trialSceneDraft ?? null,
  }));

  const session: StoryBranchSession = {
    sessionId,
    novelId: input.novelId,
    forkAfterChapterOrder: forkChapter.order,
    forkChapterId: forkChapter.id,
    baselineChapterHash,
    authorQuestion: input.authorQuestion,
    comparisonSummary: result.output.comparisonSummary,
    routes,
    status: "draft",
    mainlineUntouched: true,
    ...(input.saveDraft ? { savedDraft: true } : {}),
    createdAt: new Date().toISOString(),
  };
  if (input.saveDraft) await storeBranchDraft(session, forkChapter);
  return session;
}

/**
 * Reads a single isolated branch through F4's `readScopedStoryState` so sibling branches
 * and mainline remain 100% invisible to each other.
 */
export async function readIsolatedBranchDraftView(input: {
  session: StoryBranchSession;
  branchId: string;
}) {
  const route = input.session.routes.find((r) => r.branchId === input.branchId);
  if (!route) {
    throw new AppError(
      `未找到实验分支 ${input.branchId}`,
      404,
      {
        uiMessage: {
          key: "serviceErrors:storyBranchNotFound",
        },
      },
    );
  }
  const branchDraftChapters: Record<string, Array<{ chapterId: string; chapterOrder: number; title: string; content: string }>> = {
    [route.branchId]: route.futureChapterProjections.map((proj, idx) => ({
      chapterId: `${route.branchId}-ch-${proj.chapterOrder}`,
      chapterOrder: proj.chapterOrder,
      title: `${route.label} · 第 ${proj.chapterOrder} 章草案`,
      content: idx === 0 && route.trialSceneDraft ? `${proj.beatSummary}\n\n${route.trialSceneDraft}` : proj.beatSummary,
    })),
  };

  const maxOrder = Math.max(
    input.session.forkAfterChapterOrder + 1,
    ...route.futureChapterProjections.map((p) => p.chapterOrder),
  );
  return readScopedStoryState(
    {
      novelId: input.session.novelId,
      asOfChapter: maxOrder,
      boundary: "after",
      branchId: route.branchId,
      perspective: "reader",
      purpose: "story_branch_draft_preview",
    },
    { branchDraftChapters },
  );
}

/**
 * Read-only merge preview for a selected branch route, verifying baseline hash freshness
 * and surfacing prerequisite setup warnings without writing to mainline chapters.
 */
export async function previewStoryBranchMerge(input: {
  novelId?: string;
  session: StoryBranchSession;
  branchId: string;
  mode: "whole_route" | "single_trial_scene";
  targetChapterId?: string;
}): Promise<StoryBranchMergePreview> {
  const expectedNovelId = input.novelId ?? input.session.novelId;
  const route = input.session.routes.find((r) => r.branchId === input.branchId);
  if (!route) {
    throw new AppError(
      `未找到实验分支 ${input.branchId}`,
      404,
      {
        uiMessage: {
          key: "serviceErrors:storyBranchNotFound",
        },
      },
    );
  }
  if (input.novelId && input.session.novelId !== input.novelId) {
    return {
      sessionId: input.session.sessionId,
      branchId: route.branchId,
      mode: input.mode,
      baselineValid: false,
      baselineError: "分支推演会话与当前作品不匹配，拒绝跨书预览或合入",
      baselineErrorUiMessage: { key: "serviceErrors:storyBranchNovelMismatch" },
      prerequisiteWarnings: [],
      prerequisiteWarningUiMessages: [],
      targetChapterOrders: [],
    };
  }
  const defaultTargetOrder = input.session.forkAfterChapterOrder + 1;
  const [currentFork, resolvedTargetChapter] = await Promise.all([
    prisma.chapter.findFirst({
      where: { id: input.session.forkChapterId, novelId: expectedNovelId },
      select: { content: true },
    }),
    input.targetChapterId
      ? prisma.chapter.findFirst({
        where: { id: input.targetChapterId, novelId: expectedNovelId },
        select: { id: true, order: true, content: true },
      })
      : prisma.chapter.findFirst({
        where: {
          novelId: expectedNovelId,
          order: input.mode === "single_trial_scene"
            ? defaultTargetOrder
            : (route.futureChapterProjections[0]?.chapterOrder ?? defaultTargetOrder),
        },
        select: { id: true, order: true, content: true },
      }),
  ]);
  const validResolvedTarget = resolvedTargetChapter
    && resolvedTargetChapter.order > input.session.forkAfterChapterOrder
    ? resolvedTargetChapter
    : null;
  const targetChapterOrders = input.mode === "single_trial_scene"
    ? [validResolvedTarget ? validResolvedTarget.order : defaultTargetOrder]
    : route.futureChapterProjections.map((p) => p.chapterOrder);
  const currentHash = computeProseHash(currentFork?.content);
  const baselineValid = Boolean(currentFork && currentHash === input.session.baselineChapterHash);
  const prerequisiteWarnings = route.requiredEarlierSetups.map((setup) => (
    input.mode === "single_trial_scene"
      ? `单独吸收试写场景前，请确认前期是否已补足铺垫：${setup}`
      : `采用该路线需同步确认前期铺垫：${setup}`
  ));
  const prerequisiteWarningUiMessages: UiMessage[] = route.requiredEarlierSetups.map((setup) => ({
    key: input.mode === "single_trial_scene"
      ? "serviceErrors:storyBranchPrerequisiteSingleScene"
      : "serviceErrors:storyBranchPrerequisiteWholeRoute",
    params: { setup },
  }));

  return {
    sessionId: input.session.sessionId,
    branchId: route.branchId,
    mode: input.mode,
    baselineValid,
    baselineError: baselineValid
      ? undefined
      : `分叉基线第 ${input.session.forkAfterChapterOrder} 章已发生变更（基线 ${input.session.baselineChapterHash} != 当前 ${currentHash}），请先重新比较推演`,
    ...(baselineValid ? {} : {
      baselineErrorUiMessage: {
        key: "serviceErrors:storyBranchBaselineChanged",
        params: {
          chapterOrder: input.session.forkAfterChapterOrder,
          baselineHash: input.session.baselineChapterHash,
          currentHash,
        },
      },
    }),
    prerequisiteWarnings,
    prerequisiteWarningUiMessages,
    targetChapterOrders,
    ...(validResolvedTarget ? {
      targetChapterId: validResolvedTarget.id,
      targetChapterOrder: validResolvedTarget.order,
      targetChapterHash: computeProseHash(validResolvedTarget.content),
    } : {}),
  };
}

/**
 * Legacy clients supply a whole session without a verified text range.
 * Keep this path disabled. Only applyBranchScene consumes a server-owned trial.
 * Guarantees zero reads/writes to chapters or snapshots.
 */
export async function mergeStoryBranchSceneToChapter(_input: {
  novelId?: string;
  session: StoryBranchSession;
  branchId: string;
  targetChapterId: string;
  mode: "whole_route" | "single_trial_scene";
  expectedTargetChapterHash?: string;
}): Promise<StoryBranchMergeResult> {
  return {
    merged: false,
    reason: STORY_BRANCH_MERGE_DISABLED_MESSAGE,
    uiMessage: { key: "serviceErrors:storyBranchMergeDisabled" },
    prerequisiteWarnings: [],
  };
}
