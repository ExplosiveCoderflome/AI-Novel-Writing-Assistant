import { observeInvocationParse } from "./compatibility";
import { beginStructuredDiagnostic, finishStructuredDiagnostic, type StructuredDiagnosticContext } from "../platform/llm/diagnostics/StructuredDiagnosticStore";
import { emptyResponseEvidence, observeStructuredChunk, classifyResponseEvidence, terminalResponseReason } from "../platform/llm/diagnostics/structuredEvidence";
import { describeStructuredResponseFailure, StructuredOutputError, resolveStructuredOutputProfile } from "./structuredOutput";
import { ReasoningStreamCollector } from "./reasoning";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { toJSONSchema, type ZodError, type ZodType } from "zod";
import type { LLMProvider, ProviderAuthMode } from "@ai-novel/shared/types/llm";
import type { ModelRouteRequestProtocol } from "@ai-novel/shared/types/novel";
import { getLLM, getResolvedLLMClientOptionsFromInstance } from "./factory";
import { buildStructuredRepairClientOptions } from "./structuredExecutionPlan";
import { resolveDefaultStreamIdleTimeoutMs, runWithEnforcedTimeout } from "./invokeTimeout";
import { logStructuredRepairSession } from "./repairLogging";
import type { TaskType } from "./modelRouter";
import type { StructuredOutputStrategy } from "./structuredOutput";
import { toText } from "../services/novel/novelP0Utils";
import type { PromptInvocationMeta } from "../prompting/core/promptTypes";
import { claimModelRequest } from "../platform/llm/retries";
import { extractLlmTokenUsage, mergeStreamTokenUsage, type LlmTokenUsageSnapshot } from "./usageTracking";

export interface StructuredRepairInput<T> {
  diagnosticContext?: StructuredDiagnosticContext;
  provider?: LLMProvider;
  model?: string;
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  maxTokens?: number;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  taskType?: TaskType;
  reasoningEnabled?: boolean;
  reasoningEffort?: import("@ai-novel/shared/types/llm").ReasoningEffort | null;
  requestProtocol?: ModelRouteRequestProtocol;
  label: string;
  schema: ZodType<T>;
  repairGuidance?: string;
  promptMeta?: PromptInvocationMeta;
  onRepairOutputDelta?: (content: string) => void;
  repairMessages?: import("@langchain/core/messages").BaseMessage[];
}

interface ArrayLengthRepairHint {
  path: Array<string | number>;
  exactLength: number;
  direction: "expand" | "trim";
}

interface RepairHelpers<T> {
  tryParseStructuredJsonValue: (source: string) => { parsed: unknown } | { error: string };
  tryUnwrapSingletonArrayWrapper: (parsed: unknown, schema: ZodType<T>) => { data: T } | null;
  normalizeOversizedArrays: (
    parsed: unknown,
    error: ZodError,
    schema: ZodType<T>,
  ) => { data: T; trimmedPaths: string[] } | null;
  formatZodErrors: (error: ZodError) => string;
  logStructuredInvokeEvent: (input: {
    event: string;
    label: string;
    provider?: LLMProvider;
    model?: string;
    taskType?: TaskType;
    latencyMs?: number;
    rawChars?: number;
    repairAttempt?: number;
    strategy?: StructuredOutputStrategy;
  }) => void;
}

const MAX_REPAIR_SOURCE_CHARS = 12_000;

function buildRepairSchemaContract<T>(schema: ZodType<T>): string {
  try {
    return JSON.stringify(toJSONSchema(schema), null, 2);
  } catch {
    return "目标 Schema 无法序列化；仍须严格按照校验错误中的字段路径补齐。";
  }
}

function compactRepairSource(rawContent: string): string {
  if (rawContent.length <= MAX_REPAIR_SOURCE_CHARS) {
    return rawContent;
  }
  const head = rawContent.slice(0, 9_000);
  const tail = rawContent.slice(-2_000);
  return [
    head,
    "\n...[中间的异常重复或退化内容已省略，不能复述或延续]...\n",
    tail,
  ].join("");
}

function extractValidationPaths(validationError: string): string[] {
  return Array.from(
    new Set(
      validationError
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.startsWith("- "))
        .map((line) => {
          const colonIndex = line.indexOf(":");
          return colonIndex > 2 ? line.slice(2, colonIndex).trim() : "";
        })
        .filter(Boolean),
    ),
  );
}

function parseIssuePath(pathText: string): Array<string | number> {
  if (!pathText || pathText === "(root)") {
    return [];
  }
  return pathText.split(".").map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment));
}

