import type { BaseMessage, BaseMessageChunk } from "@langchain/core/messages";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { LlmOutputBudgetTrace } from "@ai-novel/shared/types/llmUsage";
import type { ZodType } from "zod";
import type { TaskType } from "../../llm/modelRouter";
import type { LlmTokenUsageSnapshot } from "../../llm/usageTracking";
import type { StructuredDiagnosticContext } from "../../platform/llm/diagnostics/StructuredDiagnosticStore";
import type { PromptSlotDef, ResolvedSlots } from "../slots/slotTypes";

export type PromptMode = "structured" | "text";
export type PromptLanguage = "zh" | "en";

export interface PromptContextBlock {
  reuseScope?: "book" | "volume" | "request";
  id: string;
  group: string;
  priority: number;
  required: boolean;
  estimatedTokens: number;
  content: string;
  conflictGroup?: string;
  freshness?: number;
  allowSummary?: boolean;
  summaryStrategy?: "head" | "tail";
}

export interface ContextPolicy {
  maxTokensBudget: number;
  requiredGroups?: string[];
  preferredGroups?: string[];
  /** Per-group reserved token budgets guaranteed even when required blocks consume maxTokensBudget. */
  reservedGroupBudgets?: Record<string, number>;
  /** For equal optional priority, listed groups are discarded in this order. */
  dropOrder?: string[];
}

export type PromptContextFreshnessMode = "snapshot" | "fresh" | "hybrid";

export interface PromptContextRequirement {
  group: string;
  required?: boolean;
  priority: number;
  maxTokens?: number;
  reservedTokens?: number;
  freshness?: PromptContextFreshnessMode;
  sourceHint?: string;
}

export type PromptEditableSlotRiskLevel = "low" | "medium" | "high";

export interface PromptEditableSlot {
  key: string;
  label: string;
  description: string;
  riskLevel: PromptEditableSlotRiskLevel;
  maxLength?: number;
  defaultValue?: string;
}

export type PromptOverrideScope = "global" | "project" | "novel" | "experiment";
export type PromptOverrideStatus = "draft" | "published" | "rolled_back";

export interface PromptOverrideDraft {
  promptId: string;
  baseVersion: string;
  scope: PromptOverrideScope;
  status: PromptOverrideStatus;
  slots: Record<string, string>;
  notes?: string;
}

export interface PromptRenderContext {
  writingLanguage?: WritingLanguage;
  blocks: PromptContextBlock[];
  selectedBlockIds: string[];
  droppedBlockIds: string[];
  summarizedBlockIds: string[];
  blockGroupsById?: Record<string, string>;
  estimatedInputTokens: number;
  slots?: ResolvedSlots;
}

export interface PromptInvocationMeta {
  promptId: string;
  promptVersion: string;
  taskType: TaskType;
  novelId?: string;
  chapterId?: string;
  volumeId?: string;
  taskId?: string;
  stage?: string;
  itemKey?: string;
  scope?: string;
  entrypoint?: string;
  sceneIndex?: number;
  roundIndex?: number;
  triggerReason?: string;
  contextBlockIds: string[];
  droppedContextBlockIds: string[];
  summarizedContextBlockIds: string[];
  customAddendumBlockIds: string[];
  estimatedInputTokens: number;
  repairUsed: boolean;
  repairAttempts: number;
  semanticRetryUsed: boolean;
  semanticRetryAttempts: number;
}

export interface PromptRunTrace {
  promptId: string;
  promptVersion: string;
  taskType: TaskType;
  provider?: LLMProvider;
  model?: string;
  latencyMs?: number;
  contextBlockIds: string[];
  droppedContextBlockIds: string[];
  summarizedContextBlockIds: string[];
  customAddendumBlockIds: string[];
  estimatedInputTokens: number;
  repairUsed: boolean;
  repairAttempts: number;
  semanticRetryUsed: boolean;
  semanticRetryAttempts: number;
  entrypoint?: string;
  novelId?: string;
  chapterId?: string;
  taskId?: string;
  compiledHash?: string;
  contextSnapshotHash?: string;
}

export interface PromptExecutionOptions {
  writingLanguage?: WritingLanguage;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  reasoningEnabled?: boolean;
  reasoningEffort?: string | null;
  maxTokens?: number;
  automaticMaxTokens?: number;
  /** Optional pre-resolved route fields for frozen acceptance / prepared execution. */
  baseURL?: string;
  requestProtocol?: string | null;
  structuredStrategy?: string | null;
  structuredDiagnosticContext?: StructuredDiagnosticContext;
  structuredTransportRetryCount?: number;
  disableAutomaticOutputBudgetRetry?: boolean;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  novelId?: string;
  chapterId?: string;
  volumeId?: string;
  taskId?: string;
  stage?: string;
  itemKey?: string;
  scope?: string;
  entrypoint?: string;
  sceneIndex?: number;
  roundIndex?: number;
  triggerReason?: string;
}

