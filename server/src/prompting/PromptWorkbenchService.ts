import type {UiMessage} from "@ai-novel/shared/types/api";
import {getPromptCatalogPresentation,getPromptSlotPresentation,getPromptSlotOptionUiMessage,getPromptCatalogSearchText,getPromptSlotSearchText,getPromptInputReferencePresentation,getPromptContextReferencePresentation} from "@ai-novel/shared/promptUi";
import type { BaseMessage, BaseMessageChunk } from "@langchain/core/messages";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../db/prisma";
import { getLLM, getResolvedLLMClientOptionsFromInstance } from "../llm/factory";
import type { TaskType } from "../llm/modelRouter";
import { invokeStructuredLlmDetailed } from "../llm/structuredInvoke";
import type { LlmTokenUsageSnapshot } from "../llm/usageTracking";
import { extractLlmTokenUsage } from "../llm/usageTracking";
import { toText } from "../services/novel/novelP0Utils";
import {
  buildPromptAssetKey,
  type PromptAsset,
  type PromptContextRequirement,
  type PromptRunTrace,
} from "./core/promptTypes";
import { preparePromptExecution } from "./core/promptRunner";
import { resolveStructuredRepairGuidance } from "./core/writingLanguageRepair";
import { applyNovelWritingLanguage } from "./execution/writingLanguage";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { serializeMessages } from "./workbench/serializeMessages";
import { ContextBroker } from "./context/ContextBroker";
import { formatContextGroupLabel } from "./context/contextGroupLabels";
import { createDefaultContextResolverRegistry } from "./context/defaultContextRegistry";
import { derivePromptContextRequirements } from "./context/promptContextRequirements";
import type { PromptExecutionContext } from "./context/types";
import { findRegisteredPromptAssetById, getRegisteredPromptAsset, listRegisteredPromptAssets } from "./registry";
import {
  getPromptCatalogDescription,
  getPromptCatalogShortDescription,
} from "./addendums/PromptAddendumService";
import { CUSTOM_SLOT_CONTEXT_GROUP, resolvePromptOverlays } from "./slots/slotResolution";
import { promptSlotOverrideService } from "./slots/PromptSlotOverrideService";
import type { PromptSlotDef } from "./slots/slotTypes";
import { compilePromptTemplate, hasBlockingPromptTemplateDiagnostics } from "./templates/templateCompiler";
import { promptTemplateOverrideService } from "./templates/PromptTemplateOverrideService";
import type {
  PromptTemplateDiagnostics,
  PromptTemplateJson,
  PromptTemplateReferenceCatalog,
  PromptTemplateReferenceItem,
} from "./templates/templateTypes";
import { getRequiredTemplateContextGroups, supportsAdvancedPromptTemplate } from "./templates/templateTypes";
import {
  prepareWorkbenchPreviewExecutionContext,
  type PromptWorkbenchPreviewDb,
} from "./workbench/previewContextBuilder";

type UnknownPromptAsset = PromptAsset<unknown, unknown, unknown>;
type PromptWorkbenchDb = PromptWorkbenchPreviewDb;

export interface PromptCatalogItem {
  key: string;
  id: string;
  version: string;
  taskType: TaskType;
  mode: string;
  language: string;
  family: string;
  shortDescription: string;
  shortDescriptionUiMessage?: UiMessage;
  descriptionUiMessage?: UiMessage;
  description: string;
  outputType: "structured" | "text";
  contextPolicy: UnknownPromptAsset["contextPolicy"];
  contextRequirements: PromptContextRequirement[];
  slots: PromptSlotDef[];
  slotSupported: boolean;
  lockedFields: string[];
  managementStatus: "complete" | "missing_context_requirements" | "missing_slots" | "missing_advanced_template";
  management: UnknownPromptAsset["management"];
  capabilities: {
    hasOutputSchema: boolean;
    hasPostValidate: boolean;
    hasSemanticRetryPolicy: boolean;
    hasRepairPolicy: boolean;
    hasStructuredOutputHint: boolean;
    supportsAdvancedTemplate: boolean;
    isProductPrompt: boolean;
    isProseGeneration: boolean;
  };
}

