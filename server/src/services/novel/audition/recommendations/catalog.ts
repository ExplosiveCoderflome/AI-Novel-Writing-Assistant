import type { AuditionTarget } from "@ai-novel/shared/types/novel/modelAudition";
import { filterHiddenModels, parseHiddenModels, parseModelList } from "../../../../llm/modelCatalog";
import { listEffectiveModelRoutes } from "../../../../llm/modelRouter";
import {
  getProviderEnvApiKey, getProviderEnvBaseUrl, getProviderEnvModel, isBuiltInProvider,
  providerRequiresApiKey, PROVIDERS,
} from "../../../../llm/providers";
import { secretStore } from "../../../settings/secretStore";
import type { Pair } from "./evidence";

/** Match the saved settings picker, without refreshing a remote catalog or making a connectivity probe. */
export async function availableModels(pairs: Pair[]) {
  const providers = [...new Set(pairs.flatMap((row) => [row.left.provider, row.right.provider]))];
  const configs = await secretStore.listProviders({ providers });
  const byProvider = new Map(configs.map((item) => [item.provider, item]));
  const visible = new Map<string, Set<string>>();
  for (const provider of providers) {
    const config = byProvider.get(provider);
    if (config?.isActive === false) continue;
    const builtin = isBuiltInProvider(provider) ? PROVIDERS[provider] : undefined;
    const catalog = builtin?.models ?? parseModelList(config?.availableModels);
    const current = config?.model?.trim() || (builtin && (getProviderEnvModel(provider) || catalog[0]));
    const baseURL = config?.baseURL?.trim() || (builtin && (getProviderEnvBaseUrl(provider) || builtin.baseURL));
    if (!current || !baseURL) continue;
    if (providerRequiresApiKey(provider) && !config?.key?.trim() && !getProviderEnvApiKey(provider)) continue;
    visible.set(provider, new Set(filterHiddenModels([...catalog, current], parseHiddenModels(config?.hiddenModels), current)));
  }
  return (model: AuditionTarget) => visible.get(model.provider)?.has(model.model) === true;
}

export async function activePlanner(): Promise<AuditionTarget | undefined> {
  const planner = (await listEffectiveModelRoutes()).find((route) => route.taskType === "planner");
  if (!planner?.available) return undefined;
  const config = await secretStore.getProvider(planner.provider);
  if (config?.isActive === false) return undefined;
  return { provider: planner.provider, model: planner.model };
}
