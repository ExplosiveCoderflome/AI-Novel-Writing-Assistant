import { parseBookGoalJson, type BookGoal } from "@ai-novel/shared/types/director/bookGoal";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";
import type {
  BookMechanicsDecision,
  BookRoadmap,
  StoryConstraintEngine,
  StoryDecomposition,
  StoryExpansion,
  StoryMacroField,
  StoryMacroFieldValue,
  StoryMacroIssue,
  StoryMacroLocks,
  StoryMacroPlan,
  StoryMacroState,
} from "@ai-novel/shared/types/storyMacro";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  storyMacroDecompositionPrompt,
  storyMacroFieldRegenerationPrompt,
} from "../../../prompting/prompts/novel/storyMacro.prompts";
import {
  buildStoryMacroDecompositionContextBlocks,
  buildStoryMacroFieldRegenerationContextBlocks,
} from "../../../prompting/prompts/novel/planningContextBlocks";
import { normalizeStoryModeOutput } from "../../storyMode/storyModeProfile";
import {
  EMPTY_DECOMPOSITION,
  EMPTY_EXPANSION,
  EMPTY_STATE,
  type StoryMacroEditablePlan,
  buildConstraintEngine as buildStoryConstraintEngine,
  hasMeaningfulDecomposition,
  hasMeaningfulExpansion,
  isDecompositionComplete,
  mergeLockedFields,
  normalizeBookMechanics,
  normalizeBookRoadmap,
  normalizeConstraints,
  normalizeDecomposition,
  normalizeExpansion,
  normalizeIssues,
  setEditablePlanFieldValue,
} from "./storyMacroPlanUtils";
import {
  type PersistedPlanRow,
  mapRowToPlan,
  serializeConstraintPayload,
} from "./storyMacroPlanPersistence";
import {
  formatProjectContext,
  normalizeRegeneratedFieldValue,
  type StoryMacroNovelContext,
  toEditablePlan,
} from "./storyMacroPlanService.shared";
import { WorldContextGateway } from "../worldContext/WorldContextGateway";
import { NovelContinuationService } from "../NovelContinuationService";
import { readNovelManualFoundationBrief } from "../director/state/foundationBrief";

interface LLMOptions {
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  workflowTaskId?: string;
}

function reconcileStateForConstraintEngine(
  previousState: StoryMacroState,
  previousEngine: StoryConstraintEngine | null | undefined,
  nextEngine: StoryConstraintEngine | null | undefined,
): StoryMacroState {
  const prevPhase = Math.max(0, Math.floor(previousState.currentPhase ?? 0));
  const prevStages = previousEngine?.roadmap?.stages ?? [];
  const nextStages = nextEngine?.roadmap?.stages ?? [];
  let nextPhase = prevPhase;
  if (prevStages.length > 0 && nextStages.length > 0) {
    const currentStageId = prevStages[prevPhase]?.stageId;
    if (currentStageId) {
      const mappedIndex = nextStages.findIndex((stage) => stage.stageId === currentStageId);
      nextPhase = mappedIndex >= 0 ? mappedIndex : Math.min(prevPhase, nextStages.length - 1);
    } else {
      nextPhase = Math.min(prevPhase, nextStages.length - 1);
    }
  } else {
    const nextPhaseCount = nextEngine?.phase_model.length ?? 0;
    if (nextPhaseCount > 0) {
      nextPhase = Math.min(prevPhase, nextPhaseCount - 1);
    }
  }
  return {
    ...previousState,
    currentPhase: Math.max(0, nextPhase),
  };
}

export class StoryMacroPlanService {
  private readonly worldContextGateway = new WorldContextGateway();
  private readonly continuationService = new NovelContinuationService();

