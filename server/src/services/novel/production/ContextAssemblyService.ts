import type {
  CanonicalCharacterRuntimeState,
  CanonicalOpenConflictState,
  CanonicalPayoffState,
  CanonicalTimelineEventState,
  ChapterPayoffDirective,
  ChapterStateGoal,
  GenerationNextAction,
  NovelControlPolicy,
} from "@ai-novel/shared/types/canonicalState";
import { canonicalStateService, type CanonicalStateScope } from "../state/CanonicalStateService";
import { generationDecisionEngine } from "./GenerationDecisionEngine";

export interface BuildStateDrivenContextInput extends CanonicalStateScope {
  novelId: string;
  policy?: Partial<NovelControlPolicy> | null;
  pendingReviewProposalCount?: number;
  openAuditIssueCount?: number;
  hasRepairableDraft?: boolean;
}

export interface StateDrivenContextBundle {
  snapshot: Awaited<ReturnType<typeof canonicalStateService.getSnapshot>>;
  nextAction: GenerationNextAction;
  chapterStateGoal: ChapterStateGoal | null;
  localCharacters: CanonicalCharacterRuntimeState[];
  localConflicts: CanonicalOpenConflictState[];
  localPayoffs: CanonicalPayoffState[];
  recentTimeline: CanonicalTimelineEventState[];
  protectedSecrets: string[];
}

function takeTop<T>(items: T[], limit: number): T[] {
  return items.slice(0, Math.max(0, limit));
}