export interface PromptCatalogFilter {
  taskType?: TaskType;
  mode?: "structured" | "text";
  keyword?: string;
}

export interface PromptPreviewInput {
  promptKey?: string;
  id?: string;
  version?: string;
  promptInput?: unknown;
  executionContext: PromptExecutionContext;
  contextRequirements?: PromptContextRequirement[];
  maxContextTokens?: number;
  contextMode?: "snapshot" | "fresh" | "hybrid";
  slotOverrides?: Record<string, unknown>;
  templateDraft?: PromptTemplateJson;
}

export interface PromptPreviewMessage {
  role: string;
  content: string;
}

export interface PromptPreviewResult {
  prompt: PromptCatalogItem;
  messages: PromptPreviewMessage[];
  context: ReturnType<typeof serializePromptContext>;
  brokerResolution: Awaited<ReturnType<ContextBroker["resolve"]>>;
  diagnostics: {
    entrypoint: string;
    missingRequiredGroups: string[];
    resolverErrors: Awaited<ReturnType<ContextBroker["resolve"]>>["resolverErrors"];
    tracePreview: PromptRunTrace;
    notes: string[];
    template?: {
      mode: "official" | "draft" | "custom";
      activeVersionNo?: number;
      diagnostics: PromptTemplateDiagnostics;
    };
  };
}

export interface PromptTestRunInput extends PromptPreviewInput {
  llm?: {
    provider?: LLMProvider;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
  };
}

export interface PromptTestRunResult {
  prompt: PromptCatalogItem;
  outputType: "structured" | "text";
  output: unknown;
  outputText: string;
  messages: PromptPreviewMessage[];
  context: ReturnType<typeof serializePromptContext>;
  meta: {
    provider?: LLMProvider;
    model?: string;
    latencyMs: number;
    tokenUsage?: LlmTokenUsageSnapshot | null;
    repairUsed?: boolean;
    repairAttempts?: number;
  };
  diagnostics: {
    missingRequiredGroups: string[];
    resolverErrors: Awaited<ReturnType<ContextBroker["resolve"]>>["resolverErrors"];
    notes: string[];
    structured?: unknown;
    template?: PromptPreviewResult["diagnostics"]["template"];
  };
}

export interface PromptContextReferencesInput {
  promptId: string;
  novelId?: string;
  chapterId?: string;
  entrypoint?: string;
}

const LOCKED_PROMPT_FIELDS = [
  "outputSchema",
  "postValidate",
  "postValidateFailureRecovery",
  "semanticRetryPolicy",
  "taskType",
  "mode",
  "contextPolicy",
  "toolCatalog",
  "approvalBoundary",
];

function toCatalogItem(asset: UnknownPromptAsset): PromptCatalogItem {
  const contextRequirements = derivePromptContextRequirements(asset);
  const slots: PromptSlotDef[] = (asset.slots ?? []).map(slot => ({...slot,...getPromptSlotPresentation(asset.id,slot.key),...(slot.kind === "choice" ? {options:slot.options.map(option=>({...option,labelUiMessage:getPromptSlotOptionUiMessage(asset.id,slot.key,option.value)}))} : {})}));
  const slotSupported = slots.length > 0;
  const prosePrompt = Boolean(asset.management?.proseGeneration);
  const managementStatus: PromptCatalogItem["managementStatus"] = contextRequirements.length === 0
    ? "missing_context_requirements"
    : !slotSupported
      ? "missing_slots"
      : prosePrompt && !asset.management?.editModes.includes("advanced_template")
        ? "missing_advanced_template"
      : "complete";
  return {
    key: buildPromptAssetKey(asset),
    id: asset.id,
    version: asset.version,
    taskType: asset.taskType,
    mode: asset.mode,
    language: asset.language,
    family: asset.id.split(".")[0] ?? asset.id,
    shortDescription: getPromptCatalogShortDescription(asset.id, asset.taskType),
    ...getPromptCatalogPresentation(asset.id,asset.taskType),
    description: getPromptCatalogDescription(asset.id, asset.taskType),
    outputType: asset.mode === "structured" ? "structured" : "text",
    contextPolicy: asset.contextPolicy,
    contextRequirements,
    slots,
    slotSupported,
    lockedFields: LOCKED_PROMPT_FIELDS,
    managementStatus,
    management: asset.management,
    capabilities: {
      hasOutputSchema: Boolean(asset.outputSchema),
      hasPostValidate: Boolean(asset.postValidate),
      hasSemanticRetryPolicy: Boolean(asset.semanticRetryPolicy),
      hasRepairPolicy: Boolean(asset.repairPolicy),
      hasStructuredOutputHint: Boolean(asset.structuredOutputHint),
      supportsAdvancedTemplate: Boolean(asset.management?.editModes.includes("advanced_template")),
      isProductPrompt: Boolean(asset.management?.productPrompt),
      isProseGeneration: prosePrompt,
    },
  };
}

