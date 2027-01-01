import { createCharacterNameIndex } from "@ai-novel/shared/characters";
import type {
  ContentProvenance,
  StateChangeProposal,
} from "@ai-novel/shared/types/canonicalState";
import { prisma } from "../../../db/prisma";
import type { WriteGuardItemOutcome, WriteGuardSummary } from "@ai-novel/shared/types/writeGuard";
import {
  filterQuotesPresentInProse,
  upsertChapterInfluenceResolutionPayload,
} from "../characterDialogue/influenceMetadata";
import { evaluateWriteGuard, summarizeWriteGuardOutcomes } from "../writeGuard";
import {characterAppearanceService} from "../characters/appearances";
import { readChapterCharacterAdjustments } from "../characters/forwardAdjustments/chapterFields";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  chapterArtifactDeltaPrompt,
  chapterArtifactDeltaOutputSchema,
  type ChapterArtifactDeltaOutput,
} from "../../../prompting/prompts/novel/chapterArtifactDelta.prompts";
import { ragServices } from "../../rag";
import type { RagOwnerType } from "../../rag/types";
import type { SnapshotExtractionOutput } from "../../state/stateSnapshotExtraction";
import {
  resolveSnapshotChapterReference,
  stateService,
} from "../../state/StateService";
import {
  applyDeterministicOverdueStatus,
  clearStaleRiskSignal,
  dedupeRiskSignals,
  mapPayoffLedgerRow,
  mergePreservedBookContractSourceRefs,
  preserveTerminalPaidOffStatus,
  resolveEffectivePayoffWindow,
  sanitizePayoffLedgerSyncItem,
  serializeLedgerJson,
} from "../../payoff/payoffLedgerShared";
import { buildBookContractPayoffSources } from "../../payoff/sources/bookContractPayoffSources";
import { characterResourceLedgerService } from "../characterResource/CharacterResourceLedgerService";
import { characterMindService } from "../characterMind/CharacterMindService";
import { characterResourceStaleScanService } from "../characterResource/CharacterResourceStaleScanService";
import {
  compactText,
  normalizeResourceKey,
} from "../characterResource/characterResourceShared";
import { ChapterArtifactFactWriter } from "./artifactSync/facts";
import { stateCommitService } from "../state/StateCommitService";
import {
  attachProposalSourceQuality,
  normalizeContentProvenance,
} from "../state/stateProposalSourceQuality";
import { ChapterArtifactContentVersionError } from "./artifactSync/ChapterArtifactSyncResult";
import { buildChapterArtifactContentHash } from "./artifactSync/ChapterArtifactContentVersion";
import {
  buildChapterArtifactLedgerContext,
  buildKnowledgeBoundaryLine,
  clampConfidence,
  cleanNullableText,
  cleanOptionalText,
  mergeKnowledgeBoundaryState,
  normalizeLedgerKey,
  normalizeName,
  resolveCharacter,
  stringifyActiveCharacterDialogueInfluenceText,
  stringifyPreviousState,
  uniqueTextItems,
  type ActiveCharacterDialogueInfluenceSummary,
} from "./artifactSync/context";
export { mergeKnowledgeBoundaryState };
import { prepareArtifactTimelineInput } from "./artifactSync/timelineFromArtifactDelta";
import { characterLocationService, formatCharacterLocationContext } from "../characters/locations";

const ARTIFACT_DELTA_SOURCE_TYPE = "chapter_artifact_delta";
const ARTIFACT_DELTA_SOURCE_STAGE = "chapter_execution";

type CharacterLookupItem = {
  id: string;
  name: string;
  aliasesJson?: string;
  role: string;
  castRole: string | null;
  currentGoal: string | null;
  currentState: string | null;
};

type ChapterReference = {
  id: string;
  order: number;
  title: string;
};

type ChapterArtifactDeltaResourceUpdate = ChapterArtifactDeltaOutput["characterResourceDeltas"][number];
type ChapterArtifactPayoffDelta = ChapterArtifactDeltaOutput["payoffDeltas"][number];
type ChapterArtifactKnowledgeState = ChapterArtifactDeltaOutput["characterKnowledgeStates"][number];
type ChapterArtifactDialogueInfluenceResolution = ChapterArtifactDeltaOutput["characterDialogueInfluenceResolutions"][number];

type ActiveCharacterDialogueInfluence = ActiveCharacterDialogueInfluenceSummary;

export interface ChapterArtifactDeltaSyncInput {
  novelId: string;
  chapterId: string;
  content: string;
  sourceType?: string;
  sourceStage?: string | null;
  provider?: string;
  model?: string;
  temperature?: number;
  contentProvenance?: ContentProvenance;
  artifactSyncPolicy?: "director_v2";
  resumeFailedArtifacts?: boolean;
  checkpointScope?: string;
  manualRevision?: string;
  revisionGuard?: {id: string; metadataJson: string | null; novel?: {directorEpoch: number; directorVersion: string | null}};
  directorRunId?: string;
}

export interface ChapterArtifactDeltaSyncResult {
  contentHash: string;
  output: ChapterArtifactDeltaOutput;
  stateSnapshotId: string | null;
  characterResourceProposalCount: number;
  characterDynamicsCount: number;
  characterKnowledgeStateCount: number;
  characterMindSnapshotCount: number;
  characterDialogueInfluenceAppliedCount: number;
  characterDialogueInfluenceExpiredCount: number;
  payoffDeltaCount: number;
  canonicalCommittedCount: number;
  concreteFactCount: number;
  staleMarkedCount: number;
  requiresFullReconcile: boolean;
  writeGuardSummary?: WriteGuardSummary;
}

export const CHAPTER_ARTIFACT_CONSUMERS = [
  "summary_facts",
  "state_snapshot",
  "character_resources",
  "payoff",
  "character_dynamics",
  "knowledge",
  "mind",
  "dialogue_influence",
] as const;

export type ChapterArtifactConsumer = typeof CHAPTER_ARTIFACT_CONSUMERS[number] | "character_locations" | "character_appearances";

export function getChapterArtifactConsumers(input: Pick<ChapterArtifactDeltaSyncInput, "artifactSyncPolicy">): readonly ChapterArtifactConsumer[] {
  return input.artifactSyncPolicy === "director_v2"
    ? [...CHAPTER_ARTIFACT_CONSUMERS, "character_locations", "character_appearances"] : CHAPTER_ARTIFACT_CONSUMERS;
}

