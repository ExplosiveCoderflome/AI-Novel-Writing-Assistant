import type {
  CharacterConversationContext,
  CharacterConversationEvidence,
  CharacterConversationSession,
  CharacterConversationTurn,
  CharacterSubjectProjection,
  CharacterSubjectRef,
} from "@ai-novel/shared/types/characterConversation";
import type {
  CharacterDialogueInfluence,
  CharacterDialogueInfluenceActivateInput,
  CharacterDialogueInfluenceAssessmentStatus,
  CharacterDialogueInfluenceDismissInput,
} from "@ai-novel/shared/types/characterDialogue";
import { prisma } from "../../db/prisma";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import {
  buildCharacterConversationContextBlocks,
  characterConversationTurnPrompt,
} from "../../prompting/prompts/character/characterConversation.prompts";
import { serializeCharacter } from "../bookAnalysis/bookAnalysisCharacter/BookAnalysisCharacterSerializers";
import {
  characterDialogueService,
  formatRecentDialogueHistory,
  sortDialogueTurnsChronologically,
} from "../novel/characterDialogue/CharacterDialogueService";
import {
  decodeInfluenceEvidencePayload,
  decodeInfluenceResolutionPayload,
} from "../novel/characterDialogue/influenceMetadata";
import { findRecentNonEmptyChapters } from "../novel/runtime/nonEmptyChapterQuery";
import { filterVerifiedMindEvidence } from "../novel/characterDialogue/voiceContext";
import {
  adaptCharacterSubject,
  baseCharacterSubjectAdapter,
  bookAnalysisCharacterSubjectAdapter,
} from "./adapters";

type SubjectRequest = CharacterSubjectRef & { chapterAnchor?: number | null };
type GenericTurnRow = { id: string; role: string; content: string; evidenceJson: string; uncertainty: string | null; createdAt: Date };
type GenericSessionRow = {
  id: string;
  subjectKind: string;
  subjectId: string;
  scopeKind: string;
  scopeId: string | null;
  interactionPolicy: string;
  chapterAnchor: number | null;
  sourceSnapshotJson: string;
  legacyDialogueSessionId: string | null;
  status: string;
  turns: GenericTurnRow[];
  influences?: any[];
  createdAt: Date;
  updatedAt: Date;
};

function compact(value: string | null | undefined, fallback = ""): string {
  return String(value ?? "").replace(/\s+/g, " ").trim() || fallback;
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  try {
    return JSON.parse(value ?? "") as T;
  } catch {
    return fallback;
  }
}

function parseEvidence(value: string | null | undefined): CharacterConversationEvidence[] {
  const items = parseJson<unknown[]>(value, []);
  return items.filter((item): item is CharacterConversationEvidence => Boolean(item && typeof item === "object"));
}

