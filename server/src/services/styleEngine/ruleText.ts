const MAX_RULE_TEXT_DEPTH = 8;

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
  const lines = Object.entries(rules).flatMap(([key, value]) => {
    const record = value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
    const preferred = record && "应该怎么写" in record ? ruleText(record.应该怎么写) : "";
    const text = preferred || ruleText(value);
    const label = key.trim();
    return text ? [label ? `${label}：${text}` : text] : [];
  });
  if (!lines.length || (rules.summary != null && typeof rules.summary !== "string")) return rules;
  const summary = lines.slice(0, 2).join("；");
  return { ...rules, summary: summary.length > 100 ? `${summary.slice(0, 99)}…` : summary };
}
