import type {
  CharacterCastApplyResult,
  CharacterCastOption,
  CharacterCastOptionClearResult,
  CharacterCastOptionDeleteResult,
  CharacterCastQualityAssessment,
  CharacterCastRole,
  CharacterWorldFocusHints,
  CharacterRelation,
  SupplementalCharacterApplyResult,
  SupplementalCharacterCandidate,
  SupplementalCharacterGenerateInput,
  SupplementalCharacterGenerationResult,
} from "@ai-novel/shared/types/novel";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {CharacterCastOptionMember, Prisma} from "@prisma/client";
import {saveOpeningCast} from "./opening/saveOpeningCast";
import { prisma } from "../../../db/prisma";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { buildCharacterCastContextBlocks } from "../../../prompting/prompts/novel/characterPreparation.contextBlocks";
import { extractBookMechanicsFromConstraintEngineJson } from "../storyMacro/storyMacroPlanSchema";
import {
  characterCastOptionNormalizePrompt,
  characterCastOptionPrompt,
  characterCastOptionRepairPrompt,
} from "../../../prompting/prompts/novel/characterPreparation.prompts";
import type { CharacterCastOptionResponseParsed } from "../../../prompting/prompts/novel/characterPreparation.promptSchemas";
import { buildStoryModePromptBlock, normalizeStoryModeOutput } from "../../storyMode/storyModeProfile";
import { NovelContextService } from "../NovelContextService";
import {
  CharacterVisibleProfileService,
  type CharacterVisibleProfileGenerateOptions,
} from "../characterProfile/CharacterVisibleProfileService";
import { CharacterDynamicsService } from "../dynamics/CharacterDynamicsService";
import { CharacterMindService } from "../characterMind/CharacterMindService";
import { CharacterPreparationSupplementalService } from "./characterPreparationSupplemental";
import {
  parseCharacterProhibitionsJson,
  serializeCharacterProhibitions,
} from "../characters/characterHardFacts";
import {
  assessCharacterCastBatch,
  buildCharacterCastBlockedMessage,
  buildCharacterCastRepairReasons,
  type CharacterCastBatchAssessment,
} from "./characterCastQuality";
import { WorldContextGateway } from "../worldContext/WorldContextGateway";

interface CharacterPrepOptions {
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  storyInput?: string;
  useWorldContext?: boolean;
  worldFocusHints?: CharacterWorldFocusHints;
}

interface CharacterCastApplyOptions {
  requireEmptyCast?: boolean;
  overrideQualityGate?: boolean;
  visibleProfileGeneration?: CharacterVisibleProfileGenerateOptions;
  postApplyMode?: "sync" | "background" | "deferred";
}

function openingMemberInput(member: CharacterCastOptionMember) {
  return {
    name: member.name,
    role: member.role,
    gender: member.gender as "male" | "female" | "other" | "unknown",
    castRole: member.castRole,
    storyFunction: member.storyFunction,
    relationToProtagonist: member.relationToProtagonist ?? undefined,
    personality: member.personality ?? undefined,
    background: member.background ?? undefined,
    development: member.development ?? undefined,
    identityLabel: member.identityLabel ?? undefined,
    factionLabel: member.factionLabel ?? undefined,
    stanceLabel: member.stanceLabel ?? undefined,
    powerLevel: member.powerLevel ?? undefined,
    realm: member.realm ?? undefined,
    currentLocation: member.currentLocation ?? undefined,
    availability: member.availability ?? undefined,
    prohibitions: parseCharacterProhibitionsJson(member.prohibitionsJson),
    outerGoal: member.outerGoal ?? undefined,
    innerNeed: member.innerNeed ?? undefined,
    fear: member.fear ?? undefined,
    wound: member.wound ?? undefined,
    misbelief: member.misbelief ?? undefined,
    secret: member.secret ?? undefined,
    moralLine: member.moralLine ?? undefined,
    firstImpression: member.firstImpression ?? undefined,
    currentGoal: member.outerGoal ?? undefined,
    currentState: "等待进入正文",
  };
}

function toOptionalText(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? "";
  return normalized || null;
}

function fillIfMissing(existing: string | null | undefined, incoming: string | null | undefined): string | undefined {
  if (existing?.trim()) {
    return undefined;
  }
  return toOptionalText(incoming) ?? undefined;
}

