export const LOCAL_AGENTS = ["local-codex", "local-opencode", "local-workbuddy"] as const;
export type LocalAgentId = typeof LOCAL_AGENTS[number];
export const LOCAL_AGENT_NAMES = {
  "local-codex": "Codex", "local-opencode": "OpenCode", "local-workbuddy": "WorkBuddy",
} as const satisfies Record<LocalAgentId, string>;

export function isLocalAgent(provider?: string | null): provider is LocalAgentId {
  return LOCAL_AGENTS.some(id => id === provider);
}

export interface AgentModel {
  id: string;
  name: string;
  efforts: string[];
  creditMultiplier?: number;
  detailsUnavailable?: boolean;
  defaultEffort?: string;
  contextWindow?: number;
}

export interface AgentSelection {
  provider: LocalAgentId;
  model: string;
  effort?: string;
  contextWindow?: number;
}

export interface AgentCatalog {
  provider: LocalAgentId;
  state: "missing" | "login" | "empty" | "ready" | "failed" | "timeout";
  version?: string;
  models: AgentModel[];
  defaultModel?: string;
}

export interface AgentDiscovery {
  available: boolean;
  agents: Array<AgentCatalog & { saved?: AgentSelection }>;
}