function serializeInfluence(row: any): CharacterDialogueInfluence {
  const decodedEvidence = decodeInfluenceEvidencePayload(row.evidenceJson);
  const decodedResolution = decodeInfluenceResolutionPayload(row.resolutionEvidenceJson);
  return {
    id: row.id,
    sessionId: row.sessionId ?? row.conversationSessionId ?? "",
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
    status: row.status,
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
  row: GenericSessionRow,
  pendingRows?: readonly any[],
): CharacterConversationSession & {
  latestInfluence?: CharacterDialogueInfluence | null;
  pendingInfluences?: CharacterDialogueInfluence[];
} {
  const subject: CharacterSubjectRef = {
    kind: row.subjectKind as CharacterSubjectRef["kind"],
    id: row.subjectId,
    scopeKind: row.scopeKind as CharacterSubjectRef["scopeKind"],
    scopeId: row.scopeId,
  };
  const orderedTurns = sortDialogueTurnsChronologically(row.turns);
  const serializedInfluences = (row.influences ?? []).map(serializeInfluence);
  const pendingInfluences = (pendingRows ?? (row.influences ?? []).filter((item) => item.status === "draft"))
    .filter((item) => item.status === "draft")
    .map(serializeInfluence);
  return {
    id: row.id,
    subject,
    interactionPolicy: row.interactionPolicy as CharacterConversationSession["interactionPolicy"],
    chapterAnchor: row.chapterAnchor,
    status: row.status as CharacterConversationSession["status"],
    turns: orderedTurns.map((turn) => ({
      id: turn.id,
      role: turn.role as CharacterConversationTurn["role"],
      content: turn.content,
      evidence: parseEvidence(turn.evidenceJson),
      uncertainty: turn.uncertainty,
      createdAt: turn.createdAt.toISOString(),
    })),
    legacyDialogueSessionId: row.legacyDialogueSessionId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    latestInfluence: serializedInfluences[0] ?? null,
    pendingInfluences,
  };
}

export class CharacterConversationService {
  async getContext(request: SubjectRequest): Promise<CharacterConversationContext> {
    const resolved = await this.resolveSubject(request);
    const activeSession = await this.getActiveSession(request);
    return { projection: resolved.projection, activeSession };
  }

  async getActiveSession(request: SubjectRequest) {
    if (request.kind === "novel_character") {
      await this.mirrorActiveLegacyNovelSession(request);
    }
    const row = await prisma.characterConversationSession.findFirst({
      where: this.activeWhere(request),
      include: this.sessionInclude(),
      orderBy: { updatedAt: "desc" },
    });
    if (!row) return null;
    const pendingRows = await this.loadPendingInfluences(row.id, row.legacyDialogueSessionId, row.influences ?? []);
    return serializeSession(row as GenericSessionRow, pendingRows);
  }

  async startSession(request: SubjectRequest) {
    const resolved = await this.resolveSubject(request);
    if (resolved.projection.interactionPolicy === "novel_influence") {
      const legacy = await characterDialogueService.startSession(request.scopeId!, request.id);
      return this.mirrorLegacySession(legacy.id);
    }
    await prisma.characterConversationSession.updateMany({
      where: this.activeWhere(request),
      data: { status: "archived" },
    });
    const row = await prisma.characterConversationSession.create({
      data: {
        subjectKind: request.kind,
        subjectId: request.id,
        scopeKind: request.scopeKind,
        scopeId: request.scopeId ?? null,
        interactionPolicy: resolved.projection.interactionPolicy,
        chapterAnchor: resolved.projection.chapterAnchor ?? null,
        sourceSnapshotJson: JSON.stringify(resolved.projection),
        evidenceBoundaryJson: JSON.stringify(resolved.projection.evidence),
        status: "active",
      },
      include: this.sessionInclude(),
    });
    return serializeSession(row as GenericSessionRow);
  }

  async sendTurn(
    request: SubjectRequest,
    sessionId: string,
    message: string,
    options: { deferInfluenceEvaluation?: boolean; asOfChapter?: number } = {},
  ) {
    const authorMessage = compact(message);
    if (!authorMessage || authorMessage.length > 800) {
      throw new Error("每次想对角色说的话请控制在 800 字以内。");
    }
    const session = await prisma.characterConversationSession.findFirst({
      where: { id: sessionId, ...this.activeWhere(request) },
      include: this.sessionInclude(),
    });
    if (!session) throw new Error("没有找到可继续的角色对话，请重新开始一段谈话。");
    if (session.legacyDialogueSessionId) {
      const legacyResult = await characterDialogueService.sendTurn(
        request.scopeId!,
        request.id,
        session.legacyDialogueSessionId,
        authorMessage,
        {
          deferInfluenceEvaluation: options.deferInfluenceEvaluation,
          ...(typeof options.asOfChapter === "number" ? { asOfChapter: options.asOfChapter } : {}),
        },
      );
      const expectedTurnId = `legacy-${legacyResult.characterTurn.id}`;
      const mirrored = await this.mirrorLegacySession(
        session.legacyDialogueSessionId,
        legacyResult.uncertainty
          ? { turnId: expectedTurnId, uncertainty: legacyResult.uncertainty }
          : undefined,
      );
      const characterTurn = mirrored.turns.find((turn) => turn.id === expectedTurnId);
      if (!characterTurn || characterTurn.role !== "character") throw new Error("角色回应没有成功保存，请稍后重试。");
      const assessmentStatus: CharacterDialogueInfluenceAssessmentStatus = legacyResult.influenceAssessmentStatus ?? (legacyResult.influence ? "suggested" : "none");
      const createdInfluenceId = legacyResult.createdInfluenceId ?? legacyResult.influence?.id ?? null;
      const influence = createdInfluenceId
        ? mirrored.pendingInfluences?.find((item) => item.id === createdInfluenceId) ?? legacyResult.influence ?? null
        : null;
      return {
        session: mirrored,
        characterTurn,
        influence,
        createdInfluenceId,
        influenceAssessmentStatus: assessmentStatus,
      };
    }
    const resolved = await this.resolveSubject({ ...request, chapterAnchor: session.chapterAnchor ?? request.chapterAnchor });
    const history = formatRecentDialogueHistory(session.turns, resolved.projection.name);
    const result = await runStructuredPrompt({
      asset: characterConversationTurnPrompt,
      promptInput: { interactionPolicy: resolved.projection.interactionPolicy },
      contextBlocks: buildCharacterConversationContextBlocks({
        subject: resolved.promptContext,
        boundaries: resolved.projection.hardBoundaries.join("\n"),
        authorMessage,
        authorPromptPrefix: "对方刚刚对你说：",
        situation: `${resolved.projection.currentSituation}${resolved.projection.subjectiveState ? `\n${resolved.projection.subjectiveState}` : ""}`,
        evidence: resolved.projection.evidence.map((item) => `${item.chapterOrder ? `第${item.chapterOrder}章｜` : ""}${item.label}：${item.detail}`).join("\n"),
        history,
      }),
      options: { temperature: 0.75, stage: "character_conversation", entrypoint: "character_conversation_turn" },
    });
    if (resolved.projection.interactionPolicy !== "novel_influence" && result.output.influenceDraft) {
      throw new Error("只读角色访谈不能生成后续创作影响，请重新开始这段谈话。");
    }
    const authorCreatedAt = new Date();
    const characterCreatedAt = new Date(authorCreatedAt.getTime() + 1);
    const createdCharacterTurn = await prisma.$transaction(async (tx) => {
      await tx.characterConversationTurn.create({
        data: { sessionId, role: "author", content: authorMessage, createdAt: authorCreatedAt },
      });
      const replyTurn = await tx.characterConversationTurn.create({
        data: {
          sessionId,
          role: "character",
          content: result.output.characterReply,
          evidenceJson: JSON.stringify(result.output.evidence),
          uncertainty: result.output.uncertainty,
          createdAt: characterCreatedAt,
        },
      });
      await tx.characterConversationSession.update({ where: { id: sessionId }, data: { updatedAt: new Date() } });
      return replyTurn;
    });
    const persisted = await prisma.characterConversationSession.findUniqueOrThrow({ where: { id: sessionId }, include: this.sessionInclude() });
    const serialized = serializeSession(persisted as GenericSessionRow, []);
    const characterTurn = serialized.turns.find((turn) => turn.id === createdCharacterTurn.id);
    if (!characterTurn || characterTurn.role !== "character") throw new Error("角色回应没有成功保存，请稍后重试。");
    return {
      session: serialized,
      characterTurn,
      influence: null,
      createdInfluenceId: null,
      influenceAssessmentStatus: "none" as CharacterDialogueInfluenceAssessmentStatus,
    };
  }

  async checkInfluenceScope(
    request: SubjectRequest,
    sessionId: string,
    input: { influenceId?: string; targetStartChapterOrder?: number; targetEndChapterOrder?: number } = {},
  ) {
    const session = await this.requireNovelLegacySession(request, sessionId);
    return characterDialogueService.checkInfluenceScope(
      request.scopeId!,
      request.id,
      session.legacyDialogueSessionId!,
      input,
    );
  }

  async retryInfluenceEvaluation(
    request: SubjectRequest,
    sessionId: string,
    input: { turnId?: string; asOfChapter?: number } = {},
  ) {
    const session = await this.requireNovelLegacySession(request, sessionId);
    const legacyResult = await characterDialogueService.retryInfluenceEvaluation(
      request.scopeId!,
      request.id,
      session.legacyDialogueSessionId!,
      {
        turnId: input.turnId,
        ...(typeof input.asOfChapter === "number" ? { asOfChapter: input.asOfChapter } : {}),
      },
    );
    const mirrored = await this.mirrorLegacySession(session.legacyDialogueSessionId!);
    const expectedTurnId = `legacy-${legacyResult.characterTurn.id}`;
    const characterTurn = mirrored.turns.find((turn) => turn.id === expectedTurnId) ?? mirrored.turns[mirrored.turns.length - 1];
    const createdInfluenceId = legacyResult.createdInfluenceId ?? legacyResult.influence?.id ?? null;
    const influence = createdInfluenceId
      ? mirrored.pendingInfluences?.find((item) => item.id === createdInfluenceId) ?? legacyResult.influence ?? null
      : null;
    return {
      session: mirrored,
      characterTurn,
      influence,
      createdInfluenceId,
      influenceAssessmentStatus: legacyResult.influenceAssessmentStatus ?? (influence ? "suggested" : "none"),
    };
  }

  async listCharacterInfluences(request: SubjectRequest) {
    if (request.kind !== "novel_character" || request.scopeKind !== "novel" || !request.scopeId) {
      throw new Error("只有小说内角色支持查看后续创作影响记录。");
    }
    return characterDialogueService.listCharacterInfluences(request.scopeId, request.id);
  }

  async withdrawInfluence(request: SubjectRequest, influenceId: string) {
    if (request.kind !== "novel_character" || request.scopeKind !== "novel" || !request.scopeId) {
      throw new Error("只有小说内角色支持撤回后续创作影响。");
    }
    const influence = await characterDialogueService.withdrawInfluenceById(request.scopeId, request.id, influenceId);
    if (influence.sessionId) {
      await this.mirrorLegacySession(influence.sessionId).catch(() => null);
    }
    return influence;
  }

  async activateInfluence(
    request: SubjectRequest,
    sessionId: string,
    input: CharacterDialogueInfluenceActivateInput = {},
  ) {
    const session = await this.requireNovelLegacySession(request, sessionId);
    const influence = await characterDialogueService.activateLatestDraftInfluence(
      request.scopeId!,
      request.id,
      session.legacyDialogueSessionId!,
      input,
    );
    await this.mirrorLegacySession(session.legacyDialogueSessionId!);
    return influence;
  }

  async dismissInfluence(
    request: SubjectRequest,
    sessionId: string,
    input: CharacterDialogueInfluenceDismissInput = {},
  ) {
    const session = await this.requireNovelLegacySession(request, sessionId);
    const influence = await characterDialogueService.dismissLatestDraftInfluence(
      request.scopeId!,
      request.id,
      session.legacyDialogueSessionId!,
      input,
    );
    await this.mirrorLegacySession(session.legacyDialogueSessionId!);
    return influence;
  }

  private async requireNovelLegacySession(request: SubjectRequest, sessionId: string) {
    if (request.kind !== "novel_character" || request.scopeKind !== "novel" || !request.scopeId) {
      throw new Error("只有小说内角色可以带入或放弃后续创作影响。");
    }
    const session = await prisma.characterConversationSession.findFirst({ where: { id: sessionId, ...this.activeWhere(request) } });
    if (!session?.legacyDialogueSessionId) throw new Error("当前会话不能影响后续小说创作。");
    return session;
  }

  private activeWhere(request: SubjectRequest) {
    return {
      subjectKind: request.kind,
      subjectId: request.id,
      scopeKind: request.scopeKind,
      scopeId: request.scopeId ?? null,
      ...(request.chapterAnchor ? { chapterAnchor: request.chapterAnchor } : {}),
      status: "active",
    };
  }

  private sessionInclude() {
    return {
      turns: { orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }] },
      influences: { orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }], take: 1 },
    };
  }

  private async loadPendingInfluences(
    conversationSessionId: string,
    legacyDialogueSessionId: string | null,
    fallbackRows: readonly any[] = [],
  ) {
    if (typeof prisma.characterDialogueInfluence?.findMany !== "function") {
      return fallbackRows.filter((item) => item.status === "draft");
    }
    const where = legacyDialogueSessionId
      ? {
          status: "draft",
          OR: [
            { conversationSessionId },
            { sessionId: legacyDialogueSessionId },
          ],
        }
      : { conversationSessionId, status: "draft" };
    return prisma.characterDialogueInfluence.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  }

  private async mirrorActiveLegacyNovelSession(request: SubjectRequest) {
    if (request.kind !== "novel_character" || request.scopeKind !== "novel" || !request.scopeId) return;
    const legacy = await prisma.characterDialogueSession.findFirst({
      where: { novelId: request.scopeId, characterId: request.id, status: "active" },
      select: { id: true },
      orderBy: { updatedAt: "desc" },
    });
    if (legacy) await this.mirrorLegacySession(legacy.id);
  }

  private async mirrorLegacySession(
    legacyDialogueSessionId: string,
    turnUncertainty?: { turnId: string; uncertainty: string },
  ) {
    const legacy = await prisma.characterDialogueSession.findUniqueOrThrow({
      where: { id: legacyDialogueSessionId },
      include: {
        turns: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      },
    });
    const existing = await prisma.characterConversationSession.findUnique({
      where: { legacyDialogueSessionId },
      include: {
        turns: { select: { id: true, uncertainty: true } },
      },
    });
    const existingTurnMap = new Map((existing?.turns ?? []).map((turn) => [turn.id, turn]));
    const missingTurns = legacy.turns.filter((turn) => !existingTurnMap.has(`legacy-${turn.id}`));
    const needsUncertaintyUpdate = Boolean(
      turnUncertainty
      && existingTurnMap.get(turnUncertainty.turnId)?.uncertainty !== turnUncertainty.uncertainty,
    );
    const unlinkedInfluenceCount = existing && typeof prisma.characterDialogueInfluence?.count === "function"
      ? await prisma.characterDialogueInfluence.count({
          where: {
            sessionId: legacyDialogueSessionId,
            OR: [
              { conversationSessionId: null },
              { conversationSessionId: { not: existing.id } },
            ],
          },
        })
      : (existing ? 1 : 1);
    const needsSessionSync = !existing || existing.status !== legacy.status;

    let conversationSessionId = existing?.id;
    if (needsSessionSync || missingTurns.length > 0 || needsUncertaintyUpdate || unlinkedInfluenceCount > 0) {
      conversationSessionId = await prisma.$transaction(async (tx) => {
        const row = existing
          ? (existing.status !== legacy.status
              ? await tx.characterConversationSession.update({
                  where: { id: existing.id },
                  data: { status: legacy.status, updatedAt: legacy.updatedAt },
                })
              : existing)
          : await tx.characterConversationSession.upsert({
              where: { legacyDialogueSessionId },
              create: {
                subjectKind: "novel_character",
                subjectId: legacy.characterId,
                scopeKind: "novel",
                scopeId: legacy.novelId,
                interactionPolicy: "novel_influence",
                sourceSnapshotJson: JSON.stringify({ sourceMindSnapshotId: legacy.sourceMindSnapshotId }),
                legacyDialogueSessionId,
                status: legacy.status,
              },
              update: { status: legacy.status, updatedAt: legacy.updatedAt },
            });
        for (const turn of missingTurns) {
          const mirroredId = `legacy-${turn.id}`;
          await tx.characterConversationTurn.upsert({
            where: { id: mirroredId },
            create: {
              id: mirroredId,
              sessionId: row.id,
              role: turn.role,
              content: turn.content,
              uncertainty: turnUncertainty && turnUncertainty.turnId === mirroredId ? turnUncertainty.uncertainty : null,
              createdAt: turn.createdAt,
            },
            update: {},
          });
        }
        if (turnUncertainty && existingTurnMap.has(turnUncertainty.turnId)) {
          await tx.characterConversationTurn.updateMany({
            where: { id: turnUncertainty.turnId },
            data: { uncertainty: turnUncertainty.uncertainty },
          });
        }
        // Only link influences that are not yet bound to this conversation session so reads never bump updatedAt.
        if (unlinkedInfluenceCount > 0) {
          await tx.characterDialogueInfluence.updateMany({
            where: {
              sessionId: legacyDialogueSessionId,
              OR: [
                { conversationSessionId: null },
                { conversationSessionId: { not: row.id } },
              ],
            },
            data: { conversationSessionId: row.id },
          });
        }
        return row.id;
      });
    }

    const generic = await prisma.characterConversationSession.findUniqueOrThrow({
      where: { id: conversationSessionId! },
      include: this.sessionInclude(),
    });
    const pendingRows = await this.loadPendingInfluences(generic.id, legacyDialogueSessionId, generic.influences ?? []);
    return serializeSession(generic as GenericSessionRow, pendingRows);
  }

  private async resolveSubject(request: SubjectRequest): Promise<{ projection: CharacterSubjectProjection; promptContext: string }> {
    if (request.kind === "base_character" && request.scopeKind === "base_library") {
      const character = await prisma.baseCharacter.findUnique({ where: { id: request.id } });
      if (!character) throw new Error("基础角色不存在。");
      return adaptCharacterSubject(baseCharacterSubjectAdapter, {
        character: {
          ...character,
          createdAt: character.createdAt.toISOString(),
          updatedAt: character.updatedAt.toISOString(),
        },
      });
    }
    if (request.kind === "book_analysis_character" && request.scopeKind === "book_analysis") {
      if (!request.scopeId) throw new Error("拆书角色对话需要分析范围。");
      const row = await prisma.bookAnalysisCharacter.findFirst({
        where: { id: request.id, analysisId: request.scopeId },
        include: { arcs: { orderBy: { sortOrder: "asc" } }, scenes: { orderBy: { sortOrder: "asc" } }, appearance: { include: { snapshots: { include: { images: { include: { imageAsset: true } } }, orderBy: { chapterIndex: "asc" } } } } },
      });
      if (!row) throw new Error("拆书项目中没有找到这个角色。");
      const character = serializeCharacter(row);
      const fallbackAnchor = [
        ...character.evidence.map((item) => item.chapterIndex),
        ...character.arcs.map((item) => item.chapterIndex),
      ]
        .filter((item): item is number => typeof item === "number" && item > 0)
        .map((item) => item + 1);
      const appearanceFallbackAnchors = (character.appearance?.snapshots ?? [])
        .filter((snapshot) => snapshot.chapterIndex >= 0 && snapshot.evidence.length > 0)
        .map((snapshot) => snapshot.chapterIndex + 1);
      const fallbackChapterAnchor = [...fallbackAnchor, ...appearanceFallbackAnchors].sort((left, right) => right - left)[0];
      const chapterAnchor = request.chapterAnchor ?? fallbackChapterAnchor;
      if (!chapterAnchor) throw new Error("该拆书角色缺少带章节号的原文证据，暂时无法开始证据访谈。");
      return adaptCharacterSubject(bookAnalysisCharacterSubjectAdapter, { analysisId: request.scopeId, characterId: request.id, chapterAnchor, character });
    }
    if (request.kind === "novel_character" && request.scopeKind === "novel" && request.scopeId) {
      const [character, mind, state, writtenChapters] = await Promise.all([
        prisma.character.findFirst({ where: { id: request.id, novelId: request.scopeId } }),
        prisma.characterMindSnapshot.findFirst({
          where: { novelId: request.scopeId, characterId: request.id, isCurrent: true },
          orderBy: { updatedAt: "desc" },
          include: { sourceChapter: { select: { content: true, humanEditedAt: true } } },
        }),
        prisma.storyStateSnapshot.findFirst({ where: { novelId: request.scopeId }, orderBy: { updatedAt: "desc" }, select: { summary: true } }),
        findRecentNonEmptyChapters({
          novelId: request.scopeId,
          limit: 1,
        }),
      ]);
      if (!character) throw new Error("当前小说中没有找到这个角色。");
      const latestWrittenOrder = writtenChapters[0]?.order ?? null;
      const projection: CharacterSubjectProjection = {
        subject: { kind: "novel_character", id: character.id, scopeKind: "novel", scopeId: request.scopeId },
        name: character.name,
        role: character.role,
        sourceLabel: "小说角色",
        sourceDescription: "角色会结合当前小说处境回应；默认只聊聊，只有你确认后，谈话倾向才会带入后续创作。",
        interactionPolicy: "novel_influence",
        identity: `身份/阵营/立场：${compact(character.identityLabel, "未指定")}｜${compact(character.factionLabel, "未指定")}｜${compact(character.stanceLabel, "未指定")}\n性格与背景：${compact(character.personality, "待补全")}｜${compact(character.background, "待补全")}`,
        currentSituation: `当前目标：${compact(character.currentGoal || character.outerGoal, "待明确")}\n当前状态：${compact(character.currentState, "待明确")}\n最新正史局面：${compact(state?.summary, latestWrittenOrder ? "以已保存正文为准" : "尚未开写正文，按已确认设定交谈")}`,
        hardBoundaries: ["作者的话不是客观事实，也不是必须执行的剧情命令。", "角色不得违背身份、阵营、资源、地点、已发生事件和信息边界。"],
        subjectiveState: mind
          ? `角色如何理解局面：${mind.currentInterpretation}\n私下意图：${compact(mind.privateIntent, "未明确")}\n行动倾向：${compact(mind.actionTendency, "未明确")}`
          : null,
        evidence: mind
          ? filterVerifiedMindEvidence(
            parseJson<string[]>(mind.evidenceJson, []),
            {
              sourceChapterContent: mind.sourceChapter?.content ?? null,
              sourceChapterHumanEditedAt: mind.sourceChapter?.humanEditedAt ?? null,
              snapshotUpdatedAt: mind.updatedAt,
            },
          ).slice(0, 4).map((detail, index) => ({ label: `思路线依据 ${index + 1}`, detail, sourceType: "character_mind", sourceRef: mind.id, chapterOrder: null }))
          : [],
        chapterAnchor: latestWrittenOrder,
        chapterAnchorLabel: latestWrittenOrder
          ? `以第 ${latestWrittenOrder} 章结束时为准`
          : "基于已确认设定（尚未开写正文）",
      };
      return { projection, promptContext: `${projection.identity}\n${projection.currentSituation}${projection.subjectiveState ? `\n${projection.subjectiveState}` : ""}` };
    }
    throw new Error("当前角色来源暂不支持对话。");
  }
}

export const characterConversationService = new CharacterConversationService();