function serializeCharacterCastOption(row: {
  id: string;
  novelId: string;
  title: string;
  summary: string;
  whyItWorks: string | null;
  recommendedReason: string | null;
  status: string;
  sourceStoryInput: string | null;
  createdAt: Date;
  updatedAt: Date;
  members: Array<{
    id: string;
    optionId: string;
    sortOrder: number;
    name: string;
    role: string;
    gender: string;
    castRole: string;
    relationToProtagonist: string | null;
    storyFunction: string;
    shortDescription: string | null;
    personality: string | null;
    background: string | null;
    development: string | null;
    identityLabel: string | null;
    factionLabel: string | null;
    stanceLabel: string | null;
    powerLevel: string | null;
    realm: string | null;
    currentLocation: string | null;
    availability: string | null;
    prohibitionsJson: string;
    outerGoal: string | null;
    innerNeed: string | null;
    fear: string | null;
    wound: string | null;
    misbelief: string | null;
    secret: string | null;
    moralLine: string | null;
    firstImpression: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>;
  relations: Array<{
    id: string;
    optionId: string;
    sortOrder: number;
    sourceName: string;
    targetName: string;
    surfaceRelation: string;
    hiddenTension: string | null;
    conflictSource: string | null;
    secretAsymmetry: string | null;
    dynamicLabel: string | null;
    nextTurnPoint: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>;
}): CharacterCastOption {
  return {
    id: row.id,
    novelId: row.novelId,
    title: row.title,
    summary: row.summary,
    whyItWorks: row.whyItWorks,
    recommendedReason: row.recommendedReason,
    status: row.status,
    sourceStoryInput: row.sourceStoryInput,
    members: row.members.map((member) => ({
      id: member.id,
      optionId: member.optionId,
      sortOrder: member.sortOrder,
      name: member.name,
      role: member.role,
      gender: member.gender as CharacterCastOption["members"][number]["gender"],
      castRole: member.castRole as CharacterCastRole,
      relationToProtagonist: member.relationToProtagonist,
      storyFunction: member.storyFunction,
      shortDescription: member.shortDescription,
      personality: member.personality,
      background: member.background,
      development: member.development,
      identityLabel: member.identityLabel,
      factionLabel: member.factionLabel,
      stanceLabel: member.stanceLabel,
      powerLevel: member.powerLevel,
      realm: member.realm,
      currentLocation: member.currentLocation,
      availability: member.availability,
      prohibitions: parseCharacterProhibitionsJson(member.prohibitionsJson),
      prohibitionsJson: member.prohibitionsJson,
      outerGoal: member.outerGoal,
      innerNeed: member.innerNeed,
      fear: member.fear,
      wound: member.wound,
      misbelief: member.misbelief,
      secret: member.secret,
      moralLine: member.moralLine,
      firstImpression: member.firstImpression,
      createdAt: member.createdAt.toISOString(),
      updatedAt: member.updatedAt.toISOString(),
    })),
    relations: row.relations.map((relation) => ({
      id: relation.id,
      optionId: relation.optionId,
      sortOrder: relation.sortOrder,
      sourceName: relation.sourceName,
      targetName: relation.targetName,
      surfaceRelation: relation.surfaceRelation,
      hiddenTension: relation.hiddenTension,
      conflictSource: relation.conflictSource,
      secretAsymmetry: relation.secretAsymmetry,
      dynamicLabel: relation.dynamicLabel,
      nextTurnPoint: relation.nextTurnPoint,
      createdAt: relation.createdAt.toISOString(),
      updatedAt: relation.updatedAt.toISOString(),
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function buildCastOptionQualityAssessment(option: CharacterCastOption): CharacterCastQualityAssessment {
  const assessment = assessCharacterCastBatch([option], option.sourceStoryInput ?? "");
  const optionAssessment = assessment.options[0];
  return {
    autoApplicable: optionAssessment?.autoApplicable ?? true,
    blockingReasons: assessment.blockingReasons,
    issues: optionAssessment?.issues ?? [],
  };
}

function serializeCharacterCastOptionWithQuality(
  row: Parameters<typeof serializeCharacterCastOption>[0],
): CharacterCastOption {
  const option = serializeCharacterCastOption(row);
  return {
    ...option,
    qualityAssessment: buildCastOptionQualityAssessment(option),
  };
}

export class CharacterPreparationService {
  private readonly novelContextService = new NovelContextService();
  private readonly characterDynamicsService = new CharacterDynamicsService();
  private readonly characterMindService = new CharacterMindService();
  private readonly characterVisibleProfileService = new CharacterVisibleProfileService();
  private readonly worldContextGateway = new WorldContextGateway();
  private readonly supplementalService = new CharacterPreparationSupplementalService(
    this.novelContextService,
    this.characterDynamicsService,
    this.worldContextGateway,
  );

  private async loadCastGenerationContext(novelId: string, options: CharacterPrepOptions) {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      include: {
        genre: { select: { name: true } },
        bible: {
          select: {
            coreSetting: true,
            mainPromise: true,
            characterArcs: true,
          },
        },
        storyMacroPlan: {
          select: {
            storyInput: true,
            decompositionJson: true,
            constraintEngineJson: true,
          },
        },
        bookContract: {
          select: {
            readingPromise: true,
            protagonistFantasy: true,
            coreSellingPoint: true,
            chapter3Payoff: true,
            chapter10Payoff: true,
            chapter30Payoff: true,
            escalationLadder: true,
            relationshipMainline: true,
            absoluteRedLinesJson: true,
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
        characters: {
          select: {
            name: true,
          },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!novel) {
      throw new Error("Novel not found.");
    }

    const storyInput = options.storyInput?.trim()
      || novel.storyMacroPlan?.storyInput?.trim()
      || novel.description?.trim()
      || "";
    const worldContext = options.useWorldContext === false
      ? null
      : await this.worldContextGateway.getWorldContextBlock(novelId, {
        purpose: "character",
        strength: "normal",
        storyInput,
        provider: options.provider,
        model: options.model,
        temperature: options.temperature,
      });
    const storyModeBlock = buildStoryModePromptBlock({
      primary: novel.primaryStoryMode ? normalizeStoryModeOutput(novel.primaryStoryMode) : null,
      secondary: novel.secondaryStoryMode ? normalizeStoryModeOutput(novel.secondaryStoryMode) : null,
    });
    const contextBlocks = buildCharacterCastContextBlocks({
      projectTitle: novel.title,
      estimatedChapterCount: novel.estimatedChapterCount,
      storyInput: storyInput || "暂无直接故事输入，请结合书级约束补齐真实可入戏角色。",
      genreName: novel.genre?.name ?? null,
      storyModeBlock,
      styleTone: novel.styleTone ?? null,
      narrativePov: novel.narrativePov ?? null,
      pacePreference: novel.pacePreference ?? null,
      emotionIntensity: novel.emotionIntensity ?? null,
      corePromise: novel.bible?.mainPromise ?? null,
      coreSetting: novel.bible?.coreSetting ?? null,
      characterArcs: novel.bible?.characterArcs ?? null,
      mechanicsDecisionText: extractBookMechanicsFromConstraintEngineJson(novel.storyMacroPlan?.constraintEngineJson),
      worldRules: worldContext?.worldRulesText ?? null,
      worldStage: worldContext?.worldStageText ?? null,
      worldFocusHints: options.useWorldContext === false ? null : options.worldFocusHints,
      storyDecomposition: novel.storyMacroPlan?.decompositionJson ?? null,
      constraintEngine: novel.storyMacroPlan?.constraintEngineJson ?? null,
      bookContract: novel.bookContract,
      existingCharacterNames: novel.characters.map((character) => character.name),
    });

    return {
      novel,
      storyInput,
      contextBlocks,
    };
  }

  private async runPostApplyEnhancements(input: {
    novelId: string;
    optionId: string;
    characterIds: string[];
    visibleProfileGeneration?: CharacterVisibleProfileGenerateOptions;
  }): Promise<void> {
    const logContext = {
      novelId: input.novelId,
      optionId: input.optionId,
      characterIds: input.characterIds,
    };

    try {
      await this.characterDynamicsService.rebuildDynamics(input.novelId, {
        sourceType: "cast_option_projection",
      });
    } catch (error) {
      console.warn("[character-cast-apply] 角色动态投影后台补齐失败", {
        ...logContext,
        stage: "character_dynamics",
        error,
      });
    }

    try {
      await this.characterVisibleProfileService.autoCompleteVisibleProfilesForCharacters(
        input.novelId,
        input.characterIds,
        input.visibleProfileGeneration,
      );
    } catch (error) {
      console.warn("[character-cast-apply] 外显资料后台补齐失败", {
        ...logContext,
        stage: "visible_profile",
        error,
      });
    }

    try {
      await this.characterMindService.bootstrapMindStates(
        input.novelId,
        input.characterIds,
        input.visibleProfileGeneration,
      );
    } catch (error) {
      console.warn("[character-cast-apply] 角色思路线补齐失败", {
        ...logContext,
        stage: "character_mind",
        error,
      });
    }
  }

  async runDeferredEnhancements(
    novelId: string,
    visibleProfileGeneration?: CharacterVisibleProfileGenerateOptions,
  ): Promise<void> {
    const [appliedOption, characters] = await Promise.all([
      prisma.characterCastOption.findFirst({
        where: { novelId, status: "applied" },
        orderBy: { updatedAt: "desc" },
        select: { id: true },
      }),
      prisma.character.findMany({
        where: { novelId },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      }),
    ]);
    if (!appliedOption || characters.length === 0) {
      return;
    }
    await this.runPostApplyEnhancements({
      novelId,
      optionId: appliedOption.id,
      characterIds: characters.map((character) => character.id),
      visibleProfileGeneration,
    });
  }

  private async normalizeCharacterCastOptions(
    parsed: CharacterCastOptionResponseParsed,
    options: CharacterPrepOptions,
  ): Promise<CharacterCastOptionResponseParsed> {
    const result = await runStructuredPrompt({
      asset: characterCastOptionNormalizePrompt,
      promptInput: {
        payloadJson: JSON.stringify(parsed, null, 2),
      },
      options: {
        provider: options.provider,
        model: options.model,
        temperature: 0.2,
      },
    });
    return result.output;
  }

  private async repairCharacterCastOptions(input: {
    novelId: string;
    parsed: CharacterCastOptionResponseParsed;
    assessment: CharacterCastBatchAssessment;
    contextBlocks: ReturnType<typeof buildCharacterCastContextBlocks>;
    options: CharacterPrepOptions;
  }): Promise<CharacterCastOptionResponseParsed> {
    const result = await runStructuredPrompt({
      asset: characterCastOptionRepairPrompt,
      promptInput: {
        payloadJson: JSON.stringify(input.parsed, null, 2),
        failureReasons: buildCharacterCastRepairReasons(input.assessment),
      },
      contextBlocks: input.contextBlocks,
      options: {
        novelId: input.novelId,
        provider: input.options.provider,
        model: input.options.model,
        temperature: Math.max(0.2, Math.min(input.options.temperature ?? 0.55, 0.6)),
      },
    });
    return result.output;
  }

  private async persistCharacterCastOptions(
    novelId: string,
    storyInput: string,
    parsed: CharacterCastOptionResponseParsed,
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await tx.characterCastOption.deleteMany({ where: { novelId } });
      for (const option of parsed.options) {
        await tx.characterCastOption.create({
          data: {
            novelId,
            title: option.title,
            summary: option.summary,
            whyItWorks: toOptionalText(option.whyItWorks),
            recommendedReason: toOptionalText(option.recommendedReason),
            sourceStoryInput: toOptionalText(storyInput),
            members: {
              create: option.members.map((member, index) => ({
                sortOrder: index,
                name: member.name,
                role: member.role,
                gender: member.gender,
                castRole: member.castRole,
                relationToProtagonist: toOptionalText(member.relationToProtagonist),
                storyFunction: member.storyFunction,
                shortDescription: toOptionalText(member.shortDescription),
                personality: toOptionalText(member.personality),
                background: toOptionalText(member.background),
                development: toOptionalText(member.development),
                identityLabel: toOptionalText(member.identityLabel),
                factionLabel: toOptionalText(member.factionLabel),
                stanceLabel: toOptionalText(member.stanceLabel),
                powerLevel: toOptionalText(member.powerLevel),
                realm: toOptionalText(member.realm),
                currentLocation: toOptionalText(member.currentLocation),
                availability: toOptionalText(member.availability),
                prohibitionsJson: serializeCharacterProhibitions(member.prohibitions),
                outerGoal: toOptionalText(member.outerGoal),
                innerNeed: toOptionalText(member.innerNeed),
                fear: toOptionalText(member.fear),
                wound: toOptionalText(member.wound),
                misbelief: toOptionalText(member.misbelief),
                secret: toOptionalText(member.secret),
                moralLine: toOptionalText(member.moralLine),
                firstImpression: toOptionalText(member.firstImpression),
              })),
            },
            relations: {
              create: option.relations.map((relation, index) => ({
                sortOrder: index,
                sourceName: relation.sourceName,
                targetName: relation.targetName,
                surfaceRelation: relation.surfaceRelation,
                hiddenTension: toOptionalText(relation.hiddenTension),
                conflictSource: toOptionalText(relation.conflictSource),
                secretAsymmetry: toOptionalText(relation.secretAsymmetry),
                dynamicLabel: toOptionalText(relation.dynamicLabel),
                nextTurnPoint: toOptionalText(relation.nextTurnPoint),
              })),
            },
          },
        });
      }
    });
  }

  assessCharacterCastOptions(
    castOptions: CharacterCastOption[],
    storyInput: string,
  ): CharacterCastBatchAssessment {
    return assessCharacterCastBatch(castOptions, storyInput);
  }

  listCharacterCastOptions(novelId: string): Promise<CharacterCastOption[]> {
    return prisma.characterCastOption.findMany({
      where: { novelId },
      include: {
        members: { orderBy: { sortOrder: "asc" } },
        relations: { orderBy: { sortOrder: "asc" } },
      },
      orderBy: [
        { updatedAt: "desc" },
        { createdAt: "desc" },
      ],
    }).then((rows) => rows.map((row) => serializeCharacterCastOptionWithQuality(row)));
  }

  async listCharacterRelations(novelId: string): Promise<CharacterRelation[]> {
    const rows = await prisma.characterRelation.findMany({
      where: { novelId },
      include: {
        sourceCharacter: { select: { name: true } },
        targetCharacter: { select: { name: true } },
      },
      orderBy: [
        { updatedAt: "desc" },
        { createdAt: "desc" },
      ],
    });

    return rows.map((row) => ({
      id: row.id,
      novelId: row.novelId,
      sourceCharacterId: row.sourceCharacterId,
      targetCharacterId: row.targetCharacterId,
      sourceCharacterName: row.sourceCharacter.name,
      targetCharacterName: row.targetCharacter.name,
      surfaceRelation: row.surfaceRelation,
      hiddenTension: row.hiddenTension,
      conflictSource: row.conflictSource,
      secretAsymmetry: row.secretAsymmetry,
      dynamicLabel: row.dynamicLabel,
      nextTurnPoint: row.nextTurnPoint,
      trustScore: row.trustScore,
      conflictScore: row.conflictScore,
      intimacyScore: row.intimacyScore,
      dependencyScore: row.dependencyScore,
      evidence: row.evidence,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async generateSupplementalCharacters(
    novelId: string,
    options: SupplementalCharacterGenerateInput = {},
  ): Promise<SupplementalCharacterGenerationResult> {
    return this.supplementalService.generateSupplementalCharacters(novelId, options);
  }

  async generateCharacterCastOptions(
    novelId: string,
    options: CharacterPrepOptions = {},
  ): Promise<CharacterCastOption[]> {
    const context = await this.loadCastGenerationContext(novelId, options);
    const generation = await runStructuredPrompt({
      asset: characterCastOptionPrompt,
      promptInput: {
        optionCount: 3,
      },
      contextBlocks: context.contextBlocks,
      options: {
        novelId,
        provider: options.provider,
        model: options.model,
        temperature: options.temperature ?? 0.5,
      },
    });

    let parsed = generation.output;

    let assessment = assessCharacterCastBatch(parsed.options, context.storyInput);
    if (assessment.autoApplicableOptionIndex === null) {
      parsed = await this.repairCharacterCastOptions({
        novelId,
        parsed,
        assessment,
        contextBlocks: context.contextBlocks,
        options,
      }).catch(() => parsed);
      assessment = assessCharacterCastBatch(parsed.options, context.storyInput);
    }

    await this.persistCharacterCastOptions(novelId, context.storyInput, parsed);
    return this.listCharacterCastOptions(novelId);
  }

  async applyCharacterCastOption(
    novelId: string,
    optionId: string,
    options: CharacterCastApplyOptions = {},
  ): Promise<CharacterCastApplyResult> {
    const option = await prisma.characterCastOption.findFirst({
      where: { id: optionId, novelId },
      include: {
        members: { orderBy: { sortOrder: "asc" } },
        relations: { orderBy: { sortOrder: "asc" } },
      },
    });

    if (!option) {
      throw new Error("Character cast option not found.");
    }

    const assessment = assessCharacterCastBatch([serializeCharacterCastOption(option)], option.sourceStoryInput ?? "");
    const hasQualityRisk = assessment.autoApplicableOptionIndex === null;
    if (hasQualityRisk && !options.overrideQualityGate) {
      throw new Error(buildCharacterCastBlockedMessage(assessment));
    }

    const existingCharacters = await prisma.character.findMany({
      where: { novelId },
      select: {
        id: true,
        name: true,
        personality: true,
        background: true,
        development: true,
        identityLabel: true,
        factionLabel: true,
        stanceLabel: true,
        powerLevel: true,
        realm: true,
        currentLocation: true,
        availability: true,
        prohibitionsJson: true,
      },
      orderBy: { createdAt: "asc" },
    });

    if (options.requireEmptyCast && existingCharacters.length > 0) {
      throw new Error("本书已有角色，请保留角色资料后重新准备阵容。");
    }
    const characterIdByName = new Map<string, string>();
    const involvedCharacterIds: string[] = [];
    let createdCount = 0;
    let updatedCount = 0;

    const saveRelationsAndOption = async (db: Prisma.TransactionClient, replace: boolean) => {
      const uniqueCharacterIds = Array.from(new Set(involvedCharacterIds));
      if (replace) await db.characterRelation.deleteMany({
        where: {
          novelId,
          OR: [
            { sourceCharacterId: { in: uniqueCharacterIds } },
            { targetCharacterId: { in: uniqueCharacterIds } },
          ],
        },
      });

      const seenRelationKeys = new Set<string>();
      const relationRows = option.relations
        .map((relation) => {
          const sourceCharacterId = characterIdByName.get(relation.sourceName);
          const targetCharacterId = characterIdByName.get(relation.targetName);
          if (!sourceCharacterId || !targetCharacterId || sourceCharacterId === targetCharacterId) {
            return null;
          }
          const relationKey = `${sourceCharacterId}:${targetCharacterId}`;
          if (seenRelationKeys.has(relationKey)) {
            return null;
          }
          seenRelationKeys.add(relationKey);
          return {
            novelId,
            sourceCharacterId,
            targetCharacterId,
            surfaceRelation: relation.surfaceRelation,
            hiddenTension: relation.hiddenTension || null,
            conflictSource: relation.conflictSource || null,
            secretAsymmetry: relation.secretAsymmetry || null,
            dynamicLabel: relation.dynamicLabel || null,
            nextTurnPoint: relation.nextTurnPoint || null,
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

      if (!replace && relationRows.length !== option.relations.length) throw new Error("阵容包含无效的人物关系，请重新核对角色名单。");
      if (relationRows.length > 0) {
        await db.characterRelation.createMany({ data: relationRows });
      }

      if (replace) await db.characterCastOption.updateMany({
        where: { novelId },
        data: { status: "draft" },
      });
      await db.characterCastOption.update({
        where: { id: option.id },
        data: { status: "applied" },
      });
      return relationRows.length;
    };

    let relationCount = 0;
    if (options.requireEmptyCast) {
      const members = option.members.map(member => {
        const {prohibitions, ...fields} = openingMemberInput(member);
        return {...fields, prohibitionsJson: serializeCharacterProhibitions(prohibitions)};
      });
      await saveOpeningCast(novelId, members, async (tx, rows) => {
        for (const row of rows) {
          involvedCharacterIds.push(row.id);
          characterIdByName.set(row.name, row.id);
        }
        relationCount = await saveRelationsAndOption(tx, false);
      });
      createdCount = involvedCharacterIds.length;
    } else {
      for (const member of option.members) {
        const matched = existingCharacters.find((item) => item.name === member.name);
        if (matched) {
          updatedCount += 1;
          const updated = await this.novelContextService.updateCharacter(novelId, matched.id, {
            name: member.name,
            role: member.role,
            gender: member.gender as "male" | "female" | "other" | "unknown",
            castRole: member.castRole,
            storyFunction: member.storyFunction,
            relationToProtagonist: member.relationToProtagonist ?? undefined,
            personality: fillIfMissing(matched.personality, member.personality),
            background: fillIfMissing(matched.background, member.background),
            development: fillIfMissing(matched.development, member.development),
            identityLabel: fillIfMissing(matched.identityLabel, member.identityLabel),
            factionLabel: fillIfMissing(matched.factionLabel, member.factionLabel),
            stanceLabel: fillIfMissing(matched.stanceLabel, member.stanceLabel),
            powerLevel: fillIfMissing(matched.powerLevel, member.powerLevel),
            realm: fillIfMissing(matched.realm, member.realm),
            currentLocation: fillIfMissing(matched.currentLocation, member.currentLocation),
            availability: fillIfMissing(matched.availability, member.availability),
            prohibitions: parseCharacterProhibitionsJson(matched.prohibitionsJson).length === 0
              ? parseCharacterProhibitionsJson(member.prohibitionsJson)
              : undefined,
            outerGoal: member.outerGoal ?? undefined,
            innerNeed: member.innerNeed ?? undefined,
            fear: member.fear ?? undefined,
            wound: member.wound ?? undefined,
            misbelief: member.misbelief ?? undefined,
            secret: member.secret ?? undefined,
            moralLine: member.moralLine ?? undefined,
            firstImpression: member.firstImpression ?? undefined,
          });
          involvedCharacterIds.push(updated.id);
          characterIdByName.set(updated.name, updated.id);
          continue;
        }

        createdCount += 1;
        const created = await this.novelContextService.createCharacter(novelId, openingMemberInput(member));
        involvedCharacterIds.push(created.id);
        characterIdByName.set(created.name, created.id);
      }
      relationCount = await saveRelationsAndOption(prisma, true);
    }

    const uniqueCharacterIds = Array.from(new Set(involvedCharacterIds));
    const postApplyInput = {
      novelId,
      optionId: option.id,
      characterIds: uniqueCharacterIds,
      visibleProfileGeneration: options.visibleProfileGeneration,
    };
    if (options.postApplyMode === "deferred") {
      // 快速开篇把增强资料延后到首章正文完成后，由持久化副作用任务补齐。
    } else if (options.postApplyMode === "background") {
      void this.runPostApplyEnhancements(postApplyInput).catch((error) => {
        console.warn("[character-cast-apply] 阵容应用后台补齐任务失败", {
          novelId,
          optionId: option.id,
          characterIds: uniqueCharacterIds,
          stage: "post_apply_enhancements",
          error,
        });
      });
    } else {
      await this.runPostApplyEnhancements(postApplyInput);
    }

    return {
      optionId: option.id,
      createdCount,
      updatedCount,
      relationCount,
      characterIds: uniqueCharacterIds,
      primaryCharacterId: characterIdByName.get(option.members.find(member => member.castRole === "protagonist")?.name ?? option.members[0]?.name ?? "") ?? null,
      qualityOverrideApplied: hasQualityRisk && Boolean(options.overrideQualityGate),
      qualityWarnings: assessment.blockingReasons,
    };
  }

  async deleteCharacterCastOption(
    novelId: string,
    optionId: string,
  ): Promise<CharacterCastOptionDeleteResult> {
    const option = await prisma.characterCastOption.findFirst({
      where: { id: optionId, novelId },
      select: { id: true, status: true },
    });

    if (!option) {
      throw new Error("Character cast option not found.");
    }

    await prisma.characterCastOption.delete({
      where: { id: option.id },
    });

    const remainingOptionCount = await prisma.characterCastOption.count({
      where: { novelId },
    });

    return {
      deletedOptionId: option.id,
      deletedAppliedOption: option.status === "applied",
      remainingOptionCount,
    };
  }

  async clearCharacterCastOptions(novelId: string): Promise<CharacterCastOptionClearResult> {
    const options = await prisma.characterCastOption.findMany({
      where: { novelId },
      select: { status: true },
    });

    if (options.length === 0) {
      return {
        deletedCount: 0,
        deletedAppliedCount: 0,
        remainingOptionCount: 0,
      };
    }

    const deletedAppliedCount = options.filter((option) => option.status === "applied").length;
    await prisma.characterCastOption.deleteMany({ where: { novelId } });

    return {
      deletedCount: options.length,
      deletedAppliedCount,
      remainingOptionCount: 0,
    };
  }

  async applySupplementalCharacter(
    novelId: string,
    candidate: SupplementalCharacterCandidate,
  ): Promise<SupplementalCharacterApplyResult> {
    return this.supplementalService.applySupplementalCharacter(novelId, candidate);
  }
}