export interface ChapterArtifactExtractionResult {
  contentHash: string;
  output: ChapterArtifactDeltaOutput;
}

export interface ChapterArtifactConsumerResult {
  stateSnapshotId?: string | null;
  characterResourceProposalCount?: number;
  characterDynamicsCount?: number;
  characterKnowledgeStateCount?: number;
  characterMindSnapshotCount?: number;
  characterDialogueInfluenceAppliedCount?: number;
  characterDialogueInfluenceExpiredCount?: number;
  payoffDeltaCount?: number;
  canonicalCommittedCount?: number;
  concreteFactCount?: number;
  staleMarkedCount?: number;
}

export const buildContentHash = buildChapterArtifactContentHash;

export class ChapterArtifactDeltaService {
  async syncChapterArtifacts(input: ChapterArtifactDeltaSyncInput): Promise<ChapterArtifactDeltaSyncResult> {
    const extraction = await this.extractChapterArtifacts(input);
    const aggregate: ChapterArtifactConsumerResult = {};
    for (const consumer of getChapterArtifactConsumers(input)) {
      Object.assign(aggregate, await this.applyChapterArtifactConsumer({
        ...input,
        contentHash: extraction.contentHash,
        output: extraction.output,
        consumer,
        stateSnapshotId: aggregate.stateSnapshotId ?? null,
      }));
    }
    return this.toSyncResult(extraction, aggregate, input.chapterId);
  }

  async extractChapterArtifacts(input: ChapterArtifactDeltaSyncInput): Promise<ChapterArtifactExtractionResult> {
    const content = compactText(input.content);
    if (!content) {
      throw new Error("章节正文为空，无法提取资产 delta。");
    }

    const [novel, chapter, rawCharacters, existingResources, payoffRows] = await Promise.all([
      prisma.novel.findUnique({
        where: { id: input.novelId },
        select: { title: true },
      }),
      prisma.chapter.findFirst({
        where: { id: input.chapterId, novelId: input.novelId },
        select: { id: true, order: true, title: true, expectation: true, taskSheet: true },
      }),
      prisma.character.findMany({
        where: { novelId: input.novelId },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          name: true,
          aliasesJson: true,
          role: true,
          castRole: true,
          currentGoal: true,
          currentState: true,
          currentLocation: true,
        },
      }),
      characterResourceLedgerService.listResources(input.novelId).catch((error) => {
        if (input.artifactSyncPolicy === "director_v2") throw error;
        return [];
      }),
      prisma.payoffLedgerItem.findMany({
        where: { novelId: input.novelId },
        orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
        select: {
          ledgerKey: true,
          title: true,
          currentStatus: true,
          summary: true,
          targetStartChapterOrder: true,
          targetEndChapterOrder: true,
          lastTouchedChapterOrder: true,
        },
        take: 30,
      }),
    ]);

    if (!novel || !chapter) {
      throw new Error("小说或章节不存在，无法提取资产 delta。");
    }
    const adjustments = input.artifactSyncPolicy === "director_v2"
      ? await readChapterCharacterAdjustments(prisma, input.novelId, chapter.order) : null;
    const characters = rawCharacters.map(character => ({ ...character, ...adjustments?.get(character.id), name: adjustments?.get(character.id)?.name ?? character.name }));

    const activeCharacterDialogueInfluences = await this.listActiveCharacterDialogueInfluences({
      novelId: input.novelId,
      chapterOrder: chapter.order,
    }).catch((error) => {
      if (input.artifactSyncPolicy === "director_v2") throw error;
      return [];
    });

    const previousSnapshot = await stateService.getLatestSnapshotBeforeChapter(input.novelId, chapter.order);
    const contentHash = buildContentHash(content);
    const ledgerContext = buildChapterArtifactLedgerContext({
      characters,
      resources: existingResources,
      payoffs: payoffRows,
      chapterOrder: chapter.order,
    });
    const locationStates = input.artifactSyncPolicy === "director_v2"
      ? await characterLocationService.readBeforeChapter({novelId: input.novelId, chapterOrder: chapter.order, characters}) : null;
    const timelineInput = await prepareArtifactTimelineInput({
      novelId: input.novelId,
      chapterId: input.chapterId,
      chapterOrder: chapter.order,
      content,
    });
    const result = await runStructuredPrompt({
      asset: chapterArtifactDeltaPrompt,
      promptInput: {
        novelTitle: novel.title,
        chapterOrder: chapter.order,
        chapterTitle: chapter.title,
        chapterGoal: chapter.taskSheet?.trim() || chapter.expectation?.trim() || "无明确章节目标",
        ...ledgerContext,
        locationTrackingEnabled: Boolean(locationStates),
        characterCandidateResolutionEnabled: input.artifactSyncPolicy === "director_v2" && !!input.directorRunId,
        characterLocationText: locationStates ? formatCharacterLocationContext(characters, locationStates) : "",
        ...timelineInput,
        previousStateText: stringifyPreviousState(previousSnapshot).slice(0, 2400),
        activeCharacterDialogueInfluenceText: stringifyActiveCharacterDialogueInfluenceText(activeCharacterDialogueInfluences).slice(0, 1800),
        chapterContent: content.slice(0, 26000),
      },
      options: {
        provider: input.provider,
        model: input.model,
        temperature: Math.min(input.temperature ?? 0.2, 0.4),
        // Inherit the fact-extraction route's configured output limit. The JSON
        // repair path must have the same room to preserve all extracted facts.
        novelId: input.novelId,
        chapterId: input.chapterId,
        stage: "chapter_artifact_delta",
      },
    });

