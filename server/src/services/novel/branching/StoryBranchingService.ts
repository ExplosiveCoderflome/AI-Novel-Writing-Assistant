import { randomUUID } from "node:crypto";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  IsolatedStoryBranchRoute,
  StoryBranchMergePreview,
  StoryBranchMergeResult,
  StoryBranchSession,
} from "@ai-novel/shared/types/novel/storyBranching";
import { prisma } from "../../../db/prisma";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { storyBranchExplorePrompt } from "../../../prompting/prompts/novel/branching/storyBranching.prompts";
import {
  collectCreativeIntentForbiddenRules,
  computeProseHash,
  novelContextReader,
  readScopedStoryState,
} from "../context";
import { buildEnrichedSnapshotData } from "../snapshot/novelSnapshotPayload";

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
      select: { id: true, order: true, title: true, content: true },
    }),
    novelContextReader.readCreativeIntent({
      novelId: input.novelId,
      chapterOrders: projectedChapterOrders,
    }),
  ]);

  if (!forkChapter || !(forkChapter.content ?? "").trim()) {
    throw new Error(`第 ${input.forkAfterChapterOrder} 章尚无可用正文，无法以此作为剧情分支推演起点`);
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

  const sessionId = `branch-sess-${randomUUID().slice(0, 8)}`;
  const routes: IsolatedStoryBranchRoute[] = result.output.routes.map((r) => ({
    branchId: `${sessionId}:${r.routeKey}`,
    routeKey: r.routeKey,
    label: r.label,
    summary: r.summary,
    advantages: r.advantages,
    risksAndCosts: r.risksAndCosts,
    requiredEarlierSetups: r.requiredEarlierSetups,
    futureChapterProjections: r.futureChapterProjections,
    endingImpact: r.endingImpact,
    trialSceneDraft: r.trialSceneDraft ?? null,
  }));

  return {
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
    createdAt: new Date().toISOString(),
  };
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
    throw new Error(`未找到实验分支 ${input.branchId}`);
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
 * Previews merging a selected branch (or only a single trial scene) into mainline,
 * verifying baseline hash freshness and surfacing prerequisite setup warnings.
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
    throw new Error(`未找到实验分支 ${input.branchId}`);
  }
  if (input.novelId && input.session.novelId !== input.novelId) {
    return {
      sessionId: input.session.sessionId,
      branchId: route.branchId,
      mode: input.mode,
      baselineValid: false,
      baselineError: "分支推演会话与当前作品不匹配，拒绝跨书预览或合入",
      prerequisiteWarnings: [],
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

  return {
    sessionId: input.session.sessionId,
    branchId: route.branchId,
    mode: input.mode,
    baselineValid,
    baselineError: baselineValid
      ? undefined
      : `分叉基线第 ${input.session.forkAfterChapterOrder} 章已发生变更（基线 ${input.session.baselineChapterHash} != 当前 ${currentHash}），请先重新比较推演`,
    prerequisiteWarnings,
    targetChapterOrders,
    ...(validResolvedTarget ? {
      targetChapterId: validResolvedTarget.id,
      targetChapterOrder: validResolvedTarget.order,
      targetChapterHash: computeProseHash(validResolvedTarget.content),
    } : {}),
  };
}

/**
 * Merges a selected branch trial scene into the specified target chapter with baseline
 * hash validation, lock protection, and automatic pre-merge `NovelSnapshot` for clean undo.
 */
export async function mergeStoryBranchSceneToChapter(input: {
  novelId?: string;
  session: StoryBranchSession;
  branchId: string;
  targetChapterId: string;
  mode: "whole_route" | "single_trial_scene";
  expectedTargetChapterHash?: string;
}): Promise<StoryBranchMergeResult> {
  const expectedNovelId = input.novelId ?? input.session.novelId;
  const preview = await previewStoryBranchMerge({
    novelId: input.novelId,
    session: input.session,
    branchId: input.branchId,
    mode: input.mode,
    targetChapterId: input.targetChapterId,
  });
  if (!preview.baselineValid) {
    return {
      merged: false,
      reason: preview.baselineError,
      prerequisiteWarnings: preview.prerequisiteWarnings,
    };
  }

  const route = input.session.routes.find((r) => r.branchId === input.branchId)!;
  const targetChapter = await prisma.chapter.findFirst({
    where: { id: input.targetChapterId, novelId: expectedNovelId },
    select: { id: true, order: true, title: true, content: true, authorProvenance: true, humanEditedAt: true },
  });
  if (!targetChapter) {
    return { merged: false, reason: "目标章节不存在", prerequisiteWarnings: preview.prerequisiteWarnings };
  }
  if (targetChapter.order <= input.session.forkAfterChapterOrder) {
    return {
      merged: false,
      reason: `目标章节第 ${targetChapter.order} 章不在分叉点第 ${input.session.forkAfterChapterOrder} 章之后，拒绝覆盖历史章节`,
      prerequisiteWarnings: preview.prerequisiteWarnings,
    };
  }
  if (
    input.mode === "single_trial_scene"
    && preview.targetChapterOrders.length > 0
    && !preview.targetChapterOrders.includes(targetChapter.order)
  ) {
    return {
      merged: false,
      reason: `当前试写场景预览合入第 ${preview.targetChapterOrders.join("、")} 章，与目标第 ${targetChapter.order} 章不一致，请重新预览确认`,
      prerequisiteWarnings: preview.prerequisiteWarnings,
    };
  }
  if (targetChapter.authorProvenance === "human_locked") {
    return { merged: false, reason: "目标章节已被作者定稿锁定，禁止合入分支内容", prerequisiteWarnings: preview.prerequisiteWarnings };
  }
  if (input.expectedTargetChapterHash) {
    const actualTargetHash = computeProseHash(targetChapter.content);
    if (actualTargetHash !== input.expectedTargetChapterHash) {
      return {
        merged: false,
        reason: `目标章节第 ${targetChapter.order} 章在预览后已发生新修改，拒绝覆盖，请重新预览确认`,
        prerequisiteWarnings: preview.prerequisiteWarnings,
      };
    }
  }

  const mergedText = input.mode === "single_trial_scene"
    ? (route.trialSceneDraft ?? route.summary)
    : [route.summary, route.trialSceneDraft ?? ""].filter(Boolean).join("\n\n");

  const previousContent = targetChapter.content ?? "";
  const snapshotLabel = `branch-merge:${route.routeKey}:ch${targetChapter.order}`;
  const snapshotData = await buildEnrichedSnapshotData({
    novelId: input.session.novelId,
    basePayload: {
      chapters: [{
        id: targetChapter.id,
        order: targetChapter.order,
        title: targetChapter.title,
        content: previousContent,
        authorProvenance: targetChapter.authorProvenance,
        humanEditedAt: targetChapter.humanEditedAt ? targetChapter.humanEditedAt.toISOString() : null,
      }],
    },
    triggerType: "story_branch_merge",
    label: snapshotLabel,
  });

  const snapshot = await prisma.$transaction(async (tx) => {
    const createdSnapshot = await tx.novelSnapshot.create({
      data: {
        novelId: input.session.novelId,
        triggerType: "story_branch_merge",
        label: snapshotLabel,
        snapshotData,
      },
    });
    await tx.chapter.update({
      where: { id: targetChapter.id },
      data: {
        content: mergedText,
        authorProvenance: "human_edited",
        humanEditedAt: new Date(),
      },
    });
    return createdSnapshot;
  });

  return {
    merged: true,
    snapshotId: snapshot.id,
    mergedChapterOrder: targetChapter.order,
    previousContent,
    mergedContent: mergedText,
    prerequisiteWarnings: preview.prerequisiteWarnings,
  };
}
