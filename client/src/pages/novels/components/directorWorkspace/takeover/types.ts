import type {DirectorAutoExecutionPlan} from "@ai-novel/shared/types/novelDirector";
import type {UiMessage} from "@ai-novel/shared/types/api";

export interface TakeoverPresentation {
  uiMessages?: Partial<Record<"diagnosis" | "nextStep" | "actionLabel" | "summary" | "title" | "status" | "detail", UiMessage>>;
  noteUiMessages?: Array<UiMessage | undefined>;
  rangeUiMessages?: UiMessage[];
  detailUiMessages?: UiMessage[];
  entryStepUiMessage?: UiMessage;
}

export type TakeoverScopeMode = "book" | "chapter_range" | "volume";

export interface TakeoverGuidanceViewModel extends TakeoverPresentation {
  diagnosis: string;
  nextStep: string;
  protectionNotes: string[];
  riskLevel: "safe" | "caution";
  actionLabel: string;
}

export interface TakeoverProgressCard extends TakeoverPresentation {
  title: string;
  status: string;
  detail: string;
}

export interface TakeoverProgressInspectionViewModel extends TakeoverPresentation {
  cards: TakeoverProgressCard[];
  summary: string;
}

export interface TakeoverChapterTargetViewModel extends TakeoverPresentation {
  startOrder: number;
  maxOrder: number;
  selectedOrder: number;
  plan: DirectorAutoExecutionPlan;
  actionLabel: string;
  summary: string;
}

export interface TakeoverContinuousTargetViewModel extends TakeoverPresentation {
  startOrder: number;
  currentWindowEndOrder: number;
  targetOrder: number;
  selectedOrder: number;
  actionLabel: string;
  summary: string;
}
