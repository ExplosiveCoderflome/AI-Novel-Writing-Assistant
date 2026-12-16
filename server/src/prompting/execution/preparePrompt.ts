import type { PromptAsset, PromptContextBlock, PromptExecutionOptions, PromptInvocationMeta, PromptRenderContext } from "../core/promptTypes";
import { registerPromptCacheBoundary } from "../core/cache";
import { selectContextBlocks } from "../core/contextSelection";
import { appendStructuredOutputHintMessages } from "../core/structuredOutputHint";
import { hasRegisteredPromptAsset } from "../registry";
import { CUSTOM_SLOT_CONTEXT_GROUP } from "../slots/slotResolution";
import { promptSlotOverrideService } from "../slots/PromptSlotOverrideService";

function buildRenderContext(
  asset: PromptAsset<unknown, unknown, unknown>,
  rawBlocks: PromptContextBlock[],
  resolvedSlots?: import("../slots/slotTypes").ResolvedSlots,
): PromptRenderContext {
  const selection = selectContextBlocks(rawBlocks, asset.contextPolicy);
  const blockGroupsById: Record<string, string> = {};
  for (const block of rawBlocks) {
    if (block.id && block.group) {
      blockGroupsById[block.id] = block.group;
    }
  }
  return {
    blocks: selection.selectedBlocks,
    selectedBlockIds: selection.selectedBlocks.map((block) => block.id),
    droppedBlockIds: selection.droppedBlockIds,
    summarizedBlockIds: selection.summarizedBlockIds,
    blockGroupsById,
    estimatedInputTokens: selection.estimatedTokens,
    slots: resolvedSlots,
  };
}

function assertRegistered(asset: PromptAsset<unknown, unknown, unknown>): void {
  if (!hasRegisteredPromptAsset(asset.id, asset.version)) {
    throw new Error(`Prompt asset is not registered: ${asset.id}@${asset.version}`);
  }
}

export function buildPromptInvocationMeta(
  asset: PromptAsset<unknown, unknown, unknown>,
  context: PromptRenderContext,
  repairUsed: boolean,
  repairAttempts: number,
  semanticRetryUsed: boolean,
  semanticRetryAttempts: number,
  options?: PromptExecutionOptions,
): PromptInvocationMeta {
  return {
    promptId: asset.id,
    promptVersion: asset.version,
    taskType: asset.taskType,
    novelId: options?.novelId,
    chapterId: options?.chapterId,
    volumeId: options?.volumeId,
    taskId: options?.taskId,
    stage: options?.stage,
    itemKey: options?.itemKey,
    scope: options?.scope,
    entrypoint: options?.entrypoint,
    sceneIndex: options?.sceneIndex,
    roundIndex: options?.roundIndex,
    triggerReason: options?.triggerReason,
    contextBlockIds: context.selectedBlockIds,
    droppedContextBlockIds: context.droppedBlockIds,
    summarizedContextBlockIds: context.summarizedBlockIds,
    customAddendumBlockIds: context.selectedBlockIds.filter((id) => id.startsWith(`${CUSTOM_SLOT_CONTEXT_GROUP}:`)),
    estimatedInputTokens: context.estimatedInputTokens,
    repairUsed,
    repairAttempts,
    semanticRetryUsed,
    semanticRetryAttempts,
  };
}

export async function resolvePromptOverlaysForAsset(input: {
  asset: PromptAsset<unknown, unknown, unknown>;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
}): Promise<{
  blocks: PromptContextBlock[];
  resolvedSlots?: import("../slots/slotTypes").ResolvedSlots;
}> {
  const baseBlocks = input.contextBlocks ?? [];
  const slotDefs = input.asset.slots;
  if (!slotDefs || slotDefs.length === 0) {
    return { blocks: baseBlocks };
  }

  const overlays = await promptSlotOverrideService.resolveForRuntime({
    promptId: input.asset.id,
    novelId: input.options?.novelId,
  });

  const allBlocks = overlays.appendBlocks.length > 0
    ? [...baseBlocks, ...overlays.appendBlocks]
    : baseBlocks;

  return { blocks: allBlocks, resolvedSlots: overlays.inlineSlots };
}

export function preparePromptExecution<I, O, R = O>(input: {
  asset: PromptAsset<I, O, R>;
  promptInput: I;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
  resolvedSlots?: import("../slots/slotTypes").ResolvedSlots;
}): {
  messages: ReturnType<PromptAsset<I, O, R>["render"]>;
  context: PromptRenderContext;
  invocation: PromptInvocationMeta;
} {
  assertRegistered(input.asset as PromptAsset<unknown, unknown, unknown>);
  const context = buildRenderContext(
    input.asset as PromptAsset<unknown, unknown, unknown>,
    input.contextBlocks ?? [],
    input.resolvedSlots,
  );
  context.writingLanguage = input.options?.writingLanguage;
  const renderedMessages = input.asset.render(input.promptInput, context);
  const messages = appendStructuredOutputHintMessages({asset:input.asset,promptInput:input.promptInput,context,messages:renderedMessages});
  registerPromptCacheBoundary(input.asset as PromptAsset<unknown,unknown>,renderedMessages,messages);
  return {
    messages,
    context,
    invocation: buildPromptInvocationMeta(
      input.asset as PromptAsset<unknown, unknown, unknown>,
      context,
      false,
      0,
      false,
      0,
      input.options,
    ),
  };
}