    return {
      contentHash,
      output: chapterArtifactDeltaOutputSchema.parse(result.output),
    };
  }

  async applyChapterArtifactConsumer(input: ChapterArtifactDeltaSyncInput & {
    contentHash: string;
    output: ChapterArtifactDeltaOutput;
    consumer: ChapterArtifactConsumer;
    stateSnapshotId?: string | null;
  }): Promise<ChapterArtifactConsumerResult> {
    const chapter = await this.assertCurrentContentVersion(input.novelId, input.chapterId, input.contentHash);
    const sourceType = input.sourceType?.trim() || ARTIFACT_DELTA_SOURCE_TYPE;
    const sourceStage = input.sourceStage ?? ARTIFACT_DELTA_SOURCE_STAGE;
    const sourceQuality = normalizeContentProvenance(input.contentProvenance);
    if (input.consumer === "character_appearances") {
      if (input.artifactSyncPolicy !== "director_v2") throw new Error("角色出场回填需要导演 V2 授权。");
      await characterAppearanceService.applyFinalChapter({...input, appearances: input.output.characterAppearances});
      return {};
    }
    if (input.consumer === "character_locations") {
      if (input.artifactSyncPolicy !== "director_v2") throw new Error("角色位置回填需要导演 V2 授权。");
      await characterLocationService.applyFinalChapter({...input, deltas: input.output.characterLocationDeltas});
      return {};
    }
    if (input.consumer === "summary_facts") {
      return { concreteFactCount: await this.persistChapterSummaryAndFacts({
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: chapter.order,
        // Keep the exact persisted text for the content-version fence. The
        // summary/fact extraction helper normalizes whitespace where needed.
        content: input.content,
        output: input.output,
        expectedContentHash: input.contentHash,
        artifactSyncPolicy: input.artifactSyncPolicy,
      }) };
    }
    if (input.consumer === "state_snapshot") {
      return {
        stateSnapshotId: input.output.syncPlan.stateSnapshot === "skip"
          ? null
          : await this.persistStateSnapshot({
            novelId: input.novelId,
            chapterId: input.chapterId,
            content: input.content,
            output: input.output,
          }),
      };
    }
    if (input.consumer === "character_resources") {
      if (input.output.syncPlan.characterResources === "skip") {
        return { characterResourceProposalCount: 0, canonicalCommittedCount: 0, staleMarkedCount: 0 };
      }
      const characters = await this.listCharacterLookupItems(input.novelId);
      const proposals = this.toCharacterResourceProposals({
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: chapter.order,
        sourceType,
        sourceStage,
        contentHash: input.contentHash,
        sourceQuality,
        characters,
        updates: input.output.characterResourceDeltas,
      });
      const committed = await stateCommitService.proposeAndCommit({
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: chapter.order,
        sourceType,
        sourceStage,
        contentProvenance: sourceQuality,
        skipFactExtraction: true,
        expectedChapterContent: input.content,
        ...(input.artifactSyncPolicy === "director_v2" ? {artifactResourceReview: {
          approvedResourceKeys: proposals.filter((_, index) => input.output.characterResourceDeltas[index].reviewDecision === "commit").map(p => String(p.payload.resourceKey)),
          pendingResourceKeys: proposals.filter((_, index) => input.output.characterResourceDeltas[index].reviewDecision !== "commit").map(p => String(p.payload.resourceKey)),
        }} : {}),
        proposals: await this.filterPreviouslyAppliedResourceProposals(proposals),
      });
      const staleMarkedCount = await characterResourceStaleScanService.scanAfterChapter({
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: chapter.order,
      }).catch(() => 0);
      return {
        characterResourceProposalCount: proposals.length,
        canonicalCommittedCount: committed.committed.length,
        staleMarkedCount,
      };
    }
    if (input.consumer === "payoff") {
      if (input.output.syncPlan.payoffLedger === "skip") {
        return { payoffDeltaCount: 0 };
      }
      const chapters = await prisma.chapter.findMany({
        where: { novelId: input.novelId },
        select: { id: true, order: true, title: true },
        orderBy: { order: "asc" },
      });
      return { payoffDeltaCount: await this.applyPayoffDeltas({
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: chapter.order,
        chapterTitle: chapter.title,
        chapters,
        output: input.output,
        stateSnapshotId: input.stateSnapshotId ?? null,
        expectedChapterContent: input.content,
      }) };
    }
    if (input.consumer === "character_dynamics") {
      if (input.output.syncPlan.characterDynamics === "skip") {
        return { characterDynamicsCount: 0 };
      }
      return { characterDynamicsCount: await this.applyCharacterDynamics({
        skipCandidates: input.artifactSyncPolicy === "director_v2",
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: chapter.order,
        characters: await this.listCharacterLookupItems(input.novelId),
        output: input.output,
        expectedChapterContent: input.content,
      }) };
    }
    if (input.consumer === "knowledge") {
      return { characterKnowledgeStateCount: input.output.characterKnowledgeStates.length === 0
        ? 0
        : await this.applyKnowledgeStates({
          novelId: input.novelId,
          chapterId: input.chapterId,
          expectedChapterContent: input.content,
          characters: await this.listCharacterLookupItems(input.novelId),
          output: input.output,
        }) };
    }
    if (input.consumer === "mind") {
      return { characterMindSnapshotCount: input.output.characterMindDeltas.length === 0
        ? 0
        : await characterMindService.applyChapterMindDeltas({
          novelId: input.novelId,
          chapterId: input.chapterId,
          expectedChapterContent: input.content,
          deltas: input.output.characterMindDeltas,
        }) };
    }
    const expired = await this.expirePastCharacterDialogueInfluences({
      novelId: input.novelId,
      chapterId: input.chapterId,
      expectedChapterContent: input.content,
      chapterOrder: chapter.order,
    }).catch((error) => {
      if (error instanceof ChapterArtifactContentVersionError) {
        throw error;
      }
      return 0;
    });
    const active = await this.listActiveCharacterDialogueInfluences({
      novelId: input.novelId,
      chapterOrder: chapter.order,
    }).catch(() => []);
    const applied = input.output.characterDialogueInfluenceResolutions.length === 0
      ? 0
      : await this.applyCharacterDialogueInfluenceResolutions({
        novelId: input.novelId,
        chapterId: input.chapterId,
        expectedChapterContent: input.content,
        chapterOrder: chapter.order,
        activeInfluences: active,
        resolutions: input.output.characterDialogueInfluenceResolutions,
      });
    return {
      characterDialogueInfluenceExpiredCount: expired,
      characterDialogueInfluenceAppliedCount: applied,
    };
  }

  toSyncResult(
    extraction: ChapterArtifactExtractionResult,
    aggregate: ChapterArtifactConsumerResult,
    chapterId?: string,
  ): ChapterArtifactDeltaSyncResult {
    const syncPlan = extraction.output.syncPlan;
    const targetId = chapterId ?? extraction.contentHash;
    const payoffWritten = (aggregate.payoffDeltaCount ?? 0) > 0;
    const dynamicsWritten = (aggregate.characterDynamicsCount ?? 0) > 0;
    const outcomes: WriteGuardItemOutcome[] = [
      evaluateWriteGuard({
        targetType: "artifact_sync",
        targetId,
        field: "state_snapshot",
        label: "章节状态快照",
        sourceVersion: extraction.contentHash,
        currentVersion: extraction.contentHash,
        duplicateOrNoop: !aggregate.stateSnapshotId,
        duplicateOrNoopReason: "本章未生成新的状态快照。",
      }),
      evaluateWriteGuard({
        targetType: "artifact_sync",
        targetId,
        field: "payoff_ledger",
        label: "伏笔账本",
        sourceVersion: extraction.contentHash,
        currentVersion: extraction.contentHash,
        duplicateOrNoop: syncPlan.payoffLedger === "skip" || !payoffWritten,
        duplicateOrNoopReason: syncPlan.payoffLedger === "skip"
          ? "本章无伏笔变化，已跳过账本写入。"
          : "本章实际未写入新的伏笔变动。",
      }),
      evaluateWriteGuard({
        targetType: "artifact_sync",
        targetId,
        field: "character_dynamics",
        label: "角色动态",
        sourceVersion: extraction.contentHash,
        currentVersion: extraction.contentHash,
        duplicateOrNoop: syncPlan.characterDynamics === "skip" || !dynamicsWritten,
        duplicateOrNoopReason: syncPlan.characterDynamics === "skip"
          ? "本章无角色关系变化，已跳过更新。"
          : "本章实际未写入新的角色动态。",
      }),
    ];
    return {
      contentHash: extraction.contentHash,
      output: extraction.output,
      stateSnapshotId: aggregate.stateSnapshotId ?? null,
      characterResourceProposalCount: aggregate.characterResourceProposalCount ?? 0,
      characterDynamicsCount: aggregate.characterDynamicsCount ?? 0,
      characterKnowledgeStateCount: aggregate.characterKnowledgeStateCount ?? 0,
      characterMindSnapshotCount: aggregate.characterMindSnapshotCount ?? 0,
      characterDialogueInfluenceAppliedCount: aggregate.characterDialogueInfluenceAppliedCount ?? 0,
      characterDialogueInfluenceExpiredCount: aggregate.characterDialogueInfluenceExpiredCount ?? 0,
      payoffDeltaCount: aggregate.payoffDeltaCount ?? 0,
      canonicalCommittedCount: aggregate.canonicalCommittedCount ?? 0,
      concreteFactCount: aggregate.concreteFactCount ?? 0,
      staleMarkedCount: aggregate.staleMarkedCount ?? 0,
      requiresFullReconcile: extraction.output.requiresFullReconcile
        || extraction.output.syncPlan.payoffLedger === "full_reconcile",
      writeGuardSummary: summarizeWriteGuardOutcomes("artifact_backfill", outcomes),
    };
  }

  private async assertCurrentContentVersion(novelId: string, chapterId: string, expectedHash: string) {
    const chapter = await prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      select: { id: true, order: true, title: true, content: true },
    });
    const currentHash = chapter ? buildContentHash(chapter.content ?? "") : null;
    const guardOutcome = evaluateWriteGuard({
      targetType: "artifact_sync",
      targetId: chapterId,
      field: "contentHash",
      label: chapter ? `第 ${chapter.order} 章后台账本补全` : "章节后台账本补全",
      sourceVersion: expectedHash,
      currentVersion: currentHash,
      targetMissing: !chapter,
      conflictMode: "conflict",
      canRegenerate: true,
    });
    if (!chapter || guardOutcome.decision !== "apply") {
      const error = new ChapterArtifactContentVersionError("章节正文版本已变化，已拒绝应用过期资产结果。");
      (error as ChapterArtifactContentVersionError & { writeGuardSummary?: WriteGuardSummary }).writeGuardSummary =
        summarizeWriteGuardOutcomes("artifact_backfill", [guardOutcome]);
      throw error;
    }
    return chapter;
  }

  private listCharacterLookupItems(novelId: string): Promise<CharacterLookupItem[]> {
    return prisma.character.findMany({
      where: { novelId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        aliasesJson: true,
        role: true,
        castRole: true,
        currentGoal: true,
        currentState: true,
      },
    });
  }

  private async filterPreviouslyAppliedResourceProposals(proposals: StateChangeProposal[]): Promise<StateChangeProposal[]> {
    if (proposals.length === 0) {
      return proposals;
    }
    const first = proposals[0];
    const existing = await prisma.stateChangeProposal.findMany({
      where: {
        novelId: first.novelId,
        chapterId: first.chapterId ?? null,
        sourceType: first.sourceType,
        proposalType: "character_resource_update",
      },
      select: { payloadJson: true },
    });
    const payloads = new Set(existing.map((item) => item.payloadJson));
    return proposals.filter((proposal) => !payloads.has(JSON.stringify(proposal.payload)));
  }

  private async expirePastCharacterDialogueInfluences(input: {
    novelId: string;
    chapterId: string;
    expectedChapterContent?: string;
    chapterOrder: number;
  }): Promise<number> {
    return prisma.$transaction(async (tx) => {
      if (input.expectedChapterContent !== undefined) {
        await this.assertExpectedChapterContentInTransaction(tx, input as {
          novelId: string;
          chapterId: string;
          expectedChapterContent: string;
        });
      }
      const result = await tx.characterDialogueInfluence.updateMany({
        where: {
          novelId: input.novelId,
          status: "active",
          targetEndChapterOrder: { lt: input.chapterOrder },
        },
        data: { status: "expired" },
      });
      return result.count;
    });
  }

  private async listActiveCharacterDialogueInfluences(input: {
    novelId: string;
    chapterOrder: number;
  }): Promise<ActiveCharacterDialogueInfluence[]> {
    const rows = await prisma.characterDialogueInfluence.findMany({
      where: {
        novelId: input.novelId,
        status: "active",
        targetStartChapterOrder: { lte: input.chapterOrder },
        targetEndChapterOrder: { gte: input.chapterOrder },
      },
      select: {
        id: true,
        characterId: true,
        summary: true,
        behaviorGuidance: true,
        emotionalGuidance: true,
        relationTension: true,
        targetStartChapterOrder: true,
        targetEndChapterOrder: true,
        character: { select: { name: true } },
      },
      orderBy: [{ activatedAt: "desc" }, { updatedAt: "desc" }],
      take: 8,
    });
    return rows.map((row) => ({
      id: row.id,
      characterId: row.characterId,
      characterName: row.character.name,
      summary: row.summary,
      behaviorGuidance: row.behaviorGuidance,
      emotionalGuidance: row.emotionalGuidance,
      relationTension: row.relationTension,
      targetStartChapterOrder: row.targetStartChapterOrder,
      targetEndChapterOrder: row.targetEndChapterOrder,
    }));
  }

  private async applyCharacterDialogueInfluenceResolutions(input: {
    novelId: string;
    chapterId: string;
    expectedChapterContent?: string;
    chapterOrder: number;
    activeInfluences: ActiveCharacterDialogueInfluence[];
    resolutions: ChapterArtifactDialogueInfluenceResolution[];
  }): Promise<number> {
    const activeInfluenceIds = new Set(input.activeInfluences.map((influence) => influence.id));
    const appliedResolutions = input.resolutions
      .filter((resolution) => (
        resolution.status === "applied"
        && resolution.evidence.length > 0
        && activeInfluenceIds.has(resolution.influenceId)
      ))
      .map((resolution) => ({
        ...resolution,
        verifiedEvidence: input.expectedChapterContent !== undefined
          ? filterQuotesPresentInProse(resolution.evidence, input.expectedChapterContent, 3)
          : uniqueTextItems(resolution.evidence, 3),
      }))
      .filter((resolution) => resolution.verifiedEvidence.length > 0);
    const deferredResolutions = input.resolutions.filter((resolution) => (
      resolution.status === "defer"
      && Boolean(resolution.unappliedReason?.trim())
      && activeInfluenceIds.has(resolution.influenceId)
    ));
    if (appliedResolutions.length === 0 && deferredResolutions.length === 0) {
      return 0;
    }

    const resolvedAt = new Date();
    const results = await prisma.$transaction(async (tx) => {
      if (input.expectedChapterContent !== undefined) {
        await this.assertExpectedChapterContentInTransaction(tx, input as {
          novelId: string;
          chapterId: string;
          expectedChapterContent: string;
        });
      }
      const contentHash = input.expectedChapterContent !== undefined
        ? buildContentHash(input.expectedChapterContent)
        : null;
      const targetIds = Array.from(new Set([
        ...appliedResolutions.map((r) => r.influenceId),
        ...deferredResolutions.map((r) => r.influenceId),
      ]));
      const existingRows = typeof tx.characterDialogueInfluence?.findMany === "function"
        ? await tx.characterDialogueInfluence.findMany({
          where: { id: { in: targetIds }, novelId: input.novelId },
          select: { id: true, resolutionEvidenceJson: true },
        })
        : [];
      const existingById = new Map(existingRows.map((row) => [row.id, row.resolutionEvidenceJson]));
      const appliedCounts = await Promise.all(appliedResolutions.map((resolution) => (
        tx.characterDialogueInfluence.updateMany({
          where: {
            id: resolution.influenceId,
            novelId: input.novelId,
            status: "active",
            targetStartChapterOrder: { lte: input.chapterOrder },
            targetEndChapterOrder: { gte: input.chapterOrder },
          },
          data: {
            status: "applied",
            appliedAt: resolvedAt,
            resolvedChapterId: input.chapterId,
            resolutionEvidenceJson: upsertChapterInfluenceResolutionPayload(
              existingById.get(resolution.influenceId),
              {
                chapterId: input.chapterId,
                chapterOrder: input.chapterOrder,
                contentHash,
                status: "applied",
                quotes: resolution.verifiedEvidence,
                recordedAt: resolvedAt.toISOString(),
              },
            ),
          },
        })
      )));
      // Recording unappliedReason for deferred influences keeps status=active and never blocks production.
      await Promise.all(deferredResolutions.map((resolution) => (
        tx.characterDialogueInfluence.updateMany({
          where: {
            id: resolution.influenceId,
            novelId: input.novelId,
            status: "active",
            targetStartChapterOrder: { lte: input.chapterOrder },
            targetEndChapterOrder: { gte: input.chapterOrder },
          },
          data: {
            resolutionEvidenceJson: upsertChapterInfluenceResolutionPayload(
              existingById.get(resolution.influenceId),
              {
                chapterId: input.chapterId,
                chapterOrder: input.chapterOrder,
                contentHash,
                status: "defer",
                quotes: [],
                unappliedReason: resolution.unappliedReason?.trim() || null,
                recordedAt: resolvedAt.toISOString(),
              },
            ),
          },
        })
      )));
      return appliedCounts;
    });
    return results.reduce((count, result) => count + result.count, 0);
  }

  private async persistChapterSummaryAndFacts(input: {
    novelId: string;
    chapterId: string;
    chapterOrder: number;
    content: string;
    output: ChapterArtifactDeltaOutput;
    expectedContentHash: string;
    artifactSyncPolicy?: "director_v2";
  directorRunId?: string;
  }): Promise<number> {
    return new ChapterArtifactFactWriter((type, id) => this.queueRagUpsert(type, id)).persist(input);
  }

  private async persistStateSnapshot(input: {
    novelId: string;
    chapterId: string;
    content: string;
    output: ChapterArtifactDeltaOutput;
  }): Promise<string | null> {
    const state = input.output.stateDeltas;
    const extracted: SnapshotExtractionOutput = {
      summary: cleanOptionalText(state.summary) ?? input.output.summary,
      characterStates: state.characterStates.map((item) => ({
        characterId: cleanOptionalText(item.characterId),
        characterName: cleanOptionalText(item.characterName),
        currentGoal: cleanOptionalText(item.currentGoal),
        emotion: cleanOptionalText(item.emotion),
        stressLevel: typeof item.stressLevel === "number" ? item.stressLevel : undefined,
        secretExposure: cleanOptionalText(item.secretExposure),
        knownFacts: item.knownFacts,
        misbeliefs: item.misbeliefs,
        summary: cleanOptionalText(item.summary),
      })),
      relationStates: state.relationStates.map((item) => ({
        sourceCharacterId: cleanOptionalText(item.sourceCharacterId),
        sourceCharacterName: cleanOptionalText(item.sourceCharacterName),
        targetCharacterId: cleanOptionalText(item.targetCharacterId),
        targetCharacterName: cleanOptionalText(item.targetCharacterName),
        trustScore: typeof item.trustScore === "number" ? item.trustScore : undefined,
        intimacyScore: typeof item.intimacyScore === "number" ? item.intimacyScore : undefined,
        conflictScore: typeof item.conflictScore === "number" ? item.conflictScore : undefined,
        dependencyScore: typeof item.dependencyScore === "number" ? item.dependencyScore : undefined,
        summary: cleanOptionalText(item.summary),
      })),
      informationStates: state.informationStates.map((item) => ({
        holderType: item.holderType,
        holderRefId: cleanNullableText(item.holderRefId),
        holderRefName: cleanNullableText(item.holderRefName),
        fact: item.fact,
        status: item.status,
        summary: cleanOptionalText(item.summary),
      })),
      foreshadowStates: state.foreshadowStates.map((item) => ({
        title: item.title,
        summary: cleanOptionalText(item.summary),
        status: item.status,
        setupChapterId: cleanOptionalText(item.setupChapterId),
        payoffChapterId: cleanNullableText(item.payoffChapterId),
      })),
    };
    const snapshot = await stateService.persistExtractedChapterSnapshot({
      novelId: input.novelId,
      chapterId: input.chapterId,
      extracted,
      skipPayoffLedgerSync: true,
      expectedChapterContent: input.content,
    });
    return snapshot?.id ?? null;
  }

  private toCharacterResourceProposals(input: {
    novelId: string;
    chapterId: string;
    chapterOrder: number;
    sourceType: string;
    sourceStage: string | null;
    contentHash: string;
    sourceQuality: ContentProvenance;
    characters: CharacterLookupItem[];
    updates: ChapterArtifactDeltaResourceUpdate[];
  }): StateChangeProposal[] {
    return input.updates.map((update) => {
      const holderCharacter = resolveCharacter(input.characters, update.holderCharacterName);
      const previousHolderCharacter = resolveCharacter(input.characters, update.previousHolderCharacterName);
      const knownByCharacterIds = update.knownByCharacterNames
        .map((name) => resolveCharacter(input.characters, name)?.id)
        .filter((id): id is string => Boolean(id));
      const ownerCharacter = update.ownerType === "character"
        ? resolveCharacter(input.characters, update.ownerName) ?? holderCharacter
        : null;
      const resourceKey = normalizeResourceKey({
        name: update.resourceName,
        holderCharacterId: holderCharacter?.id,
        ownerName: update.ownerName ?? null,
      });
      const proposal: StateChangeProposal = {
        novelId: input.novelId,
        chapterId: input.chapterId,
        sourceSnapshotId: null,
        sourceType: input.sourceType,
        sourceStage: input.sourceStage,
        proposalType: "character_resource_update",
        riskLevel: update.riskLevel,
        status: "validated",
        summary: `${update.resourceName} resource delta in chapter ${input.chapterOrder}`,
        payload: {
          resourceKey,
          resourceName: update.resourceName,
          chapterOrder: input.chapterOrder,
          resourceType: update.resourceType,
          narrativeFunction: update.narrativeFunction,
          updateType: update.updateType,
          ownerType: update.ownerType,
          ownerId: ownerCharacter?.id ?? null,
          ownerName: update.ownerName ?? update.holderCharacterName ?? null,
          holderCharacterId: holderCharacter?.id ?? null,
          holderCharacterName: holderCharacter?.name ?? update.holderCharacterName ?? null,
          previousHolderCharacterId: previousHolderCharacter?.id ?? null,
          statusAfter: update.statusAfter,
          visibilityAfter: {
            readerKnows: update.readerKnows,
            holderKnows: update.holderKnows,
            knownByCharacterIds,
          },
          summary: update.summary ?? undefined,
          narrativeImpact: update.narrativeImpact,
          expectedFutureUse: update.expectedFutureUse ?? null,
          expectedUseStartChapterOrder: update.expectedUseStartChapterOrder ?? null,
          expectedUseEndChapterOrder: update.expectedUseEndChapterOrder ?? null,
          constraints: update.constraints,
          confidence: update.confidence ?? null,
          syncContentHash: input.contentHash,
        },
        evidence: update.evidence,
        validationNotes: [update.riskReason ?? ""].filter(Boolean),
      };
      return attachProposalSourceQuality(proposal, input.sourceQuality);
    });
  }

  private async applyPayoffDeltas(input: {
    novelId: string;
    chapterId: string;
    chapterOrder: number;
    chapterTitle: string;
    chapters: ChapterReference[];
    output: ChapterArtifactDeltaOutput;
    stateSnapshotId: string | null;
    expectedChapterContent: string;
  }): Promise<number> {
    if (input.output.payoffDeltas.length === 0) {
      return 0;
    }
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await this.assertExpectedChapterContentInTransaction(tx, input);
      const bookContractPayoffs = buildBookContractPayoffSources(await tx.bookContract.findUnique({ where: { novelId: input.novelId } }));
      for (const rawItem of input.output.payoffDeltas) {
        const ledgerKey = normalizeLedgerKey(rawItem.ledgerKey, normalizeLedgerKey(rawItem.title, `chapter_${input.chapterOrder}_payoff`));
        const previous = await tx.payoffLedgerItem.findUnique({
          where: {
            novelId_ledgerKey: {
              novelId: input.novelId,
              ledgerKey,
            },
          },
        });
        const previousMapped = previous ? mapPayoffLedgerRow(previous) : null;
        const lastTouchedChapterId = this.resolveChapterReference({
          value: rawItem.lastTouchedChapterOrder,
          chapters: input.chapters,
          currentChapterId: input.chapterId,
          fallbackToCurrentChapter: true,
        }) ?? input.chapterId;
        const baseSourceRefs = rawItem.sourceRefs.length > 0
          ? rawItem.sourceRefs.map((ref) => ({
            ...ref,
            chapterId: ref.chapterId ?? lastTouchedChapterId,
            chapterOrder: ref.chapterOrder ?? input.chapterOrder,
          }))
          : (previousMapped?.sourceRefs.length
            ? previousMapped.sourceRefs
            : [{
              kind: "chapter_payoff_ref" as const,
              refId: null,
              refLabel: `第${input.chapterOrder}章《${input.chapterTitle}》`,
              chapterId: input.chapterId,
              chapterOrder: input.chapterOrder,
              volumeId: null,
              volumeSortOrder: null,
            }]);
        const sourceRefs = mergePreservedBookContractSourceRefs(baseSourceRefs, previousMapped?.sourceRefs ?? [], bookContractPayoffs);
        const effectiveWindow = resolveEffectivePayoffWindow({
          targetStartChapterOrder: rawItem.targetStartChapterOrder,
          targetEndChapterOrder: rawItem.targetEndChapterOrder,
          sourceRefs,
          bookContractPayoffs,
          previous,
        });
        const item = preserveTerminalPaidOffStatus(
          applyDeterministicOverdueStatus(
            sanitizePayoffLedgerSyncItem({
              ...rawItem,
              targetStartChapterOrder: effectiveWindow.targetStartChapterOrder,
              targetEndChapterOrder: effectiveWindow.targetEndChapterOrder,
            }),
            input.chapterOrder,
          ),
          previous,
        );
        const setupChapterId = this.resolveChapterReference({
          value: item.setupChapterId ?? item.setupChapterOrder ?? item.firstSeenChapterOrder,
          chapters: input.chapters,
          currentChapterId: input.chapterId,
          fallbackToCurrentChapter: item.currentStatus === "setup" || item.currentStatus === "hinted",
        }) ?? previous?.setupChapterId ?? null;
        const payoffChapterId = previous?.currentStatus === "paid_off" && previous.payoffChapterId
          ? previous.payoffChapterId
          : this.resolveChapterReference({
            value: item.payoffChapterId ?? item.payoffChapterOrder,
            chapters: input.chapters,
            currentChapterId: input.chapterId,
            fallbackToCurrentChapter: item.currentStatus === "paid_off",
          }) ?? previous?.payoffChapterId ?? null;
        const evidence = item.evidence.length > 0
          ? item.evidence.map((evidenceItem) => ({
            ...evidenceItem,
            chapterId: evidenceItem.chapterId ?? input.chapterId,
            chapterOrder: evidenceItem.chapterOrder ?? input.chapterOrder,
          }))
          : [{
            summary: item.summary,
            chapterId: input.chapterId,
            chapterOrder: input.chapterOrder,
          }];
        const riskSignals = clearStaleRiskSignal(dedupeRiskSignals(item.riskSignals.map((signal) => ({
          code: signal.code,
          severity: signal.severity,
          summary: signal.summary,
        }))));
        await tx.payoffLedgerItem.upsert({
          where: {
            novelId_ledgerKey: {
              novelId: input.novelId,
              ledgerKey,
            },
          },
          create: {
            novelId: input.novelId,
            ledgerKey,
            title: item.title,
            summary: item.summary,
            scopeType: item.scopeType,
            currentStatus: item.currentStatus,
            targetStartChapterOrder: item.targetStartChapterOrder ?? null,
            targetEndChapterOrder: item.targetEndChapterOrder ?? null,
            firstSeenChapterOrder: item.firstSeenChapterOrder ?? input.chapterOrder,
            lastTouchedChapterOrder: item.lastTouchedChapterOrder ?? input.chapterOrder,
            lastTouchedChapterId,
            setupChapterId,
            payoffChapterId,
            lastSnapshotId: input.stateSnapshotId,
            sourceRefsJson: serializeLedgerJson(sourceRefs),
            evidenceJson: serializeLedgerJson(evidence),
            riskSignalsJson: serializeLedgerJson(riskSignals),
            statusReason: item.statusReason?.trim() || null,
            confidence: item.confidence ?? null,
            updatedAt: now,
          },
          update: {
            title: item.title,
            summary: item.summary,
            scopeType: item.scopeType,
            currentStatus: item.currentStatus,
            targetStartChapterOrder: item.targetStartChapterOrder ?? null,
            targetEndChapterOrder: item.targetEndChapterOrder ?? null,
            firstSeenChapterOrder: item.firstSeenChapterOrder ?? previous?.firstSeenChapterOrder ?? input.chapterOrder,
            lastTouchedChapterOrder: item.lastTouchedChapterOrder ?? input.chapterOrder,
            lastTouchedChapterId,
            setupChapterId,
            payoffChapterId,
            lastSnapshotId: input.stateSnapshotId ?? previous?.lastSnapshotId ?? null,
            sourceRefsJson: serializeLedgerJson(sourceRefs),
            evidenceJson: serializeLedgerJson(evidence),
            riskSignalsJson: serializeLedgerJson(riskSignals),
            statusReason: item.statusReason?.trim() || null,
            confidence: item.confidence ?? null,
            updatedAt: now,
          },
        });
      }
    });
    return input.output.payoffDeltas.length;
  }

  private resolveChapterReference(input: {
    value: unknown;
    chapters: ChapterReference[];
    currentChapterId: string;
    fallbackToCurrentChapter: boolean;
  }): string | null {
    return resolveSnapshotChapterReference(input);
  }

  private async applyCharacterDynamics(input: {
    skipCandidates?: boolean;
    novelId: string;
    chapterId: string;
    chapterOrder: number;
    characters: CharacterLookupItem[];
    output: ChapterArtifactDeltaOutput;
    expectedChapterContent: string;
  }): Promise<number> {
    const characterByName = createCharacterNameIndex(input.characters);
    const [currentVolume, relations] = await Promise.all([
      prisma.volumePlan.findFirst({
        where: {
          novelId: input.novelId,
          chapters: {
            some: { chapterOrder: input.chapterOrder },
          },
        },
        select: { id: true },
      }),
      prisma.characterRelation.findMany({
        where: { novelId: input.novelId },
        select: {
          id: true,
          sourceCharacterId: true,
          targetCharacterId: true,
        },
      }),
    ]);
    const relationByPair = new Map(relations.map((relation) => [
      `${relation.sourceCharacterId}:${relation.targetCharacterId}`,
      relation,
    ]));

    let writeCount = 0;
    await prisma.$transaction(async (tx) => {
      await this.assertExpectedChapterContentInTransaction(tx, input);
      if (!input.skipCandidates) {
        await tx.characterCandidate.deleteMany({
          where: {
            novelId: input.novelId,
            sourceChapterId: input.chapterId,
            status: "pending",
          },
        });
        for (const candidate of input.output.characterCandidates) {
          const proposed = characterByName.get(normalizeName(candidate.proposedName));
          const matched = candidate.matchedCharacterName
            ? characterByName.get(normalizeName(candidate.matchedCharacterName))
            : proposed;
          if (matched) {
            continue;
          }
          await tx.characterCandidate.create({
            data: {
              novelId: input.novelId,
              sourceChapterId: input.chapterId,
              proposedName: candidate.proposedName,
              proposedRole: candidate.proposedRole || null,
              summary: candidate.summary || null,
              evidenceJson: JSON.stringify(Array.from(new Set(candidate.evidence))),
              matchedCharacterId: null,
              status: "pending",
              confidence: clampConfidence(candidate.confidence),
            },
          });
          writeCount += 1;
        }

      }
      await tx.characterFactionTrack.deleteMany({
        where: {
          novelId: input.novelId,
          chapterId: input.chapterId,
          sourceType: ARTIFACT_DELTA_SOURCE_TYPE,
        },
      });
      for (const update of input.output.factionUpdates) {
        const character = characterByName.get(normalizeName(update.characterName));
        if (!character) {
          continue;
        }
        await tx.characterFactionTrack.create({
          data: {
            novelId: input.novelId,
            characterId: character.id,
            volumeId: currentVolume?.id ?? null,
            chapterId: input.chapterId,
            chapterOrder: input.chapterOrder,
            factionLabel: update.factionLabel,
            stanceLabel: update.stanceLabel || null,
            summary: update.summary || null,
            sourceType: ARTIFACT_DELTA_SOURCE_TYPE,
            confidence: clampConfidence(update.confidence),
          },
        });
        writeCount += 1;
      }

      await tx.characterRelationStage.deleteMany({
        where: {
          novelId: input.novelId,
          chapterId: input.chapterId,
          sourceType: ARTIFACT_DELTA_SOURCE_TYPE,
        },
      });
      for (const dynamic of input.output.relationDynamics) {
        const sourceCharacter = characterByName.get(normalizeName(dynamic.sourceCharacterName));
        const targetCharacter = characterByName.get(normalizeName(dynamic.targetCharacterName));
        if (!sourceCharacter || !targetCharacter || sourceCharacter.id === targetCharacter.id) {
          continue;
        }
        await tx.characterRelationStage.updateMany({
          where: {
            novelId: input.novelId,
            sourceCharacterId: sourceCharacter.id,
            targetCharacterId: targetCharacter.id,
            isCurrent: true,
          },
          data: { isCurrent: false },
        });
        const relation = relationByPair.get(`${sourceCharacter.id}:${targetCharacter.id}`) ?? null;
        await tx.characterRelationStage.create({
          data: {
            novelId: input.novelId,
            relationId: relation?.id ?? null,
            sourceCharacterId: sourceCharacter.id,
            targetCharacterId: targetCharacter.id,
            volumeId: currentVolume?.id ?? null,
            chapterId: input.chapterId,
            chapterOrder: input.chapterOrder,
            stageLabel: dynamic.stageLabel,
            stageSummary: dynamic.stageSummary,
            nextTurnPoint: dynamic.nextTurnPoint || null,
            sourceType: ARTIFACT_DELTA_SOURCE_TYPE,
            confidence: clampConfidence(dynamic.confidence),
            isCurrent: true,
          },
        });
        writeCount += 1;
      }
    });
    return writeCount;
  }

  private async applyKnowledgeStates(input: {
    novelId: string;
    chapterId: string;
    expectedChapterContent: string;
    characters: CharacterLookupItem[];
    output: ChapterArtifactDeltaOutput;
  }): Promise<number> {
    const characterByName = createCharacterNameIndex(input.characters);
    const updates = input.output.characterKnowledgeStates
      .map((state) => {
        const character = characterByName.get(normalizeName(state.characterName));
        const boundaryLine = buildKnowledgeBoundaryLine(state);
        if (!character || !boundaryLine) {
          return null;
        }
        const nextCurrentState = mergeKnowledgeBoundaryState(character.currentState, boundaryLine);
        if (nextCurrentState === (character.currentState ?? "")) {
          return null;
        }
        return {
          characterId: character.id,
          currentState: nextCurrentState,
        };
      })
      .filter((item): item is { characterId: string; currentState: string } => Boolean(item));
    if (updates.length === 0) {
      return 0;
    }

    await prisma.$transaction(async (tx) => {
      await this.assertExpectedChapterContentInTransaction(tx, input);
      for (const update of updates) {
        await tx.character.update({
          where: { id: update.characterId },
          data: { currentState: update.currentState },
        });
      }
    });
    return updates.length;
  }

  private async assertExpectedChapterContentInTransaction(
    tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
    input: { novelId: string; chapterId: string; expectedChapterContent: string },
  ): Promise<void> {
    const current = await tx.chapter.findFirst({
      where: {
        id: input.chapterId,
        novelId: input.novelId,
        content: input.expectedChapterContent,
      },
      select: { id: true },
    });
    if (!current) {
      throw new ChapterArtifactContentVersionError("章节正文版本已变化，已拒绝写入过期章节资产。");
    }
  }

  private queueRagUpsert(ownerType: RagOwnerType, ownerId: string): void {
    void ragServices.ragIndexService.enqueueUpsert(ownerType, ownerId).catch(() => {
      // Keep artifact extraction resilient when RAG queueing fails.
    });
  }
}

export const chapterArtifactDeltaService = new ChapterArtifactDeltaService();
