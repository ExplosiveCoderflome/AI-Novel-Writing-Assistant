import { NOVEL_LIST_PAGE_LIMIT_DEFAULT, NOVEL_LIST_PAGE_LIMIT_MAX } from "@ai-novel/shared/types/pagination";
import type { NovelExportFormat, NovelExportScope } from "@ai-novel/shared/types/novelExport";
import type { NovelListWorkbenchSummary } from "@ai-novel/shared/types/novelListSummary";
import type {
  Chapter,
  Character,
  Novel,
  NovelAutoDirectorTaskSummary,
  NovelBible,
  NovelStoryMode,
  PlotBeat,
} from "@ai-novel/shared/types/novel";
import type { ImageAsset, ImageTaskStatus } from "@ai-novel/shared/types/image";

export interface NovelWorkspaceEntry {
  directorVersion?: "v1" | "v2";
  directorEpoch?: number;
  /** App-owned creation entry; it never grants generation or recovery authority. */
  workspaceSourceRoute?: string | null;
}

export function getNovelWorkflowAttention(
  task?: Pick<NovelAutoDirectorTaskSummary, "status" | "pendingManualRecovery"> | null,
): "recovery" | "confirmation" | null {
  if (task?.pendingManualRecovery) {
    return "recovery";
  }
  return task?.status === "waiting_approval" ? "confirmation" : null;
}

export type NovelListItem = Pick<
  Novel,
  | "id"
  | "title"
  | "penName"
  | "description"
  | "targetAudience"
  | "bookSellingPoint"
  | "competingFeel"
  | "first30ChapterPromise"
  | "commercialTags"
  | "status"
  | "writingLanguage"
  | "writingMode"
  | "projectMode"
  | "creationExperience"
  | "narrativeForm"
  | "targetWordCount"
  | "derivedFromNovelId"
  | "writingPlatform"
  | "writingPlatformProfileVersion"
  | "narrativePov"
  | "pacePreference"
  | "styleTone"
  | "emotionIntensity"
  | "aiFreedom"
  | "postGenerationStyleReviewEnabled"
  | "defaultChapterLength"
  | "estimatedChapterCount"
  | "projectStatus"
  | "storylineStatus"
  | "outlineStatus"
  | "resourceReadyScore"
  | "sourceNovelId"
  | "sourceKnowledgeDocumentId"
  | "continuationBookAnalysisId"
  | "continuationBookAnalysisSections"
  | "referenceBookAnalysisId"
  | "referenceBookAnalysisSections"
  | "genreId"
  | "primaryStoryModeId"
  | "secondaryStoryModeId"
  | "worldId"
  | "tokenUsage"
  | "createdAt"
  | "updatedAt"
> & NovelWorkspaceEntry & {
  completionRatio?: number;
  bookProgress?: import("@ai-novel/shared/types/director/bookProgress").NovelBookProgress;
  primaryCover?: ImageAsset | null;
  coverGeneration?: {
    taskId: string;
    status: ImageTaskStatus;
  } | null;
  _count: {
    chapters: number;
    characters: number;
    plotBeats?: number;
  };
  genre?: {
    id: string;
    name: string;
  } | null;
  world?: {
    id: string;
    name: string;
    worldType?: string | null;
  } | null;
  latestAutoDirectorTask?: NovelAutoDirectorTaskSummary | null;
  latestCreationStudioTask?: NovelAutoDirectorTaskSummary | null;
};

export interface NovelListResponse {
  aiUsageAvailable?: boolean;
  items: NovelListItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  workbenchSummary?: NovelListWorkbenchSummary;
}

export interface NovelDetailResponse extends Novel, NovelWorkspaceEntry {
  chapters: Chapter[];
  characters: Character[];
  bible?: NovelBible | null;
  plotBeats?: PlotBeat[];
  genre?: {
    id: string;
    name: string;
  } | null;
  primaryStoryMode?: NovelStoryMode | null;
  secondaryStoryMode?: NovelStoryMode | null;
  world?: {
    id: string;
    name: string;
    worldType?: string | null;
    description?: string | null;
    overviewSummary?: string | null;
    axioms?: string | null;
    magicSystem?: string | null;
    conflicts?: string | null;
  } | null;
}

export interface DraftOptimizePreview {
  optimizedDraft: string;
  mode: "full" | "selection";
  selectedText?: string | null;
}

export function normalizeNovelListLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) {
    return NOVEL_LIST_PAGE_LIMIT_DEFAULT;
  }
  return Math.max(1, Math.min(NOVEL_LIST_PAGE_LIMIT_MAX, Math.floor(limit)));
}

export function extractFileName(contentDisposition: string | undefined, fallback: string): string {
  if (!contentDisposition) {
    return fallback;
  }
  const match = contentDisposition.match(/filename="?([^"]+)"?/i);
  if (!match?.[1]) {
    return fallback;
  }
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function sanitizeFileNamePart(input: string | null | undefined): string {
  const cleaned = (input ?? "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "novel";
}

function padTimeUnit(value: number): string {
  return String(Math.max(0, Math.floor(value))).padStart(2, "0");
}

export function buildExportTimestamp(input: Date = new Date()): string {
  return [
    input.getFullYear(),
    padTimeUnit(input.getMonth() + 1),
    padTimeUnit(input.getDate()),
  ].join("")
    + "-"
    + [
      padTimeUnit(input.getHours()),
      padTimeUnit(input.getMinutes()),
      padTimeUnit(input.getSeconds()),
    ].join("");
}

export function buildNovelExportFallbackFileName(
  title: string | null | undefined,
  format: NovelExportFormat,
  scope: NovelExportScope = "full",
): string {
  const extension = format === "markdown" ? "md" : format === "zip" ? "zip" : format === "json" ? "json" : "txt";
  const scopeSuffix = scope === "full" ? "" : `-${scope}`;
  return `${sanitizeFileNamePart(title)}${scopeSuffix}-${buildExportTimestamp()}.${extension}`;
}