function normalizeForBoundaryMatch(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function resolveForbiddenReveal(
  payoff: CanonicalPayoffState,
  protectedSecrets: string[],
): string | null {
  const haystack = normalizeForBoundaryMatch(`${payoff.title}\n${payoff.summary}\n${payoff.statusReason ?? ""}`);
  return protectedSecrets.find((secret) => {
    const normalized = normalizeForBoundaryMatch(secret);
    return normalized.length > 0 && haystack.includes(normalized);
  }) ?? null;
}

function buildPayoffDirective(
  payoff: CanonicalPayoffState,
  chapterOrder: number,
  protectedSecrets: string[],
): ChapterPayoffDirective {
  const forbiddenReveal = resolveForbiddenReveal(payoff, protectedSecrets);
  if (forbiddenReveal) {
    return {
      title: payoff.title,
      ledgerKey: payoff.ledgerKey,
      operation: "forbid",
      reason: "该 payoff 触及当前受保护信息，本章只能保持压力或铺垫，不得揭开答案。",
      forbiddenReveal,
    };
  }

  const targetStart = payoff.targetStartChapterOrder;
  const targetEnd = payoff.targetEndChapterOrder;
  const hasStart = typeof targetStart === "number";
  const hasEnd = typeof targetEnd === "number";
  const inPayoffWindow = chapterOrder > 0 && (
    (hasStart && hasEnd && chapterOrder >= targetStart && chapterOrder <= targetEnd)
    || (!hasStart && hasEnd && chapterOrder === targetEnd)
  );
  const approachingPayoffWindow = chapterOrder > 0 && !inPayoffWindow && (
    (hasStart && chapterOrder === targetStart - 1)
    || (!hasStart && hasEnd && chapterOrder === targetEnd - 1)
  );

  let operation: ChapterPayoffDirective["operation"];
  if (payoff.currentStatus === "overdue") {
    operation = "pressure";
  } else if (payoff.currentStatus === "pending_payoff") {
    operation = inPayoffWindow
      ? "payoff"
      : approachingPayoffWindow
        ? "partial_reveal"
        : "pressure";
  } else if (payoff.currentStatus === "hinted") {
    operation = inPayoffWindow
      ? "payoff"
      : approachingPayoffWindow
        ? "partial_reveal"
        : "touch";
  } else if (payoff.currentStatus === "setup") {
    operation = hasStart && chapterOrder >= targetStart ? "touch" : "seed";
  } else {
    operation = "touch";
  }

  const fallbackReason = payoff.currentStatus === "overdue"
    ? "该伏笔已超过原定兑现窗口，本章需持续施压并推动尽快兑现。"
    : operation === "payoff"
      ? "该伏笔已进入兑现窗口，本章应推动正面揭晓或实质兑现。"
      : operation === "partial_reveal"
        ? "该伏笔临近兑现窗口，本章宜释放局部线索或半揭晓信息。"
        : "按当前章节窗口轻触该伏笔，不提前兑现。";
  const reason = payoff.statusReason?.trim()
    || payoff.summary?.trim()
    || fallbackReason;
  return {
    title: payoff.title,
    ledgerKey: payoff.ledgerKey,
    operation,
    reason,
    forbiddenReveal: null,
  };
}

function isPayoffEligibleForActiveDirectives(
  payoff: CanonicalPayoffState,
  chapterOrder: number,
): boolean {
  if (payoff.currentStatus === "overdue" || payoff.currentStatus === "setup") {
    return true;
  }
  if (chapterOrder > 0 && payoff.currentStatus === "pending_payoff") {
    if (
      typeof payoff.targetStartChapterOrder === "number"
      && chapterOrder < payoff.targetStartChapterOrder - 1
    ) {
      return false;
    }
    if (
      payoff.targetStartChapterOrder == null
      && typeof payoff.targetEndChapterOrder === "number"
      && chapterOrder < payoff.targetEndChapterOrder - 1
    ) {
      return false;
    }
  }
  return true;
}

export function buildChapterPayoffDirectives(
  snapshot: Awaited<ReturnType<typeof canonicalStateService.getSnapshot>>,
  protectedSecrets: string[],
): ChapterPayoffDirective[] {
  const chapterOrder = snapshot.narrative.currentChapterOrder ?? 0;
  const seen = new Set<string>();
  const deduped: CanonicalPayoffState[] = [];
  for (const payoff of [
    ...snapshot.narrative.overduePayoffs,
    ...snapshot.narrative.urgentPayoffs,
    ...snapshot.narrative.pendingPayoffs,
  ]) {
    if (!isPayoffEligibleForActiveDirectives(payoff, chapterOrder)) {
      continue;
    }
    const key = normalizeForBoundaryMatch(payoff.ledgerKey) || normalizeForBoundaryMatch(payoff.title);
    if (key && seen.has(key)) {
      continue;
    }
    if (key) {
      seen.add(key);
    }
    deduped.push(payoff);
  }
  return takeTop(deduped, 5).map((payoff) => buildPayoffDirective(payoff, chapterOrder, protectedSecrets));
}

function buildChapterStateGoal(
  snapshot: Awaited<ReturnType<typeof canonicalStateService.getSnapshot>>,
): ChapterStateGoal | null {
  if (
    !snapshot.narrative.currentChapterId
    || typeof snapshot.narrative.currentChapterOrder !== "number"
  ) {
    return null;
  }
  const protectedSecrets = takeTop(snapshot.narrative.hiddenKnowledge, 4);
  return {
    chapterId: snapshot.narrative.currentChapterId,
    chapterOrder: snapshot.narrative.currentChapterOrder,
    summary: snapshot.narrative.currentChapterGoal ?? "advance the current narrative state",
    targetConflicts: takeTop(snapshot.narrative.openConflicts.map((item) => item.summary?.trim()).filter((item): item is string => Boolean(item)), 3),
    targetRelationships: takeTop(
      snapshot.characters.flatMap((item) => item.relationStageLabels.map((label) => `${item.name}: ${label}`)),
      3,
    ),
    targetPayoffs: takeTop(
      [
        ...snapshot.narrative.overduePayoffs.map((item) => item.title),
        ...snapshot.narrative.urgentPayoffs.map((item) => item.title),
        ...snapshot.narrative.pendingPayoffs.map((item) => item.title),
      ],
      3,
    ),
    targetPayoffDirectives: buildChapterPayoffDirectives(snapshot, protectedSecrets),
    protectedSecrets,
  };
}

export class ContextAssemblyService {
  async build(input: BuildStateDrivenContextInput): Promise<StateDrivenContextBundle> {
    const snapshot = await canonicalStateService.getSnapshot(input.novelId, {
      chapterId: input.chapterId,
      chapterOrder: input.chapterOrder,
      includeCurrentChapterState: input.includeCurrentChapterState,
      timelineWindow: input.timelineWindow,
    });
    const nextAction = generationDecisionEngine.decideNextAction({
      snapshot,
      policy: input.policy,
      pendingReviewProposalCount: input.pendingReviewProposalCount,
      openAuditIssueCount: input.openAuditIssueCount,
      hasRepairableDraft: input.hasRepairableDraft,
    });
    return {
      snapshot,
      nextAction,
      chapterStateGoal: buildChapterStateGoal(snapshot),
      localCharacters: takeTop(snapshot.characters, 6),
      localConflicts: takeTop(snapshot.narrative.openConflicts, 4),
      localPayoffs: takeTop([
        ...snapshot.narrative.overduePayoffs,
        ...snapshot.narrative.urgentPayoffs,
        ...snapshot.narrative.pendingPayoffs,
      ], 6),
      recentTimeline: takeTop(snapshot.timeline, 4),
      protectedSecrets: takeTop(snapshot.narrative.hiddenKnowledge, 4),
    };
  }
}

export const contextAssemblyService = new ContextAssemblyService();