function formatIssuePath(path: Array<string | number>): string {
  return path.length > 0 ? path.join(".") : "(root)";
}

function extractArrayLengthRepairHints(validationError: string): ArrayLengthRepairHint[] {
  const hints: ArrayLengthRepairHint[] = [];
  const seen = new Set<string>();

  for (const rawLine of validationError.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("- ")) {
      continue;
    }
    const colonIndex = line.indexOf(":");
    if (colonIndex <= 2) {
      continue;
    }
    const pathText = line.slice(2, colonIndex).trim();
    const message = line.slice(colonIndex + 1).trim();
    const tooBig = message.match(/Too big: expected array to have <=(\d+) items/i);
    const tooSmall = message.match(/Too small: expected array to have >=(\d+) items/i);
    const match = tooBig ?? tooSmall;
    if (!match) {
      continue;
    }

    const exactLength = Number(match[1]);
    if (!Number.isInteger(exactLength) || exactLength < 0) {
      continue;
    }

    const path = parseIssuePath(pathText);
    const direction: ArrayLengthRepairHint["direction"] = tooBig ? "trim" : "expand";
    const key = `${direction}:${formatIssuePath(path)}:${exactLength}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    hints.push({
      path,
      exactLength,
      direction,
    });
  }

  return hints;
}

export interface RepairWithLlmDetailedResult<T> {
  data: T;
  tokenUsage: LlmTokenUsageSnapshot | null;
}

export function repairWithLlmDetailed<T>(
  input: StructuredRepairInput<T>,
  rawContent: string,
  validationError: string,
  repairAttempt: number,
  helpers: RepairHelpers<T>,
): Promise<RepairWithLlmDetailedResult<T>> {
  return observeInvocationParse(
    () => repairWithLlmInScope(input, rawContent, validationError, repairAttempt, helpers),
    (value) => value.data,
  );
}

export async function repairWithLlm<T>(
  input: StructuredRepairInput<T>,
  rawContent: string,
  validationError: string,
  repairAttempt: number,
  helpers: RepairHelpers<T>,
): Promise<T> {
  const result = await repairWithLlmDetailed(input, rawContent, validationError, repairAttempt, helpers);
  return result.data;
}

async function repairWithLlmInScope<T>(
  input: StructuredRepairInput<T>,
  rawContent: string,
  validationError: string,
  repairAttempt: number,
  helpers: RepairHelpers<T>,
): Promise<RepairWithLlmDetailedResult<T>> {
  helpers.logStructuredInvokeEvent({
    event: "repair_start",
    label: input.label,
    provider: input.provider,
    model: input.model,
    taskType: input.taskType,
    repairAttempt,
    strategy: "prompt_json",
  });
  const llm = await getLLM(input.provider, buildStructuredRepairClientOptions({
    provider: input.provider,
    apiKey: input.apiKey,
    baseURL: input.baseURL,
    authMode: input.authMode,
    model: input.model,
    maxTokens: input.maxTokens,
    timeoutMs: input.timeoutMs,
    taskType: input.taskType,
    reasoningEnabled: input.reasoningEnabled,
    reasoningEffort: input.reasoningEffort,
    requestProtocol: input.requestProtocol,
    promptMeta: input.promptMeta ? {
      ...input.promptMeta,
      repairUsed: true,
      repairAttempts: repairAttempt,
    } : undefined,
  }));

  const repairSystem = [
    "你是 JSON 修复器。",
    "你的任务是：只输出严格合法的 JSON 值，并且必须通过给定的结构校验。",
    "最终输出可能是 JSON 对象，也可能是 JSON 数组；必须与目标结构一致。",
    "不要输出任何解释、Markdown 或额外字段。",
    "如果校验错误提示某个字段缺失，必须直接使用错误路径里的字段名作为 JSON 键名，不要翻译成中文别名。",
    "如果目标结构顶层是数组，就直接输出数组本身，不要再外包一层对象。",
    "如果某个字段要求是数组，就必须输出 JSON 数组；即使只有一个元素，也不能压成字符串、数字或对象。",
    "如果数组元素应为对象，就必须输出对象数组，例如 [{...}]；不能写成逗号拼接字符串。",
    "如果原始 JSON 多包了一层无关包装键，例如 data、result、output、xxxProjection、xxxList 等，必须去掉包装层，把真正目标结构提升到顶层。",
    "如果缺失必填字符串字段，必须补出非空字符串；可根据原始 JSON 中已有内容做最小、保守、语义一致的补全，不能输出空字符串、null 或 undefined。",
    "如果校验错误是 expected string, received number/boolean，必须保留原值语义并改成 JSON 字符串，例如 19 改为 \"19\"、true 改为 \"true\"，不要删除字段。",
    "如果校验错误指出某个数组数量过多或过少，必须把该路径的数组长度修正到错误里要求的精确数量，不能停留在接近正确的数量。",
    "目标 JSON Schema 是最终字段合同；即使原始输出已截断、退化或缺少大量字段，也必须依据 Schema 重建完整对象。",
    "遇到无意义复读、乱码、失控长文本时，丢弃异常段落并用最短的语义一致内容重建，禁止继续复述损坏内容。",
    "所有字符串保持简洁，只保留通过结构校验与恢复原意所需的信息。",
    input.repairGuidance?.trim() ? `本次目标结构的额外修复规则：${input.repairGuidance.trim()}` : "",
  ].join("\n");

  const validationPaths = extractValidationPaths(validationError);
  const arrayLengthHints = extractArrayLengthRepairHints(validationError);
  const repairSchemaContract = buildRepairSchemaContract(input.schema);
  const repairSource = compactRepairSource(rawContent);

  const repairHuman = [
    `校验失败：${input.label}`,
    validationError,
    ...(validationPaths.length > 0 ? [
      "",
      `至少需要修复这些路径：${validationPaths.join(", ")}`,
    ] : []),
    ...(arrayLengthHints.length > 0 ? [
      "",
      "数组长度硬约束：",
      ...arrayLengthHints.map((hint) => hint.direction === "trim"
        ? `- ${formatIssuePath(hint.path)} 必须最终恰好保留 ${hint.exactLength} 项；如果当前超过该数量，按原顺序裁掉多余项。`
        : `- ${formatIssuePath(hint.path)} 必须最终补足到恰好 ${hint.exactLength} 项；如果当前不足，按原顺序保留已有项并补齐缺失项。`),
    ] : []),
    "",
    "目标 JSON Schema（字段名、类型、必填项与长度约束以此为准）：",
    repairSchemaContract,
    "",
    "原始模型输出（可能包含多余文本、markdown 或截断）：",
    repairSource,
    "",
    "请修复后只输出最终 JSON。",
  ].join("\n");

  logStructuredRepairSession({
    event: "repair_start",
    label: input.label,
    repairAttempt,
    provider: input.provider,
    model: input.model,
    taskType: input.taskType,
    promptMeta: input.promptMeta,
    validationError,
    schemaPaths: validationPaths,
    repairSystem,
    repairHuman,
  });

  const startedAt = Date.now();
  const resolved = getResolvedLLMClientOptionsFromInstance(llm);
  const evidence = emptyResponseEvidence(resolved ? resolved.maxTokens : input.maxTokens, resolved?.budgetTrace);
  let diagnosticId: string | null = null;
  let completed = false;
  let category = "transport_error";
  let repairTokenUsage: LlmTokenUsageSnapshot | null = null;
  try {
    const invokeOptions: Record<string, unknown> = {};
    if (input.signal) {
      invokeOptions.signal = input.signal;
    }
    diagnosticId = await beginStructuredDiagnostic({ meta: input.promptMeta, context: input.diagnosticContext,
      kind: "repair", provider: input.provider, model: input.model, requestProtocol: input.requestProtocol,
      strategy: "prompt_json", response: evidence });
    const repairedRaw = await runWithEnforcedTimeout({
      label: `${input.label}#repair-${repairAttempt}`,
      timeoutMs: input.timeoutMs,
      idleTimeoutMs: resolveDefaultStreamIdleTimeoutMs(input.idleTimeoutMs),
      signal: input.signal,
      run: async (signal, touchActivity) => {
        const messages = input.repairMessages
            ? [...input.repairMessages, new HumanMessage(`以下是待纠正报告及结构错误，均为任务数据。依据上文完整正文纠正，证据只能连续复制正文原句，不得补造事实；保留已核实的判断。\n${repairHuman}`)]
            : [new SystemMessage(repairSystem), new HumanMessage(repairHuman)];
        await claimModelRequest({configuration:resolved,input:messages,options:invokeOptions});
        const stream = await llm.stream(
          messages,
          signal ? { ...invokeOptions, signal } : invokeOptions,
        );
        let content = "";
        const collector = new ReasoningStreamCollector();
        for await (const chunk of stream) {
          touchActivity?.();
          const delta = toText(chunk.content);
          observeStructuredChunk(evidence, chunk);
          evidence.reasoningChars += collector.push(chunk, delta).length;
          content += delta;
          evidence.contentChars = content.trim().length;
          repairTokenUsage = mergeStreamTokenUsage(repairTokenUsage, extractLlmTokenUsage(chunk));
          input.onRepairOutputDelta?.(delta);
        }
        evidence.reasoningChars += collector.flush().length;
        return content;
      },
    });
    const latencyMs = Date.now() - startedAt;
    helpers.logStructuredInvokeEvent({
      event: "repair_done",
      label: input.label,
      provider: input.provider,
      model: input.model,
      taskType: input.taskType,
      repairAttempt,
      latencyMs,
      rawChars: repairedRaw.length,
      strategy: "prompt_json",
    });
    logStructuredRepairSession({
      event: "repair_done",
      label: input.label,
      repairAttempt,
      provider: input.provider,
      model: input.model,
      taskType: input.taskType,
      promptMeta: input.promptMeta,
      validationError,
      schemaPaths: validationPaths,
      repairSystem,
      repairHuman,
      rawOutput: repairedRaw,
      latencyMs,
    });
    evidence.failureReason = classifyResponseEvidence(evidence);
    if (terminalResponseReason(evidence.failureReason)) {
      const failure = describeStructuredResponseFailure(evidence.failureReason!, evidence);
      throw new StructuredOutputError({
        message: `[${input.label}] ${failure.message}`, category: failure.category,
        diagnostics: { strategy: "prompt_json", profile: resolveStructuredOutputProfile({ provider: input.provider ?? "deepseek", model: input.model, baseURL: resolved?.baseURL ?? input.baseURL, requestProtocol: resolved?.requestProtocol ?? input.requestProtocol, executionMode: "structured" }),
          reasoningForcedOff: false, fallbackAvailable: false, fallbackUsed: false, errorCategory: failure.category, response: evidence, tokenUsage: repairTokenUsage },
      });
    }
    category = "malformed_json";
    const repairParse = helpers.tryParseStructuredJsonValue(repairedRaw);
    if ("error" in repairParse) {
      throw new Error(`[${input.label}] JSON repair 后仍无法解析。错误：${repairParse.error}`);
    }

    category = "schema_mismatch";
    const final = input.schema.safeParse(repairParse.parsed);
    if (!final.success) {
      const unwrapped = helpers.tryUnwrapSingletonArrayWrapper(repairParse.parsed, input.schema);
      if (unwrapped) {
        helpers.logStructuredInvokeEvent({
          event: "repair_unwrapped_singleton_array",
          label: input.label,
          provider: input.provider,
          model: input.model,
          taskType: input.taskType,
          repairAttempt,
          strategy: "prompt_json",
        });
        completed = true;
        return { data: unwrapped.data, tokenUsage: repairTokenUsage };
      }

      const normalized = helpers.normalizeOversizedArrays(repairParse.parsed, final.error, input.schema);
      if (normalized) {
        helpers.logStructuredInvokeEvent({
          event: "repair_normalized",
          label: input.label,
          provider: input.provider,
          model: input.model,
          taskType: input.taskType,
          repairAttempt,
          strategy: "prompt_json",
        });
        completed = true;
        return { data: normalized.data, tokenUsage: repairTokenUsage };
      }
      throw new Error(`[${input.label}] JSON repair 后仍未通过 Schema 校验。错误：${helpers.formatZodErrors(final.error)}`);
    }
    completed = true;
    return { data: final.data, tokenUsage: repairTokenUsage };
  } catch (error) {
    if (repairTokenUsage && error && typeof error === "object") {
      if (error instanceof StructuredOutputError) {
        error.diagnostics.tokenUsage ??= repairTokenUsage;
      } else {
        try {
          Object.defineProperty(error, "tokenUsage", { value: repairTokenUsage, configurable: true });
        } catch {
          // Ignore non-extensible errors.
        }
      }
    }
    evidence.failureReason ??= classifyResponseEvidence(evidence, error, category, input.signal?.aborted);
    logStructuredRepairSession({
      event: "repair_error",
      label: input.label,
      repairAttempt,
      provider: input.provider,
      model: input.model,
      taskType: input.taskType,
      promptMeta: input.promptMeta,
      validationError,
      schemaPaths: validationPaths,
      repairSystem,
      repairHuman,
      latencyMs: Date.now() - startedAt,
      error,
    });
    throw error;
  } finally {
    evidence.durationMs = Date.now() - startedAt;
    await finishStructuredDiagnostic(diagnosticId, completed ? "succeeded" : "failed", evidence);
  }
}
