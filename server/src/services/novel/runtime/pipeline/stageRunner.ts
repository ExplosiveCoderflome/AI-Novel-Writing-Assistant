import type {
  PipelineRuntimeHooks,
  PipelineRuntimeInput,
  PipelineRuntimeResult,
  RunPipelineChapterDeps,
} from "../chapterRuntimePipeline";
import { createBuiltinChapterStages } from "./builtinStages";
import { expandRouteStages, resolveChapterRouteProfile } from "./routeProfiles";
import { ChapterStageRegistry } from "./stageRegistry";
import type { ChapterPipelineState, ChapterRouteProfile, ChapterStageModule } from "./types";

const defaultRegistry = new ChapterStageRegistry(createBuiltinChapterStages());

export interface RunChapterStagePipelineInput {
  deps: RunPipelineChapterDeps;
  novelId: string;
  chapterId: string;
  options?: PipelineRuntimeInput;
  hooks?: PipelineRuntimeHooks;
  registry?: ChapterStageRegistry;
  customProfiles?: ReadonlyMap<string, ChapterRouteProfile>;
  customStages?: readonly ChapterStageModule[];
}

export async function runChapterStagePipeline(
  input: RunChapterStagePipelineInput,
): Promise<PipelineRuntimeResult> {
  const options = input.options ?? {};
  const hooks = input.hooks ?? {};
  const routeProfile = resolveChapterRouteProfile(options, input.customProfiles);
  const defaults = routeProfile.defaults ?? {};
  const {
    maxRetries = defaults.maxRetries ?? 1,
    autoReview = defaults.autoReview ?? true,
    autoRepair = defaults.autoRepair ?? true,
    qualityThreshold = defaults.qualityThreshold ?? 75,
    repairMode = defaults.repairMode ?? "light_repair",
    artifactSyncMode = defaults.artifactSyncMode ?? "adaptive",
    artifactSyncPolicy,
    finalizedResultScope: _finalizedResultScope,
    routeId: _routeId,
    routeProfile: _routeProfile,
    customStages: optionCustomStages,
    ...requestInput
  } = options;
  const executionCostMode = requestInput.executionCostMode ?? defaults.executionCostMode;
  const effectiveRequestInput = executionCostMode && !requestInput.executionCostMode
    ? { ...requestInput, executionCostMode }
    : requestInput;
  const effectiveMaxRetries = Math.max(0, Math.min(maxRetries, 1));
  const repairAttemptsAllowed = autoRepair && repairMode !== "detect_only" ? effectiveMaxRetries : 0;

  const baseRegistry = input.registry ?? defaultRegistry;
  const mergedCustomStages = [
    ...(input.customStages ?? []),
    ...(optionCustomStages ?? []),
  ];
  const registry = mergedCustomStages.length > 0
    ? baseRegistry.cloneWith(mergedCustomStages)
    : baseRegistry;

  const orderedStageIds = expandRouteStages(routeProfile);
  for (const stageId of orderedStageIds) {
    if (!registry.has(stageId)) {
      throw new Error(`Chapter pipeline route "${routeProfile.id}" references unregistered stage "${stageId}".`);
    }
  }

  const state: ChapterPipelineState = {
    novelId: input.novelId,
    chapterId: input.chapterId,
    routeProfile,
    rawOptions: options,
    resolvedOptions: {
      maxRetries,
      effectiveMaxRetries,
      repairAttemptsAllowed,
      autoReview,
      autoRepair,
      qualityThreshold,
      repairMode,
      artifactSyncMode,
      artifactSyncPolicy,
      executionCostMode,
    },
    requestInput: effectiveRequestInput,
    hooks,
    content: "",
    expectedContentHash: "",
    retryCountUsed: 0,
    latestResult: null,
    latestIssues: [],
    pass: false,
    recoverableRepairFailure: null,
    originalEvaluation: null,
    repairSelection: null,
    firstFailureIssueCodes: [],
    firstFailureClassificationCode: null,
    firstMissingObligationKinds: [],
    secondFailureIssueCodes: [],
    finalResult: null,
    finalContent: "",
    extensions: {},
    stageTrace: [],
  };

  for (const stageId of orderedStageIds) {
    const stage = registry.get(stageId)!;
    const startMs = Date.now();
    if (stage.shouldRun && !stage.shouldRun(state, input.deps)) {
      state.stageTrace.push({
        stageId,
        status: "skipped",
        durationMs: Date.now() - startMs,
      });
      continue;
    }
    const control = await stage.execute(state, input.deps);
    state.stageTrace.push({
      stageId,
      status: "executed",
      durationMs: Date.now() - startMs,
    });
    if (control?.stop) {
      break;
    }
  }

  if (!state.finalResult) {
    throw new Error(`Chapter pipeline route "${routeProfile.id}" completed without producing a finalResult.`);
  }
  return {
    ...state.finalResult,
    routeId: routeProfile.id,
    stageTrace: state.stageTrace,
  };
}
