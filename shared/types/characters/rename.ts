import { z } from "zod";
import type { UiMessage } from "../api.js";
import { customValidationRefinement } from "../validation/index.js";

export const characterRenameMode = z.enum(["setting", "story"]);
export const characterRenamePreviewInput = z.object({
  requestId: z.string().min(1).max(160),
  newName: z.string().trim().min(1).max(80).refine(value => !/[\r\n]/.test(value), customValidationRefinement("validation:characterRename.singleLine")),
  mode: characterRenameMode,
  effectiveFromChapterOrder: z.number().int().positive().optional(),
  ambiguousName: z.boolean().default(false),
}).strict();
export const characterRenameSelection = z.object({
  excludedCategories: z.array(z.string()).default([]),
  excludedChapterIds: z.array(z.string()).default([]),
  excludedItemIds: z.array(z.string()).default([]),
  includedAmbiguousIds: z.array(z.string()).default([]),
}).strict();
export const characterRenameApplyInput = z.object({selection: characterRenameSelection}).strict();
export type CharacterRenameMode = z.infer<typeof characterRenameMode>;
export type CharacterRenamePreviewInput = z.infer<typeof characterRenamePreviewInput>;
export type CharacterRenameSelection = z.infer<typeof characterRenameSelection>;

export const characterRenameCategoryLabels: Record<string, string> = {
  profile: "小说与角色资料", planning: "大纲与卷章规划", prose: "章节正文", derived: "摘要与状态资料", ledger: "伏笔与资源台账",
};
export type CharacterRenameStatus = "preview" | "applying" | "partial" | "completed" | "completed_with_conflicts" | "rolling_back" | "reverted" | "reverted_with_conflicts";
export interface CharacterRenameOccurrence {
  id: string;
  start: number;
  end: number;
  path?: Array<string | number>;
  context: string;
  ambiguous: boolean;
  reason?: string;
  reasonUiMessage?: UiMessage;
}
export interface CharacterRenameItem {
  id: string;
  category: string;
  title: string;
  titleUiMessage?: UiMessage;
  field: string;
  chapterId: string | null;
  chapterOrder: number | null;
  status: string;
  occurrences: CharacterRenameOccurrence[];
  error: string | null;
  errorUiMessage?: UiMessage;
}
export interface CharacterRenameOperation {
  id: string;
  novelId: string;
  characterId: string;
  oldName: string;
  newName: string;
  mode: CharacterRenameMode;
  effectiveFromChapterOrder: number | null;
  status: CharacterRenameStatus;
  warnings: string[];
  warningUiMessages?: Array<UiMessage | undefined>;
  selection: CharacterRenameSelection;
  counts: {total: number; occurrences: number; ambiguous: number; applied: number; conflicts: number; excluded: number; replaced: number; remaining: number};
  error: string | null;
  errorUiMessage?: UiMessage;
  createdAt: string;
}
export interface CharacterRenamePage {
  operation: CharacterRenameOperation;
  items: CharacterRenameItem[];
  nextCursor: string | null;
}
