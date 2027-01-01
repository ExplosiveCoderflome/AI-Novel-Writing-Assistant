import { createHash } from "node:crypto";
import type {
  FocusedReviewPlan,
  ManuscriptReviewTaskKind,
} from "@ai-novel/shared/types/novel/manuscriptReview";
import { requestWritingModel } from "../../../platform/llm/execution/WritingModelScope";

export function sha256Hex(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function buildModelKey(provider?: string | null, model?: string | null): string {
  const normalizedProvider = provider?.trim() || "default_route";
  const normalizedModel = model?.trim() || "default_model";
  return `${normalizedProvider}::${normalizedModel}`;
}

export function parseModelKey(modelKey: string): { provider?: string; model?: string } {
  const [provider, model] = modelKey.split("::");
  return {
    provider: provider && provider !== "default_route" ? provider : undefined,
    model: model && model !== "default_model" ? model : undefined,
  };
}

export async function resolveEffectiveReviewModelKey(input: {
  taskType: "planner" | "review" | "writer";
  provider?: string | null;
  model?: string | null;
}): Promise<{ provider?: string; model?: string; modelKey: string }> {
  let provider = input.provider?.trim() || undefined;
  let model = input.model?.trim() || undefined;
  if (!provider && !model) {
    const selected = requestWritingModel({ provider, model });
    if (selected) {
      provider = selected.provider;
      model = selected.model;
    }
  }
  if (!provider || !model) {
    try {
      const { resolveModel } = require("../../../llm/modelRouter") as typeof import("../../../llm/modelRouter");
      const resolved = await resolveModel(input.taskType);
      provider = provider ?? resolved?.provider;
      model = model ?? resolved?.model;
    } catch (error) {
      // Fall back to placeholder key only when running without DB/model configuration (e.g. isolated unit tests).
      console.warn("[manuscript-review] unable to resolve effective model route; using fallback modelKey", {
        taskType: input.taskType,
        error,
      });
    }
  }
  return {
    provider,
    model,
    modelKey: buildModelKey(provider, model),
  };
}

export function computeChapterReviewSourceHash(input: {
  novelId: string;
  chapterId: string;
  title: string;
  content: string;
  previousEnding?: string | null;
  nextOpening?: string | null;
  extraSalt?: string;
}): string {
  return sha256Hex([
    input.novelId,
    input.chapterId,
    input.title,
    input.content,
    (input.previousEnding ?? "").slice(-1200),
    (input.nextOpening ?? "").slice(0, 1200),
    input.extraSalt ?? "",
  ]);
}

export function computePlanFingerprint(
  kind: ManuscriptReviewTaskKind,
  userRequest: string | null | undefined,
  plan: FocusedReviewPlan | null | undefined,
): string {
  if (kind === "final_review") {
    return sha256Hex([kind, "final_inspection@v3"]);
  }
  if (kind === "full_book_checkup") {
    return sha256Hex([
      kind,
      "checkup@v1",
      plan?.chapterRange?.fromOrder ?? null,
      plan?.chapterRange?.toOrder ?? null,
    ]);
  }
  return sha256Hex([
    kind,
    "focused@v1",
    (userRequest ?? "").trim(),
    plan?.objective ?? "",
    plan?.targets ?? [],
    plan?.chapterRange ?? null,
    plan?.comparisonMethod ?? "",
    plan?.requiredEvidence ?? [],
    plan?.focusDimensions ?? [],
  ]);
}

export function computeChapterCacheKey(input: {
  kind: ManuscriptReviewTaskKind;
  chapterId: string;
  sourceHash: string;
  planFingerprint: string;
  modelKey: string;
}): string {
  return sha256Hex([
    input.kind,
    input.chapterId,
    input.sourceHash,
    input.planFingerprint,
    input.modelKey,
  ]);
}

export function countReadableChars(content: string | null | undefined): number {
  return (content ?? "").replace(/\s+/g, "").length;
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