function buildPromptTracePreview(input: {
  asset: UnknownPromptAsset;
  prepared: ReturnType<typeof preparePromptExecution>;
  options: Pick<PromptPreviewInput, "executionContext">;
}): PromptRunTrace {
  return {
    promptId: input.asset.id,
    promptVersion: input.asset.version,
    taskType: input.asset.taskType,
    contextBlockIds: input.prepared.context.selectedBlockIds,
    droppedContextBlockIds: input.prepared.context.droppedBlockIds,
    summarizedContextBlockIds: input.prepared.context.summarizedBlockIds,
    customAddendumBlockIds: input.prepared.context.selectedBlockIds.filter((id) => id.startsWith(`${CUSTOM_SLOT_CONTEXT_GROUP}:`)),
    estimatedInputTokens: input.prepared.context.estimatedInputTokens,
    repairUsed: false,
    repairAttempts: 0,
    semanticRetryUsed: false,
    semanticRetryAttempts: 0,
    entrypoint: input.options.executionContext.entrypoint,
    novelId: input.options.executionContext.novelId,
    chapterId: input.options.executionContext.chapterId,
    taskId: input.options.executionContext.taskId,
  };
}

function buildPreviewNotes(input: {
  prompt: PromptCatalogItem;
  brokerResolution: Awaited<ReturnType<ContextBroker["resolve"]>>;
  extraNotes?: string[];
}): string[] {
  const notes: string[] = [...(input.extraNotes ?? [])];
  if (!input.prompt.slotSupported) {
    notes.push("该提示词没有声明可编辑槽位，不能保存槽位覆盖。");
  }
  if (input.brokerResolution.missingRequiredGroups.length > 0) {
    notes.push(`缺少必需上下文组：${input.brokerResolution.missingRequiredGroups.join("、")}。`);
  }
  if (input.brokerResolution.resolverErrors.length > 0) {
    notes.push("部分上下文解析器返回错误。");
  }
  if (input.prompt.contextRequirements.length === 0) {
    notes.push("该提示词没有声明上下文需求。");
  }
  return notes;
}

function matchesCatalogFilter(item: PromptCatalogItem, filter?: PromptCatalogFilter): boolean {
  if (filter?.taskType && item.taskType !== filter.taskType) {
    return false;
  }
  if (filter?.mode && item.mode !== filter.mode) {
    return false;
  }
  const keyword = filter?.keyword?.trim().toLowerCase();
  if (!keyword) {
    return true;
  }
  return [
    item.key,
    item.id,
    item.shortDescription,
    item.description,
    getPromptCatalogSearchText(item.id,item.taskType),
    item.version,
    item.taskType,
    item.mode,
    item.language,
    item.contextRequirements.map((requirement) => requirement.group).join(" "),
    item.slots.map((slot) => `${slot.key} ${slot.label} ${getPromptSlotSearchText(item.id,slot.key)}`).join(" "),
  ].some((value) => value.toLowerCase().includes(keyword));
}

