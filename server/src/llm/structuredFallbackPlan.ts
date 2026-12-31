import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import type { LLMProvider, ReasoningEffort } from "@ai-novel/shared/types/llm";
import type { ModelRouteRequestProtocol, ModelRouteStructuredResponseFormat } from "@ai-novel/shared/types/novel";
import type { TargetHealthCooldownConfig } from "@ai-novel/shared/types/novel/executionPlan";
import { filterCompatibleFallbackCandidates } from "./modelCapabilities";
import { getRouteFallbackChainForTask, getRouteFallbackSettings } from "./routeFallbackSettings";
import {
  getStructuredFallbackHealthCooldown,
  getStructuredFallbackSettings,
  getStructuredFallbackSettingsForTask,
  type StructuredFallbackSettings,
} from "./structuredFallbackSettings";
import { currentStructuredFallbackSnapshot } from "../platform/llm/execution";
import { DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG } from "./targetHealthRegistry";

export interface StructuredFallbackCandidate {
  source: "structured_global" | "structured_override" | "route_chain";
  provider: LLMProvider;
  model: string;
  temperature: number;
  maxTokens: number | null;
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
  reasoningEffort: ReasoningEffort | null;
  /**
   * True for #549 task overrides and #618 route chains: strictly retryable transport failures only.
   * False for legacy global structuredFallback so existing unit tests and v0.9.8 behavior stay intact.
   */
  strictTransportOnly: boolean;
}

export interface ResolvedStructuredFallbackPlan {
  primaryFallbackSettings: StructuredFallbackSettings | null;
  retryCountOverride: number | undefined;
  candidates: StructuredFallbackCandidate[];
  skippedCandidates: Array<{ provider: LLMProvider; model: string; reasons: string[] }>;
  healthCooldown: TargetHealthCooldownConfig;
  matchedOverrideKey: string | null;
}

function targetKey(target: { provider: string; model: string }): string {
  return `${target.provider.trim().toLowerCase()}::${target.model.trim().toLowerCase()}`;
}

export async function resolveStructuredFallbackPlan(input: {
  primaryTarget: { provider: LLMProvider; model: string };
  taskType?: string;
  stage?: string | null;
  disableFallbackModel?: boolean;
  defaultTemperature: number;
  estimatedInputTokens?: number;
  strictJsonSchema?: boolean;
  streaming?: boolean;
}): Promise<ResolvedStructuredFallbackPlan> {
  if (input.disableFallbackModel || isLocalAgent(input.primaryTarget.provider)) {
    return {
      primaryFallbackSettings: null,
      retryCountOverride: isLocalAgent(input.primaryTarget.provider) ? 0 : undefined,
      candidates: [],
      skippedCandidates: [],
      healthCooldown: { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG },
      matchedOverrideKey: null,
    };
  }

  // Call getStructuredFallbackSettings via module export first so unit tests that monkey-patch it stay effective.
  const baseSettings = await getStructuredFallbackSettings();
  if (!baseSettings) {
    return {
      primaryFallbackSettings: null,
      retryCountOverride: undefined,
      candidates: [],
      skippedCandidates: [],
      healthCooldown: { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG },
      matchedOverrideKey: null,
    };
  }

  const inExecutionPolicy = Boolean(currentStructuredFallbackSnapshot());
  const taskResolved = inExecutionPolicy
    ? { settings: baseSettings, isTaskOverride: false, matchedKey: null }
    : await getStructuredFallbackSettingsForTask(input.taskType, {
      stage: input.stage,
      baseSettings,
    });
  const effectiveSettings = taskResolved.settings;

  const [structuredCooldown, routeSettings] = inExecutionPolicy
    ? [{ ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG }, null]
    : await Promise.all([
      getStructuredFallbackHealthCooldown().catch((error: unknown) => {
        console.warn("[llm][structured-fallback] failed to load health cooldown settings", error);
        return { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG };
      }),
      getRouteFallbackSettings().catch((error: unknown) => {
        console.warn("[llm][structured-fallback] failed to load route fallback settings", error);
        return null;
      }),
    ]);

  const seen = new Set<string>([targetKey(input.primaryTarget)]);
  const candidates: StructuredFallbackCandidate[] = [];
  const skippedCandidates: Array<{ provider: LLMProvider; model: string; reasons: string[] }> = [];

  if (effectiveSettings.enabled && effectiveSettings.model.trim().length > 0) {
    const key = targetKey(effectiveSettings);
    if (!seen.has(key)) {
      seen.add(key);
      candidates.push({
        source: taskResolved.isTaskOverride ? "structured_override" : "structured_global",
        provider: effectiveSettings.provider,
        model: effectiveSettings.model,
        temperature: effectiveSettings.temperature,
        maxTokens: effectiveSettings.maxTokens,
        requestProtocol: effectiveSettings.requestProtocol ?? "auto",
        structuredResponseFormat: effectiveSettings.structuredResponseFormat ?? "auto",
        reasoningEffort: effectiveSettings.reasoningEffort ?? null,
        strictTransportOnly: taskResolved.isTaskOverride,
      });
    }
  }

  if (routeSettings?.enabled && input.taskType) {
    const chain = getRouteFallbackChainForTask(input.taskType, input.stage, routeSettings);
    if (chain.length > 0) {
      const filtered = filterCompatibleFallbackCandidates(chain, {
        structuredOutput: true,
        ...(input.streaming ? { streaming: true } : {}),
        ...(input.strictJsonSchema ? { strictJsonSchema: true } : {}),
        ...(typeof input.estimatedInputTokens === "number" && input.estimatedInputTokens > 0
          ? { minContextWindow: input.estimatedInputTokens }
          : {}),
      });
      for (const skip of filtered.skipped) {
        skippedCandidates.push({
          provider: skip.candidate.provider,
          model: skip.candidate.model,
          reasons: skip.reasons,
        });
      }
      for (const entry of filtered.compatible) {
        const key = targetKey(entry);
        if (seen.has(key)) continue;
        seen.add(key);
        candidates.push({
          source: "route_chain",
          provider: entry.provider,
          model: entry.model,
          temperature: entry.temperature ?? input.defaultTemperature,
          maxTokens: entry.maxTokens ?? null,
          requestProtocol: entry.requestProtocol ?? "auto",
          structuredResponseFormat: entry.structuredResponseFormat ?? "auto",
          reasoningEffort: entry.reasoningEffort ?? null,
          strictTransportOnly: true,
        });
      }
    }
  }

  const healthCooldown: TargetHealthCooldownConfig = structuredCooldown.enabled
    ? structuredCooldown
    : routeSettings?.enabled && routeSettings.healthCooldown?.enabled
      ? routeSettings.healthCooldown
      : { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG };

  return {
    primaryFallbackSettings: effectiveSettings,
    retryCountOverride: effectiveSettings.retryCount,
    candidates,
    skippedCandidates,
    healthCooldown,
    matchedOverrideKey: taskResolved.matchedKey,
  };
}