  private async getNovelContext(novelId: string): Promise<StoryMacroNovelContext> {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      select: {
        id: true,
        title: true,
        targetAudience: true,
        bookSellingPoint: true,
        competingFeel: true,
        first30ChapterPromise: true,
        commercialTagsJson: true,
        styleTone: true,
        narrativePov: true,
        pacePreference: true,
        emotionIntensity: true,
        projectMode: true,
        aiFreedom: true,
        writingMode: true,
        estimatedChapterCount: true,
        writingLanguage: true,
        bookGoalJson: true,
        genre: {
          select: {
            name: true,
          },
        },
        primaryStoryMode: {
          select: {
            id: true,
            name: true,
            description: true,
            template: true,
            parentId: true,
            profileJson: true,
            createdAt: true,
            updatedAt: true,
          },
        },
        secondaryStoryMode: {
          select: {
            id: true,
            name: true,
            description: true,
            template: true,
            parentId: true,
            profileJson: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });
    if (!novel) {
      throw new Error("小说不存在。");
    }
    const { bookGoalJson, writingLanguage, ...novelFields } = novel;
    return {
      ...novelFields,
      writingLanguage: normalizeWritingLanguage(writingLanguage),
      bookGoal: parseBookGoalJson(bookGoalJson),
      primaryStoryMode: novel.primaryStoryMode ? normalizeStoryModeOutput(novel.primaryStoryMode) : null,
      secondaryStoryMode: novel.secondaryStoryMode ? normalizeStoryModeOutput(novel.secondaryStoryMode) : null,
    };
  }

  private async getRow(novelId: string): Promise<PersistedPlanRow | null> {
    const row = await prisma.storyMacroPlan.findUnique({
      where: { novelId },
    });
    return row;
  }

  private async savePlan(
    novelId: string,
    input: {
      storyInput?: string | null;
      expansion?: StoryExpansion | null;
      decomposition?: StoryDecomposition | null;
      constraints?: string[];
      issues?: StoryMacroIssue[];
      lockedFields?: StoryMacroLocks;
      constraintEngine?: ReturnType<typeof buildStoryConstraintEngine> | null;
      state?: StoryMacroState;
    },
  ): Promise<StoryMacroPlan> {
    const previousRow = await this.getRow(novelId);
    const previousPlan = previousRow ? mapRowToPlan(previousRow) : null;
    const nextConstraints = input.constraints !== undefined
      ? normalizeConstraints(input.constraints)
      : (previousPlan?.constraints ?? []);
    const nextConstraintEngine = input.constraintEngine !== undefined
      ? input.constraintEngine
      : (previousPlan?.constraintEngine ?? null);
    const row = await prisma.storyMacroPlan.upsert({
      where: { novelId },
      create: {
        novelId,
        storyInput: input.storyInput ?? null,
        expansionJson: input.expansion ? JSON.stringify(input.expansion) : null,
        decompositionJson: input.decomposition ? JSON.stringify(input.decomposition) : null,
        issuesJson: JSON.stringify(input.issues ?? []),
        lockedFieldsJson: JSON.stringify(input.lockedFields ?? {}),
        constraintEngineJson: serializeConstraintPayload({
          constraints: nextConstraints,
          constraintEngine: nextConstraintEngine,
        }),
        stateJson: JSON.stringify(input.state ?? EMPTY_STATE),
      },
      update: {
        ...(input.storyInput !== undefined ? { storyInput: input.storyInput } : {}),
        ...(input.expansion !== undefined ? { expansionJson: input.expansion ? JSON.stringify(input.expansion) : null } : {}),
        ...(input.decomposition !== undefined ? { decompositionJson: input.decomposition ? JSON.stringify(input.decomposition) : null } : {}),
        ...(input.issues !== undefined ? { issuesJson: JSON.stringify(input.issues) } : {}),
        ...(input.lockedFields !== undefined ? { lockedFieldsJson: JSON.stringify(input.lockedFields) } : {}),
        ...(input.constraints !== undefined || input.constraintEngine !== undefined
          ? {
              constraintEngineJson: serializeConstraintPayload({
                constraints: nextConstraints,
                constraintEngine: nextConstraintEngine,
              }),
            }
          : {}),
        ...(input.state !== undefined ? { stateJson: JSON.stringify(input.state) } : {}),
      },
    });
    return mapRowToPlan(row);
  }

  private async invokeDecompositionModel(
    novelId: string,
    storyInput: string,
    projectContext: string,
    options: LLMOptions,
    bookGoalContext?: { bookGoal?: BookGoal | null; writingLanguage?: WritingLanguage; foundationBrief?: string | null },
  ): Promise<{ plan: StoryMacroEditablePlan; issues: StoryMacroIssue[] }> {
    const parsed = await runStructuredPrompt({
      asset: storyMacroDecompositionPrompt,
      promptInput: {
        storyInput,
        projectContext,
      },
      contextBlocks: buildStoryMacroDecompositionContextBlocks({
        storyInput,
        projectContext,
        bookGoal: bookGoalContext?.bookGoal,
        writingLanguage: bookGoalContext?.writingLanguage,
        foundationBrief: bookGoalContext?.foundationBrief,
      }),
      options: {
        novelId,
        provider: options.provider,
        model: options.model,
        temperature: options.temperature ?? 0.3,
        taskId: options.workflowTaskId,
        stage: "story_macro",
        itemKey: "story_macro",
        entrypoint: "auto_director",
      },
    });
    return {
      plan: {
        expansion: normalizeExpansion(parsed.output.expansion),
        decomposition: normalizeDecomposition(parsed.output.decomposition),
        constraints: normalizeConstraints(parsed.output.constraints),
        mechanics: normalizeBookMechanics(parsed.output.mechanics),
        roadmap: normalizeBookRoadmap(parsed.output.roadmap),
      },
      issues: normalizeIssues(parsed.output.issues),
    };
  }

  private async invokeSingleFieldRegeneration(
    novelId: string,
    field: StoryMacroField,
    storyInput: string,
    plan: StoryMacroEditablePlan,
    lockedFields: StoryMacroLocks,
    options: LLMOptions,
    projectContext: string,
    bookGoal?: BookGoal | null,
    writingLanguage?: WritingLanguage,
    foundationBrief?: string | null,
  ): Promise<StoryMacroFieldValue> {
    const parsed = await runStructuredPrompt({
      asset: storyMacroFieldRegenerationPrompt,
      promptInput: {
        field,
        storyInput,
        expansion: plan.expansion,
        decomposition: plan.decomposition,
        constraints: plan.constraints,
        lockedFields,
        projectContext,
      },
      contextBlocks: buildStoryMacroFieldRegenerationContextBlocks({
        field,
        storyInput,
        projectContext,
        expansionSummary: JSON.stringify(plan.expansion ?? {}, null, 2),
        decompositionSummary: JSON.stringify(plan.decomposition, null, 2),
        constraints: plan.constraints,
        lockedFields: Object.entries(lockedFields)
          .filter(([, locked]) => locked)
          .map(([key]) => key),
        bookGoal,
        writingLanguage,
        foundationBrief,
      }),
      options: {
        novelId,
        provider: options.provider,
        model: options.model,
        temperature: options.temperature ?? 0.3,
      },
    });

    return normalizeRegeneratedFieldValue(field, parsed.output.value);
  }

  private async getWorldProjectContext(novelId: string, storyInput: string | undefined, options: LLMOptions): Promise<string> {
    const block = await this.worldContextGateway.getWorldContextBlock(novelId, {
      purpose: "outline",
      storyInput,
      provider: options.provider,
      model: options.model,
      temperature: options.temperature,
    });
    return block?.promptBlock ?? "";
  }

  async getPlan(novelId: string): Promise<StoryMacroPlan | null> {
    await this.getNovelContext(novelId);
    const row = await this.getRow(novelId);
    return row ? mapRowToPlan(row) : null;
  }

  async getState(novelId: string): Promise<StoryMacroState> {
    const plan = await this.getPlan(novelId);
    return plan?.state ?? EMPTY_STATE;
  }

  async decompose(novelId: string, storyInput: string, options: LLMOptions = {}): Promise<StoryMacroPlan> {
    const novel = await this.getNovelContext(novelId);
    const row = await this.getRow(novelId);
    const previousPlan = row ? mapRowToPlan(row) : null;
    const normalizedInput = storyInput.trim();
    if (!normalizedInput) {
      throw new Error("故事想法不能为空。");
    }
    const [worldContext, continuationContext, foundationBrief] = await Promise.all([
      this.getWorldProjectContext(novelId, normalizedInput, options),
      novel.writingMode === "continuation"
        ? this.continuationService.buildPlanningContext(novelId)
        : Promise.resolve(""),
      readNovelManualFoundationBrief(novelId),
    ]);
    const projectContext = formatProjectContext(novel, worldContext, continuationContext);
    const generated = await this.invokeDecompositionModel(
      novelId,
      normalizedInput,
      projectContext,
      options,
      { bookGoal: novel.bookGoal, writingLanguage: novel.writingLanguage, foundationBrief },
    );
    const locks = previousPlan?.lockedFields ?? {};
    const merged = mergeLockedFields(generated.plan, previousPlan ? toEditablePlan(previousPlan) : null, locks);
    const constraintEngine = isDecompositionComplete(merged.decomposition)
      ? buildStoryConstraintEngine(merged)
      : (previousPlan?.constraintEngine ?? null);
    const nextState = reconcileStateForConstraintEngine(
      previousPlan?.state ?? EMPTY_STATE,
      previousPlan?.constraintEngine,
      constraintEngine,
    );
    return this.savePlan(novelId, {
      storyInput: normalizedInput,
      expansion: merged.expansion,
      decomposition: merged.decomposition,
      constraints: merged.constraints,
      issues: generated.issues,
      lockedFields: locks,
      constraintEngine,
      state: nextState,
    });
  }

  async regenerateField(novelId: string, field: StoryMacroField, options: LLMOptions = {}): Promise<StoryMacroPlan> {
    const novel = await this.getNovelContext(novelId);
    const plan = await this.getPlan(novelId);
    if (!plan?.storyInput || !plan.decomposition) {
      throw new Error("请先完成故事引擎拆解。");
    }
    if (plan.lockedFields[field]) {
      throw new Error("该字段已锁定，请先解锁后再重生成。");
    }
    const [worldContext, continuationContext, foundationBrief] = await Promise.all([
      this.getWorldProjectContext(novelId, plan.storyInput ?? undefined, options),
      novel.writingMode === "continuation"
        ? this.continuationService.buildPlanningContext(novelId)
        : Promise.resolve(""),
      readNovelManualFoundationBrief(novelId),
    ]);
    const editablePlan = toEditablePlan(plan);
    const nextFieldValue = await this.invokeSingleFieldRegeneration(
      novelId,
      field,
      plan.storyInput,
      editablePlan,
      plan.lockedFields,
      options,
      formatProjectContext(novel, worldContext, continuationContext),
      novel.bookGoal,
      novel.writingLanguage,
      foundationBrief,
    );
    const nextPlan = setEditablePlanFieldValue(editablePlan, field, nextFieldValue);
    const constraintEngine = isDecompositionComplete(nextPlan.decomposition)
      ? buildStoryConstraintEngine(nextPlan)
      : (plan.constraintEngine ?? null);
    const nextState = reconcileStateForConstraintEngine(
      plan.state,
      plan.constraintEngine,
      constraintEngine,
    );
    return this.savePlan(novelId, {
      storyInput: plan.storyInput,
      expansion: nextPlan.expansion,
      decomposition: nextPlan.decomposition,
      constraints: nextPlan.constraints,
      issues: plan.issues,
      lockedFields: plan.lockedFields,
      constraintEngine,
      state: nextState,
    });
  }

  async buildConstraintEngine(novelId: string): Promise<StoryMacroPlan> {
    await this.getNovelContext(novelId);
    const plan = await this.getPlan(novelId);
    if (!plan?.decomposition || !isDecompositionComplete(plan.decomposition)) {
      throw new Error("请先完成故事引擎拆解，再构建约束引擎。");
    }
    const editablePlan = toEditablePlan(plan);
    return this.savePlan(novelId, {
      storyInput: plan.storyInput ?? null,
      expansion: hasMeaningfulExpansion(editablePlan.expansion) ? editablePlan.expansion : null,
      decomposition: editablePlan.decomposition,
      constraints: editablePlan.constraints,
      issues: plan.issues,
      lockedFields: plan.lockedFields,
      constraintEngine: buildStoryConstraintEngine(editablePlan),
      state: plan.state,
    });
  }

  async updatePlan(
    novelId: string,
    input: {
      storyInput?: string | null;
      expansion?: Partial<Omit<StoryExpansion, "conflict_layers">> & {
        conflict_layers?: Partial<StoryExpansion["conflict_layers"]>;
      };
      decomposition?: Partial<StoryDecomposition>;
      constraints?: string[];
      mechanics?: BookMechanicsDecision | null;
      roadmap?: (Omit<BookRoadmap, "stages"> & {
        stages?: Array<Omit<BookRoadmap["stages"][number], "stageId"> & { stageId?: string }>;
      }) | null;
      lockedFields?: StoryMacroLocks;
    },
  ): Promise<StoryMacroPlan> {
    await this.getNovelContext(novelId);
    const row = await this.getRow(novelId);
    const previousPlan = row ? mapRowToPlan(row) : null;
    const nextStoryInput = input.storyInput !== undefined
      ? (input.storyInput?.trim() || null)
      : (previousPlan?.storyInput ?? null);
    const nextLockedFields = {
      ...(previousPlan?.lockedFields ?? {}),
      ...(input.lockedFields ?? {}),
    };
    const previousEditablePlan = previousPlan ? toEditablePlan(previousPlan) : null;
    const nextEditablePlan: StoryMacroEditablePlan = {
      expansion: normalizeExpansion({
        ...(previousEditablePlan?.expansion ?? EMPTY_EXPANSION),
        ...(input.expansion ?? {}),
      }),
      decomposition: normalizeDecomposition({
        ...(previousEditablePlan?.decomposition ?? EMPTY_DECOMPOSITION),
        ...(input.decomposition ?? {}),
      }),
      constraints: input.constraints !== undefined
        ? normalizeConstraints(input.constraints)
        : (previousEditablePlan?.constraints ?? []),
      mechanics: input.mechanics !== undefined
        ? normalizeBookMechanics(input.mechanics)
        : (previousEditablePlan?.mechanics ?? null),
      roadmap: input.roadmap !== undefined
        ? normalizeBookRoadmap(input.roadmap)
        : (previousEditablePlan?.roadmap ?? null),
    };
    const hasExplicitMechanicsOrRoadmapChange = input.mechanics !== undefined || input.roadmap !== undefined;
    const nextExpansion = hasMeaningfulExpansion(nextEditablePlan.expansion) ? nextEditablePlan.expansion : null;
    const nextDecomposition = hasMeaningfulDecomposition(nextEditablePlan.decomposition) ? nextEditablePlan.decomposition : null;
    const canBuildConstraintEngine = Boolean(nextDecomposition && isDecompositionComplete(nextDecomposition) && nextExpansion);
    let nextConstraintEngine = previousPlan?.constraintEngine ?? null;
    if (canBuildConstraintEngine) {
      nextConstraintEngine = buildStoryConstraintEngine(nextEditablePlan);
    } else if (hasExplicitMechanicsOrRoadmapChange) {
      throw new AppError("请先完成故事引擎拆解，再修改或清空全书运行机制或阶段发展路线。", 400, { uiMessage: { key: "serviceErrors:analyzeTheStoryEngineBeforeEditingOrClearingTheBook" } });
    }

    const nextState = reconcileStateForConstraintEngine(
      previousPlan?.state ?? EMPTY_STATE,
      previousPlan?.constraintEngine,
      nextConstraintEngine,
    );

    return this.savePlan(novelId, {
      storyInput: nextStoryInput,
      expansion: nextExpansion,
      decomposition: nextDecomposition,
      constraints: nextEditablePlan.constraints,
      issues: previousPlan?.issues ?? [],
      lockedFields: nextLockedFields,
      constraintEngine: nextConstraintEngine,
      state: nextState,
    });
  }

  async updateState(
    novelId: string,
    state: Partial<StoryMacroState>,
  ): Promise<StoryMacroState> {
    await this.getNovelContext(novelId);
    const plan = await this.getPlan(novelId);
    const constraintEngine = plan?.constraintEngine ?? null;
    const phaseCount = constraintEngine?.phase_model.length ?? 5;
    const nextState: StoryMacroState = {
      currentPhase: Math.max(0, Math.min(phaseCount - 1, Math.floor(state.currentPhase ?? plan?.state.currentPhase ?? 0))),
      progress: Math.max(0, Math.min(100, Math.floor(state.progress ?? plan?.state.progress ?? 0))),
      protagonistState: (state.protagonistState ?? plan?.state.protagonistState ?? "").trim(),
    };
    await this.savePlan(novelId, {
      storyInput: plan?.storyInput ?? null,
      expansion: plan?.expansion ?? null,
      decomposition: plan?.decomposition ?? null,
      constraints: plan?.constraints ?? [],
      issues: plan?.issues ?? [],
      lockedFields: plan?.lockedFields ?? {},
      constraintEngine,
      state: nextState,
    });
    return nextState;
  }
}