function sortCatalogItems(left: PromptCatalogItem, right: PromptCatalogItem): number {
  const leftIsWriterPrompt = left.capabilities.isProseGeneration;
  const rightIsWriterPrompt = right.capabilities.isProseGeneration;
  if (leftIsWriterPrompt !== rightIsWriterPrompt) {
    return leftIsWriterPrompt ? -1 : 1;
  }
  if (left.slotSupported !== right.slotSupported) {
    return left.slotSupported ? -1 : 1;
  }
  return left.key.localeCompare(right.key);
}

function getAssetFromPreviewInput(input: PromptPreviewInput): UnknownPromptAsset {
  if (input.promptKey) {
    const separatorIndex = input.promptKey.lastIndexOf("@");
    if (separatorIndex <= 0 || separatorIndex === input.promptKey.length - 1) {
      throw new Error("promptKey must use the format id@version.");
    }
    const id = input.promptKey.slice(0, separatorIndex);
    const version = input.promptKey.slice(separatorIndex + 1);
    const asset = getRegisteredPromptAsset(id, version);
    if (!asset) {
      throw new Error(`Prompt asset not found: ${input.promptKey}`);
    }
    return asset;
  }

  if (!input.id || !input.version) {
    throw new Error("Provide promptKey or both id and version.");
  }

  const asset = getRegisteredPromptAsset(input.id, input.version);
  if (!asset) {
    throw new Error(`Prompt asset not found: ${input.id}@${input.version}`);
  }
  return asset;
}


function serializePromptContext(context: ReturnType<typeof preparePromptExecution>["context"]) {
  return {
    blocks: context.blocks,
    selectedBlockIds: context.selectedBlockIds,
    droppedBlockIds: context.droppedBlockIds,
    summarizedBlockIds: context.summarizedBlockIds,
    estimatedInputTokens: context.estimatedInputTokens,
  };
}

function formatPreviewRenderError(error: unknown, asset: UnknownPromptAsset): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(`提示词预览渲染失败（${asset.id}@${asset.version}）：${message}`);
}

function buildPromptInputReferenceItems(promptId?: string): PromptTemplateReferenceItem[] {
  const items: PromptTemplateReferenceItem[] = promptId === "novel.short_story.segment.write"
    ? [
      { key: "segment", label: "当前内部片段任务", token: "{{input.segment}}", group: "input" },
      { key: "previousContinuity", label: "前文连续性摘要", token: "{{input.previousContinuity}}", group: "input" },
      { key: "previousContentTail", label: "前文正文尾部", token: "{{input.previousContentTail}}", group: "input" },
    ]
    : [
    { key: "novelTitle", label: "小说标题", token: "{{input.novelTitle}}", group: "input" },
    { key: "chapterOrder", label: "章节序号", token: "{{input.chapterOrder}}", group: "input" },
    { key: "chapterTitle", label: "章节标题", token: "{{input.chapterTitle}}", group: "input" },
    { key: "mode", label: "写作模式", token: "{{input.mode}}", group: "input" },
    { key: "targetWordCount", label: "目标字数", token: "{{input.targetWordCount}}", group: "input" },
    { key: "minWordCount", label: "最小字数", token: "{{input.minWordCount}}", group: "input" },
    { key: "maxWordCount", label: "最大字数", token: "{{input.maxWordCount}}", group: "input" },
    { key: "missingWordGap", label: "补写缺口", token: "{{input.missingWordGap}}", group: "input" },
  ];
  return items.map(item => ({...item,...getPromptInputReferencePresentation(item.key)}));
}

function buildSlotReferenceItems(slotDefs: PromptSlotDef[], promptId: string): PromptTemplateReferenceItem[] {
  return slotDefs.map((slot) => ({
    key: slot.key,
    label: slot.label,
    description: slot.description,
    token: `{{slot.${slot.key}}}`,
    group: "slot",
    ...getPromptSlotReferencePresentation(promptId,slot.key),
  }));
}

function getPromptSlotReferencePresentation(promptId: string, key: string) {
  const {labelUiMessage,descriptionUiMessage} = getPromptSlotPresentation(promptId,key);
  return {
    ...(labelUiMessage?{labelUiMessage}:{}),
    ...(descriptionUiMessage?{descriptionUiMessage}:{}),
  };
}

