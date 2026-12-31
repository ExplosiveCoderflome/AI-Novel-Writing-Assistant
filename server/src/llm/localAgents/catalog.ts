import { z } from "zod";
import {
  LOCAL_AGENTS, LOCAL_AGENT_NAMES, type AgentCatalog, type AgentDiscovery,
  type AgentSelection, type LocalAgentId,
} from "@ai-novel/shared/types/localAgents";
import { prisma } from "../../db/prisma";
import { agentError, localAgentsAvailable, requireLocalAgents } from "./boundary";
import { discoverCodex } from "./codex";
import { discoverOpenCode } from "./opencode";
import { collect } from "./process";
import { agentSelection, effortId, modelId, contextWindow } from "./types";
import { discoverWorkBuddy } from "./workbuddy";

const scanners = {
  "local-codex": discoverCodex,
  "local-opencode": discoverOpenCode,
  "local-workbuddy": discoverWorkBuddy,
} satisfies Record<LocalAgentId, (signal: AbortSignal) => Promise<AgentCatalog>>;

const stored = z.object({
  selection: agentSelection,
  enabled: z.boolean(),
  models: z.array(z.object({ id: modelId, efforts: z.array(effortId), contextWindow: contextWindow.optional() })),
});
const cache = new Map<LocalAgentId, { value: AgentCatalog; expires: number }>();
const pending = new Map<LocalAgentId, Promise<AgentCatalog>>();
const settingKey = (provider: LocalAgentId) => "llm.localAgent." + provider;
type SettingsDb = Pick<typeof prisma, "appSetting">;

async function scan(provider: LocalAgentId): Promise<AgentCatalog> {
  const signal = AbortSignal.timeout(18_000);
  let version: string | undefined;
  try {
    const raw = await collect({ provider, args: ["--version"], signal });
    version = raw.match(/\b\d+\.\d+\.\d+(?:[-+][\w.-]+)?/)?.[0];
    const catalog = await scanners[provider](signal);
    return { ...catalog, version };
  } catch (error) {
    const missing = error instanceof Error && "agentReason" in error && error.agentReason === "missing";
    return { provider, version, state: signal.aborted ? "timeout" : missing ? "missing" : "failed", models: [] };
  }
}

function catalog(provider: LocalAgentId, refresh = false): Promise<AgentCatalog> {
  requireLocalAgents();
  const running = pending.get(provider);
  if (running) return running;
  const entry = cache.get(provider);
  if (!refresh && entry && entry.expires > Date.now()) return Promise.resolve(entry.value);
  const task = scan(provider).then(value => {
    cache.set(provider, { value, expires: Date.now() + (value.state === "ready" ? 300_000 : 15_000) });
    return value;
  }).finally(() => pending.delete(provider));
  pending.set(provider, task);
  return task;
}

async function loadSettings(db: SettingsDb = prisma) {
  const settings = new Map<LocalAgentId, z.infer<typeof stored>>();
  if (!localAgentsAvailable()) return settings;
  const records = await db.appSetting.findMany({ where: { key: { in: LOCAL_AGENTS.map(settingKey) } } });
  for (const { key, value } of records) {
    const record = stored.parse(JSON.parse(value));
    if (record.enabled && settingKey(record.selection.provider) === key) settings.set(record.selection.provider, record);
  }
  return settings;
}

export async function discoverAgents(refresh: boolean): Promise<AgentDiscovery> {
  if (!localAgentsAvailable()) return { available: false, agents: [] };
  const saved = await loadSettings();
  const agents = await Promise.all(LOCAL_AGENTS.map(async provider => ({
    ...withWindows(await catalog(provider, refresh), saved.get(provider)), saved: saved.get(provider)?.selection,
  })));
  return { available: true, agents };
}

function withWindows(current: AgentCatalog, record?: z.infer<typeof stored>) {
  const windows = new Map(record?.models.map(model => [model.id, model.contextWindow] as const));
  return { ...current, models: current.models.map(model => ({
    ...model, contextWindow: model.contextWindow ?? windows.get(model.id),
  })) };
}

export async function agentContextWindow(provider: LocalAgentId, model: string) {
  const record = (await loadSettings()).get(provider);
  return record?.models.find(entry => entry.id === model)?.contextWindow ?? null;
}

export async function checkSelection(input: AgentSelection) {
  const current = await catalog(input.provider);
  if (current.state !== "ready") throw agentError(current.state);
  const model = current.models.find(item => item.id === input.model);
  if (!model || (input.effort && !model.efforts.includes(input.effort))) throw agentError("model");
  return current;
}

export async function savedAgent(provider: LocalAgentId, db: SettingsDb = prisma) {
  return (await loadSettings(db)).get(provider)?.selection;
}

export async function setAgent(db: SettingsDb, selection: AgentSelection, current: AgentCatalog) {
  const key = settingKey(selection.provider);
  const previous = (await loadSettings(db)).get(selection.provider);
  const models = withWindows(current, previous).models.map(({ id, efforts, contextWindow }) => ({
    id, efforts, contextWindow: id === selection.model ? selection.contextWindow ?? contextWindow : contextWindow,
  }));
  const value = JSON.stringify(stored.parse({ selection, enabled: true, models }));
  await db.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export async function disableAgent(provider: LocalAgentId) {
  requireLocalAgents();
  const previous = (await loadSettings()).get(provider);
  if (previous) await prisma.appSetting.update({
    where: { key: settingKey(provider) }, data: { value: JSON.stringify({ ...previous, enabled: false }) },
  });
}

// Fast, read-only projection for startup, model routing and the global picker.
// A temporarily offline CLI must not cause a saved selection to switch to another vendor.
export async function agentProviders() {
  const enabled = await loadSettings();
  return [...enabled].map(([provider, record]) => {
    const { model } = record.selection;
    const cached = cache.get(provider);
    const entry = cached && cached.expires > Date.now() ? cached.value : undefined;
    const options = entry?.state === "ready" ? entry.models : record.models;
    const available = !entry || entry.state === "ready";
    return {
      provider, kind: "custom" as const, name: LOCAL_AGENT_NAMES[provider], displayName: LOCAL_AGENT_NAMES[provider],
      currentModel: model, defaultModel: model, models: options.map(item => item.id),
      agentEfforts: Object.fromEntries(options.map(item => [item.id, item.efforts])),
      isConfigured: available, isActive: true, requiresApiKey: false, hasApiKey: false,
      currentAuthMode: "none" as const, currentBaseURL: "", defaultBaseURL: "",
      requestProtocol: "openai_compatible" as const, reasoningEnabled: true,
      supportsReasoningEffort: options.some(item => item.efforts.length > 0), reasoningEffort: null,
      concurrencyLimit: 1, requestIntervalMs: 0, hiddenModels: [], supportsImageGeneration: false,
      currentImageModel: null, defaultImageModel: null, imageModels: [],
    };
  });
}

export async function refreshAgent(provider: LocalAgentId) {
  const selection = await savedAgent(provider);
  if (!selection) throw agentError("disabled");
  const current = await catalog(provider, true);
  if (current.state !== "ready") throw agentError(current.state);
  return { provider, currentModel: selection.model, models: current.models.map(item => item.id) };
}
