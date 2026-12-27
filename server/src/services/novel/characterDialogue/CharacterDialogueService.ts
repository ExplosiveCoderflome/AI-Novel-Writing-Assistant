import type {
  CharacterDialogueInfluence,
  CharacterDialogueInfluenceActivateInput,
  CharacterDialogueInfluenceAssessmentStatus,
  CharacterDialogueInfluenceDismissInput,
  CharacterDialogueInfluenceScopeCheck,
  CharacterDialogueSession,
  CharacterDialogueTurn,
  CharacterDialogueTurnResult,
} from "@ai-novel/shared/types/characterDialogue";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  buildCharacterConversationContextBlocks,
  buildCharacterInfluenceEvalContextBlocks,
  characterConversationInfluenceEvalPrompt,
  characterConversationReplyPrompt,
} from "../../../prompting/prompts/character/characterConversation.prompts";
import type { CharacterConversationInfluenceDraft } from "../../../prompting/prompts/character/characterConversation.promptSchemas";
import { StyleBindingService } from "../../styleEngine/StyleBindingService";
import {
  decodeInfluenceEvidencePayload,
  decodeInfluenceResolutionPayload,
  encodeInfluenceEvidencePayload,
  type StoredInfluenceEvidenceMetadata,
} from "./influenceMetadata";
import { findRecentNonEmptyChapters } from "../runtime/nonEmptyChapterQuery";
import { checkCharacterDialogueInfluenceScope, readInfluenceProgress } from "./influenceScope";
import {
  buildCharacterVoiceContextBlock,
  extractAttributedVoiceQuotesFromEvidence,
  type AttributedCharacterDialogueSample,
} from "./voiceContext";
import { loadHistoricalDialoguePromptContext } from "./historicalContext";

type DialogueOptions = {
  provider?: any;
  model?: string;
  temperature?: number;
  asOfChapter?: number;
};

type DialogueTurnRow = { id?: string; role: string; content: string; createdAt?: Date | string };

type DialogueSessionRow = {
  id: string;
  novelId: string;
  characterId: string;
  sourceMindSnapshotId: string | null;
  status: string;
  turns: Array<{ id: string; role: string; content: string; createdAt: Date }>;
  influences: Array<DialogueInfluenceRow>;
  createdAt: Date;
  updatedAt: Date;
};

type DialogueInfluenceRow = {
  id: string;
  sessionId: string;
  novelId: string;
  characterId: string;
  sourceMindSnapshotId: string | null;
  summary: string;
  behaviorGuidance: string;
  emotionalGuidance: string | null;
  relationTension: string | null;
  evidenceJson: string;
  confidence: number | null;
  targetStartChapterOrder: number;
  targetEndChapterOrder: number;
  status: string;
  activatedAt: Date | null;
  appliedAt: Date | null;
  resolvedChapterId: string | null;
  resolutionEvidenceJson: string;
  createdAt: Date;
  updatedAt: Date;
};

const RECENT_HISTORY_QUERY_LIMIT = 16;
const RECENT_HISTORY_PROMPT_TURNS = 12;

function compact(value: string | null | undefined, fallback = ""): string {
  return String(value ?? "").replace(/\s+/g, " ").trim() || fallback;
}

function optionalText(value: string | null | undefined): string | null {
  const normalized = compact(value);
  return normalized || null;
}