function buildContextReferenceItems(input: {
  requirements: PromptContextRequirement[];
  blocks: Array<{ group: string }>;
  promptId: string;
  usesPolicyDefaults?: boolean;
}): PromptTemplateReferenceItem[] {
  const previewGroups = new Set(input.blocks.map((block) => block.group));
  const requiredGroups = new Set([
    ...input.requirements.filter((requirement) => requirement.required).map((requirement) => requirement.group),
    ...getRequiredTemplateContextGroups(input.promptId),
  ]);
  return input.requirements
    .map((requirement) => ({
      key: requirement.group,
      label: formatContextGroupLabel(requirement.group),
      description: requirement.sourceHint,
      ...getPromptContextReferencePresentation({promptId:input.promptId,group:requirement.group,required:requirement.required,usesPolicyDefaults:input.usesPolicyDefaults}),
      token: `{{context.${requirement.group}}}`,
      required: requiredGroups.has(requirement.group),
      hasPreviewBlock: previewGroups.has(requirement.group),
      group: requiredGroups.has(requirement.group) ? "required_context" as const : "optional_context" as const,
    }))
    .sort((left, right) => {
      if (left.group !== right.group) {
        return left.group === "required_context" ? -1 : 1;
      }
      return left.key.localeCompare(right.key);
    });
}

async function resolvePreviewTemplate(input: {
  asset: UnknownPromptAsset;
  novelId?: string;
  templateDraft?: PromptTemplateJson;
}): Promise<{
  mode: "draft" | "custom";
  template: PromptTemplateJson;
  activeVersionNo?: number;
} | null> {
  if (!supportsAdvancedPromptTemplate(input.asset.id)) {
    return null;
  }
  if (input.templateDraft) {
    return {
      mode: "draft",
      template: input.templateDraft,
    };
  }
  const active = await promptTemplateOverrideService.getActiveCustomTemplate({
    promptId: input.asset.id,
    novelId: input.novelId,
  });
  if (!active) {
    return null;
  }
  return {
    mode: "custom",
    template: active.template,
    activeVersionNo: active.versionNo,
  };
}

export class PromptWorkbenchService {
  private readonly contextBroker = new ContextBroker(createDefaultContextResolverRegistry());

  constructor(private readonly db: PromptWorkbenchDb = prisma) {}

  listCatalog(filter?: PromptCatalogFilter): PromptCatalogItem[] {
    return listRegisteredPromptAssets()
      .map(toCatalogItem)
      .filter((item) => matchesCatalogFilter(item, filter))
      .sort(sortCatalogItems);
  }

  private async preparePreviewExecutionContext(input: {
    asset: UnknownPromptAsset;
    executionContext: PromptExecutionContext;
  }): Promise<{
    executionContext: PromptExecutionContext;
    notes: string[];
  }> {
    return prepareWorkbenchPreviewExecutionContext({
      db: this.db,
      asset: input.asset,
      executionContext: input.executionContext,
    });
  }

