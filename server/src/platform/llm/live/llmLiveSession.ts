import {getPromptLiveLabelUiMessage} from "@ai-novel/shared/promptUi";
import type { PromptInvocationMeta } from "../../../prompting/core/promptTypes";
import { formatPromptLiveLabel } from "../../../prompting/promptCatalog";
import { llmLiveBroker, type LlmLiveSession } from "./LlmLiveBroker";

export function beginLlmLiveSession(input: {
  label: string;
  mode: "text" | "structured";
  promptMeta?: PromptInvocationMeta;
  provider?: string | null;
  model?: string | null;
  promptText?: string | null;
  reasoningEnabled?: boolean;
}): LlmLiveSession {
  const meta = input.promptMeta;
  return llmLiveBroker.begin({
    label: meta ? formatPromptLiveLabel(meta) : input.label,
    labelUiMessage:meta?getPromptLiveLabelUiMessage(meta):undefined,
    mode: input.mode,
    promptId: meta?.promptId ?? null,
    promptVersion: meta?.promptVersion ?? null,
    taskId: meta?.taskId ?? null,
    novelId: meta?.novelId ?? null,
    chapterId: meta?.chapterId ?? null,
    volumeId: meta?.volumeId ?? null,
    stage: meta?.stage ?? null,
    itemKey: meta?.itemKey ?? null,
    provider: input.provider ?? null,
    model: input.model ?? null,
    promptText: input.promptText ?? null,
    reasoningEnabled: input.reasoningEnabled,
  });
}
