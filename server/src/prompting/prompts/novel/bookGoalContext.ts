import {
  BOOK_GOAL_ITEM_KEYS,
  hasBookGoalContent,
  type BookGoal,
  type BookGoalItemKey,
  type GoalSource,
} from "@ai-novel/shared/types/director/bookGoal";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import { createContextBlock } from "../../core/contextBudget";
import type { PromptContextBlock } from "../../core/promptTypes";

const ITEM_LABELS_ZH: Record<BookGoalItemKey, string> = {
  protagonist_end_state: "主角最终状态",
  final_conflict: "终局核心对决",
  world_reach: "全书舞台与世界边界",
  core_relationship_end: "核心关系归宿",
  must_deliver: "必须兑现的看点",
  avoid: "明确不要走的方向",
  final_emotion: "结局情绪余味",
};

const ITEM_LABELS_EN: Record<BookGoalItemKey, string> = {
  protagonist_end_state: "Protagonist End State",
  final_conflict: "Final Conflict",
  world_reach: "World / Stage Reach",
  core_relationship_end: "Core Relationship Resolution",
  must_deliver: "Must Deliver",
  avoid: "Must Avoid",
  final_emotion: "Final Emotional Resonance",
};

export interface StructuredBookGoalSummary {
  scaleLabel?: string;
  authorStatement?: string;
  authorStatementSource?: Exclude<GoalSource, "open">;
  authorLocked: Array<{ key: BookGoalItemKey; value: string }>;
  aiSuggested: Array<{ key: BookGoalItemKey; value: string }>;
}

function resolveStatementTier(goal: BookGoal): Exclude<GoalSource, "open"> | null {
  if (!goal.authorStatement.trim()) return null;
  if (goal.authorStatementSource === "ai_suggested" || goal.authorStatementSource === "open") {
    return "ai_suggested";
  }
  return "author_locked";
}

function collectTieredItems(goal: BookGoal): {
  authorLocked: Array<{ key: BookGoalItemKey; value: string }>;
  aiSuggested: Array<{ key: BookGoalItemKey; value: string }>;
} {
  const byKey = new Map(goal.items.map((item) => [item.key, item]));
  const authorLocked: Array<{ key: BookGoalItemKey; value: string }> = [];
  const aiSuggested: Array<{ key: BookGoalItemKey; value: string }> = [];

  for (const key of BOOK_GOAL_ITEM_KEYS) {
    const item = byKey.get(key);
    const value = item?.value?.trim() ?? "";
    if (!item || !value || item.source === "open") continue;
    if (item.source === "author_locked") {
      authorLocked.push({ key, value });
    } else if (item.source === "ai_suggested") {
      aiSuggested.push({ key, value });
    }
  }

  return { authorLocked, aiSuggested };
}

export function summarizeBookGoalForStructuredInput(
  goal: BookGoal | null | undefined,
): StructuredBookGoalSummary | null {
  if (!goal || !hasBookGoalContent(goal)) return null;
  const scaleLabel = goal.scaleLabel.trim();
  const authorStatement = goal.authorStatement.trim();
  const statementTier = resolveStatementTier(goal);
  const { authorLocked, aiSuggested } = collectTieredItems(goal);

  if (!scaleLabel && !authorStatement && authorLocked.length === 0 && aiSuggested.length === 0) {
    return null;
  }

  return {
    ...(scaleLabel ? { scaleLabel } : {}),
    ...(authorStatement && statementTier
      ? { authorStatement, authorStatementSource: statementTier }
      : {}),
    authorLocked,
    aiSuggested,
  };
}

export function formatBookGoalForDownstream(
  goal: BookGoal | null | undefined,
  options?: {
    writingLanguage?: WritingLanguage;
    header?: string;
  },
): string {
  const summary = summarizeBookGoalForStructuredInput(goal);
  if (!summary) return "";

  const isEn = options?.writingLanguage === "en";
  const labels = isEn ? ITEM_LABELS_EN : ITEM_LABELS_ZH;
  const lines: string[] = [];

  if (options?.header?.trim()) {
    lines.push(options.header.trim());
  }

  if (summary.scaleLabel) {
    lines.push(isEn ? `Story scale: ${summary.scaleLabel}` : `故事格局：${summary.scaleLabel}`);
  }

  if (summary.authorStatement && summary.authorStatementSource) {
    if (summary.authorStatementSource === "author_locked") {
      lines.push(
        isEn
          ? `Author ending statement [author_locked]: ${summary.authorStatement}`
          : `作者终局原话 [author_locked]：${summary.authorStatement}`,
      );
    } else {
      lines.push(
        isEn
          ? `Tentative AI ending statement [ai_suggested, adjustable]: ${summary.authorStatement}`
          : `AI 暂定终局说明 [ai_suggested，可随剧情调整]：${summary.authorStatement}`,
      );
    }
  }

  if (summary.authorLocked.length > 0) {
    lines.push(
      isEn
        ? "[Author-Locked — MUST obey strictly; never contradict or rewrite]"
        : "【作者已锁定（必须严格遵守，不得违背或改写）】",
    );
    for (const item of summary.authorLocked) {
      lines.push(`- ${labels[item.key]} (${item.key}): ${item.value}`);
    }
  }

  if (summary.aiSuggested.length > 0) {
    lines.push(
      isEn
        ? "[AI-Suggested — adjustable reference; do not harden into rigid bans]"
        : "【AI 建议参考（可随剧情自然调整，切勿硬化为绝对禁令）】",
    );
    for (const item of summary.aiSuggested) {
      lines.push(`- ${labels[item.key]} (${item.key}): ${item.value}`);
    }
  }

  return lines.join("\n");
}

export function buildBookGoalContextBlock(
  goal: BookGoal | null | undefined,
  options?: {
    writingLanguage?: WritingLanguage;
    purposeHint?: string;
    priority?: number;
  },
): PromptContextBlock | null {
  const isEn = options?.writingLanguage === "en";
  const defaultHeader = isEn
    ? "Whole-book goal (single source of truth; obey [author_locked] strictly, treat [ai_suggested] as adjustable reference, never invent constraints for omitted open slots):"
    : "全书目标（单一真相源；严格遵守 [author_locked]，[ai_suggested] 仅作可调参考，未列出的留白维度不得编造硬约束）：";
  const header = options?.purposeHint?.trim()
    ? `${defaultHeader}\n${options.purposeHint.trim()}`
    : defaultHeader;
  const content = formatBookGoalForDownstream(goal, {
    writingLanguage: options?.writingLanguage,
    header,
  });
  if (!content) return null;

  return createContextBlock({
    id: "book_goal",
    group: "book_goal",
    priority: options?.priority ?? 99,
    required: true,
    allowSummary: false,
    content,
  });
}