export interface PromptExecutionMeta {
  provider?: LLMProvider;
  model?: string;
  resolvedProvider?: LLMProvider;
  resolvedModel?: string;
  fallbackUsed?: boolean;
  routeDegraded?: boolean;
  routeDegradedReason?: string | null;
  primaryErrorSummary?: string | null;
  latencyMs: number;
  invocation: PromptInvocationMeta;
  tokenUsage?: LlmTokenUsageSnapshot | null;
}

export interface PromptRunResult<T> {
  output: T;
  meta: PromptExecutionMeta;
  context: PromptRenderContext;
}

export interface PromptStreamModelSummary {
  provider?: LLMProvider;
  model?: string;
  maxTokens?: number;
  budgetTrace?: LlmOutputBudgetTrace | null;
  modelRoute?: string;
}

export interface PromptStreamRunResult<T> {
  stream: AsyncIterable<BaseMessageChunk>;
  complete: Promise<PromptRunResult<T>>;
  context: PromptRenderContext;
  invocation: PromptInvocationMeta;
  resolvedModel?: PromptStreamModelSummary;
}

export interface PromptRepairPolicy {
  maxAttempts: number;
  /** Asset-owned instructions supplied only to the structural JSON repair pass. */
  guidance?: string;
}

export interface PromptSemanticRetryBuildInput<I, R> {
  promptId: string;
  promptVersion: string;
  attempt: number;
  promptInput: I;
  context: PromptRenderContext;
  baseMessages: BaseMessage[];
  parsedOutput: R;
  validationError: string;
}

export interface PromptSemanticRetryPolicy<I, R> {
  maxAttempts: number;
  shouldRetry?: (error: unknown, attempts: number) => boolean;
  /** Optional shared allowance for structural repairs and semantic correction. */
  sharedCorrectionBudget?: number;
  buildMessages?: (input: PromptSemanticRetryBuildInput<I, R>) => BaseMessage[];
}

export interface PromptPostValidateFailureRecoveryInput<I, R> {
  promptInput: I;
  context: PromptRenderContext;
  rawOutput: R;
  validationError: string;
  semanticRetryAttempts: number;
}

export type PromptStructuredOutputExampleBuilder<I, R> = (input: I, context: PromptRenderContext) => unknown;

export interface PromptStructuredOutputHint<I, R> {
  placement?: "stable_prefix" | "tail";
  mode?: "auto" | "off";
  /** Keep all example fields while omitting indentation in high-volume production calls. */
  compact?: boolean;
  example?: unknown | PromptStructuredOutputExampleBuilder<I, R>;
  note?: string | ((input: I, context: PromptRenderContext) => string | undefined);
}

export type PromptManagementEditMode = "readonly" | "slots" | "advanced_template";

export interface PromptManagementCapabilities {
  productPrompt: boolean;
  proseGeneration?: boolean;
  editModes: PromptManagementEditMode[];
  /** Pre-creation prompts have no novel to attach an override to. */
  slotScope?: "global";
  advancedTemplate?: {
    scope: "novel";
    requiredContextGroups: string[];
  };
}

export interface PromptAsset<I, O, R = O> {
  id: string;
  version: string;
  taskType: TaskType;
  mode: PromptMode;
  language: PromptLanguage;
  contextPolicy: ContextPolicy;
  repairPolicy?: PromptRepairPolicy;
  /** Optional lower repair budget for the configured fallback model. */
  fallbackRepairPolicy?: PromptRepairPolicy;
  semanticRetryPolicy?: PromptSemanticRetryPolicy<I, R>;
  outputSchema?: ZodType<R>;
  structuredOutputHint?: PromptStructuredOutputHint<I, R>;
  cacheBoundary?: {messageIndex:number;contentBlockIndex:number|null};
  editableSlots?: PromptEditableSlot[];
  slots?: PromptSlotDef[];
  contextRequirements?: PromptContextRequirement[];
  management?: PromptManagementCapabilities;
  render: (input: I, context: PromptRenderContext) => BaseMessage[];
  postValidate?: (output: R, input: I, context: PromptRenderContext) => O;
  postValidateFailureRecovery?: (input: PromptPostValidateFailureRecoveryInput<I, R>) => O;
}

export function buildPromptAssetKey(asset: Pick<PromptAsset<unknown, unknown, unknown>, "id" | "version">): string {
  return `${asset.id}@${asset.version}`;
}
