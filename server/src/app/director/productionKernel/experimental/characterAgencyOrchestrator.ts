import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  DirectorAdaptiveWindowSnapshot,
  DirectorCharacterAgencyDraftSnapshot,
} from "@ai-novel/shared/types/director/experimentalOptions";
import type { CharacterAgencyProfile } from "@ai-novel/shared/types/novel/characterAgency";
import { ProductionSnapshotConflictError } from "../../../../modules/production";
import { ProductionVersionConflictError } from "../../../../modules/production/common";
import { PrismaEventLog, type EventLog, type StepContext } from "../../../../modules/director";
import { simulateCharacterAgencyDraft } from "../../../../services/novel/agency";
import type { KernelModelPolicy } from "../modelPolicy/types";
import { readManualChapterRequest } from "../manual/contract";
import { safeAppendExperimentalEvent, safeListExperimentalEvents } from "./safeEventLog";

function parseJsonList(raw: string | null | undefined, limit = 6): string[] {
  if (!raw?.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((item) => String(item).trim()).filter(Boolean).slice(0, limit)
      : [];
  } catch {
    return [];
  }
}

export function resolveCharacterAgencyTriggerPoint(input: {
  from: number;
  to: number;
  adaptiveSnapshot?: DirectorAdaptiveWindowSnapshot | null;
}): {
  atChapterOrder: number;
  triggerKind: "milestone" | "window_start";
  triggerMilestoneLabel?: string;
  triggerReason: string;
} {
  const milestone = input.adaptiveSnapshot?.keyMilestones.find(
    (item) => item.chapterOrder >= input.from && item.chapterOrder <= input.to,
  );
  if (milestone) {
    return {
      atChapterOrder: milestone.chapterOrder,
      triggerKind: "milestone",
      triggerMilestoneLabel: milestone.label,
      triggerReason: `关键节点第 ${milestone.chapterOrder} 章：${milestone.label}`,
    };
  }
  return {
    atChapterOrder: input.from,
    triggerKind: "window_start",
    triggerReason: `导演窗口第 ${input.from} 章前角色草案推演`,
  };
}

/**
 * Triggers the opt-in D8 read-only character agency simulation inside Director V2.
 *
 * Guarantees:
 * - Immediately returns `null` when the switch is off or for manual single-chapter edits.
 * - Reuses any saved draft event for the same run & chapter order on resume.
 * - Strictly isolates each character's own secrets, private intent, beliefs, and misbeliefs.
 * - Performs ZERO writes to chapters, characters, world state, or snapshots; persists only an
 *   observable draft-only event for author review.
 * - Any error degrades cleanly to a `status: "failed"` snapshot without blocking chapter generation.
 */
