import type { LLMProvider } from "./llm.js";
import type { ModelRouteTaskType } from "./novel.js";
import type { NovelWorkflowCheckpoint } from "./novelWorkflow.js";
import type { TaskStatus } from "./task.js";
import type { UiMessage } from "./api.js";
import type { NarrativeForm } from "./creationStudio.js";

export interface QuickSetupProviderOption {
  id: LLMProvider;
  kind: "builtin" | "custom";
  name: string;
  requiresApiKey: boolean;
  hasApiKey?: boolean;
  configured: boolean;
  active: boolean;
  currentModel: string;
  defaultModel: string;
  currentBaseURL: string;
  defaultBaseURL: string;
  models: string[];
}

export interface QuickSetupRouteCoverage {
  configured: number;
  total: number;
  missingTaskTypes: ModelRouteTaskType[];
}

export interface QuickSetupStatus {
  readyForCreation: boolean;
  providers: QuickSetupProviderOption[];
  selectedProvider: LLMProvider | null;
  selectedModel: string | null;
  routeCoverage: QuickSetupRouteCoverage;
  blockingReasons: string[];
  blockingReasonUiMessages?: UiMessage[];
  recommendedAction: "configure_provider" | "repair_routes" | "start_creating";
}

export interface CompleteQuickSetupRequest {
  providerKind: "builtin" | "custom";
  provider?: LLMProvider;
  customProviderName?: string;
  apiKey?: string;
  baseURL?: string;
  model: string;
}

export interface CompleteQuickSetupResult {
  status: QuickSetupStatus;
  provider: LLMProvider;
  model: string;
  activeSelection?: {
    provider: LLMProvider;
    model: string;
    temperature: number;
    maxTokens?: number;
  };
  plainConnectionReady: boolean;
  structuredConnectionReady: boolean;
}

export type FirstNovelMilestoneKey =
  | "environment"
  | "idea_direction"
  | "preparation"
  | "production_choice"
  | "first_chapter";

export interface FirstNovelMilestone {
  key: FirstNovelMilestoneKey;
  title: string;
  titleUiMessage?: UiMessage;
  description: string;
  descriptionUiMessage?: UiMessage;
  status: "pending" | "current" | "completed" | "attention";
  resultSummary?: string | null;
  resultSummaryUiMessage?: UiMessage;
}

export interface FirstNovelOnboardingProjection {
  graduated: boolean;
  refreshWhileRunning: boolean;
  currentMilestone: FirstNovelMilestoneKey;
  completedCount: number;
  totalCount: number;
  headline: string;
  headlineUiMessage?: UiMessage;
  description: string;
  descriptionUiMessage?: UiMessage;
  reason: string;
  reasonUiMessage?: UiMessage;
  primaryAction: {
    label: string;
    labelUiMessage?: UiMessage;
    route: string;
    kind: "navigate" | "open_quick_setup" | "resume";
  };
  novel: {
    id: string;
    title: string;
    narrativeForm: NarrativeForm;
    creationExperience: "simple" | "professional";
  } | null;
  directorTask: {
    id: string;
    status: TaskStatus;
    checkpointType: NovelWorkflowCheckpoint | null;
    currentStage: string | null;
    currentItemLabel: string | null;
    lastError: string | null;
  } | null;
  firstReadableChapter: {
    id: string;
    title: string;
    order: number;
    novelId: string;
  } | null;
  milestones: FirstNovelMilestone[];
  optionalEnhancements: Array<{
    key: "knowledge" | "style" | "image";
    title: string;
    titleUiMessage?: UiMessage;
    description: string;
    descriptionUiMessage?: UiMessage;
    route: string;
  }>;
}
