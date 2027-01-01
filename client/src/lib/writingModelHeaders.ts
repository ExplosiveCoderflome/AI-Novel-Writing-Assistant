import { useLLMStore } from "@/store/llmStore";

// Capture both fields together, before a long-running request or stream starts.
export function writingModelHeaders(): Record<string, string> {
  const { provider, model } = useLLMStore.getState();
  if (!provider || !model) return {};
  return { "X-Writing-Model": encodeURIComponent(JSON.stringify({ provider, model })) };
}
