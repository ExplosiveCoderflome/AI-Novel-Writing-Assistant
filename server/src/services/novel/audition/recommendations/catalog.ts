import type { AuditionTarget } from "@ai-novel/shared/types/novel/modelAudition";
import { filterHiddenModels, parseHiddenModels, parseModelList } from "../../../../llm/modelCatalog";
import { listEffectiveModelRoutes } from "../../../../llm/modelRouter";
import {
  getProviderEnvApiKey, getProviderEnvBaseUrl, getProviderEnvModel, isBuiltInProvider,
  providerRequiresApiKey, PROVIDERS, SUPPORTED_PROVIDERS,
} from "../../../../llm/providers";
import { secretStore } from "../../../settings/secretStore";
import type { Pair } from "./evidence";

/** Match the saved settings picker, without refreshing a remote catalog or making a connectivity probe. */
export async function availableModels(pairs: Pair[]) {
  const providers = [...new Set(pairs.flatMap((row) => [row.left.provider, row.right.provider]))];
  const visible = await auditionCatalog(providers);
  return (model: AuditionTarget) => visible.get(model.provider)?.models.has(model.model) === true;
}

/** Local endpoints are only used for freshness checks and must never be included in a public response. */
async function auditionCatalog(only?: string[], writer?: AuditionTarget) {
  const configs = await secretStore.listProviders(only ? { providers: only } : undefined);
  const byProvider = new Map(configs.map((item) => [item.provider, item]));
  const visible = new Map<string, { models: Set<string>; baseURL: string }>();
  const providers = only ?? [...new Set([...SUPPORTED_PROVIDERS, ...byProvider.keys()])].sort();
  for (const provider of providers) {
    const config = byProvider.get(provider);
    if (config?.isActive === false) continue;
    const builtin = isBuiltInProvider(provider) ? PROVIDERS[provider] : undefined;
    const catalog = builtin?.models ?? parseModelList(config?.availableModels);
    const current = config?.model?.trim() || (builtin && (getProviderEnvModel(provider) || catalog[0]));
    const baseURL = config?.baseURL?.trim() || (builtin && (getProviderEnvBaseUrl(provider) || builtin.baseURL));
    if (!current || !baseURL) continue;
    if (providerRequiresApiKey(provider) && !config?.key?.trim() && !getProviderEnvApiKey(provider)) continue;
    const hidden = parseHiddenModels(config?.hiddenModels);
    const models = new Set(filterHiddenModels([current, ...catalog], hidden, current));
    // A newly assigned writer may not have reached the built-in catalog yet.
    if (writer?.provider === provider && !hidden.includes(writer.model)) models.add(writer.model);
    visible.set(provider, { models, baseURL });
  }
  return visible;
}

export async function rechallengeCatalog(only?: string[]) {
  const route = (await listEffectiveModelRoutes()).find((item) => item.taskType === "writer" && item.available);
  const writer = route && { provider: route.provider, model: route.model };
  const catalog = await auditionCatalog(only, route?.source === "saved" ? writer : undefined);
  return { catalog, writer: writer && catalog.get(writer.provider)?.models.has(writer.model) ? writer : undefined };
}

export async function activePlanner(): Promise<AuditionTarget | undefined> {
  const planner = (await listEffectiveModelRoutes()).find((route) => route.taskType === "planner");
  if (!planner?.available) return undefined;
  const config = await secretStore.getProvider(planner.provider);
  if (config?.isActive === false) return undefined;
  return { provider: planner.provider, model: planner.model };
}
