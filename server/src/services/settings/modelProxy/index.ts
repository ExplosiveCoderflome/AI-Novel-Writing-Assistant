import { prisma } from "../../../db/prisma";
import { createModelFetch } from "../../../platform/llm/transport/modelProxy";

const settingKey = "llm.modelProxyUrl";
let currentUrl: Promise<string> | undefined;

export function isModelProxySupported(): boolean {
  return process.env.AI_NOVEL_RUNTIME === "desktop";
}

export function getModelProxyUrl(): Promise<string> {
  if (!isModelProxySupported()) return Promise.resolve("");
  currentUrl ??= prisma.appSetting.findUnique({ where: { key: settingKey }, select: { value: true } })
    .then((row) => row?.value ?? "")
    .catch(() => {
      currentUrl = undefined;
      return "";
    });
  return currentUrl;
}

export async function saveModelProxyUrl(value: string): Promise<string> {
  await prisma.appSetting.upsert({
    where: { key: settingKey },
    update: { value },
    create: { key: settingKey, value },
  });
  currentUrl = undefined;
  return value;
}

export const modelFetch = createModelFetch(getModelProxyUrl);
export type { ModelFetch, ModelFetchRequestInit } from "../../../platform/llm/transport/modelProxy";
