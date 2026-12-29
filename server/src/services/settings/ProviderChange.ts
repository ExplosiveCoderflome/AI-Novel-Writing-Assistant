interface Connection {
  key?: string;
  model?: string;
  baseURL?: string;
  authMode: string;
  requestProtocol: string;
}

export function classifyProviderChange(previous: Connection, next: Connection, active: boolean, refresh = false) {
  const changed = previous.key !== next.key || previous.baseURL !== next.baseURL || previous.model !== next.model
    || previous.authMode !== next.authMode || previous.requestProtocol !== next.requestProtocol;
  return { probe: active && changed, refreshModels: active && (changed || refresh) };
}
