import type { Prisma, PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import {
  BOOK_OPENING_TRIAL_LIMITS,
  bookOpeningTrialPreferenceSchema,
  bookOpeningTrialScenePayloadSchema,
  type BookOpeningBrief,
  type BookOpeningTrialPacing,
  type BookOpeningTrialPov,
  type BookOpeningTrialPreference,
  type BookOpeningTrialScene,
  type BookOpeningTrialScenePayload,
  type CreateBookOpeningTrialSceneInput,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import { z } from "zod";
import { runWithLlmUsageTracking } from "../../../llm/usageTracking";
import { AppError } from "../../../middleware/errorHandler";
import { AgentConversationStore, agentReplyLive } from "../../../modules/agentConversation";
import { artifactContentHash } from "../../../modules/director";
import { resolveDefaultLlmRequestTimeoutMs } from "../../../llm/invokeTimeout";
import { streamStructuredPrompt } from "../../../prompting/core/promptRunner";
import { runBookOpeningObservedTurn } from "./turnTelemetry";
import {
  bookOpeningTrialScenePrompt,
  type BookOpeningTrialSceneRawOutput,
} from "../../../prompting/prompts/novel/director/bookOpeningTrialScene.prompt";
import { getLLMSelectionSettings } from "../../../services/settings/LLMSelectionSettingsService";
import { resolvePreBookAssistantAuthorMemoryText } from "../../../services/novel/personalization";
import {
  clampOpeningText,
  formatBookOpeningTurnFailure,
  isOpeningBriefLaunchable,
  renderCurrentBriefText,
} from "./brief";

export function bookOpeningTrialScopeKey(sessionId: string): string {
  return JSON.stringify(["director-book-opening-trial", sessionId]);
}

const trialRequestMetaSchema = z.object({
  scenePrompt: z.string().default(""),
  pov: z.enum(["first_person", "third_limited", "third_omniscient"]).default("third_limited"),
  pacing: z.enum(["fast_hook", "balanced", "slow_burn"]).default("balanced"),
  toneNote: z.string().default(""),
  targetWords: z.number().int().min(BOOK_OPENING_TRIAL_LIMITS.minTargetWords).max(BOOK_OPENING_TRIAL_LIMITS.maxTargetWords).default(BOOK_OPENING_TRIAL_LIMITS.defaultTargetWords),
  writingLanguage: z.enum(["zh-CN", "en"]).default("zh-CN"),
});

type TrialRequestMeta = z.infer<typeof trialRequestMetaSchema>;

export function countTrialSceneWords(prose: string, writingLanguage: WritingLanguage): number {
  const trimmed = prose.trim();
  if (!trimmed) return 0;
  if (writingLanguage === "en") {
    return trimmed.split(/\s+/).filter(Boolean).length;
  }
  return Array.from(trimmed.replace(/\s+/g, "")).length;
}

function serializeTrialRequestMeta(meta: TrialRequestMeta): string {
  return JSON.stringify(meta);
}

function parseTrialRequestMeta(raw: string | null | undefined): TrialRequestMeta {
  if (!raw?.trim()) {
    return trialRequestMetaSchema.parse({});
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    const result = trialRequestMetaSchema.safeParse(parsed);
    if (result.success) return result.data;
  } catch {
    // Fall back to defaults for malformed request metadata
  }
  return trialRequestMetaSchema.parse({});
}

export function buildTrialScenePayload(input: {
  meta: TrialRequestMeta;
  rawOutput: BookOpeningTrialSceneRawOutput;
  adopted?: boolean;
  adoptedAt?: string | null;
}): BookOpeningTrialScenePayload {
  const prose = clampOpeningText(input.rawOutput.prose, BOOK_OPENING_TRIAL_LIMITS.prose, true);
  return bookOpeningTrialScenePayloadSchema.parse({
    scenePrompt: clampOpeningText(input.meta.scenePrompt, BOOK_OPENING_TRIAL_LIMITS.scenePrompt),
    pov: input.meta.pov,
    pacing: input.meta.pacing,
    toneNote: clampOpeningText(input.meta.toneNote, BOOK_OPENING_TRIAL_LIMITS.toneNote),
    targetWords: input.meta.targetWords,
    writingLanguage: input.meta.writingLanguage,
    sceneTitle: clampOpeningText(input.rawOutput.sceneTitle, BOOK_OPENING_TRIAL_LIMITS.sceneTitle),
    prose,
    wordCount: countTrialSceneWords(prose, input.meta.writingLanguage),
    voiceSummary: clampOpeningText(input.rawOutput.voiceSummary, BOOK_OPENING_TRIAL_LIMITS.voiceSummary, true),
    pacingSummary: clampOpeningText(input.rawOutput.pacingSummary, BOOK_OPENING_TRIAL_LIMITS.pacingSummary, true),
    directionNote: clampOpeningText(input.rawOutput.directionNote, BOOK_OPENING_TRIAL_LIMITS.directionNote, true),
    adopted: Boolean(input.adopted),
    adoptedAt: input.adoptedAt ?? null,
  });
}

export function parseTrialScenePayload(
  rawPayloadJson: string | null | undefined,
  rawRequestText?: string | null,
): BookOpeningTrialScenePayload {
  const fallbackMeta = parseTrialRequestMeta(rawRequestText);
  if (rawPayloadJson?.trim()) {
    try {
      const parsed = JSON.parse(rawPayloadJson) as unknown;
      const result = bookOpeningTrialScenePayloadSchema.safeParse(parsed);
      if (result.success) {
        return result.data;
      }
    } catch {
      // Fall back to request metadata when payload JSON is absent or malformed
    }
  }
  return bookOpeningTrialScenePayloadSchema.parse({
    ...fallbackMeta,
    sceneTitle: "",
    prose: "",
    wordCount: 0,
    voiceSummary: "",
    pacingSummary: "",
    directionNote: "",
    adopted: false,
    adoptedAt: null,
  });
}

export function toTrialPreference(scene: BookOpeningTrialScene): BookOpeningTrialPreference {
  return bookOpeningTrialPreferenceSchema.parse({
    trialId: scene.id,
    sceneTitle: scene.payload.sceneTitle,
    pov: scene.payload.pov,
    pacing: scene.payload.pacing,
    toneNote: scene.payload.toneNote,
    voiceSummary: scene.payload.voiceSummary,
    pacingSummary: scene.payload.pacingSummary,
    directionNote: scene.payload.directionNote,
    adoptedAt: scene.payload.adoptedAt ?? scene.createdAt,
  });
}

export function labelTrialPov(pov: BookOpeningTrialPov, writingLanguage: WritingLanguage): string {
  if (writingLanguage === "en") {
    if (pov === "first_person") return "First-person POV";
    if (pov === "third_omniscient") return "Third-person omniscient POV";
    return "Close third-person limited POV";
  }
  if (pov === "first_person") return "第一人称视角";
  if (pov === "third_omniscient") return "第三人称全知视角";
  return "第三人称限知视角";
}

export function labelTrialPacing(pacing: BookOpeningTrialPacing, writingLanguage: WritingLanguage): string {
  if (writingLanguage === "en") {
    if (pacing === "fast_hook") return "Fast hook-driven pacing";
    if (pacing === "slow_burn") return "Slow-burn atmospheric pacing";
    return "Balanced pacing";
  }
  if (pacing === "fast_hook") return "快节奏强钩子";
  if (pacing === "slow_burn") return "慢热重氛围";
  return "稳健均衡节奏";
}

/**
 * Formats the adopted pre-launch trial voice/pacing preference into a non-invasive
 * writing guideline for Director launch. Never turns the trial snippet into Chapter 1 prose.
 */
export function formatTrialPreferenceForLaunch(
  preference: BookOpeningTrialPreference,
  writingLanguage: WritingLanguage,
): { styleToneTags: string[]; ideaGuidanceLine: string } {
  const povLabel = labelTrialPov(preference.pov, writingLanguage);
  const pacingLabel = labelTrialPacing(preference.pacing, writingLanguage);
  const styleToneTags = [povLabel, pacingLabel, preference.toneNote.trim()].filter(Boolean);

  if (writingLanguage === "en") {
    const details = [
      `POV: ${povLabel}`,
      `Pacing: ${pacingLabel}`,
      preference.toneNote.trim() ? `Tone tweak: ${preference.toneNote.trim()}` : null,
      preference.voiceSummary.trim() ? `Voice feel: ${preference.voiceSummary.trim()}` : null,
      preference.pacingSummary.trim() ? `Pacing feel: ${preference.pacingSummary.trim()}` : null,
      preference.directionNote.trim() ? `Writing guidance: ${preference.directionNote.trim()}` : null,
    ].filter(Boolean);
    return {
      styleToneTags,
      ideaGuidanceLine: `Adopted Pre-Launch Trial Voice & Pacing Guide (style/POV reference only—do not force the trial snippet to become Chapter 1): ${details.join("; ")}`,
    };
  }

  const details = [
    `视角：${povLabel}`,
    `节奏：${pacingLabel}`,
    preference.toneNote.trim() ? `语气微调：${preference.toneNote.trim()}` : null,
    preference.voiceSummary.trim() ? `文风质感：${preference.voiceSummary.trim()}` : null,
    preference.pacingSummary.trim() ? `节奏手感：${preference.pacingSummary.trim()}` : null,
    preference.directionNote.trim() ? `写作定调：${preference.directionNote.trim()}` : null,
  ].filter(Boolean);
  return {
    styleToneTags,
    ideaGuidanceLine: `开篇试写定调参考（仅锁定叙事视角、语气与节奏，不直接占用正式第 1 章正文）：${details.join("；")}`,
  };
}

export async function listOpeningTrialScenes(
  db: PrismaClient,
  sessionId: string,
): Promise<{
  trialScenes: BookOpeningTrialScene[];
  adoptedTrialPreference: BookOpeningTrialPreference | null;
}> {
  const rows = await db.agentConversationTurn.findMany({
    where: { scopeKey: bookOpeningTrialScopeKey(sessionId) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 20,
  });

  const trialScenes: BookOpeningTrialScene[] = rows.map((row) => {
    const status = z.enum(["running", "completed", "failed", "interrupted"]).parse(row.status);
    const payload = parseTrialScenePayload(row.resultPayloadJson, row.requestText);
    return {
      id: row.id,
      status,
      createdAt: row.createdAt.toISOString(),
      errorMessage: status === "failed" || status === "interrupted" ? (row.replyText ?? null) : null,
      payload,
    };
  });

  const adoptedScene = trialScenes.find(
    (scene) => scene.status === "completed" && scene.payload.adopted,
  );
  const adoptedTrialPreference = adoptedScene ? toTrialPreference(adoptedScene) : null;

  return { trialScenes, adoptedTrialPreference };
}

async function pruneExcessCompletedTrialsInTx(
  tx: Prisma.TransactionClient,
  scopeKey: string,
): Promise<void> {
  const completedRows = await tx.agentConversationTurn.findMany({
    where: { scopeKey, status: "completed" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, resultPayloadJson: true, requestText: true },
  });
  if (completedRows.length <= BOOK_OPENING_TRIAL_LIMITS.maxStoredTrials) {
    return;
  }

  const keepIds = new Set<string>();
  for (const row of completedRows) {
    const payload = parseTrialScenePayload(row.resultPayloadJson, row.requestText);
    if (payload.adopted) {
      keepIds.add(row.id);
    }
  }
  for (const row of completedRows) {
    if (keepIds.size >= BOOK_OPENING_TRIAL_LIMITS.maxStoredTrials) {
      break;
    }
    keepIds.add(row.id);
  }

  const removableIds = completedRows
    .filter((row) => !keepIds.has(row.id))
    .map((row) => row.id);
  if (removableIds.length > 0) {
    await tx.agentConversationTurn.deleteMany({
      where: { scopeKey, id: { in: removableIds } },
    });
  }
}

export async function startOpeningTrialScene(params: {
  db: PrismaClient;
  store: AgentConversationStore;
  sessionId: string;
  brief: BookOpeningBrief;
  input: CreateBookOpeningTrialSceneInput;
}): Promise<{ trialId: string }> {
  const { db, store, sessionId, brief, input } = params;
  if (!isOpeningBriefLaunchable(brief)) {
    throw new AppError("开书方案还缺少书名或一句话故事核心，请先和 AI 聊一轮后再试写场景。", 400, { uiMessage: { key: "serviceErrors:theProposalNeedsATitleOrAOneSentencePremiseDiscuss" } });
  }

  const selection = await getLLMSelectionSettings(db, { taskType: "writer" });
  const provider = (input.provider ?? selection?.provider) as LLMProvider | undefined;
  const model = input.model ?? selection?.model;
  if (!provider || !model) {
    throw new AppError("请先在模型设置中选择可用模型，再开始试写一场戏。", 400, { uiMessage: { key: "serviceErrors:chooseAnAvailableModelInSettingsBeforeDraftingASample" } });
  }

  const writingLanguage: WritingLanguage = input.writingLanguage ?? brief.writingLanguage ?? "zh-CN";
  const meta: TrialRequestMeta = {
    scenePrompt: clampOpeningText(input.scenePrompt, BOOK_OPENING_TRIAL_LIMITS.scenePrompt),
    pov: input.pov,
    pacing: input.pacing,
    toneNote: clampOpeningText(input.toneNote, BOOK_OPENING_TRIAL_LIMITS.toneNote),
    targetWords: input.targetWords,
    writingLanguage,
  };

  const scopeKey = bookOpeningTrialScopeKey(sessionId);
  const existing = await listOpeningTrialScenes(db, sessionId);
  const previousTrialSummaries = existing.trialScenes
    .filter((scene) => scene.status === "completed")
    .slice(0, 3)
    .map((scene) => [
      scene.payload.sceneTitle || "未命名场景",
      labelTrialPov(scene.payload.pov, writingLanguage),
      labelTrialPacing(scene.payload.pacing, writingLanguage),
      scene.payload.voiceSummary,
    ].filter(Boolean).join(" · "));

  const briefText = renderCurrentBriefText(brief, writingLanguage);
  const contextVersion = artifactContentHash([
    sessionId,
    brief.workingTitle,
    brief.logline,
    meta.pov,
    meta.pacing,
    meta.toneNote,
    meta.scenePrompt,
    meta.targetWords,
    writingLanguage,
  ]);
  const progressLabel = writingLanguage === "en"
    ? "Drafting an isolated trial scene to test your story's voice and pacing…"
    : "正在隔离试写区试写一场关键戏，验证人称、语气与节奏…";

  const { turnId } = await store.startReply(
    {
      scopeKey,
      requestId: input.requestId,
      requestText: serializeTrialRequestMeta(meta),
      contextVersion,
    },
    async (signal) => {
      await agentReplyLive.during(input.requestId, progressLabel, true, (itemKey) =>
        runBookOpeningObservedTurn(
          { sessionId, turnId: input.requestId, kind: "trial", signal, provider, model },
          () => runWithLlmUsageTracking({ stage: "book_opening_trial_scene" }, async () => {
            const authorMemoryText = await resolvePreBookAssistantAuthorMemoryText({
              db,
              writingLanguage,
              genreName: brief.genreName || null,
              allowedKinds: ["taste", "craft"],
              includeGenreTaggedWhenGenreUnknown: false,
            });
            const streamed = await streamStructuredPrompt({
              asset: bookOpeningTrialScenePrompt,
              promptInput: {
                briefText,
                authorMemoryText: authorMemoryText || undefined,
                scenePrompt: meta.scenePrompt || undefined,
                pov: meta.pov,
                pacing: meta.pacing,
                toneNote: meta.toneNote || undefined,
                targetWords: meta.targetWords,
                previousTrialSummaries: previousTrialSummaries.length > 0 ? previousTrialSummaries : undefined,
              },
              options: {
                writingLanguage,
                provider,
                model,
                reasoningEnabled: input.reasoningEnabled ?? false,
                temperature: 0.72,
                timeoutMs: resolveDefaultLlmRequestTimeoutMs(),
                signal,
                stage: "book_opening_trial_scene",
                taskId: sessionId,
                itemKey,
                scope: "book_opening_trial_scene",
                entrypoint: "director_next",
              },
            });
            for await (const _ of streamed.stream) {
              // Drain stream so llmLiveBroker emits live prose deltas.
            }
            const result = await streamed.complete;
            const payload = buildTrialScenePayload({
              meta,
              rawOutput: result.output,
              adopted: false,
              adoptedAt: null,
            });

            await db.$transaction(async (tx) => {
              await AgentConversationStore.complete(
                tx,
                scopeKey,
                input.requestId,
                input.requestId,
                payload.prose,
                JSON.stringify(payload),
              );
              await pruneExcessCompletedTrialsInTx(tx, scopeKey);
            });
          }),
        ),
      );
    },
    (error) => {
      console.error("[book-opening-trial] generation failed", {
        sessionId,
        requestId: input.requestId,
        error,
      });
      return formatBookOpeningTurnFailure(error, writingLanguage);
    },
  );

  return { trialId: turnId };
}

export async function adoptOpeningTrialScene(
  db: PrismaClient,
  sessionId: string,
  trialId: string,
): Promise<BookOpeningTrialPreference> {
  const scopeKey = bookOpeningTrialScopeKey(sessionId);
  const nowIso = new Date().toISOString();

  return db.$transaction(async (tx) => {
    const rows = await tx.agentConversationTurn.findMany({
      where: { scopeKey },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const target = rows.find((row) => row.id === trialId);
    if (!target) {
      throw new AppError("找不到这条试写记录，可能已被清理。", 404, { uiMessage: { key: "serviceErrors:thisSampleMayHaveBeenRemoved" } });
    }
    if (target.status !== "completed") {
      throw new AppError("请等待这条试写完成后再采用它的口吻与方向。", 400, { uiMessage: { key: "serviceErrors:waitForTheSampleToFinishBeforeAdoptingItsVoice" } });
    }

    let adoptedPreference: BookOpeningTrialPreference | null = null;
    for (const row of rows) {
      const parsed = parseTrialScenePayload(row.resultPayloadJson, row.requestText);
      const isTarget = row.id === trialId;
      if (isTarget) {
        const updatedPayload: BookOpeningTrialScenePayload = {
          ...parsed,
          adopted: true,
          adoptedAt: nowIso,
        };
        await tx.agentConversationTurn.update({
          where: { id: row.id },
          data: { resultPayloadJson: JSON.stringify(updatedPayload) },
        });
        adoptedPreference = toTrialPreference({
          id: row.id,
          status: "completed",
          createdAt: row.createdAt.toISOString(),
          errorMessage: null,
          payload: updatedPayload,
        });
      } else if (parsed.adopted) {
        const clearedPayload: BookOpeningTrialScenePayload = {
          ...parsed,
          adopted: false,
          adoptedAt: null,
        };
        await tx.agentConversationTurn.update({
          where: { id: row.id },
          data: { resultPayloadJson: JSON.stringify(clearedPayload) },
        });
      }
    }

    if (!adoptedPreference) {
      throw new AppError("采用试写定调失败，请刷新重试。", 500, { uiMessage: { key: "serviceErrors:couldntAdoptTheSamplesToneRefreshAndTryAgain" } });
    }
    return adoptedPreference;
  });
}

export async function clearAdoptedOpeningTrialScene(
  db: PrismaClient,
  sessionId: string,
): Promise<void> {
  const scopeKey = bookOpeningTrialScopeKey(sessionId);
  await db.$transaction(async (tx) => {
    const rows = await tx.agentConversationTurn.findMany({
      where: { scopeKey, status: "completed" },
    });
    for (const row of rows) {
      const parsed = parseTrialScenePayload(row.resultPayloadJson, row.requestText);
      if (!parsed.adopted) continue;
      const clearedPayload: BookOpeningTrialScenePayload = {
        ...parsed,
        adopted: false,
        adoptedAt: null,
      };
      await tx.agentConversationTurn.update({
        where: { id: row.id },
        data: { resultPayloadJson: JSON.stringify(clearedPayload) },
      });
    }
  });
}

export async function deleteOpeningTrialScene(
  db: PrismaClient,
  sessionId: string,
  trialId: string,
): Promise<void> {
  const scopeKey = bookOpeningTrialScopeKey(sessionId);
  const existing = await db.agentConversationTurn.findFirst({
    where: { scopeKey, id: trialId },
    select: { id: true, status: true },
  });
  if (!existing) {
    return;
  }
  if (existing.status === "running") {
    agentReplyLive.end(trialId);
  }
  await db.agentConversationTurn.deleteMany({
    where: { scopeKey, id: trialId },
  });
}

export async function discardAllOpeningTrialScenes(
  db: PrismaClient,
  sessionId: string,
): Promise<void> {
  const scopeKey = bookOpeningTrialScopeKey(sessionId);
  const runningRows = await db.agentConversationTurn.findMany({
    where: { scopeKey, status: "running" },
    select: { id: true },
  });
  for (const row of runningRows) {
    agentReplyLive.end(row.id);
  }
  await db.agentConversationTurn.deleteMany({
    where: { scopeKey },
  });
}
