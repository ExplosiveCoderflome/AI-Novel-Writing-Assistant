import { estimateTextTokens, summarizeContextBlock } from "./contextBudget";
import type { ContextPolicy, PromptContextBlock } from "./promptTypes";

function truncateBlockToReservedBudget(
  block: PromptContextBlock,
  maxTokens: number,
): PromptContextBlock | null {
  const candidate = summarizeContextBlock(
    block.allowSummary === false ? { ...block, allowSummary: true } : block,
    maxTokens,
  );
  if (candidate && candidate.estimatedTokens <= maxTokens) {
    return candidate;
  }
  const suffix = "[context summarized]";
  const suffixTokens = estimateTextTokens(suffix);
  const budgetForText = Math.max(1, maxTokens - suffixTokens);
  const text = block.content.trim();
  if (!text) {
    return null;
  }
  let maxChars = Math.max(16, Math.floor(budgetForText * 1.2));
  let content = `${text.slice(0, maxChars).trim()}\n${suffix}`;
  let estimated = estimateTextTokens(content);
  while (estimated > maxTokens && maxChars > 8) {
    maxChars = Math.max(8, Math.floor(maxChars * 0.75));
    content = `${text.slice(0, maxChars).trim()}\n${suffix}`;
    estimated = estimateTextTokens(content);
  }
  return {
    ...block,
    content,
    estimatedTokens: Math.min(maxTokens, estimated),
  };
}
export interface ContextSelectionResult {
  selectedBlocks: PromptContextBlock[];
  droppedBlockIds: string[];
  summarizedBlockIds: string[];
  estimatedTokens: number;
}

function dedupeConflictBlocks(blocks: PromptContextBlock[]): { kept: PromptContextBlock[]; droppedIds: string[] } {
  const droppedIds: string[] = [];
  const byConflictGroup = new Map<string, PromptContextBlock>();
  const kept: PromptContextBlock[] = [];

  for (const block of blocks) {
    if (!block.conflictGroup) {
      kept.push(block);
      continue;
    }

    const previous = byConflictGroup.get(block.conflictGroup);
    if (!previous) {
      byConflictGroup.set(block.conflictGroup, block);
      continue;
    }

    const previousFreshness = previous.freshness ?? 0;
    const nextFreshness = block.freshness ?? 0;
    const shouldReplace = nextFreshness > previousFreshness
      || (nextFreshness === previousFreshness && block.priority > previous.priority)
      || (nextFreshness === previousFreshness && block.priority === previous.priority && block.required && !previous.required);
    const winner = shouldReplace ? block : previous;
    byConflictGroup.set(block.conflictGroup, {
      ...winner,
      required: block.required || previous.required,
      allowSummary: block.allowSummary && previous.allowSummary,
    });
    droppedIds.push(shouldReplace ? previous.id : block.id);
  }

  return {
    kept: [...kept, ...byConflictGroup.values()],
    droppedIds,
  };
}

function sortOptionalBlocks(blocks: PromptContextBlock[], policy: ContextPolicy): PromptContextBlock[] {
  const preferred = new Set(policy.preferredGroups ?? []);
  const dropOrder = new Map((policy.dropOrder ?? []).map((group, index) => [group, index]));

  return [...blocks].sort((left, right) => {
    const leftPreferred = preferred.has(left.group) ? 1 : 0;
    const rightPreferred = preferred.has(right.group) ? 1 : 0;
    if (leftPreferred !== rightPreferred) {
      return rightPreferred - leftPreferred;
    }

    if (left.priority !== right.priority) {
      return right.priority - left.priority;
    }

    const leftDrop = dropOrder.get(left.group) ?? Number.MAX_SAFE_INTEGER;
    const rightDrop = dropOrder.get(right.group) ?? Number.MAX_SAFE_INTEGER;
    if (leftDrop !== rightDrop) {
      return rightDrop - leftDrop;
    }

    const leftFreshness = left.freshness ?? 0;
    const rightFreshness = right.freshness ?? 0;
    if (leftFreshness !== rightFreshness) {
      return rightFreshness - leftFreshness;
    }

    return left.id.localeCompare(right.id);
  });
}

