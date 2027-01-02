import type { AntiAiRule } from "@ai-novel/shared/types/styleEngine";
import { prisma } from "../../db/prisma";
import { mapAntiAiRuleRow } from "./helpers";

function normalizeRuleIds(ruleIds: string[] | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const rawId of ruleIds ?? []) {
    const id = rawId.trim();
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    result.push(id);
  }
  return result;
}

export async function listPreviewAntiAiRules(ruleIds: string[] | undefined): Promise<AntiAiRule[]> {
  const ids = normalizeRuleIds(ruleIds);
  if (ids.length === 0) {
    return [];
  }

  const rows = await prisma.antiAiRule.findMany({
    where: {
      id: { in: ids },
    },
  });
  const order = new Map(ids.map((id, index) => [id, index]));
  return rows
    .map((row) => mapAntiAiRuleRow(row))
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

export function mergeAntiAiRules(baseRules: AntiAiRule[], previewRules: AntiAiRule[]): AntiAiRule[] {
  const seen = new Set<string>();
  const result: AntiAiRule[] = [];
  for (const rule of [...baseRules, ...previewRules]) {
    if (seen.has(rule.id)) {
      continue;
    }
    seen.add(rule.id);
    result.push(rule);
  }
  return result;
}

function ruleHints(rule: AntiAiRule): string {
  const suggestions = rule.rewriteSuggestion?.trim();
  return [
    rule.detectPatterns?.length
      ? ` Contextual cues only, never proof of a violation: ${JSON.stringify(rule.detectPatterns)}`
      : "",
    suggestions ? ` 修正建议：${suggestions}` : "",
  ].join("");
}

function describeRule(rule: AntiAiRule): string {
  const instruction = rule.promptInstruction?.trim() || rule.description;
  return `- [${rule.id}] ${rule.name} (${rule.type}/${rule.severity}): ${instruction}`;
}

export function buildAntiAiRuleCatalogText(rules: AntiAiRule[]): string {
  return rules.map(rule => describeRule(rule) + ruleHints(rule)).join("\n");
}

export function buildAntiAiRuleDirectiveText(
  preview: AntiAiRule[],
  effective: AntiAiRule[] = [],
): string {
  const hints = effective.flatMap(rule => {
    const text = ruleHints(rule);
    return text ? [`- [${rule.id}] ${rule.name}:${text}`] : [];
  });
  return [
    ...(preview.length ? ["Temporary anti-AI test rules:", buildAntiAiRuleCatalogText(preview)] : []),
    ...(hints.length ? ["Active rule guidance:", ...hints] : []),
  ].join("\n");
}