  private async renderPreviewPrompt(input: PromptPreviewInput): Promise<{
    asset: UnknownPromptAsset;
    prompt: PromptCatalogItem;
    previewContext: {
      executionContext: PromptExecutionContext;
      notes: string[];
    };
    brokerResolution: Awaited<ReturnType<ContextBroker["resolve"]>>;
    prepared: ReturnType<typeof preparePromptExecution>;
    previewMessages: BaseMessage[];
    missingRequiredGroups: string[];
    templateDiagnosticPayload?: PromptPreviewResult["diagnostics"]["template"];
  }> {
    const asset = getAssetFromPreviewInput(input);
    const prompt = toCatalogItem(asset);
    const previewContext = await this.preparePreviewExecutionContext({
      asset,
      executionContext: input.executionContext,
    });
    const contextRequirements = input.contextRequirements ?? prompt.contextRequirements;
    const brokerResolution = await this.contextBroker.resolve({
      executionContext: previewContext.executionContext,
      requirements: contextRequirements,
      maxTokensBudget: input.maxContextTokens ?? asset.contextPolicy.maxTokensBudget,
      mode: input.contextMode,
    });

    // Resolve slot overlays: merge DB-saved overrides with any draft slotOverrides from the caller
    let resolvedSlots: import("./slots/slotTypes").ResolvedSlots | undefined;
    let appendBlocks: import("./core/promptTypes").PromptContextBlock[] = [];
    const slotDefs: PromptSlotDef[] = asset.slots ?? [];
    if (slotDefs.length > 0) {
      const maps = await promptSlotOverrideService.getOverrideMaps({
        promptId: asset.id,
        novelId: previewContext.executionContext.novelId,
      });

      // Draft overrides take priority over saved global overrides (per-slot, novel scope)
      const draftNovelOverrides: import("./slots/slotTypes").PromptSlotOverrideMap = { ...maps.novel };
      if (input.slotOverrides) {
        for (const [key, value] of Object.entries(input.slotOverrides)) {
          const def = slotDefs.find((d) => d.key === key);
          if (!def) continue;
          const hash = (await import("./slots/slotResolution.js")).hashSlotDefault(
            def.kind === "toggle" ? def.default : def.default,
          );
          draftNovelOverrides[key] = { value: value as string | boolean, baseHash: hash };
        }
      }

      const overlays = resolvePromptOverlays({
        slotDefs,
        globalOverrides: maps.global,
        novelOverrides: draftNovelOverrides,
      });
      resolvedSlots = overlays.inlineSlots;
      appendBlocks = overlays.appendBlocks;
    }

    const allBlocks = appendBlocks.length > 0
      ? [...brokerResolution.blocks, ...appendBlocks]
      : brokerResolution.blocks;

    let prepared: ReturnType<typeof preparePromptExecution>;
    let previewMessages: BaseMessage[];
    let templateDiagnosticPayload: PromptPreviewResult["diagnostics"]["template"] | undefined;
    try {
      const novelId = previewContext.executionContext.novelId;
      let writingLanguage: ReturnType<typeof normalizeWritingLanguage> | undefined;
      if (novelId) {
        try {
          writingLanguage = normalizeWritingLanguage(
            (await this.db.novel.findUnique({ where: { id: novelId }, select: { writingLanguage: true } }))?.writingLanguage,
          );
        } catch {
          writingLanguage = undefined;
        }
      }
      prepared = preparePromptExecution({
        asset,
        promptInput: input.promptInput,
        contextBlocks: allBlocks,
          resolvedSlots,
        options: {
          writingLanguage,
          entrypoint: previewContext.executionContext.entrypoint,
          novelId: previewContext.executionContext.novelId,
          chapterId: previewContext.executionContext.chapterId,
          taskId: previewContext.executionContext.taskId,
        },
      });
      previewMessages = prepared.messages;

      const templateSource = await resolvePreviewTemplate({
        asset,
        novelId: previewContext.executionContext.novelId,
        templateDraft: input.templateDraft,
      });
      if (templateSource) {
        const compiled = compilePromptTemplate({
          template: templateSource.template,
          promptInput: input.promptInput,
          context: prepared.context,
          slotDefs,
          slots: resolvedSlots,
          allowedContextGroups: prompt.contextRequirements.map((requirement) => requirement.group),
          requiredContextGroups: getRequiredTemplateContextGroups(asset.id),
        });
        if (hasBlockingPromptTemplateDiagnostics(compiled.diagnostics)) {
          const details = [
            compiled.diagnostics.invalidMessages.join("；"),
            compiled.diagnostics.unknownTokens.length > 0
              ? `未知 token：${compiled.diagnostics.unknownTokens.join("、")}`
              : "",
            compiled.diagnostics.missingRequiredGroups.length > 0
              ? `缺少必需上下文组：${compiled.diagnostics.missingRequiredGroups.join("、")}`
              : "",
          ].filter(Boolean).join("；");
          throw new Error(`高级模板预览失败：${details}`);
        }
        previewMessages = compiled.messages;
        templateDiagnosticPayload = {
          mode: templateSource.mode,
          activeVersionNo: templateSource.activeVersionNo,
          diagnostics: compiled.diagnostics,
        };
      }
      previewMessages = applyNovelWritingLanguage(previewMessages, writingLanguage);
    } catch (error) {
      throw formatPreviewRenderError(error, asset);
    }

    const missingRequiredGroups = [
      ...new Set([
        ...brokerResolution.missingRequiredGroups,
        ...(templateDiagnosticPayload?.diagnostics.missingRequiredGroups ?? []),
      ]),
    ];

    return {
      asset,
      prompt,
      previewContext,
      brokerResolution,
      prepared,
      previewMessages,
      missingRequiredGroups,
      templateDiagnosticPayload,
    };
  }

