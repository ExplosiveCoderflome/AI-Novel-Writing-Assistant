import type { PromptAsset, PromptContextBlock, PromptExecutionOptions, PromptInvocationMeta, PromptRenderContext } from "../core/promptTypes";
import { registerPromptCacheBoundary } from "../core/cache";
import { selectContextBlocks } from "../core/contextSelection";
import { appendStructuredOutputHintMessages } from "../core/structuredOutputHint";
import { hasRegisteredPromptAsset } from "../registry";
import { CUSTOM_SLOT_CONTEXT_GROUP } from "../slots/slotResolution";
import { promptSlotOverrideService } from "../slots/PromptSlotOverrideService";
import {
  ENDING_HOOK_DOWNSTREAM_PROMPT_IDS,
  isCustomEndingHookPreference,
  isLegacyEndingHookConflictModeForEval,
} from "../prompts/novel/endingHookPreference";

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
  let blocks = baseBlocks;
  let resolvedSlots: import("../slots/slotTypes").ResolvedSlots | undefined;

  if (slotDefs && slotDefs.length > 0) {
    const overlays = await promptSlotOverrideService.resolveForRuntime({
      promptId: input.asset.id,
      novelId: input.options?.novelId,
    });
    if (overlays.appendBlocks.length > 0) {
      blocks = [...baseBlocks, ...overlays.appendBlocks];
    }
    resolvedSlots = overlays.inlineSlots;
  }

  if (
    ENDING_HOOK_DOWNSTREAM_PROMPT_IDS.has(input.asset.id)
    && input.options?.novelId
    && !isLegacyEndingHookConflictModeForEval()
  ) {
    const writerOverlays = await promptSlotOverrideService.resolveForRuntime({
      promptId: "novel.chapter.writer",
      novelId: input.options.novelId,
    });
    const effectiveEndingHook = writerOverlays?.inlineSlots?.text?.("writer.endingHookPreference");
    if (isCustomEndingHookPreference(effectiveEndingHook)) {
      const customEndingHook = effectiveEndingHook!.trim();
      const baseSlots = resolvedSlots;
      resolvedSlots = {
        text(key: string): string {
          if (key === "writer.endingHookPreference") {
            return customEndingHook;
          }
          return baseSlots ? baseSlots.text(key) : "";
        },
        choiceCopy(key: string): string {
          return baseSlots ? baseSlots.choiceCopy(key) : "";
        },
        enabled(key: string): boolean {
          return baseSlots ? baseSlots.enabled(key) : false;
        },
        token(key: string): string {
          return baseSlots ? baseSlots.token(key) : "";
        },
        append(key: string): string {
          return baseSlots ? baseSlots.append(key) : "";
        },
      };
    }
  }

  return { blocks, resolvedSlots };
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