function parseStringArray(value: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(value ?? "[]");
    return Array.isArray(parsed)
      ? parsed.map((item) => compact(String(item))).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function turnTimestampMs(value: Date | string | undefined): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function roleOrderWeight(role: string): number {
  return role === "author" ? 0 : 1;
}

/**
 * Deterministically orders turns chronologically even when author and character rows share a timestamp.
 */
export function sortDialogueTurnsChronologically<T extends DialogueTurnRow>(turns: readonly T[]): T[] {
  return turns
    .map((turn, index) => ({ turn, index }))
    .sort((left, right) => {
      const timeDiff = turnTimestampMs(left.turn.createdAt) - turnTimestampMs(right.turn.createdAt);
      if (timeDiff !== 0) return timeDiff;
      const roleDiff = roleOrderWeight(left.turn.role) - roleOrderWeight(right.turn.role);
      if (roleDiff !== 0) return roleDiff;
      const leftId = left.turn.id ?? "";
      const rightId = right.turn.id ?? "";
      if (leftId && rightId && leftId !== rightId) {
        return leftId.localeCompare(rightId);
      }
      return left.index - right.index;
    })
    .map(({ turn }) => turn);
}

/**
 * Selects the latest turns (preferring complete author+character pairs) and formats them in chronological order.
 */
export function selectRecentDialogueTurns<T extends DialogueTurnRow>(
  turns: readonly T[],
  maxTurns = RECENT_HISTORY_PROMPT_TURNS,
): T[] {
  if (maxTurns <= 0 || turns.length === 0) return [];
  const chronological = sortDialogueTurnsChronologically(turns);
  const sliced = chronological.slice(-maxTurns);
  if (sliced.length > 1 && sliced[0].role === "character" && chronological.length > maxTurns) {
    return sliced.slice(1);
  }
  return sliced;
}

export function formatRecentDialogueHistory(
  turns: readonly DialogueTurnRow[],
  characterName: string,
  maxTurns = RECENT_HISTORY_PROMPT_TURNS,
): string {
  const recent = selectRecentDialogueTurns(turns, maxTurns);
  let round = 0;
  return recent
    .map((turn) => {
      if (turn.role === "author" || round === 0) {
        round += 1;
      }
      const speaker = turn.role === "author" ? "对方" : characterName;
      return `[第${round}轮] ${speaker}：${compact(turn.content)}`;
    })
    .join("\n");
}

function serializeTurn(row: { id: string; role: string; content: string; createdAt: Date }): CharacterDialogueTurn {
  return {
    id: row.id,
    role: row.role as CharacterDialogueTurn["role"],
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  };
}

function serializeInfluence(row: DialogueInfluenceRow): CharacterDialogueInfluence {
  const decodedEvidence = decodeInfluenceEvidencePayload(row.evidenceJson);
  const decodedResolution = decodeInfluenceResolutionPayload(row.resolutionEvidenceJson);
  return {
    id: row.id,
    sessionId: row.sessionId,
    novelId: row.novelId,
    characterId: row.characterId,
    sourceMindSnapshotId: row.sourceMindSnapshotId,
    summary: row.summary,
    behaviorGuidance: row.behaviorGuidance,
    emotionalGuidance: row.emotionalGuidance,
    relationTension: row.relationTension,
    ...(decodedEvidence.meta.impactTier ? { impactTier: decodedEvidence.meta.impactTier } : {}),
    ...(decodedEvidence.meta.mediumTermRelationFocus ? { mediumTermRelationFocus: decodedEvidence.meta.mediumTermRelationFocus } : {}),
    ...(decodedEvidence.meta.mediumTermStageGoal ? { mediumTermStageGoal: decodedEvidence.meta.mediumTermStageGoal } : {}),
    ...(decodedEvidence.meta.longTermBookEditPrompt ? { longTermBookEditPrompt: decodedEvidence.meta.longTermBookEditPrompt } : {}),
    ...(decodedEvidence.meta.sourceAuthorTurnId ? { sourceAuthorTurnId: decodedEvidence.meta.sourceAuthorTurnId } : {}),
    ...(decodedEvidence.meta.sourceCharacterTurnId ? { sourceCharacterTurnId: decodedEvidence.meta.sourceCharacterTurnId } : {}),
    ...(decodedEvidence.meta.sourceAuthorQuote ? { sourceAuthorQuote: decodedEvidence.meta.sourceAuthorQuote } : {}),
    ...(decodedEvidence.meta.sourceCharacterQuote ? { sourceCharacterQuote: decodedEvidence.meta.sourceCharacterQuote } : {}),
    evidence: decodedEvidence.evidence,
    confidence: row.confidence,
    targetStartChapterOrder: row.targetStartChapterOrder,
    targetEndChapterOrder: row.targetEndChapterOrder,
    status: row.status as CharacterDialogueInfluence["status"],
    activatedAt: row.activatedAt?.toISOString() ?? null,
    appliedAt: row.appliedAt?.toISOString() ?? null,
    resolvedChapterId: row.resolvedChapterId,
    resolutionEvidence: decodedResolution.quotes,
    ...(decodedResolution.unappliedReason ? { unappliedReason: decodedResolution.unappliedReason } : {}),
    ...(decodedResolution.deferredChapterOrder ? { deferredChapterOrder: decodedResolution.deferredChapterOrder } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeSession(
  row: DialogueSessionRow,
  pendingRows?: readonly DialogueInfluenceRow[],
): CharacterDialogueSession {
  const orderedTurns = sortDialogueTurnsChronologically(row.turns);
  const serializedInfluences = row.influences.map(serializeInfluence);
  const pendingInfluences = (pendingRows ?? row.influences.filter((item) => item.status === "draft"))
    .filter((item) => item.status === "draft")
    .map(serializeInfluence);
  return {
    id: row.id,
    novelId: row.novelId,
    characterId: row.characterId,
    sourceMindSnapshotId: row.sourceMindSnapshotId,
    status: row.status as CharacterDialogueSession["status"],
    turns: orderedTurns.map(serializeTurn),
    latestInfluence: serializedInfluences[0] ?? null,
    pendingInfluences,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function draftData(
  draft: CharacterConversationInfluenceDraft,
  sourceTrace?: {
    sourceAuthorTurnId?: string | null;
    sourceCharacterTurnId?: string | null;
    sourceAuthorQuote?: string | null;
    sourceCharacterQuote?: string | null;
  },
) {
  if (!draft) {
    return null;
  }
  const meta: StoredInfluenceEvidenceMetadata = {
    impactTier: draft.impactTier ?? "short_term",
    mediumTermRelationFocus: optionalText(draft.mediumTermRelationFocus),
    mediumTermStageGoal: optionalText(draft.mediumTermStageGoal),
    longTermBookEditPrompt: optionalText(draft.longTermBookEditPrompt),
    sourceAuthorTurnId: sourceTrace?.sourceAuthorTurnId ?? null,
    sourceCharacterTurnId: sourceTrace?.sourceCharacterTurnId ?? null,
    sourceAuthorQuote: optionalText(sourceTrace?.sourceAuthorQuote),
    sourceCharacterQuote: optionalText(sourceTrace?.sourceCharacterQuote),
  };
  return {
    summary: draft.summary,
    behaviorGuidance: draft.behaviorGuidance,
    emotionalGuidance: optionalText(draft.emotionalGuidance),
    relationTension: optionalText(draft.relationTension),
    evidenceJson: encodeInfluenceEvidencePayload(draft.evidence, meta),
    confidence: draft.confidence,
  };
}

export class CharacterDialogueService {
  private static readonly inFlightEvaluations = new Map<string, Promise<CharacterDialogueTurnResult>>();

  private async findExistingInfluenceForTurn(
    sessionId: string,
    sourceCharacterTurnId: string,
    db: { characterDialogueInfluence?: typeof prisma.characterDialogueInfluence } = prisma,
  ): Promise<DialogueInfluenceRow | null> {
    if (typeof db.characterDialogueInfluence?.findMany !== "function") {
      return null;
    }
    const rows = await db.characterDialogueInfluence.findMany({
      where: { sessionId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const matched = (rows as DialogueInfluenceRow[]).find((row) => {
      const decoded = decodeInfluenceEvidencePayload(row.evidenceJson);
      return decoded.meta.sourceCharacterTurnId === sourceCharacterTurnId;
    });
    return matched ?? null;
  }

  async getActiveSession(novelId: string, characterId: string): Promise<CharacterDialogueSession | null> {
    await this.expireEndedInfluences(novelId, characterId);
    const row = await prisma.characterDialogueSession.findFirst({
      where: { novelId, characterId, status: "active" },
      orderBy: { updatedAt: "desc" },
      include: this.sessionInclude(),
    });
    if (!row) return null;
    const pendingRows = await this.loadPendingInfluences(row.id, row.influences as DialogueInfluenceRow[]);
    return serializeSession(row as DialogueSessionRow, pendingRows);
  }

  async startSession(novelId: string, characterId: string): Promise<CharacterDialogueSession> {
    const [character, mind] = await Promise.all([
      prisma.character.findFirst({ where: { id: characterId, novelId }, select: { id: true } }),
      this.findCurrentMind(novelId, characterId),
    ]);
    if (!character) {
      throw new AppError("当前小说中没有找到这个角色。", 404, { uiMessage: { key: "serviceErrors:characterNotFoundInThisBook" } });
    }
    const row = await prisma.$transaction(async (tx) => {
      await tx.characterDialogueSession.updateMany({
        where: { novelId, characterId, status: "active" },
        data: { status: "archived" },
      });
      return tx.characterDialogueSession.create({
        data: { novelId, characterId, sourceMindSnapshotId: mind?.id ?? null, status: "active" },
        include: this.sessionInclude(),
      });
    });
    return serializeSession(row as DialogueSessionRow, []);
  }

  async sendTurn(
    novelId: string,
    characterId: string,
    sessionId: string,
    message: string,
    options: DialogueOptions & { deferInfluenceEvaluation?: boolean } = {},
  ): Promise<CharacterDialogueTurnResult> {
    const authorMessage = compact(message);
    if (!authorMessage || authorMessage.length > 800) {
      throw new Error("每次想对角色说的话请控制在 800 字以内。");
    }
    await this.expireEndedInfluences(novelId, characterId);
    const session = await prisma.characterDialogueSession.findFirst({
      where: { id: sessionId, novelId, characterId, status: "active" },
      include: {
        turns: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: RECENT_HISTORY_QUERY_LIMIT,
        },
      },
    });
    if (!session) {
      throw new Error("没有找到可继续的角色对话，请重新开始一段谈话。");
    }
    const context = await this.loadPromptContext(novelId, characterId, session.turns, options.asOfChapter);
    const replyResult = await runStructuredPrompt({
      asset: characterConversationReplyPrompt,
      promptInput: { characterName: context.characterName },
      contextBlocks: buildCharacterConversationContextBlocks({
        subject: `${context.target}\n${context.mind}`,
        boundaries: context.facts,
        voice: context.voice,
        authorMessage,
        authorPromptPrefix: "对方刚刚对你说：",
        situation: [context.relations, context.recentEvents].filter(Boolean).join("\n\n"),
        history: context.history,
      }),
      options: {
        provider: options.provider,
        model: options.model,
        temperature: options.temperature ?? 0.8,
        novelId,
        stage: "character_dialogue",
        entrypoint: "dialogue_reply",
      },
    });
    const characterReply = replyResult.output.characterReply;
    const uncertainty = optionalText(replyResult.output.uncertainty);

    // Persist the conversation turns immediately with deterministic IDs so concurrent turns never cross-bind.
    const authorCreatedAt = new Date();
    const characterCreatedAt = new Date(authorCreatedAt.getTime() + 1);
    const savedReply = await prisma.$transaction(async (tx) => {
      const createdAuthorTurn = await tx.characterDialogueTurn.create({
        data: { sessionId, role: "author", content: authorMessage, createdAt: authorCreatedAt },
      });
      const createdCharacterTurn = await tx.characterDialogueTurn.create({
        data: { sessionId, role: "character", content: characterReply, createdAt: characterCreatedAt },
      });
      const refreshed = await tx.characterDialogueSession.findUniqueOrThrow({
        where: { id: sessionId },
        include: this.sessionInclude(),
      });
      return { createdAuthorTurn, createdCharacterTurn, refreshed };
    });
    const savedCharacterTurn = serializeTurn(savedReply.createdCharacterTurn);

    // Optional immediate-reply mode: return the saved character reply immediately and let the caller
    // run independent influence evaluation asynchronously via retryInfluenceEvaluation({ turnId }).
    if (options.deferInfluenceEvaluation) {
      const pendingRows = await this.loadPendingInfluences(sessionId, savedReply.refreshed.influences as DialogueInfluenceRow[]);
      const serialized = serializeSession(savedReply.refreshed as DialogueSessionRow, pendingRows);
      const characterTurn = serialized.turns.find((turn) => turn.id === savedCharacterTurn.id) ?? savedCharacterTurn;
      return {
        session: serialized,
        characterTurn,
        influence: null,
        createdInfluenceId: null,
        influenceAssessmentStatus: "pending",
        uncertainty,
      };
    }

    return this.evaluateAndPersistTurnInfluence({
      novelId,
      characterId,
      sessionId,
      sessionRow: savedReply.refreshed as DialogueSessionRow,
      authorTurnId: savedReply.createdAuthorTurn.id,
      characterTurnId: savedReply.createdCharacterTurn.id,
      authorMessage,
      characterReply,
      fallbackCharacterTurn: savedCharacterTurn,
      entrypoint: "dialogue_influence_eval",
      uncertainty,
      options,
      loadContext: async () => context,
    });
  }

  /**
   * Shared in-flight coalesced & transactionally deduplicated influence evaluator
   * used by both initial sendTurn evaluation and retryInfluenceEvaluation.
   */
  private async evaluateAndPersistTurnInfluence(params: {
    novelId: string;
    characterId: string;
    sessionId: string;
    sessionRow: DialogueSessionRow;
    authorTurnId: string;
    characterTurnId: string;
    authorMessage: string;
    characterReply: string;
    fallbackCharacterTurn: CharacterDialogueTurn;
    entrypoint: "dialogue_influence_eval" | "dialogue_influence_eval_retry";
    uncertainty: string | null;
    options: DialogueOptions;
    loadContext: () => Promise<Awaited<ReturnType<CharacterDialogueService["loadPromptContext"]>>>;
  }): Promise<CharacterDialogueTurnResult> {
    const {
      novelId,
      characterId,
      sessionId,
      sessionRow,
      authorTurnId,
      characterTurnId,
      authorMessage,
      characterReply,
      fallbackCharacterTurn,
      entrypoint,
      uncertainty,
      options,
      loadContext,
    } = params;

    const inFlightKey = `${sessionId}:${characterTurnId}`;
    const existingInFlight = CharacterDialogueService.inFlightEvaluations.get(inFlightKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const runEval = (async (): Promise<CharacterDialogueTurnResult> => {
      const context = await loadContext();
      let evaluatedDraft: CharacterConversationInfluenceDraft = null;
      let influenceAssessmentStatus: CharacterDialogueInfluenceAssessmentStatus = "none";
      try {
        const evalResult = await runStructuredPrompt({
          asset: characterConversationInfluenceEvalPrompt,
          promptInput: { characterName: context.characterName },
          contextBlocks: buildCharacterInfluenceEvalContextBlocks({
            subject: `${context.target}\n${context.mind}`,
            boundaries: context.directorBoundaries,
            history: context.history,
            authorMessage,
            characterReply,
          }),
          options: {
            provider: options.provider,
            model: options.model,
            temperature: 0.25,
            novelId,
            stage: "character_dialogue",
            entrypoint,
          },
        });
        if (evalResult.output.shouldSuggest && evalResult.output.influenceDraft) {
          evaluatedDraft = evalResult.output.influenceDraft;
          influenceAssessmentStatus = "suggested";
        }
      } catch (error) {
        console.warn(`[characterDialogue] ${entrypoint} failed:`, error);
        evaluatedDraft = null;
        influenceAssessmentStatus = "failed";
      }

      let finalSessionRow: DialogueSessionRow = sessionRow;
      let createdInfluence: CharacterDialogueInfluence | null = null;
      const influenceData = draftData(evaluatedDraft, {
        sourceAuthorTurnId: authorTurnId,
        sourceCharacterTurnId: characterTurnId,
        sourceAuthorQuote: authorMessage,
        sourceCharacterQuote: characterReply,
      });
      if (influenceData) {
        const window = await this.resolveInfluenceWindow(novelId);
        const persisted = await prisma.$transaction(async (tx) => {
          const alreadyCreated = await this.findExistingInfluenceForTurn(sessionId, characterTurnId, tx);
          if (alreadyCreated) {
            if (alreadyCreated.status !== "draft" && entrypoint === "dialogue_influence_eval_retry") {
              throw new AppError("该轮对话已产生影响建议并已处理，无需重复评估。", 409, { uiMessage: { key: "serviceErrors:theSuggestionFromThisTurnWasAlreadyProcessedNoFurther" } });
            }
            const refreshed = await tx.characterDialogueSession.findUniqueOrThrow({
              where: { id: sessionId },
              include: this.sessionInclude(),
            });
            return { created: alreadyCreated, refreshed };
          }
          const created = await tx.characterDialogueInfluence.create({
            data: {
              novelId,
              characterId,
              sessionId,
              sourceMindSnapshotId: context.mindSnapshot?.id ?? null,
              ...influenceData,
              targetStartChapterOrder: window.start,
              targetEndChapterOrder: window.end,
              status: "draft",
            },
          });
          const refreshed = await tx.characterDialogueSession.findUniqueOrThrow({
            where: { id: sessionId },
            include: this.sessionInclude(),
          });
          return { created, refreshed };
        });
        createdInfluence = serializeInfluence(persisted.created as DialogueInfluenceRow);
        finalSessionRow = persisted.refreshed as DialogueSessionRow;
      }

      const pendingRows = await this.loadPendingInfluences(sessionId, finalSessionRow.influences);
      const serialized = serializeSession(finalSessionRow, pendingRows);
      const characterTurn = serialized.turns.find((t) => t.id === characterTurnId) ?? fallbackCharacterTurn;
      return {
        session: serialized,
        characterTurn,
        influence: createdInfluence,
        createdInfluenceId: createdInfluence?.id ?? null,
        influenceAssessmentStatus,
        uncertainty,
      };
    })();

    CharacterDialogueService.inFlightEvaluations.set(inFlightKey, runEval);
    try {
      return await runEval;
    } finally {
      CharacterDialogueService.inFlightEvaluations.delete(inFlightKey);
    }
  }

  /**
   * Retries director influence evaluation for an already-persisted turn pair without
   * regenerating or modifying the saved character reply.
   */
  async retryInfluenceEvaluation(
    novelId: string,
    characterId: string,
    sessionId: string,
    options: DialogueOptions & { turnId?: string } = {},
  ): Promise<CharacterDialogueTurnResult> {
    await this.expireEndedInfluences(novelId, characterId);
    const session = await prisma.characterDialogueSession.findFirst({
      where: { id: sessionId, novelId, characterId, status: "active" },
      include: this.sessionInclude(),
    });
    if (!session) {
      throw new AppError("没有找到可继续的角色对话，请重新开始一段谈话。", 404, { uiMessage: { key: "serviceErrors:noCharacterConversationIsAvailableToResumeStartANew" } });
    }
    const orderedTurns = sortDialogueTurnsChronologically(session.turns);
    let targetCharIdx = -1;
    if (options.turnId) {
      const normalizedTurnId = options.turnId.replace(/^legacy-/, "");
      targetCharIdx = orderedTurns.findIndex((turn) => turn.id === normalizedTurnId && turn.role === "character");
    } else {
      for (let i = orderedTurns.length - 1; i >= 0; i -= 1) {
        if (orderedTurns[i].role === "character") {
          targetCharIdx = i;
          break;
        }
      }
    }
    if (targetCharIdx < 0) {
      throw new AppError("当前对话还没有可供评估的角色回复。", 400, { uiMessage: { key: "serviceErrors:theresNoCharacterReplyToEvaluateYet" } });
    }
    const targetCharacterTurn = orderedTurns[targetCharIdx];
    let targetAuthorTurn = null as (typeof orderedTurns)[number] | null;
    for (let i = targetCharIdx - 1; i >= 0; i -= 1) {
      if (orderedTurns[i].role === "author") {
        targetAuthorTurn = orderedTurns[i];
        break;
      }
    }
    if (!targetAuthorTurn) {
      throw new AppError("找不到对应的作者发言轮次，无法重试评估。", 400, { uiMessage: { key: "serviceErrors:couldntFindTheAuthorsTurnToRetryTheEvaluation" } });
    }

    // Deduplicate across ALL statuses (draft/active/applied/dismissed/expired/superseded):
    // never create a second influence for a turn that already produced one.
    const existingForTurn = await this.findExistingInfluenceForTurn(sessionId, targetCharacterTurn.id);
    if (existingForTurn) {
      if (existingForTurn.status !== "draft") {
        throw new AppError("该轮对话已产生影响建议并已处理，无需重复评估。", 409, { uiMessage: { key: "serviceErrors:theSuggestionFromThisTurnWasAlreadyProcessedNoFurther" } });
      }
      const pendingRows = await this.loadPendingInfluences(sessionId, session.influences as DialogueInfluenceRow[]);
      const serialized = serializeSession(session as DialogueSessionRow, pendingRows);
      const characterTurn = serialized.turns.find((t) => t.id === targetCharacterTurn.id) ?? serializeTurn(targetCharacterTurn);
      return {
        session: serialized,
        characterTurn,
        influence: serializeInfluence(existingForTurn),
        createdInfluenceId: existingForTurn.id,
        influenceAssessmentStatus: "suggested",
        uncertainty: null,
      };
    }

    const priorTurns = orderedTurns.slice(0, Math.max(0, targetCharIdx - 1));
    return this.evaluateAndPersistTurnInfluence({
      novelId,
      characterId,
      sessionId,
      sessionRow: session as DialogueSessionRow,
      authorTurnId: targetAuthorTurn.id,
      characterTurnId: targetCharacterTurn.id,
      authorMessage: targetAuthorTurn.content,
      characterReply: targetCharacterTurn.content,
      fallbackCharacterTurn: serializeTurn(targetCharacterTurn),
      entrypoint: "dialogue_influence_eval_retry",
      uncertainty: null,
      options,
      loadContext: () => this.loadPromptContext(novelId, characterId, priorTurns, options.asOfChapter),
    });
  }

  async listCharacterInfluences(novelId: string, characterId: string): Promise<CharacterDialogueInfluence[]> {
    await this.expireEndedInfluences(novelId, characterId);
    const rows = await prisma.characterDialogueInfluence.findMany({
      where: { novelId, characterId },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      take: 24,
    });
    return rows.map((row) => serializeInfluence(row as DialogueInfluenceRow));
  }

  async checkInfluenceScope(
    novelId: string,
    characterId: string,
    sessionId: string,
    input: { influenceId?: string; targetStartChapterOrder?: number; targetEndChapterOrder?: number } = {},
  ): Promise<CharacterDialogueInfluenceScopeCheck> {
    const progress = await this.expireEndedInfluences(novelId, characterId);
    const draft = input.influenceId
      ? await prisma.characterDialogueInfluence.findFirst({
          where: { id: input.influenceId, novelId, characterId, sessionId },
        })
      : await prisma.characterDialogueInfluence.findFirst({
          where: { novelId, characterId, sessionId, status: { in: ["draft", "active"] } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
    const fallbackWindow = await this.resolveInfluenceWindow(novelId, progress);
    const start = input.targetStartChapterOrder ?? draft?.targetStartChapterOrder ?? fallbackWindow.start;
    const end = input.targetEndChapterOrder ?? draft?.targetEndChapterOrder ?? Math.max(start, fallbackWindow.end);
    if (start < 1 || end < start || end - start > 10) {
      throw new AppError("生效章节范围需为正整数，且跨度不超过 10 章。", 400, { uiMessage: { key: "serviceErrors:usePositiveWholeChapterNumbersAndARangeOfUp" } });
    }
    return checkCharacterDialogueInfluenceScope({
      progress,
      novelId,
      characterId,
      targetStartChapterOrder: start,
      targetEndChapterOrder: end,
      excludeInfluenceId: draft?.id ?? null,
      draftSummary: draft?.summary ?? null,
      behaviorGuidance: draft?.behaviorGuidance ?? null,
    });
  }

  async activateLatestDraftInfluence(
    novelId: string,
    characterId: string,
    sessionId: string,
    input: CharacterDialogueInfluenceActivateInput = {},
  ): Promise<CharacterDialogueInfluence> {
    const progress = await this.expireEndedInfluences(novelId, characterId);
    const draft = input.influenceId
      ? await prisma.characterDialogueInfluence.findFirst({
          where: { id: input.influenceId, novelId, characterId, sessionId },
        })
      : await prisma.characterDialogueInfluence.findFirst({
          where: { novelId, characterId, sessionId, status: "draft" },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
    if (!draft) {
      throw new AppError("这段谈话没有等待确认的角色行动倾向。", 404, { uiMessage: { key: "serviceErrors:noCharacterActionInThisConversationIsAwaitingConfirmation" } });
    }
    if (draft.status !== "draft") {
      throw new AppError("这条建议状态已变化，请刷新后查看最新状态。", 409, { uiMessage: { key: "serviceErrors:theSuggestionStatusChangedRefreshToSeeItsCurrentStatus" } });
    }
    const decodedMeta = decodeInfluenceEvidencePayload(draft.evidenceJson).meta;
    if (decodedMeta.impactTier === "long_term") {
      throw new AppError(
        "该建议涉及全书长期路线调整，请通过「转交 AI 改书」先预览跨阶段影响后再决定是否修改，不可直接作为短期章节提示激活。",
        409,
        { uiMessage: { key: "serviceErrors:thisSuggestionAffectsTheLongTermStorylinePreviewItsImpact" } },
      );
    }
    if (input.expectedUpdatedAt && draft.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw new AppError("这条建议已在其他窗口更新，请刷新后再确认。", 409, { uiMessage: { key: "serviceErrors:thisSuggestionChangedInAnotherWindowRefreshBeforeConfirming" } });
    }
    const start = input.targetStartChapterOrder ?? draft.targetStartChapterOrder;
    const end = input.targetEndChapterOrder ?? draft.targetEndChapterOrder;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end - start > 10) {
      throw new AppError("生效章节范围需为正整数，且跨度不超过 10 章。", 400, { uiMessage: { key: "serviceErrors:usePositiveWholeChapterNumbersAndARangeOfUp" } });
    }
    const scopeCheck = await checkCharacterDialogueInfluenceScope({
      progress,
      novelId,
      characterId,
      targetStartChapterOrder: start,
      targetEndChapterOrder: end,
      excludeInfluenceId: draft.id,
      draftSummary: draft.summary,
      behaviorGuidance: draft.behaviorGuidance,
    });
    if (scopeCheck.readiness === "window_passed") {
      throw new AppError(scopeCheck.guidanceMessage, 409);
    }
    const confirmedConflictSet = input.confirmedConflictIds ? new Set(input.confirmedConflictIds) : null;
    if (scopeCheck.conflictingInfluences.length > 0) {
      if (!input.confirmSupersede) {
        throw new AppError(
          `该范围与已生效的对话倾向重叠（${scopeCheck.conflictingInfluences[0].summary}），请确认替换后再应用。`,
          409,
          { uiMessage: { key: "serviceErrors:thisRangeOverlapsAnActiveCharacterInfluenceConfirmReplacementBefore", params: { value: String(scopeCheck.conflictingInfluences[0].summary) } } },
        );
      }
      if (
        confirmedConflictSet
        && scopeCheck.conflictingInfluences.some((item) => !confirmedConflictSet.has(item.id))
      ) {
        throw new AppError("目标范围的冲突建议已发生变化，请刷新核对后再确认替换。", 409, { uiMessage: { key: "serviceErrors:conflictingSuggestionsInTheTargetRangeChangedRefreshAndReview" } });
      }
    }
    const expectedUpdatedAtDate = input.expectedUpdatedAt ? new Date(input.expectedUpdatedAt) : null;
    if (expectedUpdatedAtDate && Number.isNaN(expectedUpdatedAtDate.getTime())) {
      throw new AppError("无效的建议版本时间，请刷新后再确认。", 400, { uiMessage: { key: "serviceErrors:invalidSuggestionTimestampRefreshBeforeConfirming" } });
    }
    const row = await prisma.$transaction(async (tx) => {
      let conflictIdsToSupersede: string[] | null = null;
      if (typeof tx.characterDialogueInfluence.findMany === "function") {
        const liveConflicts = await tx.characterDialogueInfluence.findMany({
          where: {
            novelId,
            characterId,
            id: { not: draft.id },
            status: "active",
            targetStartChapterOrder: { lte: end },
            targetEndChapterOrder: { gte: start },
          },
          select: { id: true, summary: true },
        });
        if (liveConflicts.length > 0) {
          if (!input.confirmSupersede) {
            throw new AppError(
              `该范围与已生效的对话倾向重叠（${liveConflicts[0].summary}），请确认替换后再应用。`,
              409,
              { uiMessage: { key: "serviceErrors:thisRangeOverlapsAnActiveCharacterInfluenceConfirmReplacementBefore", params: { value: String(liveConflicts[0].summary) } } },
            );
          }
          if (confirmedConflictSet && liveConflicts.some((item) => !confirmedConflictSet.has(item.id))) {
            throw new AppError("目标范围的冲突建议已发生变化，请刷新核对后再确认替换。", 409, { uiMessage: { key: "serviceErrors:conflictingSuggestionsInTheTargetRangeChangedRefreshAndReview" } });
          }
          conflictIdsToSupersede = confirmedConflictSet
            ? liveConflicts.map((item) => item.id).filter((id) => confirmedConflictSet.has(id))
            : liveConflicts.map((item) => item.id);
        } else {
          conflictIdsToSupersede = [];
        }
      }
      const claimed = await tx.characterDialogueInfluence.updateMany({
        where: {
          id: draft.id,
          novelId,
          characterId,
          sessionId,
          status: "draft",
          ...(expectedUpdatedAtDate ? { updatedAt: expectedUpdatedAtDate } : {}),
        },
        data: {
          targetStartChapterOrder: start,
          targetEndChapterOrder: end,
          status: "active",
          activatedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw new AppError("这条建议已在其他窗口更新或状态已变化，请刷新后再确认。", 409, { uiMessage: { key: "serviceErrors:thisSuggestionOrItsStatusChangedElsewhereRefreshBeforeConfirming" } });
      }
      if (conflictIdsToSupersede === null || conflictIdsToSupersede.length > 0) {
        await tx.characterDialogueInfluence.updateMany({
          where: {
            novelId,
            characterId,
            id: conflictIdsToSupersede
              ? { in: conflictIdsToSupersede, not: draft.id }
              : { not: draft.id },
            status: "active",
            targetStartChapterOrder: { lte: end },
            targetEndChapterOrder: { gte: start },
          },
          data: { status: "superseded" },
        });
      }
      const updated = await tx.characterDialogueInfluence.findFirst({
        where: { id: draft.id, novelId, characterId },
      });
      if (!updated) {
        throw new AppError("这条建议不存在，请刷新后重试。", 404, { uiMessage: { key: "serviceErrors:suggestionNotFoundRefreshAndTryAgain" } });
      }
      return updated;
    });
    return serializeInfluence(row as DialogueInfluenceRow);
  }

  async dismissLatestDraftInfluence(
    novelId: string,
    characterId: string,
    sessionId: string,
    input: CharacterDialogueInfluenceDismissInput = {},
  ): Promise<CharacterDialogueInfluence> {
    await this.expireEndedInfluences(novelId, characterId);
    const target = input.influenceId
      ? await prisma.characterDialogueInfluence.findFirst({
          where: { id: input.influenceId, novelId, characterId, sessionId },
        })
      : await prisma.characterDialogueInfluence.findFirst({
          where: { novelId, characterId, sessionId, status: "draft" },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
    if (!target) {
      throw new AppError("这段谈话没有待确认的角色行动倾向。", 404, { uiMessage: { key: "serviceErrors:thisConversationHasNoCharacterActionsAwaitingConfirmation" } });
    }
    if (target.status !== "draft") {
      throw new AppError("只有待确认的建议可以忽略；已生效的影响请在历史记录中单独撤回。", 409, { uiMessage: { key: "serviceErrors:onlyPendingSuggestionsCanBeDismissedWithdrawActiveChangesSeparately" } });
    }
    const expectedUpdatedAtDate = input.expectedUpdatedAt ? new Date(input.expectedUpdatedAt) : null;
    if (expectedUpdatedAtDate && Number.isNaN(expectedUpdatedAtDate.getTime())) {
      throw new AppError("无效的建议版本时间，请刷新后再操作。", 400, { uiMessage: { key: "serviceErrors:invalidSuggestionTimestampRefreshBeforeProceeding" } });
    }
    if (expectedUpdatedAtDate && target.updatedAt.getTime() !== expectedUpdatedAtDate.getTime()) {
      throw new AppError("这条建议已在其他窗口更新，请刷新后再操作。", 409, { uiMessage: { key: "serviceErrors:thisSuggestionChangedElsewhereRefreshBeforeProceeding" } });
    }
    const claimed = await prisma.characterDialogueInfluence.updateMany({
      where: {
        id: target.id,
        novelId,
        characterId,
        sessionId,
        status: "draft",
        ...(expectedUpdatedAtDate ? { updatedAt: expectedUpdatedAtDate } : {}),
      },
      data: { status: "dismissed" },
    });
    if (claimed.count !== 1) {
      throw new AppError("这条建议已在其他窗口更新或状态已变化，请刷新后再操作。", 409, { uiMessage: { key: "serviceErrors:thisSuggestionOrItsStatusChangedElsewhereRefreshBeforeProceeding" } });
    }
    const row = await prisma.characterDialogueInfluence.findFirst({
      where: { id: target.id, novelId, characterId },
    });
    if (!row) {
      throw new AppError("没有找到对应的角色对话影响记录。", 404, { uiMessage: { key: "serviceErrors:characterDialogueImpactRecordNotFound" } });
    }
    return serializeInfluence(row as DialogueInfluenceRow);
  }

  async withdrawInfluenceById(
    novelId: string,
    characterId: string,
    influenceId: string,
  ): Promise<CharacterDialogueInfluence> {
    await this.expireEndedInfluences(novelId, characterId);
    const target = await prisma.characterDialogueInfluence.findFirst({
      where: { id: influenceId, novelId, characterId },
    });
    if (!target) {
      throw new AppError("没有找到对应的角色对话影响记录。", 404, { uiMessage: { key: "serviceErrors:characterDialogueImpactRecordNotFound" } });
    }
    if (target.status !== "draft" && target.status !== "active") {
      throw new AppError("该条影响已体现或已结束，不能撤回；已写正文不会受影响，请查看对应章节变化报告。", 409, { uiMessage: { key: "serviceErrors:thisImpactHasAlreadyTakenEffectOrEndedAndCant" } });
    }
    const claimed = await prisma.characterDialogueInfluence.updateMany({
      where: {
        id: target.id,
        novelId,
        characterId,
        status: { in: ["draft", "active"] },
      },
      data: { status: "dismissed" },
    });
    if (claimed.count !== 1) {
      throw new AppError("该条影响已体现或已结束，不能撤回；已写正文不会受影响，请查看对应章节变化报告。", 409, { uiMessage: { key: "serviceErrors:thisImpactHasAlreadyTakenEffectOrEndedAndCant" } });
    }
    const row = await prisma.characterDialogueInfluence.findFirst({
      where: { id: target.id, novelId, characterId },
    });
    if (!row) {
      throw new AppError("没有找到对应的角色对话影响记录。", 404, { uiMessage: { key: "serviceErrors:characterDialogueImpactRecordNotFound" } });
    }
    return serializeInfluence(row as DialogueInfluenceRow);
  }

  private sessionInclude() {
    return {
      turns: { orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }] },
      influences: { orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }], take: 1 },
    };
  }

  private async loadPendingInfluences(
    sessionId: string,
    fallbackRows: readonly DialogueInfluenceRow[] = [],
  ): Promise<DialogueInfluenceRow[]> {
    if (typeof prisma.characterDialogueInfluence?.findMany !== "function") {
      return fallbackRows.filter((item) => item.status === "draft");
    }
    const rows = await prisma.characterDialogueInfluence.findMany({
      where: { sessionId, status: "draft" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return rows as DialogueInfluenceRow[];
  }

  private async loadVerifiedVoiceSamples(
    novelId: string,
    characterId: string,
    characterName: string,
    asOfChapter?: number,
  ): Promise<AttributedCharacterDialogueSample[]> {
    if (typeof prisma.characterMindSnapshot?.findMany !== "function") {
      return [];
    }
    const snapshots = await prisma.characterMindSnapshot.findMany({
      where: {
        novelId,
        characterId,
        ...(typeof asOfChapter === "number"
          ? { sourceChapter: { order: { lte: asOfChapter } } }
          : { sourceChapterId: { not: null } }),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 8,
      select: {
        evidenceJson: true,
        emotionalStance: true,
        confidence: true,
        updatedAt: true,
        sourceChapter: { select: { order: true, content: true, humanEditedAt: true } },
      },
    });
    const samples: AttributedCharacterDialogueSample[] = [];
    for (const snapshot of snapshots) {
      if (!snapshot.sourceChapter?.order || !snapshot.sourceChapter.content?.trim()) {
        continue;
      }
      const editedAfterSnapshot = Boolean(
        snapshot.sourceChapter.humanEditedAt
        && snapshot.updatedAt
        && new Date(snapshot.sourceChapter.humanEditedAt).getTime() > new Date(snapshot.updatedAt).getTime(),
      );
      const quotes = extractAttributedVoiceQuotesFromEvidence(
        parseStringArray(snapshot.evidenceJson),
        snapshot.sourceChapter.content,
        { rejectUnversioned: editedAfterSnapshot },
      );
      for (const quote of quotes) {
        samples.push({
          speakerCharacterId: characterId,
          speakerName: characterName,
          chapterOrder: snapshot.sourceChapter.order,
          quote,
          emotion: snapshot.emotionalStance,
          confidence: snapshot.confidence,
        });
      }
    }
    return samples;
  }

  private async findCurrentMind(novelId: string, characterId: string) {
    return prisma.characterMindSnapshot.findFirst({
      where: { novelId, characterId, isCurrent: true },
      orderBy: { updatedAt: "desc" },
    });
  }

  private async expireEndedInfluences(novelId: string, characterId: string) {
    const progress = await readInfluenceProgress(novelId);
    const { latestWrittenOrder } = progress;
    if (latestWrittenOrder <= 0) {
      return progress;
    }
    await prisma.characterDialogueInfluence.updateMany({
      where: {
        novelId,
        characterId,
        status: { in: ["draft", "active"] },
        targetEndChapterOrder: { lt: latestWrittenOrder },
      },
      data: { status: "expired" },
    });
    return progress;
  }

  private async resolveInfluenceWindow(novelId: string, progress?: { latestWrittenOrder: number }) {
    const { latestWrittenOrder } = progress ?? await readInfluenceProgress(novelId);
    const start = Math.max(latestWrittenOrder + 1, 1);
    return { start, end: start + 2 };
  }

  private readonly styleBindingService = new StyleBindingService();

  private async loadPromptContext(
    novelId: string,
    characterId: string,
    turns: readonly DialogueTurnRow[],
    asOfChapter?: number,
  ) {
    if (typeof asOfChapter === "number" && Number.isFinite(asOfChapter)) {
      return loadHistoricalDialoguePromptContext({
        novelId,
        characterId,
        asOfChapter,
        turns,
        styleBindingService: this.styleBindingService,
        loadVerifiedVoiceSamples: (nid, cid, cname, cutoff) => this.loadVerifiedVoiceSamples(nid, cid, cname, cutoff),
        formatRecentDialogueHistory,
      });
    }
    const [character, mindSnapshot, latestState, relations, resources, candidateChapters, novel, styleContext] = await Promise.all([
      prisma.character.findFirst({
        where: { id: characterId, novelId },
        select: {
          id: true, name: true, role: true, storyFunction: true, personality: true, background: true, development: true,
          currentState: true, currentGoal: true, identityLabel: true, factionLabel: true, stanceLabel: true,
          voiceTexture: true, signatureDetail: true,
          outerGoal: true, innerNeed: true, fear: true, wound: true, misbelief: true, secret: true, moralLine: true,
        },
      }),
      this.findCurrentMind(novelId, characterId),
      prisma.storyStateSnapshot.findFirst({
        where: { novelId },
        orderBy: { updatedAt: "desc" },
        select: {
          summary: true,
          characterStates: {
            where: { characterId },
            select: { currentGoal: true, emotion: true, summary: true, knownFactsJson: true, misbeliefsJson: true },
          },
          informationStates: {
            where: { OR: [{ holderType: "reader" }, { holderRefId: characterId }] },
            select: { holderType: true, fact: true, status: true, summary: true },
            take: 12,
          },
        },
      }),
      prisma.characterRelationStage.findMany({
        where: { novelId, isCurrent: true, OR: [{ sourceCharacterId: characterId }, { targetCharacterId: characterId }] },
        orderBy: { updatedAt: "desc" },
        take: 10,
        include: { sourceCharacter: { select: { name: true } }, targetCharacter: { select: { name: true } } },
      }),
      prisma.characterResourceLedgerItem.findMany({
        where: { novelId, OR: [{ ownerCharacterId: characterId }, { holderCharacterId: characterId }] },
        orderBy: { updatedAt: "desc" },
        take: 10,
        select: { name: true, summary: true, status: true, holderCharacterName: true, ownerName: true, constraintsJson: true },
      }),
      findRecentNonEmptyChapters({
        novelId,
        limit: 2,
      }),
      prisma.novel.findUnique({
        where: { id: novelId },
        select: {
          title: true,
          genre: { select: { name: true } },
          bible: { select: { coreSetting: true, mainPromise: true } },
          bookContract: { select: { coreSellingPoint: true, relationshipMainline: true } },
        },
      }),
      this.styleBindingService.resolveForGeneration({ novelId }).catch(() => null),
    ]);
    if (!character || !novel) {
      throw new AppError("当前小说中没有找到这个角色。", 404, { uiMessage: { key: "serviceErrors:characterNotFoundInThisBook" } });
    }
    const recentChapters = candidateChapters.slice(0, 2);
    const state = latestState?.characterStates[0];
    const mind = mindSnapshot
      ? [
          `你当前对局面的理解：${mindSnapshot.currentInterpretation}`,
          `私下打算：${compact(mindSnapshot.privateIntent, "未明确")}`,
          `正在做的事：${compact(mindSnapshot.activePlan, "未明确")}`,
          `眼下情绪与习惯反应：${compact(mindSnapshot.emotionalStance, "未明确")}｜${compact(mindSnapshot.actionTendency, "未明确")}`,
          `可能误判：${parseStringArray(mindSnapshot.misbeliefsJson).join("；") || "未明确"}`,
        ].join("\n")
      : [
          "当前尚未开写正文或尚未生成独立思路快照，请直接贴合你的人物底色与眼前处境回应，不必解释设定。",
          `眼下目标：${compact(character.currentGoal || character.outerGoal, "未明确")}`,
          `眼前处境：${compact(character.currentState, "待推进")}`,
        ].join("\n");
    const attributedSamples = await this.loadVerifiedVoiceSamples(novelId, character.id, character.name);
    const voice = buildCharacterVoiceContextBlock({
      characterId: character.id,
      characterName: character.name,
      role: character.role,
      identityLabel: character.identityLabel,
      personality: character.personality,
      stanceLabel: character.stanceLabel,
      emotionalStance: mindSnapshot?.emotionalStance ?? state?.emotion ?? null,
      voiceTexture: character.voiceTexture ?? null,
      signatureDetail: character.signatureDetail ?? null,
      genreName: novel.genre?.name ?? null,
      worldSettingSummary: novel.bible?.coreSetting ?? null,
      attributedSamples,
      styleContext,
    });
    const facts = [
      `小说：《${novel.title}》`,
      `角色：${character.name}（${character.role}）`,
      `身份/阵营/立场：${compact(character.identityLabel, "未指定")}｜${compact(character.factionLabel, "未指定")}｜${compact(character.stanceLabel, "未指定")}`,
      `性格与经历：${compact(character.personality, "待补全")}｜${compact(character.background, "待补全")}`,
      `目标与处境：${compact(character.currentGoal, "待明确")}｜${compact(character.currentState, "待明确")}`,
      `内在诉求与底线：${compact(character.outerGoal, "未明确")}｜${compact(character.innerNeed, "未明确")}｜恐惧/伤口=${compact(character.fear || character.wound, "未明确")}｜底线=${compact(character.moralLine, "未明确")}`,
      `私密与误判：${compact(character.secret, "未明确")}｜${compact(character.misbelief, "未明确")}`,
      novel.bible?.coreSetting ? `世界背景：${compact(novel.bible.coreSetting).slice(0, 260)}` : "",
      latestState?.summary ? `最新正史局面：${compact(latestState.summary)}` : "",
      state ? `角色最新状态：目标=${compact(state.currentGoal, "未更新")}｜情绪=${compact(state.emotion, "未更新")}｜摘要=${compact(state.summary, "未更新")}` : "",
      ...parseStringArray(state?.knownFactsJson).map((fact) => `角色已知：${fact}`),
      ...parseStringArray(state?.misbeliefsJson).map((fact) => `角色既有误判：${fact}`),
      ...(latestState?.informationStates
        .filter((item) => item.holderType !== "reader")
        .map((item) => `角色信息边界：${item.status}｜${item.fact}${item.summary ? `（${item.summary}）` : ""}`) ?? []),
      ...resources.map((item) => `${item.holderCharacterName || item.ownerName || character.name}关联${item.name}（${item.status}）：${compact(item.summary)}`),
    ].filter(Boolean).join("\n");
    const plannedRelationLines = [
      ...relations
        .filter((relation) => Boolean(compact(relation.nextTurnPoint)))
        .map((relation) => `计划关系转折（仅导演评估参考）：${relation.sourceCharacter.name} -> ${relation.targetCharacter.name}：${compact(relation.nextTurnPoint)}`),
      novel.bookContract?.relationshipMainline ? `关系主线（仅导演评估参考）：${novel.bookContract.relationshipMainline}` : "",
    ];
    const directorBoundaries = [
      facts,
      novel.bookContract?.coreSellingPoint || novel.bible?.mainPromise
        ? `书级主线承诺：${compact(novel.bookContract?.coreSellingPoint || novel.bible?.mainPromise)}`
        : "",
      ...plannedRelationLines,
    ].filter(Boolean).join("\n");
    return {
      characterName: character.name,
      mindSnapshot,
      target: `角色：${character.name}（${character.role}）`,
      mind,
      voice,
      facts,
      directorBoundaries,
      // Character reply only sees current relationship status, never future planned turning points.
      relations: relations
        .map((relation) => `${relation.sourceCharacter.name} -> ${relation.targetCharacter.name}：${relation.stageLabel}；${relation.stageSummary}`)
        .filter(Boolean)
        .join("\n"),
      recentEvents: recentChapters.map((chapter) => `第${chapter.order}章《${chapter.title}》：${compact(chapter.content).slice(0, 900)}`).join("\n\n"),
      history: formatRecentDialogueHistory(turns, character.name),
    };
  }
}

export const characterDialogueService = new CharacterDialogueService();
