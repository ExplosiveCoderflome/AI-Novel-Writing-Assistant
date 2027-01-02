/**
 * Emits `X-Writing-Model` only when a caller passes an explicit per-request model override.
 * Global default model routing now lives exclusively in System Settings (`ModelRouteConfig`)
 * so interactive requests never silently override task-level routing.
 */
export function writingModelHeaders(override?: { provider?: string; model?: string }): Record<string, string> {
  const provider = override?.provider?.trim();
  const model = override?.model?.trim();
  if (!provider || !model) return {};
  return { "X-Writing-Model": encodeURIComponent(JSON.stringify({ provider, model })) };
}
