import type { EffectiveModelRoute, ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import type { RouteDraft } from "../../modelRoutes.utils";

export type RouteTaskGroupId = "core" | "review" | "background";

export type FunctionalRouteGroupId =
  | "planning"
  | "writing"
  | "review_repair"
  | "summary_extraction"
  | "chat";

export interface FunctionalRouteGroupDefinition {
  id: FunctionalRouteGroupId;
  primaryTaskType: ModelRouteTaskType;
  taskTypes: readonly ModelRouteTaskType[];
  /** Non-deprecated sub-tasks shown first when splitting a multi-task group. */
  expandableTaskTypes: readonly ModelRouteTaskType[];
  /** Legacy / linked sub-tasks that automatically follow the group unless overridden in advanced mode. */
  linkedTaskTypes: readonly ModelRouteTaskType[];
}

export const FUNCTIONAL_ROUTE_GROUPS: readonly FunctionalRouteGroupDefinition[] = [
  {
    id: "planning",
    primaryTaskType: "planner",
    taskTypes: ["planner", "replan"],
    expandableTaskTypes: ["planner", "replan"],
    linkedTaskTypes: ["replan"],
  },
  {
    id: "writing",
    primaryTaskType: "writer",
    taskTypes: ["writer"],
    expandableTaskTypes: ["writer"],
    linkedTaskTypes: [],
  },
  {
    id: "review_repair",
    primaryTaskType: "review",
    taskTypes: ["review", "repair", "critical_review", "light_review"],
    expandableTaskTypes: ["review", "repair", "critical_review", "light_review"],
    linkedTaskTypes: ["repair", "critical_review", "light_review"],
  },
  {
    id: "summary_extraction",
    primaryTaskType: "summary",
    taskTypes: ["summary", "fact_extraction", "state_resolution"],
    expandableTaskTypes: ["summary", "fact_extraction", "state_resolution"],
    linkedTaskTypes: ["fact_extraction", "state_resolution"],
  },
  {
    id: "chat",
    primaryTaskType: "chat",
    taskTypes: ["chat"],
    expandableTaskTypes: ["chat"],
    linkedTaskTypes: [],
  },
] as const;

export interface ActiveModelRoutingSummary {
  mode: "unconfigured" | "single" | "dual" | "multi";
  primaryProvider: string;
  primaryModel: string;
  lightweightProvider: string;
  lightweightModel: string;
  distinctCount: number;
}

export function resolveFunctionalGroupForTaskType(taskType: ModelRouteTaskType): FunctionalRouteGroupId {
  const match = FUNCTIONAL_ROUTE_GROUPS.find((group) => group.taskTypes.includes(taskType));
  return match?.id ?? "planning";
}

export function summarizeActiveModelRouting(
  effectiveRoutes: ReadonlyArray<Pick<EffectiveModelRoute, "taskType" | "provider" | "model">>,
  hasRunnableProvider: boolean,
): ActiveModelRoutingSummary {
  const populated = effectiveRoutes.filter((item) => item.provider.trim() && item.model.trim());
  if (!hasRunnableProvider || populated.length === 0) {
    return {
      mode: "unconfigured",
      primaryProvider: "",
      primaryModel: "",
      lightweightProvider: "",
      lightweightModel: "",
      distinctCount: 0,
    };
  }

  const byTask = new Map(populated.map((item) => [item.taskType, item]));
  const primaryAnchor = byTask.get("writer") ?? byTask.get("planner") ?? populated[0];
  const lightweightAnchor = byTask.get("summary") ?? byTask.get("chat") ?? byTask.get("fact_extraction") ?? primaryAnchor;
  const distinctTargets = new Set(populated.map((item) => `${item.provider.trim()}::${item.model.trim()}`));

  if (distinctTargets.size === 1) {
    return {
      mode: "single",
      primaryProvider: primaryAnchor.provider.trim(),
      primaryModel: primaryAnchor.model.trim(),
      lightweightProvider: primaryAnchor.provider.trim(),
      lightweightModel: primaryAnchor.model.trim(),
      distinctCount: 1,
    };
  }

  const primaryGroupTargets = new Set<string>();
  const lightweightGroupTargets = new Set<string>();
  for (const item of populated) {
    const key = `${item.provider.trim()}::${item.model.trim()}`;
    if (LIGHTWEIGHT_ROUTE_TASKS.has(item.taskType)) {
      lightweightGroupTargets.add(key);
    } else {
      primaryGroupTargets.add(key);
    }
  }

  if (primaryGroupTargets.size === 1 && lightweightGroupTargets.size === 1) {
    return {
      mode: "dual",
      primaryProvider: primaryAnchor.provider.trim(),
      primaryModel: primaryAnchor.model.trim(),
      lightweightProvider: lightweightAnchor.provider.trim(),
      lightweightModel: lightweightAnchor.model.trim(),
      distinctCount: distinctTargets.size,
    };
  }

  return {
    mode: "multi",
    primaryProvider: primaryAnchor.provider.trim(),
    primaryModel: primaryAnchor.model.trim(),
    lightweightProvider: lightweightAnchor.provider.trim(),
    lightweightModel: lightweightAnchor.model.trim(),
    distinctCount: distinctTargets.size,
  };
}

export interface RouteTaskGroupDefinition {
  id: RouteTaskGroupId;
  taskTypes: readonly ModelRouteTaskType[];
}

export const ROUTE_TASK_GROUPS: readonly RouteTaskGroupDefinition[] = [
  {
    id: "core",
    taskTypes: ["planner", "writer", "repair", "replan"],
  },
  {
    id: "review",
    taskTypes: ["review", "light_review", "critical_review"],
  },
  {
    id: "background",
    taskTypes: ["summary", "fact_extraction", "state_resolution", "chat"],
  },
] as const;

export const LIGHTWEIGHT_ROUTE_TASKS = new Set<ModelRouteTaskType>([
  "light_review",
  "summary",
  "fact_extraction",
  "state_resolution",
  "chat",
]);

export function groupRouteTaskTypes(taskTypes: readonly ModelRouteTaskType[]): Array<{
  id: RouteTaskGroupId;
  taskTypes: ModelRouteTaskType[];
}> {
  const knownSet = new Set<ModelRouteTaskType>(taskTypes);
  const assigned = new Set<ModelRouteTaskType>();
  const groups: Array<{ id: RouteTaskGroupId; taskTypes: ModelRouteTaskType[] }> = [];

  for (const group of ROUTE_TASK_GROUPS) {
    const matched = group.taskTypes.filter((taskType) => knownSet.has(taskType));
    matched.forEach((taskType) => assigned.add(taskType));
    if (matched.length > 0) {
      groups.push({ id: group.id, taskTypes: matched });
    }
  }

  const remaining = taskTypes.filter((taskType) => !assigned.has(taskType));
  if (remaining.length > 0) {
    const background = groups.find((item) => item.id === "background");
    if (background) {
      background.taskTypes.push(...remaining);
    } else {
      groups.push({ id: "background", taskTypes: [...remaining] });
    }
  }

  return groups;
}

export interface QuickSwitchOptions {
  targetTaskTypes: readonly ModelRouteTaskType[];
  getCurrentDraft: (taskType: ModelRouteTaskType) => RouteDraft;
  provider: string;
  primaryModel: string;
  lightweightModel?: string;
  preserveTuning: boolean;
  temperature?: string;
  maxTokens?: string;
}

export const DEFAULT_QUICK_SWITCH_TEMPERATURE = "0.7";

export function buildQuickProviderSwitchDrafts(
  options: QuickSwitchOptions,
): Record<string, RouteDraft> {
  const trimmedPrimary = options.primaryModel.trim();
  const trimmedLightweight = options.lightweightModel?.trim() || "";
  const trimmedTemperature = options.temperature?.trim() ?? "";
  const next: Record<string, RouteDraft> = {};

  for (const taskType of options.targetTaskTypes) {
    const current = options.getCurrentDraft(taskType);
    const model = trimmedLightweight && LIGHTWEIGHT_ROUTE_TASKS.has(taskType)
      ? trimmedLightweight
      : trimmedPrimary;
    const providerChanged = current.provider !== options.provider;
    const temperature = options.preserveTuning
      ? current.temperature
      : (trimmedTemperature || DEFAULT_QUICK_SWITCH_TEMPERATURE);
    const maxTokens = options.preserveTuning
      ? current.maxTokens
      : (options.maxTokens ?? "");

    const requestProtocol = providerChanged
      ? "auto"
      : (options.preserveTuning ? current.requestProtocol : "auto");
    const structuredResponseFormat = providerChanged
      ? "auto"
      : (options.preserveTuning ? current.structuredResponseFormat : "auto");
    const reasoningEffort = providerChanged
      ? ""
      : (options.preserveTuning ? current.reasoningEffort : "");

    next[taskType] = {
      provider: options.provider,
      model,
      temperature,
      maxTokens,
      requestProtocol,
      structuredResponseFormat,
      reasoningEffort,
    };
  }

  return next;
}
