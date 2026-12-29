import { ragConfig } from "../../config/rag";
import { z } from "zod";
import { prisma } from "../../db/prisma";
import { AppError } from "../../middleware/errorHandler";
import { getProviderEnvApiKey, getProviderEnvModel, providerRequiresApiKey, resolveProviderBaseUrl } from "../../llm/providers";
import { RAG_EMBEDDING_MODEL_KEY, RAG_EMBEDDING_PROVIDER_KEY } from "./ragSettingKeys";
import { secretStore } from "./secretStore";

const initialEmbedding = { embeddingProvider: ragConfig.embeddingProvider, embeddingModel: ragConfig.embeddingModel };
const settingKey = (provider: string) => `rag.embeddingConnection.v1.${provider}`;
const connectionSchema = z.object({ baseURL: z.string().url(), apiKey: z.string().optional() });
type Shared = { isActive: boolean; key: string | null; baseURL: string | null; displayName: string | null; model?: string | null };

export function sameOrigin(target: string, configured?: string): boolean {
  if (!configured) return false;
  try {
    const url = new URL(target);
    const baseline = new URL(configured);
    if (!["http:", "https:"].includes(url.protocol) || !["http:", "https:"].includes(baseline.protocol)) {
      return false;
    }
    if (url.username || url.password || baseline.username || baseline.password) {
      return false;
    }
    return url.origin === baseline.origin;
  } catch { return false; }
}

export function resolveEmbeddingConnection(provider: string, shared: Shared | null, value?: string) {
  const saved = value ? connectionSchema.parse(JSON.parse(value)) : undefined;
  const active = shared?.isActive ? shared : undefined;
  const legacyBase = resolveProviderBaseUrl(provider, active?.baseURL?.trim() || undefined);
  const baseURL = saved?.baseURL ?? legacyBase;
  const legacyKey = active?.key?.trim() || getProviderEnvApiKey(provider);
  const apiKey = saved?.apiKey || (!saved || sameOrigin(saved.baseURL, legacyBase) ? legacyKey : undefined);
  const isConfigured = Boolean(baseURL && (apiKey || !providerRequiresApiKey(provider)));
  return { apiKey, baseURL, isConfigured, isActive: saved ? true : shared?.isActive ?? isConfigured,
    displayName: shared?.displayName, model: active?.model?.trim() || getProviderEnvModel(provider) };
}

export async function listEmbeddingConnections(providers: string[]) {
  const rows = await prisma.appSetting.findMany({ where: { key: { in: providers.map(settingKey) } } });
  return new Map(rows.map(row => [row.key.slice(settingKey("").length), row.value]));
}

export async function getEmbeddingConnection(provider: string) {
  try {
    const [shared, settings] = await Promise.all([secretStore.getProvider(provider), listEmbeddingConnections([provider])]);
    return resolveEmbeddingConnection(provider, shared, settings.get(provider));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2021") return resolveEmbeddingConnection(provider, null);
    throw error;
  }
}

// Pin a newly entered key to its origin, including when the URL came from legacy settings.
export async function prepareEmbeddingConnection(input: { embeddingProvider: string; embeddingApiKey?: string; embeddingBaseURL?: string }) {
  const { embeddingProvider: provider, embeddingApiKey, embeddingBaseURL } = input;
  if (!embeddingApiKey && !embeddingBaseURL) return undefined;
  const settings = await listEmbeddingConnections([provider]);
  const previous = settings.get(provider);
  const saved = previous ? connectionSchema.parse(JSON.parse(previous)) : undefined;
  const baseURL = embeddingBaseURL || saved?.baseURL || (await getEmbeddingConnection(provider)).baseURL;
  if (!baseURL) {
    throw new AppError("请填写向量服务 API 地址。", 400, {
      uiMessage: { key: "knowledge:completion.probe.missingAddress" },
    });
  }
  const apiKey = embeddingApiKey || (sameOrigin(baseURL, saved?.baseURL) ? saved?.apiKey : undefined);
  const key = settingKey(provider);
  const value = JSON.stringify(connectionSchema.parse({ baseURL, apiKey }));
  return { where: { key }, update: { value }, create: { key, value } };
}

// Active retrieval is protected by assertProviderUnused. Remove dormant selections
// and credentials before a custom ID can be allocated again.
export async function deleteEmbeddingConnection(provider: string) {
  const selected = await prisma.appSetting.findUnique({ where: { key: RAG_EMBEDDING_PROVIDER_KEY } });
  const keys = [settingKey(provider)];
  if (selected?.value === provider) keys.push(RAG_EMBEDDING_PROVIDER_KEY, RAG_EMBEDDING_MODEL_KEY);
  await prisma.appSetting.deleteMany({ where: { key: { in: keys } } });
  if (ragConfig.embeddingProvider === provider) Object.assign(ragConfig, initialEmbedding);
}
