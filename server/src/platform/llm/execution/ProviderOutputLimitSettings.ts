import { AsyncLocalStorage } from "node:async_hooks";
import { prisma } from "../../../db/prisma";

const settingKey = "llm.useProviderDefaultOutputLimit";
const explicitLimit = new AsyncLocalStorage<true>();

export function withRequiredLlmOutputLimit<T>(operation: () => Promise<T>): Promise<T> {
  return explicitLimit.run(true, operation);
}

export async function getUseProviderDefaultOutputLimit(): Promise<boolean> {
  const row = await prisma.appSetting.findUnique({ where: { key: settingKey }, select: { value: true } });
  return row?.value === "true";
}

export async function saveUseProviderDefaultOutputLimit(enabled: boolean): Promise<boolean> {
  const value = String(enabled);
  await prisma.appSetting.upsert({ where: { key: settingKey }, create: { key: settingKey, value }, update: { value } });
  return enabled;
}

export async function shouldUseProviderDefaultOutputLimit(input: {
  demo: boolean;
  requestProtocol: "anthropic" | "openai_compatible" | "openai_responses";
  frozenMaxTokens?: number;
}): Promise<boolean> {
  return !input.demo && (input.requestProtocol === "openai_compatible" || input.requestProtocol === "openai_responses")
    && input.frozenMaxTokens == null && !explicitLimit.getStore()
    && await getUseProviderDefaultOutputLimit();
}