export function selectContextBlocks(blocks: PromptContextBlock[], policy: ContextPolicy): ContextSelectionResult {
  const requiredGroups = new Set(policy.requiredGroups ?? []);
  const normalizedBlocks = blocks
    .filter((block) => block.content.trim().length > 0 && block.estimatedTokens > 0)
    .map((block) => !block.required && requiredGroups.has(block.group) ? { ...block, required: true } : block);
  const deduped = dedupeConflictBlocks(normalizedBlocks);
  const requiredBlocks = deduped.kept
    .filter((block) => block.required)
    .sort((left, right) => right.priority - left.priority);
  const optionalBlocks = sortOptionalBlocks(
    deduped.kept.filter((block) => !requiredBlocks.some((required) => required.id === block.id)),
    policy,
  );

  const selectedBlocks: PromptContextBlock[] = [];
  const droppedBlockIds = [...deduped.droppedIds];
  const summarizedBlockIds: string[] = [];
  let usedTokens = 0;

  const addBlock = (block: PromptContextBlock) => {
    selectedBlocks.push(block);
    usedTokens += block.estimatedTokens;
  };

  for (const block of requiredBlocks) {
    if (usedTokens + block.estimatedTokens <= policy.maxTokensBudget) {
      addBlock(block);
      continue;
    }

    const remaining = Math.max(0, policy.maxTokensBudget - usedTokens);
    const summarized = summarizeContextBlock(block, remaining);
    if (summarized && usedTokens + summarized.estimatedTokens <= policy.maxTokensBudget) {
      if (summarized !== block && !summarizedBlockIds.includes(block.id)) {
        summarizedBlockIds.push(block.id);
      }
      addBlock(summarized);
      continue;
    }

    addBlock(block);
  }

  const reservedRemainingByGroup = new Map<string, number>();
  for (const [group, budget] of Object.entries(policy.reservedGroupBudgets ?? {})) {
    if (typeof budget === "number" && Number.isFinite(budget) && budget > 0) {
      reservedRemainingByGroup.set(group, Math.floor(budget));
    }
  }

  for (const block of optionalBlocks) {
    if (usedTokens + block.estimatedTokens <= policy.maxTokensBudget) {
      addBlock(block);
      continue;
    }

    const remaining = Math.max(0, policy.maxTokensBudget - usedTokens);
    const reservedRemaining = reservedRemainingByGroup.get(block.group) ?? 0;

    if (reservedRemaining > remaining) {
      if (block.estimatedTokens <= reservedRemaining) {
        const reservedUsed = Math.max(0, block.estimatedTokens - remaining);
        reservedRemainingByGroup.set(block.group, Math.max(0, reservedRemaining - reservedUsed));
        addBlock(block);
        continue;
      }
      const reservedSummary = truncateBlockToReservedBudget(block, reservedRemaining);
      if (reservedSummary && reservedSummary.estimatedTokens <= reservedRemaining) {
        if (reservedSummary !== block && !summarizedBlockIds.includes(block.id)) {
          summarizedBlockIds.push(block.id);
        }
        const reservedUsed = Math.max(0, reservedSummary.estimatedTokens - remaining);
        reservedRemainingByGroup.set(block.group, Math.max(0, reservedRemaining - reservedUsed));
        addBlock(reservedSummary);
        continue;
      }
    }

    const summarized = summarizeContextBlock(block, remaining);
    if (summarized && usedTokens + summarized.estimatedTokens <= policy.maxTokensBudget) {
      if (summarized !== block && !summarizedBlockIds.includes(block.id)) {
        summarizedBlockIds.push(block.id);
      }
      addBlock(summarized);
      continue;
    }

    if (reservedRemaining > 0) {
      if (block.estimatedTokens <= reservedRemaining) {
        reservedRemainingByGroup.set(block.group, reservedRemaining - block.estimatedTokens);
        addBlock(block);
        continue;
      }
      const reservedSummary = truncateBlockToReservedBudget(block, reservedRemaining);
      if (reservedSummary && reservedSummary.estimatedTokens <= reservedRemaining) {
        if (reservedSummary !== block && !summarizedBlockIds.includes(block.id)) {
          summarizedBlockIds.push(block.id);
        }
        reservedRemainingByGroup.set(block.group, reservedRemaining - reservedSummary.estimatedTokens);
        addBlock(reservedSummary);
        continue;
      }
    }

    droppedBlockIds.push(block.id);
  }

  return {
    selectedBlocks,
    droppedBlockIds,
    summarizedBlockIds,
    estimatedTokens: usedTokens,
  };
}
