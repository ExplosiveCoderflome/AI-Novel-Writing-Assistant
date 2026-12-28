import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type {
  AssistantImageAttachmentInput,
  AssistantImageFallbackMode,
  AssistantKind,
  AssistantVisionCapability,
} from "@ai-novel/shared/types/assistantEnhancements";
import { prisma } from "../../db/prisma";
import { classifyVisionSupport, resolveModelCapabilities } from "../../llm/modelCapabilities";
import { resolveModel } from "../../llm/modelRouter";
import { getProviderEnvModel, isBuiltInProvider, PROVIDERS } from "../../llm/providers";
import { AppError } from "../../middleware/errorHandler";
import { PrismaRunRepository } from "../director";
import { getLLMSelectionSettings } from "../../services/settings/LLMSelectionSettingsService";
import { secretStore } from "../../services/settings/secretStore";

export async function resolveAssistantVisionCapability(input: {
  assistantKind: AssistantKind;
  novelId?: string;
  provider?: string;
  model?: string;
  db?: PrismaClient;
}): Promise<AssistantVisionCapability> {
  let provider = input.provider?.trim() || "";
  let model = input.model?.trim() || "";
  const db = input.db ?? prisma;

  const hasExplicitProvider = Boolean(provider);
  const hasExplicitModel = Boolean(model);

  if (hasExplicitProvider && !hasExplicitModel) {
    const providerKey = provider as LLMProvider;
    const providerSecret = await secretStore.getProvider(providerKey).catch((error: unknown) => {
      console.warn("[assistant-vision] failed to load provider settings for partial model lookup", { provider, error });
      return null;
    });
    model = providerSecret?.model?.trim()
      || getProviderEnvModel(providerKey)
      || (isBuiltInProvider(providerKey) ? PROVIDERS[providerKey].defaultModel : "");
  } else if (!hasExplicitProvider && !hasExplicitModel) {
    try {
      if (input.assistantKind === "book_opening") {
        const selection = await getLLMSelectionSettings();
        provider = selection?.provider || "";
        model = selection?.model || "";
      } else if (input.assistantKind === "book_edit" && input.novelId) {
        const runRepo = new PrismaRunRepository(db);
        const activeRunId = await runRepo.findActiveRunIdByNovel(input.novelId);
        const contract = activeRunId ? await runRepo.getContract(activeRunId) : null;
        provider = contract?.modelConfig?.route || "";
        model = contract?.modelConfig?.model || "";
      }
    } catch (error) {
      console.warn("[assistant-vision] failed to resolve assistant-specific model selection", error);
    }
  }

  if (!hasExplicitProvider && (!provider || !model)) {
    try {
      const route = await resolveModel("planner");
      provider = provider || route.provider || "";
      model = model || route.model || "";
    } catch (error) {
      console.warn("[assistant-vision] planner route unavailable while resolving vision capability", error);
    }
  }

  if (!provider || !model) {
    const reason = "尚未配置当前助手使用的模型，无法提前确认视觉识别能力。";
    return {
      state: "unknown",
      provider: provider || null,
      model: model || null,
      reason,
      reasonUiMessage: {
        key: "agentConversation:visionReasonModelUnconfigured",
        fallback: reason,
      },
    };
  }

  const secret = await secretStore.getProvider(provider as LLMProvider).catch((error: unknown) => {
    console.warn("[assistant-vision] failed to load provider settings for vision lookup", { provider, error });
    return null;
  });
  const capabilities = resolveModelCapabilities({
    provider: provider as LLMProvider,
    model,
    baseURL: secret?.baseURL ?? undefined,
  });
  const state = classifyVisionSupport(capabilities);
  const displayTarget = `${provider}/${model}`;

  if (state === "supported") {
    const reason = `${displayTarget} 支持图片视觉输入。`;
    return {
      state,
      provider,
      model,
      reason,
      reasonUiMessage: {
        key: "agentConversation:visionReasonSupported",
        params: { model: displayTarget },
        fallback: reason,
      },
    };
  }
  if (state === "unsupported") {
    const reason = `${displayTarget} 不支持图片视觉输入。请切换支持视觉的模型，或选择忽略图片仅发送文本与文档。`;
    return {
      state,
      provider,
      model,
      reason,
      reasonUiMessage: {
        key: "agentConversation:visionReasonUnsupported",
        params: { model: displayTarget },
        fallback: reason,
      },
    };
  }
  const reason = `无法预先确认 ${displayTarget} 是否支持图片视觉输入；发送时会尝试附带图片，但模型可能拒绝或静默忽略。如需仅发送文本与文档，请勾选下方选项。`;
  return {
    state,
    provider,
    model,
    reason,
    reasonUiMessage: {
      key: "agentConversation:visionReasonUnknown",
      params: { model: displayTarget },
      fallback: reason,
    },
  };
}

export function resolveTurnImageDelivery(input: {
  images: readonly AssistantImageAttachmentInput[];
  vision: AssistantVisionCapability;
  imageFallbackMode?: AssistantImageFallbackMode;
}): {
  promptImages: AssistantImageAttachmentInput[];
  degradedNote: string | null;
  visionDegraded: boolean;
} {
  if (!input.images.length) {
    return { promptImages: [], degradedNote: null, visionDegraded: false };
  }
  if (input.imageFallbackMode === "strip_images") {
    const names = input.images.map((item) => item.fileName).join(", ");
    const reason = input.vision.state === "unsupported"
      ? "the current model does not support vision input"
      : "the author chose text-only fallback";
    return {
      promptImages: [],
      degradedNote: `Author attached ${input.images.length} image(s) (${names}), but ${reason}, so image pixels were omitted.`,
      visionDegraded: true,
    };
  }
  if (input.vision.state === "supported" || input.vision.state === "unknown") {
    return { promptImages: [...input.images], degradedNote: null, visionDegraded: false };
  }
  const target = input.vision.provider && input.vision.model
    ? `${input.vision.provider}/${input.vision.model}`
    : (input.vision.model || input.vision.provider || "current model");
  throw new AppError(
    `当前模型（${target}）不支持图片视觉输入。请切换支持视觉的模型，或勾选“忽略图片仅发文本”后再发送。`,
    400,
    {
      uiMessage: {
        key: "serviceErrors:assistantModelDoesNotSupportVision",
        params: { model: target },
      },
    },
  );
}

const VISION_REJECTION_PATTERNS = [
  /image_url/i,
  /does not support (?:image|vision|multimodal)/i,
  /not support(?:ed)? .*(?:image|vision|multimodal)/i,
  /unknown variant [`'"]?image_url/i,
  /invalid content type/i,
  /multimodal.*not supported/i,
  /vision.*not supported/i,
  /不支持.*图片/,
  /不支持.*视觉/,
];

export function formatVisionRejectionError(
  error: unknown,
  writingLanguage: WritingLanguage = "zh-CN",
): string | null {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (!VISION_REJECTION_PATTERNS.some((pattern) => pattern.test(message))) {
    return null;
  }
  if (writingLanguage === "en") {
    return "The current model rejected image input. Switch to a vision-capable model, or enable text-only fallback to resend without images.";
  }
  return "当前模型拒绝了图片输入（可能不支持视觉识别）。请切换支持视觉的模型，或勾选“忽略图片仅发文本”后重新发送。";
}
