import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import type { RouteDraft } from "../../modelRoutes.utils";

export type RouteTaskGroupId = "core" | "review" | "background";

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
    const reasoningEffort = providerChanged || (isLocalAgent(options.provider) && current.model !== model)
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