  async preview(input: PromptPreviewInput): Promise<PromptPreviewResult> {
    const rendered = await this.renderPreviewPrompt(input);

    return {
      prompt: rendered.prompt,
      messages: serializeMessages(rendered.previewMessages),
      context: serializePromptContext(rendered.prepared.context),
      brokerResolution: rendered.brokerResolution,
      diagnostics: {
        entrypoint: rendered.previewContext.executionContext.entrypoint,
        missingRequiredGroups: rendered.missingRequiredGroups,
        resolverErrors: rendered.brokerResolution.resolverErrors,
        tracePreview: buildPromptTracePreview({
          asset: rendered.asset,
          prepared: rendered.prepared,
          options: {
            ...input,
            executionContext: rendered.previewContext.executionContext,
          },
        }),
        notes: buildPreviewNotes({
          prompt: rendered.prompt,
          brokerResolution: rendered.brokerResolution,
          extraNotes: [
            ...rendered.previewContext.notes,
            ...(rendered.templateDiagnosticPayload?.diagnostics.fallbackRequiredGroups.length
              ? [`高级模板已自动追加必需上下文：${rendered.templateDiagnosticPayload.diagnostics.fallbackRequiredGroups.join("、")}。`]
              : []),
          ],
        }),
        template: rendered.templateDiagnosticPayload,
      },
    };
  }

  async testRun(input: PromptTestRunInput): Promise<PromptTestRunResult> {
    const rendered = await this.renderPreviewPrompt(input);
    const startedAt = Date.now();
    const serializedMessages = serializeMessages(rendered.previewMessages);
    const llmOptions = input.llm ?? {};

    if (rendered.asset.mode === "structured") {
      if (!rendered.asset.outputSchema) {
        throw new Error(`提示词没有结构化输出 schema：${rendered.asset.id}@${rendered.asset.version}`);
      }
      const result = await invokeStructuredLlmDetailed<unknown>({
        label: `${rendered.asset.id}@${rendered.asset.version}:workbench_test`,
        provider: llmOptions.provider,
        model: llmOptions.model,
        temperature: llmOptions.temperature,
        maxTokens: llmOptions.maxTokens,
        timeoutMs: llmOptions.timeoutMs,
        taskType: rendered.asset.taskType,
        messages: rendered.previewMessages,
        schema: rendered.asset.outputSchema,
        maxRepairAttempts: Math.max(0, rendered.asset.repairPolicy?.maxAttempts ?? 1),
        repairGuidance: resolveStructuredRepairGuidance(rendered.asset, rendered.prepared.context.writingLanguage),
      });
      const outputText = JSON.stringify(result.data, null, 2);
      return {
        prompt: rendered.prompt,
        outputType: "structured",
        output: result.data,
        outputText,
        messages: serializedMessages,
        context: serializePromptContext(rendered.prepared.context),
        meta: {
          provider: llmOptions.provider,
          model: llmOptions.model,
          latencyMs: Date.now() - startedAt,
          tokenUsage: result.tokenUsage,
          repairUsed: result.repairUsed,
          repairAttempts: result.repairAttempts,
        },
        diagnostics: {
          missingRequiredGroups: rendered.missingRequiredGroups,
          resolverErrors: rendered.brokerResolution.resolverErrors,
          notes: buildPreviewNotes({
            prompt: rendered.prompt,
            brokerResolution: rendered.brokerResolution,
            extraNotes: rendered.previewContext.notes,
          }),
          structured: result.diagnostics,
          template: rendered.templateDiagnosticPayload,
        },
      };
    }

    const llm = await getLLM(llmOptions.provider, {
      fallbackProvider: "deepseek",
      model: llmOptions.model,
      temperature: llmOptions.temperature,
      maxTokens: llmOptions.maxTokens,
      timeoutMs: llmOptions.timeoutMs,
      taskType: rendered.asset.taskType,
    });
    const resolved = getResolvedLLMClientOptionsFromInstance(llm);
    const result = await llm.invoke(rendered.previewMessages);
    const outputText = toText(result.content);

    return {
      prompt: rendered.prompt,
      outputType: "text",
      output: outputText,
      outputText,
      messages: serializedMessages,
      context: serializePromptContext(rendered.prepared.context),
      meta: {
        provider: resolved?.provider ?? llmOptions.provider,
        model: resolved?.model ?? llmOptions.model,
        latencyMs: Date.now() - startedAt,
        tokenUsage: extractLlmTokenUsage(result),
      },
      diagnostics: {
        missingRequiredGroups: rendered.missingRequiredGroups,
        resolverErrors: rendered.brokerResolution.resolverErrors,
        notes: buildPreviewNotes({
          prompt: rendered.prompt,
          brokerResolution: rendered.brokerResolution,
          extraNotes: rendered.previewContext.notes,
        }),
        template: rendered.templateDiagnosticPayload,
      },
    };
  }

