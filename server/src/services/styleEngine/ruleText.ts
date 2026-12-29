import { STANDARD_STYLE_RULE_KEYS } from "./ruleFieldCatalog";

const MAX_RULE_TEXT_DEPTH = 8;
const PREFERRED_GROUP_SUMMARY_KEYS = ["应该怎么写", "summary", "howToWrite"] as const;

function truncateByCodePoints(text: string, maxCodePoints: number): string {
  const chars = Array.from(text);
  return chars.length > maxCodePoints ? `${chars.slice(0, maxCodePoints - 1).join("")}…` : text;
}

export function ruleText(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): string {
  if (value == null || depth > MAX_RULE_TEXT_DEPTH) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value !== "object") return "";
  if (seen.has(value)) return "";
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value
        .map((item) => ruleText(item, depth + 1, seen))
        .filter(Boolean)
        .join("、");
    }
    return Object.entries(value)
      .flatMap(([key, child]) => {
        const text = ruleText(child, depth + 1, seen);
        if (!text) return [];
        const label = key.trim();
        return [label ? `${label}：${text}` : text];
      })
      .join("；");
  } finally {
    seen.delete(value);
  }
}

export function withRuleSummary(rules: Record<string, unknown>): Record<string, unknown> {
  if (typeof rules.summary === "string" && rules.summary.trim()) return rules;
  if (rules.summary != null && typeof rules.summary !== "string") return rules;
  const lines = Object.entries(rules).flatMap(([key, value]) => {
    if (STANDARD_STYLE_RULE_KEYS.has(key)) return [];
    const record = value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
    let preferred = "";
    if (record) {
      for (const candidateKey of PREFERRED_GROUP_SUMMARY_KEYS) {
        if (candidateKey in record) {
          preferred = ruleText(record[candidateKey]);
          if (preferred) break;
        }
      }
    }
    const text = preferred || ruleText(value);
    const label = key.trim();
    return text ? [label ? `${label}：${text}` : text] : [];
  });
  if (!lines.length) return rules;
  return { ...rules, summary: truncateByCodePoints(lines.slice(0, 2).join("；"), 100) };
}
