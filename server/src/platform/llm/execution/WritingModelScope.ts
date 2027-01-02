import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestHandler } from "express";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { z } from "zod";
import { hasActiveLlmExecutionPolicy } from "./LLMExecutionScope";

const selection = z.object({
  provider: z.string().trim().min(1).max(256),
  model: z.string().trim().min(1).max(1024),
}).strict();
const current = new AsyncLocalStorage<z.infer<typeof selection>>();
type Target = { provider?: LLMProvider | null; model?: string | null; baseURL?: string };

export const writingModelScope: RequestHandler = (req, res, next) => {
  const header = req.get("X-Writing-Model");
  if (!header || req.method !== "POST" || /^\/(settings|llm|diagnostics|setup)(\/|$)/.test(req.path)) return next();
  let target: z.infer<typeof selection>;
  try {
    target = selection.parse(JSON.parse(decodeURIComponent(header)));
  } catch {
    res.sendStatus(400);
    return;
  }
  current.run(target, next);
};

// Never splice a UI model into a different provider, frozen target or execution policy.
export function requestWritingModel(input?: Target) {
  if (input?.provider?.trim() || input?.model?.trim() || input?.baseURL || hasActiveLlmExecutionPolicy()) return;
  return current.getStore();
}

// Defer to System Settings model routing when no request header or explicit target is supplied;
// keep legacy "deepseek" default only when a caller specifies a bare model without a provider.
export function writingTargetOrDefault(input: Target): {
  provider: LLMProvider | undefined;
  model: string | undefined;
} {
  const fromHeader = requestWritingModel(input);
  if (fromHeader) {
    return fromHeader;
  }
  const provider = input.provider?.trim() || undefined;
  const model = input.model?.trim() || undefined;
  if (!provider && !model) {
    return { provider: undefined, model: undefined };
  }
  return {
    provider: (provider ?? "deepseek") as LLMProvider,
    model,
  };
}