  async testRunTextStream(input: PromptTestRunInput): Promise<{
    stream: AsyncIterable<BaseMessageChunk>;
  }> {
    const rendered = await this.renderPreviewPrompt(input);
    if (rendered.asset.mode !== "text") {
      throw new Error("结构化测试需要在结果校验完成后统一显示，请使用普通测试产出。");
    }
    const llmOptions = input.llm ?? {};
    const llm = await getLLM(llmOptions.provider, {
      fallbackProvider: "deepseek",
      model: llmOptions.model,
      temperature: llmOptions.temperature,
      maxTokens: llmOptions.maxTokens,
      timeoutMs: llmOptions.timeoutMs,
      taskType: rendered.asset.taskType,
    });
    const stream = await llm.stream(rendered.previewMessages);
    return { stream: stream as AsyncIterable<BaseMessageChunk> };
  }

  async contextReferences(input: PromptContextReferencesInput): Promise<PromptTemplateReferenceCatalog> {
    const asset = findRegisteredPromptAssetById(input.promptId);
    if (!asset) {
      throw new Error(`提示词未注册：${input.promptId}`);
    }
    if (!supportsAdvancedPromptTemplate(asset.id)) {
      throw new Error("该提示词不支持高级模板上下文引用。");
    }
    const prompt = toCatalogItem(asset);
    const previewContext = await this.preparePreviewExecutionContext({
      asset,
      executionContext: {
        entrypoint: input.entrypoint ?? "manual_test",
        novelId: input.novelId,
        chapterId: input.chapterId,
      },
    });
    const brokerResolution = await this.contextBroker.resolve({
      executionContext: previewContext.executionContext,
      requirements: prompt.contextRequirements,
      maxTokensBudget: asset.contextPolicy.maxTokensBudget,
    });
    return {
      promptId: asset.id,
      novelId: previewContext.executionContext.novelId,
      chapterId: previewContext.executionContext.chapterId,
      items: [
        ...buildContextReferenceItems({
          requirements: prompt.contextRequirements,
          blocks: brokerResolution.blocks,
          promptId: asset.id,
          usesPolicyDefaults: !asset.contextRequirements?.length,
        }),
        ...buildPromptInputReferenceItems(asset.id),
        ...buildSlotReferenceItems(asset.slots ?? [],asset.id),
      ],
      missingRequiredGroups: brokerResolution.missingRequiredGroups,
    };
  }
}

export const promptWorkbenchService = new PromptWorkbenchService();
