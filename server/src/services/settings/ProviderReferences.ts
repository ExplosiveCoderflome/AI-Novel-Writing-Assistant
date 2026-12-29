import { prisma } from "../../db/prisma";
import { getStructuredFallbackSettings, STRUCTURED_FALLBACK_PROVIDER_KEY } from "../../llm/structuredFallbackSettings";
import { AppError } from "../../middleware/errorHandler";
import { getLLMSelectionSettings } from "./LLMSelectionSettingsService";
import { getRagEmbeddingSettings } from "./RagSettingsService";
import { getRagRuntimeSettings } from "./RagRuntimeSettingsService";

export async function collectProviderReferences(provider: string) {
  const [routes, selection, rag, runtime, fallback, savedFallback] = await Promise.all([
    prisma.modelRouteConfig.findMany({ where: { provider }, select: { taskType: true } }),
    getLLMSelectionSettings(), getRagEmbeddingSettings(), getRagRuntimeSettings(), getStructuredFallbackSettings(true),
    prisma.appSetting.findUnique({ where: { key: STRUCTURED_FALLBACK_PROVIDER_KEY } }),
  ]);
  return {
    routes: routes.map(row => row.taskType),
    selected: selection?.provider === provider,
    retrieval: runtime.enabled && rag.embeddingProvider === provider,
    // An explicitly saved target remains a reference even when fallback is paused.
    fallback: savedFallback?.value.trim() === provider || (fallback.enabled && fallback.provider === provider),
  };
}

export async function assertProviderUnused(provider: string) {
  const refs = await collectProviderReferences(provider);
  const taskType = refs.routes[0];
  if (taskType) throw new AppError(`模型路由 ${taskType} 正在使用这个厂商，请先改用其他厂商。`, 400,
    { uiMessage: { key: "settingsPages:modelManagement.providerUsedByRoute", params: { taskType } } });
  if (refs.selected) throw new AppError("顶部默认模型正在使用这个厂商，请先切换默认模型。", 400,
    { uiMessage: { key: "settingsPages:modelManagement.providerUsedByDefault" } });
  if (refs.retrieval) throw new AppError("知识库正在使用这个向量服务，请先切换向量服务或暂停资料检索。", 400,
    { uiMessage: { key: "settingsPages:modelManagement.providerUsedByRetrieval" } });
  if (refs.fallback) throw new AppError("结构化备用模型仍指向这个厂商，请先在模型路由管理中切换备用模型。", 400,
    { uiMessage: { key: "settingsPages:modelManagement.providerUsedByFallback" } });
}
