import { parseBookGoalJson } from "@ai-novel/shared/types/director/bookGoal";

export interface CreativeRequirements {
  genreDescription?: string;
  styleTone?: string;
  competingFeel?: string;
  bookSellingPoint?: string;
  first30ChapterPromise?: string;
  authorStatement?: string;
  lockedGoals?: Record<string, string>;
  suggestions?: Record<string, string>;
  titleStyle?: string;
  titleAvoid?: string;
  forbiddenElements?: string[];
}

type CreativeSource = Partial<Record<"genreDescription" | "styleTone" | "competingFeel" | "bookSellingPoint"
  | "first30ChapterPromise" | "bookGoalJson" | "titleStyle" | "titleAvoid", string | null>> & {
  forbiddenElements?: string[];
};

// Preserve the author's wording and the distinction between decisions and proposals.
export function buildCreativeRequirements(source: CreativeSource): CreativeRequirements | undefined {
  const result: CreativeRequirements = {};
  for (const key of ["genreDescription", "styleTone", "competingFeel", "bookSellingPoint",
    "first30ChapterPromise", "titleStyle", "titleAvoid"] as const) {
    const value = source[key]?.trim();
    if (value) result[key] = value;
  }
  const forbidden = source.forbiddenElements?.map(item => item.trim()).filter(Boolean);
  if (forbidden?.length) result.forbiddenElements = forbidden;
  const goal = parseBookGoalJson(source.bookGoalJson);
  if (goal?.authorStatement && goal.authorStatementSource !== "open") {
    if (goal.authorStatementSource === "ai_suggested") result.suggestions = { authorStatement: goal.authorStatement };
    else result.authorStatement = goal.authorStatement;
  }
  for (const item of goal?.items ?? []) {
    if (!item.value || item.source === "open") continue;
    const group = item.source === "author_locked" ? "lockedGoals" : "suggestions";
    (result[group] ??= {})[item.key] = item.value;
  }
  return Object.keys(result).length ? result : undefined;
}