export async function runCharacterAgencyDraftForBatch(input: {
  db: PrismaClient;
  context: StepContext;
  modelPolicy: Pick<KernelModelPolicy, "provider" | "model">;
  adaptiveSnapshot?: DirectorAdaptiveWindowSnapshot | null;
  eventLog?: Pick<EventLog, "list" | "append">;
  simulateDraft?: typeof simulateCharacterAgencyDraft;
  chapterId?: string;
  runModelCall?: <T>(
    meta: { round: number; characterId: string; callIndex: number },
    fn: () => Promise<T>,
  ) => Promise<T>;
}): Promise<DirectorCharacterAgencyDraftSnapshot | null> {
  const { db, context, modelPolicy } = input;
  const contract = context.contract;
  const range = contract.chapterRange;
  if (!contract.launchInput?.experimental?.characterAgencyDraft || readManualChapterRequest(contract) || !range) {
    return null;
  }

  const {
    atChapterOrder,
    triggerKind,
    triggerMilestoneLabel,
    triggerReason,
  } = resolveCharacterAgencyTriggerPoint({
    from: range.from,
    to: range.to,
    adaptiveSnapshot: input.adaptiveSnapshot,
  });
  const triggerMeta = {
    triggerKind,
    ...(triggerMilestoneLabel ? { triggerMilestoneLabel } : {}),
  };

  const generatedAt = new Date().toISOString();
  const eventLog = input.eventLog ?? new PrismaEventLog(db);
  const listed = await safeListExperimentalEvents(eventLog, context.runId, "D8");
  if (!listed.ok) {
    return {
      status: "failed",
      atChapterOrder,
      triggerReason,
      ...triggerMeta,
      statusReasonCode: "event_log_failed",
      draftOnly: true,
      roundsExecuted: 0,
      totalModelCalls: 0,
      isolatedCharactersCount: 0,
      droppedExcessCharacterIds: [],
      turns: [],
      detectedCollisions: [],
      error: listed.error,
      generatedAt,
    };
  }
  const existingEvents = listed.events;
  const reused = existingEvents
    .filter((event) => event.type === "experimental_character_agency_draft")
    .map((event) => event.payload as DirectorCharacterAgencyDraftSnapshot)
    .reverse()
    .find((payload) => (
      payload
      && typeof payload === "object"
      && payload.draftOnly === true
      && payload.atChapterOrder === atChapterOrder
    ));
  if (reused) {
    return reused;
  }

  try {
    const [characters, mindSnapshots, relations, targetChapter, prevSummary] = await Promise.all([
      db.character.findMany({
        where: { novelId: contract.novelId },
        orderBy: { createdAt: "asc" },
        take: 12,
        select: {
          id: true,
          name: true,
          role: true,
          outerGoal: true,
          currentGoal: true,
          innerNeed: true,
          fear: true,
          secret: true,
          moralLine: true,
          currentState: true,
        },
      }),
      db.characterMindSnapshot.findMany({
        where: {
          novelId: contract.novelId,
          sourceChapter: { is: { order: { lt: atChapterOrder } } },
        },
        orderBy: [{ updatedAt: "desc" }],
        take: 40,
        select: {
          characterId: true,
          beliefsJson: true,
          misbeliefsJson: true,
          privateIntent: true,
          sourceChapter: { select: { order: true } },
        },
      }),
      db.characterRelation.findMany({
        where: { novelId: contract.novelId },
        take: 30,
        select: {
          sourceCharacterId: true,
          targetCharacterId: true,
          surfaceRelation: true,
          dynamicLabel: true,
        },
      }),
      db.chapter.findFirst({
        where: { novelId: contract.novelId, order: atChapterOrder },
        select: { title: true, expectation: true },
      }),
      db.chapterSummary.findFirst({
        where: { novelId: contract.novelId, chapter: { is: { order: { lt: atChapterOrder } } } },
        orderBy: { chapter: { order: "desc" } },
        select: { summary: true, chapter: { select: { order: true } } },
      }),
    ]);

    if (characters.length < 2) {
      const skipped: DirectorCharacterAgencyDraftSnapshot = {
        status: "skipped",
        atChapterOrder,
        triggerReason,
        ...triggerMeta,
        statusReasonCode: "insufficient_characters",
        draftOnly: true,
        roundsExecuted: 0,
        totalModelCalls: 0,
        isolatedCharactersCount: characters.length,
        droppedExcessCharacterIds: [],
        turns: [],
        detectedCollisions: [],
        error: "当前作品角色数少于 2 名，跳过角色自主草案推演。",
        generatedAt,
      };
      await safeAppendExperimentalEvent(eventLog, {
        runId: context.runId,
        type: "experimental_character_agency_draft",
        payload: skipped,
      }, "D8");
      return skipped;
    }

    const nameById = new Map(characters.map((ch) => [ch.id, ch.name]));
    const latestMindByChar = new Map<string, (typeof mindSnapshots)[number]>();
    for (const row of mindSnapshots) {
      const prev = latestMindByChar.get(row.characterId);
      const currOrder = row.sourceChapter?.order ?? 0;
      const prevOrder = prev?.sourceChapter?.order ?? 0;
      if (!prev || currOrder > prevOrder) {
        latestMindByChar.set(row.characterId, row);
      }
    }

    const profiles: CharacterAgencyProfile[] = characters.map((ch) => {
      const mind = latestMindByChar.get(ch.id);
      const knownFacts = parseJsonList(mind?.beliefsJson, 6);
      const misconceptions = parseJsonList(mind?.misbeliefsJson, 4);
      const hiddenSecrets = [
        ...(ch.secret?.trim() ? [ch.secret.trim()] : []),
        ...(mind?.privateIntent?.trim() ? [`私下意图：${mind.privateIntent.trim()}`] : []),
      ];
      const ownRelations = relations
        .filter((rel) => rel.sourceCharacterId === ch.id || rel.targetCharacterId === ch.id)
        .map((rel) => {
          const otherId = rel.sourceCharacterId === ch.id ? rel.targetCharacterId : rel.sourceCharacterId;
          const otherName = nameById.get(otherId);
          if (!otherName) return "";
          const label = rel.dynamicLabel?.trim() || rel.surfaceRelation?.trim() || "存在交集";
          return `与${otherName}：${label}`;
        })
        .filter(Boolean)
        .slice(0, 6);

      return {
        characterId: ch.id,
        name: ch.name,
        longTermGoal: ch.outerGoal?.trim() || ch.currentGoal?.trim() || "守住当前立场与目标",
        currentGoal: ch.currentGoal?.trim() || ch.outerGoal?.trim() || "应对即将发生的局面",
        knownFacts: knownFacts.length > 0
          ? knownFacts
          : [`已知当前角色处境：${ch.currentState?.trim() || ch.role || "置身当前冲突"}`],
        misconceptions,
        hiddenSecrets,
        coreDesire: ch.innerNeed?.trim() || ch.outerGoal?.trim() || "保住珍视之人与自身筹码",
        greatestFear: ch.fear?.trim() || "失去掌控或被背叛",
        moralLine: ch.moralLine?.trim() || "不无故伤害无辜",
        availableResources: [],
        currentRelations: ownRelations,
      };
    });

    const publicSituationParts = [
      prevSummary?.summary?.trim()
        ? `第 ${prevSummary.chapter.order} 章前情摘要：${prevSummary.summary.trim()}`
        : "",
      targetChapter?.title || targetChapter?.expectation
        ? `即将进入第 ${atChapterOrder} 章《${targetChapter.title ?? `第 ${atChapterOrder} 章`}》${targetChapter.expectation ? `：${targetChapter.expectation}` : ""}`
        : `即将进入第 ${atChapterOrder} 章关键节点。`,
    ].filter(Boolean);
    const rounds = contract.launchInput.experimental.characterAgencyRounds ?? 1;

    const simulation = await (input.simulateDraft ?? simulateCharacterAgencyDraft)({
      novelId: contract.novelId,
      atChapterOrder,
      publicSituationSummary: publicSituationParts.join("\n"),
      characters: profiles,
      rounds,
      provider: modelPolicy.provider as LLMProvider,
      model: modelPolicy.model,
      taskId: context.runId,
      runId: context.runId,
      ...(input.chapterId ? { chapterId: input.chapterId } : {}),
      stage: "experimental_character_agency",
      entrypoint: "director_v2",
      ...(input.runModelCall ? { runModelCall: input.runModelCall } : {}),
    });

    const snapshot: DirectorCharacterAgencyDraftSnapshot = {
      status: "completed",
      atChapterOrder: simulation.atChapterOrder,
      triggerReason,
      ...triggerMeta,
      draftOnly: true,
      roundsExecuted: simulation.roundsExecuted,
      totalModelCalls: simulation.totalModelCalls,
      isolatedCharactersCount: simulation.isolatedCharactersCount,
      droppedExcessCharacterIds: simulation.droppedExcessCharacterIds,
      turns: simulation.turns,
      detectedCollisions: simulation.detectedCollisions,
      generatedAt,
    };
    await safeAppendExperimentalEvent(eventLog, {
      runId: context.runId,
      type: "experimental_character_agency_draft",
      payload: snapshot,
    }, "D8");
    return snapshot;
  } catch (error) {
    if (error instanceof ProductionVersionConflictError || error instanceof ProductionSnapshotConflictError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[director-v2][D8] character agency draft failed, continuing without interrupting main chain", {
      runId: context.runId,
      novelId: contract.novelId,
      atChapterOrder,
      error: message,
    });
    const failed: DirectorCharacterAgencyDraftSnapshot = {
      status: "failed",
      atChapterOrder,
      triggerReason,
      ...triggerMeta,
      draftOnly: true,
      roundsExecuted: 0,
      totalModelCalls: 0,
      isolatedCharactersCount: 0,
      droppedExcessCharacterIds: [],
      turns: [],
      detectedCollisions: [],
      error: message,
      generatedAt,
    };
    await safeAppendExperimentalEvent(eventLog, {
      runId: context.runId,
      type: "experimental_character_agency_draft",
      payload: failed,
    }, "D8");
    return failed;
  }
}
