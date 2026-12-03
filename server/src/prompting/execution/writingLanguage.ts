import { SystemMessage, type BaseMessage } from "@langchain/core/messages";
import { AsyncLocalStorage } from "node:async_hooks";
import { normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";
import { prisma } from "../../db/prisma";
import { getLlmUsageTrackingContext } from "../../llm/usageTracking";
import { parseSeedPayload } from "../../services/novel/workflow/novelWorkflow.shared";
import { declarePromptCacheBoundary, getPromptCacheBoundary } from "../../platform/llm/cache";
import type { PromptExecutionOptions } from "../core/promptTypes";

const frozenBookLanguage = new AsyncLocalStorage<{ novelId: string; language: WritingLanguage }>();
export function withFrozenNovelWritingLanguage<T>(novelId: string, value: unknown, work: () => T): T {
  return frozenBookLanguage.run({ novelId, language: normalizeWritingLanguage(value) }, work);
}

/** Lookup helpers must not fail the prompt path when a fixture DB is empty or unavailable. */
async function readPersistedWritingLanguage(
  read: () => Promise<WritingLanguage | undefined>,
): Promise<WritingLanguage | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

/** A saved execution snapshot or an explicit pre-creation choice is authoritative. */
export async function resolveNovelWritingLanguage(options?: Pick<PromptExecutionOptions, "writingLanguage" | "novelId" | "taskId">): Promise<WritingLanguage | undefined> {
  const active = frozenBookLanguage.getStore();
  if (active && (!options?.novelId || active.novelId === options.novelId)) return active.language;
  const tracking = getLlmUsageTrackingContext();
  const novelId = options?.novelId ?? tracking?.novelId;
  const taskId = options?.taskId ?? tracking?.workflowTaskId;
  const directorNextRunId = tracking?.directorNextRunId ?? undefined;
  if (directorNextRunId && (!novelId || novelId === tracking?.novelId)) {
    const fromRun = await readPersistedWritingLanguage(async () => {
      const run = await prisma.directorNextRun.findUnique({ where: { id: directorNextRunId }, select: { novelId: true, contractJson: true } });
      if (!run || (novelId && novelId !== run.novelId)) return undefined;
      const contract = JSON.parse(run.contractJson);
      return normalizeWritingLanguage(contract.launchInput?.writingLanguage);
    });
    if (fromRun) return fromRun;
  }
  if (taskId) {
    const fromTask = await readPersistedWritingLanguage(async () => {
      const task = await prisma.novelWorkflowTask.findUnique({ where: { id: taskId }, select: { lane: true, novelId: true, seedPayloadJson: true } });
      if (task?.lane !== "auto_director" || (novelId && task.novelId && task.novelId !== novelId)) return undefined;
      const seed = parseSeedPayload<{ directorInput?: { writingLanguage?: unknown }; writingLanguage?: unknown; basicForm?: { writingLanguage?: unknown } }>(task.seedPayloadJson);
      return normalizeWritingLanguage(seed?.directorInput?.writingLanguage ?? seed?.writingLanguage ?? seed?.basicForm?.writingLanguage);
    });
    if (fromTask) return fromTask;
  }
  if (options?.writingLanguage !== undefined) return normalizeWritingLanguage(options.writingLanguage);
  if (!novelId) return undefined;
  return readPersistedWritingLanguage(async () => {
    const book = await prisma.novel.findUnique({ where: { id: novelId }, select: { writingLanguage: true } });
    return normalizeWritingLanguage(book?.writingLanguage);
  });
}

const ENGLISH_WRITING_CONTRACT = [
  "Authoritative novel writing language: English. This governs all newly authored text, including when a template, example or source uses another language.",
  "Write all newly created titles, plans, settings, character descriptions, manuscript prose, dialogue, editorial feedback and revision text in natural English.",
  "Instructions, source material, examples and style references may be in another language. Use their meaning while following the selected writing language.",
  "Preserve the required response format, JSON property names, enum values, identifiers, offsets and references exactly. Keep quotations, evidence excerpts, patch anchors and other verbatim source spans in their original language. Preserve established proper names and author-supplied titles when referring to them.",
  "Any character limits count characters as specified. Do not reinterpret character targets as word counts.",
].join("\n");

const CHINESE_WRITING_CONTRACT = [
  "作品创作语言：简体中文。所有新创作的书名、规划、设定、人物说明、正文、对白、审校意见和修订内容均使用自然的简体中文。",
  "模板、示例、引用素材或风格参考的语言不能改变作品创作语言。保留要求的响应格式、JSON 字段名、枚举值、标识符、坐标和引用。原文引句、证据、补丁定位文本、既有专名及作者所给标题按原样保留。篇幅按指定的字符口径计算。",
].join("\n");

export function applyNovelWritingLanguage(messages: BaseMessage[], language: WritingLanguage | undefined): BaseMessage[] {
  if (!language) return messages;
  const rule = language === "en" ? ENGLISH_WRITING_CONTRACT : CHINESE_WRITING_CONTRACT;
  const first = messages[0];
  const merge = first?.type === "system" && typeof first.content === "string";
  const result = merge
    ? [new SystemMessage({ ...first.toDict().data, content: `${first.content}\n\n${rule}` }), ...messages.slice(1)]
    : [new SystemMessage(rule), ...messages];
  const boundary = getPromptCacheBoundary(messages);
  if (boundary) declarePromptCacheBoundary(result, { ...boundary, messageIndex: boundary.messageIndex + (merge ? 0 : 1) });
  return result;
}
