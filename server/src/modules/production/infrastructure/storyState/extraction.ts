import { chapterArtifactDeltaPrompt, chapterArtifactDeltaOutputSchema,
  type ChapterArtifactDeltaPromptInput } from "../../../../prompting/prompts/novel/chapterArtifactDelta.prompts";
import { canonicalProductionJson, checkContextBudget, cloneProductionData, type ProductionJson } from "../../common";
import { hashProductionContent, ProductionSnapshotConflictError } from "../../application";
import type { ArtifactContext, ArtifactExtractionPort, PreparedArtifactExtraction } from "./consumerPorts";

export class ProductionContextBudgetError extends Error {
  constructor(message = "完整正文与审校上下文超出有效输入预算，请选择上下文更大的模型。") {
    super(message);
    this.name = "ProductionContextBudgetError";
  }
}
export interface ArtifactPromptTargetBudget {
  provider: string;
  model: string;
  contextWindow: number | null;
  outputTokens: number;
  inputTokenCount?: number;
}

export interface ArtifactPromptDescription {
  identity: string;
  promptVersion: string;
  provider: string;
  model: string;
  outputTokens: number;
  /** Native primary output cap; outputTokens may include a larger fallback allowance. */
  requestOutputTokens?: number;
  contextWindow: number | null;
  renderedInput: string;
  /** Per-target verified budgets so multi-target primary+fallback runs are never cross-combined. */
  targetBudgets?: ArtifactPromptTargetBudget[];
}

/**
 * Evaluates context budget for every executable target independently when `targetBudgets` is present,
 * falling back to single-target `contextWindow`/`outputTokens` for legacy descriptions.
 */
export function checkArtifactPromptContextBudget(
  description: ArtifactPromptDescription,
  safetyTokens = 1024,
): { ok: true } | { ok: false; failedTarget: ArtifactPromptTargetBudget } {
  const targets: ArtifactPromptTargetBudget[] = description.targetBudgets && description.targetBudgets.length > 0
    ? description.targetBudgets
    : [{
      provider: description.provider,
      model: description.model,
      contextWindow: description.contextWindow,
      outputTokens: description.outputTokens,
    }];
  for (const target of targets) {
    const budget = checkContextBudget({
      input: description.renderedInput,
      inputTokenCount: target.inputTokenCount,
      contextWindow: target.contextWindow,
      outputTokens: target.outputTokens,
      safetyTokens,
    });
    if (!budget.ok) {
      return { ok: false, failedTarget: target };
    }
  }
  return { ok: true };
}
export interface ArtifactExtractionDependencies {
  /** Read-only source facades; failures propagate instead of silently becoming empty facts. */
  read(context: ArtifactContext): Promise<Omit<ChapterArtifactDeltaPromptInput, "chapterOrder" | "chapterContent" | "locationTrackingEnabled" | "characterCandidateResolutionEnabled">>;
  /** Resolve registry overlays, route/config identity and the COMPLETE rendered messages, including tools. */
  describePrompt(input: ChapterArtifactDeltaPromptInput): Promise<ArtifactPromptDescription>;
  invokePrompt(input: { asset: typeof chapterArtifactDeltaPrompt; promptInput: ChapterArtifactDeltaPromptInput;
    options: { provider: string; model: string; maxTokens: number; novelId: string; chapterId: string; stage: string } }): Promise<{ output: unknown }>;
}
function asJson(value: unknown): ProductionJson {
  // The registered schema normalizes optional fields; serializing its output is the wire representation.
  return JSON.parse(JSON.stringify(chapterArtifactDeltaOutputSchema.parse(value))) as ProductionJson;
}
function descriptionIdentity(input: ChapterArtifactDeltaPromptInput, description: ArtifactPromptDescription): string {
  return hashProductionContent(canonicalProductionJson({ input, identity: description.identity,
    assetId: chapterArtifactDeltaPrompt.id, assetVersion: description.promptVersion,
    provider: description.provider, model: description.model, outputTokens: description.outputTokens,
    requestOutputTokens: description.requestOutputTokens ?? description.outputTokens,
    contextWindow: description.contextWindow, renderedHash: hashProductionContent(description.renderedInput) }));
}

/** Registered PromptAsset reuse; no old director-version dispatch or silent manuscript slicing. */
export function createArtifactExtractionPort(deps: ArtifactExtractionDependencies): ArtifactExtractionPort {
  return {
    async prepare(context): Promise<PreparedArtifactExtraction> {
      const source = await deps.read(context);
      const characterState = context.run.snapshots.profile.capabilities.includes("character_state");
      const input: ChapterArtifactDeltaPromptInput = { ...source, chapterOrder: context.run.progress.unit.order,
        chapterContent: context.content, locationTrackingEnabled: characterState, characterCandidateResolutionEnabled: characterState };
      const description = await deps.describePrompt(input);
      const budget = checkArtifactPromptContextBudget(description, 1024);
      if (!budget.ok) {
        throw new ProductionContextBudgetError(
          `模型 ${budget.failedTarget.provider}/${budget.failedTarget.model} 上下文预算不足（窗口 ${budget.failedTarget.contextWindow ?? "未知"}，输出上限 ${budget.failedTarget.outputTokens}，安全预留 1024）。`,
        );
      }
      const inputFingerprint = descriptionIdentity(input, description);
      return { inputFingerprint, outputTokens: description.outputTokens,
        input: { promptInput: cloneProductionData(input) as unknown as ProductionJson,
          provider: description.provider, model: description.model, outputTokens: description.requestOutputTokens ?? description.outputTokens } };
    },
    async invoke(context, prepared) {
      const stored = prepared.input as { promptInput: unknown; provider: string; model: string; outputTokens: number };
      const input = cloneProductionData(stored.promptInput) as ChapterArtifactDeltaPromptInput;
      const description = await deps.describePrompt(input);
      if (descriptionIdentity(input, description) !== prepared.inputFingerprint) throw new ProductionSnapshotConflictError();
      const result = await deps.invokePrompt({ asset: chapterArtifactDeltaPrompt, promptInput: input,
        options: { provider: stored.provider, model: stored.model, maxTokens: stored.outputTokens,
          novelId: context.run.progress.unit.novelId, chapterId: context.run.progress.unit.chapterId, stage: "chapter_artifact_delta" } });
      // A changed effective configuration cannot authorize persisting this response under an old identity.
      if (descriptionIdentity(input, await deps.describePrompt(input)) !== prepared.inputFingerprint) throw new ProductionSnapshotConflictError();
      return asJson(result.output);
    },
    validate: asJson,
  };
}
