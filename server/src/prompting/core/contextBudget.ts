import type { PromptContextBlock } from "./promptTypes";

const CJK_OR_FULLWIDTH_PATTERN = /[\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/gu;

export function estimateTextTokens(text: string): number {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return 0;
  }
  const cjkMatches = normalized.match(CJK_OR_FULLWIDTH_PATTERN);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjkCount = normalized.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 0.75 + nonCjkCount / 4));
}

export function createContextBlock(input: {
  id: string;
  group: string;
  priority: number;
  required?: boolean;
  content: string;
  conflictGroup?: string;
  freshness?: number;
  allowSummary?: boolean;
  summaryStrategy?: "head" | "tail";
  reuseScope?: PromptContextBlock["reuseScope"];
}): PromptContextBlock {
  return {
    reuseScope: input.reuseScope,
    id: input.id,
    group: input.group,
    priority: input.priority,
    required: input.required ?? false,
    content: input.content.trim(),
    estimatedTokens: estimateTextTokens(input.content),
    conflictGroup: input.conflictGroup,
    freshness: input.freshness,
    allowSummary: input.allowSummary ?? true,
    summaryStrategy: input.summaryStrategy,
  };
}

export function summarizeContextBlock(block: PromptContextBlock, maxTokens: number): PromptContextBlock | null {
  if (!block.allowSummary || maxTokens <= 0) {
    return null;
  }

  if (block.summaryStrategy === "tail") {
    // A continuation needs the actual ending, even if only part of a paragraph fits.
    const text = block.content;
    let low = 0;
    let high = text.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (estimateTextTokens(text.slice(mid)) > maxTokens) low = mid + 1;
      else high = mid;
    }
    const tail = text.slice(low).replace(/^[\uDC00-\uDFFF]/, "");
    const boundary = tail.indexOf("\n");
    const content = (boundary >= 0 && boundary < tail.length / 2 ? tail.slice(boundary + 1) : tail).trimStart();
    return content ? { ...block, content, estimatedTokens: estimateTextTokens(content) } : null;
  }

  const lines = block.content
    .split(/\r?\n/g)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return null;
  }

  const suffix = "[context summarized]";
  const suffixTokens = estimateTextTokens(suffix);
  const header = lines[0];
  const body = lines.slice(1);
  const summaryLines = [header];
  let usedTokens = estimateTextTokens(header) + suffixTokens;

  for (const line of body) {
    const nextTokens = estimateTextTokens(line);
    if (usedTokens + nextTokens > maxTokens) {
      break;
    }
    summaryLines.push(line);
    usedTokens += nextTokens;
  }

  if (summaryLines.length === lines.length && block.estimatedTokens <= maxTokens) {
    return block;
  }

  const content = `${summaryLines.join("\n")}\n${suffix}`;
  return {
    ...block,
    content,
    estimatedTokens: estimateTextTokens(content),
  };
}

export function buildCompressionLog(
  blocks: PromptContextBlock[],
  totalBudgetTokens: number,
): { dropped: string[]; summarized: string[]; usedTokens: number; budgetTokens: number } {
  let used = 0;
  const dropped: string[] = [];
  const summarized: string[] = [];
  const sorted = [...blocks].sort((a, b) => b.priority - a.priority);
  for (const block of sorted) {
    if (used + block.estimatedTokens <= totalBudgetTokens) {
      used += block.estimatedTokens;
      continue;
    }

    const remaining = Math.max(0, totalBudgetTokens - used);
    const summarizedBlock = summarizeContextBlock(block, remaining);
    if (summarizedBlock && used + summarizedBlock.estimatedTokens <= totalBudgetTokens) {
      if (summarizedBlock !== block && !summarized.includes(block.id)) {
        summarized.push(block.id);
      }
      used += summarizedBlock.estimatedTokens;
      continue;
    }

    if (!block.required) {
      dropped.push(block.id);
    } else {
      used += block.estimatedTokens;
    }
  }
  return { dropped, summarized, usedTokens: used, budgetTokens: totalBudgetTokens };
}
