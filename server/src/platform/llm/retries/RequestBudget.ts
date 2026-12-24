import { AsyncLocalStorage } from "node:async_hooks";
import type { ResolvedLLMClientOptions } from "../../../llm/factory";

export interface PhysicalModelRequest {
  configuration?: ResolvedLLMClientOptions;
  input: unknown;
  options?: unknown;
}

export interface ModelRequestBudget {
  beforeRequest: () => Promise<void>;
  remaining: () => number;
}

export type ModelRequestGuard = () => Promise<void> | void;

const requestBudget = new AsyncLocalStorage<ModelRequestBudget>();
const requestGuards = new AsyncLocalStorage<readonly ModelRequestGuard[]>();
const requestDescription = new AsyncLocalStorage<PhysicalModelRequest | undefined>();
export const currentModelRequestDescription = (): PhysicalModelRequest | undefined => requestDescription.getStore();

export function withModelRequestBudget<T>(budget: ModelRequestBudget, run: () => Promise<T>): Promise<T> {
  return requestBudget.run(budget, run);
}

/**
 * Registers a per-physical-request guard (called before every paid request including retries
 * and JSON repair) without altering `currentModelRequestBudget()` retry/strategy semantics.
 */
export function withModelRequestGuard<T>(guard: ModelRequestGuard, run: () => Promise<T>): Promise<T> {
  const existing = requestGuards.getStore() ?? [];
  return requestGuards.run([...existing, guard], run);
}

export function currentModelRequestBudget(): ModelRequestBudget | undefined {
  return requestBudget.getStore();
}

/** Claim before every paid request, including JSON repair, protocol fallback and transport retry. */
export async function claimModelRequest(description?: PhysicalModelRequest): Promise<void> {
  await requestDescription.run(description, async () => {
    await requestBudget.getStore()?.beforeRequest();
    for (const guard of requestGuards.getStore() ?? []) {
      await guard();
    }
  });
}
