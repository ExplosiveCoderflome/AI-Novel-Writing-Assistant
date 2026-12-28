import type {
  ChapterEditorAiRevisionRequest,
  ChapterEditorAiRevisionResponse,
  Chapter,
  ChapterEditorDiagnosticCard,
  ChapterEditorOperation,
  ChapterEditorCursorContinuationRequest,
  ChapterEditorCursorOperation,
  ChapterEditorRevisionScope,
  ChapterEditorWorkspaceResponse,
} from "@ai-novel/shared/types/novel";

import type { UiFeedback } from "@/i18n";

export type ChapterEditorLayoutMode = "standard" | "wide" | "immersive";

export interface ChapterEditorSelectionRange {
  from: number;
  to: number;
  text: string;
}

export interface ChapterEditorSessionState extends Partial<ChapterEditorAiRevisionResponse> {
  status: "idle" | "loading" | "ready" | "error";
  requestSource?: ChapterEditorAiRevisionRequest["source"];
  presetOperation?: ChapterEditorOperation;
  customInstruction?: string;
  viewMode: "inline" | "block";
  errorMessage?: UiFeedback;
  mode: "revision" | "continuation";
  continuationOperation?: ChapterEditorCursorOperation;
  diagnosticCard?: ChapterEditorDiagnosticCard;
}

export interface ChapterEditorCursorRequestBuilderInput {
  operation: ChapterEditorCursorOperation;
  cursorOffset: number;
  content: string;
  context: ChapterEditorCursorContinuationRequest["context"];
  instruction?: string;
  provider?: import("@ai-novel/shared/types/llm").LLMProvider;
  model?: string;
  temperature?: number;
}

export interface ChapterEditorShellProps {
  novelId: string;
  chapter: Chapter | undefined;
  /** Extra controls rendered at the left of the editor toolbar row (host-page actions). */
  headerExtra?: import("react").ReactNode;
  /** Optional whole-chapter safe rewrite panel integrated into the right AI assistant panel. */
  safeRewriteNode?: import("react").ReactNode;
  workspace: ChapterEditorWorkspaceResponse | null;
  workspaceStatus: "loading" | "ready" | "error";
  onBack?: () => void;
  backLabel?: string;
  /** When true, the host handles busy/unsaved leave confirmation instead of calling window.confirm. */
  externalLeaveGuard?: boolean;
  onChapterSaved?: () => Promise<void>;
  hasDownstreamChapters?: boolean;
  onHandoffToBookEdit?: (prompt: string) => void;
  onHandoffToStoryBranching?: (request: { forkAfterChapterOrder: number; authorQuestion: string }) => void;
  initialImpact?: {
    key: string;
    paragraph: number;
    before: string;
    instruction: string;
    source?: "book_edit" | "character_impact";
    reason?: string;
    queueRemaining?: number;
  } | null;
  initialRevisionFocus?: {
    key: string;
    title: string;
    detail?: string;
    instruction: string;
    quote?: string | null;
    paragraph?: number | null;
  } | null;
  onImpactApplied?: () => void | Promise<void>;
  onEditingStateChange?: (state: { isDirty: boolean; isBusy: boolean; hasCandidate: boolean }) => void;
  onSelectionTextChange?: (text: string | null, occurrenceIndex?: number) => void;
  discardDraftRef?: { current: (() => void) | null };
  onOpenVersionHistory?: () => void;
  onRefreshWorkspace?: () => void;
  isRefreshingWorkspace?: boolean;
  onRunFullAudit?: () => void;
  onGenerateChapterPlan?: () => void;
  onReplanChapter?: () => void;
  isRunningFullAudit?: boolean;
  isGeneratingChapterPlan?: boolean;
  isReplanningChapter?: boolean;
}

export interface ChapterEditorRequestBuilderInput {
  source: "preset" | "freeform";
  scope: ChapterEditorRevisionScope;
  presetOperation?: ChapterEditorOperation;
  instruction?: string;
  repairBrief?: ChapterEditorAiRevisionRequest["repairBrief"];
  selection?: ChapterEditorSelectionRange | null;
  content: string;
  contextRange?: ChapterEditorSelectionRange | null;
  provider?: import("@ai-novel/shared/types/llm").LLMProvider;
  model?: string;
  temperature?: number;
}

export interface ChapterEditorDiagnosticSelectionState {
  card: ChapterEditorDiagnosticCard;
  fromTask?: boolean;
}

export type BuildAiRevisionRequest = (
  input: ChapterEditorRequestBuilderInput,
) => ChapterEditorAiRevisionRequest;
