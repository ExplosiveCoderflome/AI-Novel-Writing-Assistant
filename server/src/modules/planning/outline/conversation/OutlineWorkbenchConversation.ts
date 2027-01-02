import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { localReviewScope, generateLocalReview, type ReviewTarget } from "./localReview";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { OutlineConversationResult, OutlineConversationTurn } from "@ai-novel/shared/types/agentConversation/outline";
import type { AgentTurnInput } from "@ai-novel/shared/types/agentConversation/turn";
import { AgentConversationStore, agentReplyLive, recentAgentDiscussion } from "../../../agentConversation";
import {
  AssistantSessionStore,
  buildAssistantScopeKey,
  buildAssistantScopePrefix,
  formatVisionRejectionError,
  normalizeAssistantContextConfig,
  normalizeSessionId,
  prepareConversationHistoryWindow,
  resolveAssistantVisionCapability,
  resolveTurnImageDelivery,
  toTurnAttachmentSummaries,
  validateTurnAttachments,
} from "../../../assistantSessions";
import type {
  AssistantContextConfig,
  AssistantDocumentAttachmentInput,
  AssistantImageAttachmentInput,
} from "@ai-novel/shared/types/assistantEnhancements";
import { DEFAULT_ASSISTANT_SESSION_ID } from "@ai-novel/shared/types/assistantEnhancements";
import { AppError } from "../../../../middleware/errorHandler";
import { runWithLlmUsageTracking } from "../../../../llm/usageTracking";
import { outlineWorkbenchDialogue } from "../../../../prompting/prompts/outline/workbenchDialogue.prompt";
import { outlineInitialGeneratePrompt } from "../../../../prompting/prompts/outline/outline.prompts";
import {
  resolveNovelAssistantAuthorMemoryText,
  resolvePreBookAssistantAuthorMemoryText,
} from "../../../../services/novel/personalization";
import { runOutlineProposalStructuredCall } from "../application/outlineProposalStructuredCall";
import { mapOutlineGenerateFailure } from "../application/OutlineProposalService";
import { validateOutlineDocument } from "../domain/outlineDocument";
import { assertValidOutlineEditOperations } from "../domain/outlineEditOperations";
import { OutlineRepository } from "../infrastructure/OutlineRepository";

// Character-based soft ceilings for outline workbench history trimming (not model hard limits).
export const OUTLINE_HISTORY_MAX_CHARS = 12_000;
export const OUTLINE_HISTORY_MIN_CHARS = 2_000;
export const DEFAULT_OUTLINE_HISTORY_SOFT_CEILING_CHARS = 16_000;
export const OUTLINE_LARGE_PROMPT_WARN_CHARS = 80_000;

export function resolveOutlineHistorySoftCeilingChars(): number {
  const raw = Number(process.env.OUTLINE_HISTORY_SOFT_CEILING_CHARS);
  if (!Number.isFinite(raw) || raw < OUTLINE_HISTORY_MIN_CHARS) {
    return DEFAULT_OUTLINE_HISTORY_SOFT_CEILING_CHARS;
  }
  return Math.floor(raw);
}

export function computeOutlineHistoryBudget(documentChars: number, priorProposalChars: number): number {
  const ceiling = resolveOutlineHistorySoftCeilingChars();
  return Math.min(
    OUTLINE_HISTORY_MAX_CHARS,
    Math.max(OUTLINE_HISTORY_MIN_CHARS, ceiling - documentChars - priorProposalChars),
  );
}

export function filterOutlineDocumentForContext(
  document: OutlineDocument,
  contextConfig?: AssistantContextConfig | null,
): Record<string, unknown> {
  if (!contextConfig?.includedSections && !contextConfig?.chapterRange) {
    return document as unknown as Record<string, unknown>;
  }
  const sections = contextConfig.includedSections
    ? new Set(contextConfig.includedSections)
    : null;
  const has = (key: string) => (sections ? sections.has(key) : true);
  const fromOrder = contextConfig.chapterRange?.from ?? null;
  const toOrder = contextConfig.chapterRange?.to ?? null;
  const chapters = has("chapters")
    ? document.chapters.filter((chapter, idx) => {
      const displayOrder = typeof chapter.order === "number" ? chapter.order + 1 : idx + 1;
      if (fromOrder != null && displayOrder < fromOrder) return false;
      if (toOrder != null && displayOrder > toOrder) return false;
      return true;
    })
    : [];
  return {
    ...(has("story_meta") ? { story: document.story } : { story: { nodeId: document.story.nodeId, title: document.story.title } }),
    volumes: has("volumes") ? document.volumes : [],
    chapters,
    characters: has("characters") ? document.characters : [],
    payoffs: has("payoffs") ? document.payoffs : [],
    facts: has("facts") ? document.facts : [],
  };
}

type Input = AgentTurnInput & {
  baseVersion: number;
  target?: ReviewTarget;
  action?: "generate_initial";
  sessionId?: string;
  provider?: string;
  model?: string;
};
export const outlineConversationScope = (id: string, sessionId?: string | null) =>
  buildAssistantScopeKey("outline_workbench", id, sessionId);
const scopeFor = (projectId: string, target?: ReviewTarget, sessionId?: string | null) =>
  target ? localReviewScope(projectId, target) : outlineConversationScope(projectId, sessionId);
const kinds = ["initial_generation", "edit"];
const conflict = () => new AppError("大纲或提案已有更新，请根据最新版本继续讨论。", 409, { uiMessage: { key: "serviceErrors:theOutlineOrProposalChangedContinueDiscussingTheLatestVersion" } });

function summarizeDraft(json: string): OutlineConversationResult["draftSummary"] {
  try {
    const draft = JSON.parse(json);
    const title = draft?.storyFields?.title;
    if (typeof title === "string" && title.trim() && Array.isArray(draft.volumes)
      && Array.isArray(draft.chapters) && Array.isArray(draft.characters)) {
      return { title, volumeCount: draft.volumes.length, chapterCount: draft.chapters.length, characterCount: draft.characters.length };
    }
  } catch { /* Older unreadable proposals still have a place in the conversation history. */ }
}

export class OutlineWorkbenchConversation {
  private readonly store: AgentConversationStore;
  constructor(private readonly db: PrismaClient) { this.store = new AgentConversationStore(db); }

  async read(projectId: string, sessionId?: string | null): Promise<OutlineConversationTurn[]> {
    const project = await this.db.outlineProject.findFirst({ where: { id: projectId, status: "active" }, select: { id: true } });
    if (!project) throw new AppError("找不到可编辑的大纲。", 404, { uiMessage: { key: "serviceErrors:noEditableOutlineWasFound" } });
    const normalizedSessionId = normalizeSessionId(sessionId);
    const scopeKey = outlineConversationScope(projectId, normalizedSessionId);
    const isDefaultSession = normalizedSessionId === DEFAULT_ASSISTANT_SESSION_ID;
    const metadata = { id: true, kind: true, status: true, baseVersion: true, createdAt: true, requestText: true } as const;
    const [rows, edits, drafts, revisions] = await this.db.$transaction([
      this.store.history(scopeKey),
      this.db.outlineProposal.findMany({ where: { projectId, kind: "edit" }, select: metadata }),
      this.db.outlineProposal.findMany({ where: { projectId, kind: "initial_generation" }, select: { ...metadata, proposalJson: true } }),
      this.db.outlineRevision.findMany({ where: { projectId, sourceType: { in: ["proposal", "initial_generation"] }, sourceProposalId: { not: null } },
        select: { sourceProposalId: true, version: true } }),
    ], { isolationLevel: "Serializable" });
    const sessionStore = new AssistantSessionStore(this.db);
    const attachmentMap = await sessionStore.readTurnAttachmentsMap(rows.map(row => row.id));
    const adoptedVersions = new Map(revisions.map(row => [row.sourceProposalId, row.version]));
    const summaries = new Map(drafts.map(row => [row.id, summarizeDraft(row.proposalJson)]));
    const proposals = [...edits, ...drafts];
    const results = new Map<string, OutlineConversationResult>(proposals.map(row => [row.id, {
      id: row.id, status: row.status, baseVersion: row.baseVersion, kind: row.kind as OutlineConversationResult["kind"],
      draftSummary: summaries.get(row.id), adoptedVersion: adoptedVersions.get(row.id),
    }]));
    const turns: OutlineConversationTurn[] = rows.map(row => ({
      id: row.id,
      requestText: row.requestText,
      createdAt: row.createdAt.toISOString(),
      contextVersion: row.contextVersion,
      status: row.status as OutlineConversationTurn["status"],
      thinking: agentReplyLive.recentThinking(row.id, row.status),
      replyText: row.replyText,
      parentResultId: row.parentResultId,
      result: results.get(row.resultId ?? "") ?? null,
      ...(attachmentMap.has(row.id) ? { attachments: attachmentMap.get(row.id) } : {}),
    }));
    if (isDefaultSession) {
      const scopePrefix = buildAssistantScopePrefix("outline_workbench", projectId);
      const [allProjectTurns, deletedProposalIds] = await Promise.all([
        this.db.agentConversationTurn.findMany({
          where: { scopeKey: { startsWith: scopePrefix }, resultId: { not: null } },
          select: { scopeKey: true, resultId: true },
        }),
        sessionStore.readDeletedOutlineProposalIds(projectId),
      ]);
      const defaultScope = outlineConversationScope(projectId);
      const linked = new Set(rows.map(row => row.resultId));
      for (const turn of allProjectTurns) {
        if ((turn.scopeKey === defaultScope || turn.scopeKey.startsWith(`${scopePrefix},`)) && turn.resultId) {
          linked.add(turn.resultId);
        }
      }
      for (const row of proposals) if (!linked.has(row.id) && !deletedProposalIds.has(row.id)) turns.push({
        id: row.id, requestText: row.requestText ?? "", createdAt: row.createdAt.toISOString(), contextVersion: String(row.baseVersion),
        status: "completed", replyText: null,
        parentResultId: null, result: results.get(row.id)!,
      });
    }
    return turns.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  async send(projectId: string, input: Input) {
    const project = await this.db.outlineProject.findFirst({ where: { id: projectId, status: "active" }, select: { id: true } });
    if (!project) throw new AppError("找不到可编辑的大纲。", 404, { uiMessage: { key: "serviceErrors:noEditableOutlineWasFound" } });
    const { documents, images } = validateTurnAttachments(input.attachments);
    const imageDelivery = images.length > 0
      ? resolveTurnImageDelivery({
        images,
        vision: await resolveAssistantVisionCapability({
          assistantKind: "outline_workbench",
          provider: input.provider,
          model: input.model,
          db: this.db,
        }),
        imageFallbackMode: input.imageFallbackMode,
      })
      : { promptImages: [], degradedNote: null, visionDegraded: false };
    const scopeKey = scopeFor(projectId, input.target, input.sessionId);
    const sessionStore = new AssistantSessionStore(this.db);
    if (!input.target && input.contextConfig) {
      await sessionStore.patchSessionMeta("outline_workbench", scopeKey, { contextConfig: input.contextConfig });
    }
    const result = await this.store.startReply({ ...input, scopeKey, contextVersion: String(input.baseVersion) },
      (signal) => this.generate(projectId, input, {
        documents,
        images: imageDelivery.promptImages,
        degradedNote: imageDelivery.degradedNote,
      }, signal), error => {
      const visionError = formatVisionRejectionError(error, "zh-CN");
      if (visionError) return visionError;
      const mapped = mapOutlineGenerateFailure(error, "edit");
      return mapped instanceof AppError ? mapped.message : "本轮未能生成回复，可以重新发送这条要求。";
    });
    if (input.attachments?.length) {
      await sessionStore.saveTurnAttachments(
        result.turnId,
        toTurnAttachmentSummaries(input.attachments, imageDelivery.visionDegraded),
      );
    }
    return result;
  }

  private async generate(
    projectId: string,
    input: Input,
    attachmentDelivery?: {
      documents: AssistantDocumentAttachmentInput[];
      images: AssistantImageAttachmentInput[];
      degradedNote: string | null;
    },
    signal?: AbortSignal,
  ) {
    const current = await new OutlineRepository(this.db).getCurrent(projectId);
    if (!current?.revision || current.project.currentVersion !== input.baseVersion || current.project.status !== "active") throw conflict();
    const document = validateOutlineDocument(JSON.parse(current.revision.documentJson));
    const target = input.target;
    const scopeKey = scopeFor(projectId, target, input.sessionId);
    const sessionStore = new AssistantSessionStore(this.db);
    const sessionMeta = !target ? await sessionStore.readSessionMeta(scopeKey) : null;
    const contextConfig = !target
      ? normalizeAssistantContextConfig("outline_workbench", sessionMeta?.contextConfig, input.contextConfig)
      : null;
    const includedSections = contextConfig?.includedSections ? new Set(contextConfig.includedSections) : null;
    const allowPriorProposal = includedSections ? includedSections.has("prior_proposal") : true;
    const prior = input.parentResultId && allowPriorProposal ? await this.db.outlineProposal.findFirst({
      where: { id: input.parentResultId, projectId, kind: { in: target ? [target.kind + "_edit"] : kinds }, status: { in: ["pending", "applied", "partially_applied"] } },
    }) : null;
    if (input.parentResultId && allowPriorProposal && !prior) throw conflict();
    const rows = await this.store.history(scopeKey);
    const windowed = contextConfig
      ? await prepareConversationHistoryWindow({
        db: this.db,
        assistantKind: "outline_workbench",
        scopeKey,
        rows,
        contextConfig,
        existingSummary: sessionMeta?.compressedSummary ?? null,
        ...(input.provider ? { provider: input.provider as LLMProvider } : {}),
        ...(input.model ? { model: input.model } : {}),
        writingLanguage: "zh-CN",
      })
      : { recentRows: rows, compressedSummary: null, summaryText: "" };
    const filteredDocument = contextConfig
      ? filterOutlineDocumentForContext(document, contextConfig)
      : document;
    const documentChars = JSON.stringify(filteredDocument).length;
    const priorProposalChars = prior?.proposalJson?.length ?? 0;
    const historyBudget = computeOutlineHistoryBudget(documentChars, priorProposalChars);
    const history = recentAgentDiscussion(windowed.recentRows, historyBudget);
    const historyChars = JSON.stringify(history).length;
    if (documentChars + priorProposalChars + historyChars > OUTLINE_LARGE_PROMPT_WARN_CHARS) {
      console.warn("[outline] large prompt", {
        projectId,
        targetKind: target?.kind ?? "story",
        documentChars,
        priorProposalChars,
        historyChars,
      });
    }
    const priorProposal = prior && { kind: prior.kind, status: prior.status, baseVersion: prior.baseVersion, requestText: prior.requestText, payload: JSON.parse(prior.proposalJson) };
    if (target && priorProposal && priorProposal.payload[target.kind + "Id"] !== target.id) throw conflict();
    const effectiveRequestText = attachmentDelivery?.degradedNote
      ? `${input.requestText}\n\n[Note: ${attachmentDelivery.degradedNote}]`
      : input.requestText;
    const authorMemoryText = current.project.boundNovelId
      ? await resolveNovelAssistantAuthorMemoryText({
        novelId: current.project.boundNovelId,
        db: this.db,
      })
      : await resolvePreBookAssistantAuthorMemoryText({
        db: this.db,
        includeGenreTaggedWhenGenreUnknown: true,
      });
    const { answer, invocation, replyText } = target
      ? await generateLocalReview(this.db, projectId, target, input.requestId, document, {
        requestText: effectiveRequestText,
        baseVersion: input.baseVersion,
        history,
        priorProposal,
        ...(authorMemoryText ? { authorMemoryText } : {}),
        ...(input.provider ? { provider: input.provider } : {}),
        ...(input.model ? { model: input.model } : {}),
        ...(signal ? { signal } : {}),
        ...(attachmentDelivery?.documents?.length ? { documentAttachments: attachmentDelivery.documents } : {}),
        ...(attachmentDelivery?.images?.length ? { imageAttachments: attachmentDelivery.images } : {}),
      })
      : await this.generateWhole(
        projectId,
        { ...input, requestText: effectiveRequestText },
        filteredDocument,
        history,
        priorProposal,
        {
          authorMemoryText: authorMemoryText || undefined,
          conversationSummary: windowed.summaryText || undefined,
          documentAttachments: attachmentDelivery?.documents?.length ? attachmentDelivery.documents : undefined,
          imageAttachments: attachmentDelivery?.images?.length ? attachmentDelivery.images : undefined,
          signal,
        },
      );
    if (answer.kind === "edit" || answer.kind === "chapter_edit" || answer.kind === "volume_edit") assertValidOutlineEditOperations(answer.payload.operations, { document });
    await this.db.$transaction(async tx => {
      const latest = await tx.outlineProject.findUniqueOrThrow({ where: { id: projectId }, select: { updatedAt: true } });
      const guard = await tx.outlineProject.updateMany({ where: { id: projectId, status: "active", currentVersion: input.baseVersion },
        data: { currentVersion: { increment: 0 }, updatedAt: latest.updatedAt } });
      if (!guard.count) throw conflict();
      let resultId: string | null = null;
      if (answer.kind !== "discussion") {
        if (prior?.status === "pending" && (!target || prior.baseVersion === input.baseVersion)) {
          const changed = await tx.outlineProposal.updateMany({ where: { id: prior.id, projectId, status: "pending" }, data: { status: "superseded" } });
          if (!changed.count) throw conflict();
        }
        resultId = randomUUID();
        await tx.outlineProposal.create({ data: { id: resultId, projectId, baseVersion: input.baseVersion, kind: answer.kind, status: "pending",
          requestText: input.requestText, proposalJson: JSON.stringify(answer.payload), promptId: invocation?.promptId, promptVersion: invocation?.promptVersion } });
      }
      await AgentConversationStore.complete(tx, scopeKey, input.requestId, resultId, replyText);
    });
  }

  private async generateWhole(
    projectId: string,
    input: Input,
    document: OutlineDocument | Record<string, unknown>,
    history: {author: string; assistant: string | null}[],
    priorProposal: { kind: string; status: string; payload: unknown } | null,
    extras?: {
      authorMemoryText?: string;
      conversationSummary?: string;
      documentAttachments?: AssistantDocumentAttachmentInput[];
      imageAttachments?: AssistantImageAttachmentInput[];
      signal?: AbortSignal;
    },
  ) {
    const modelOptions = {
      ...(input.provider ? { provider: input.provider as LLMProvider } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(extras?.signal ? { signal: extras.signal } : {}),
    };
    const dialogue = input.action === "generate_initial" ? null : await agentReplyLive.during(input.requestId, "大纲助手正在回复…", true, itemKey =>
      runWithLlmUsageTracking({ outlineProjectId: projectId, stage: "outline_dialogue" }, () =>
        runOutlineProposalStructuredCall({
          asset: outlineWorkbenchDialogue,
          options: {
            itemKey,
            stage: "outline_dialogue",
            entrypoint: "outline_workbench",
            taskId: input.requestId,
            ...modelOptions,
          },
          promptInput: {
            requestText: input.requestText,
            baseVersion: input.baseVersion,
            document,
            history,
            priorProposal,
            ...(extras?.authorMemoryText ? { authorMemoryText: extras.authorMemoryText } : {}),
            ...(extras?.conversationSummary ? { conversationSummary: extras.conversationSummary } : {}),
            ...(extras?.documentAttachments ? { documentAttachments: extras.documentAttachments } : {}),
            ...(extras?.imageAttachments ? { imageAttachments: extras.imageAttachments } : {}),
          },
        })));
    let answer: NonNullable<typeof dialogue>["output"]["answer"] = dialogue?.output.answer ?? { kind: "initial_generation", payload: null };
    let replyText = dialogue?.output.replyText ?? "";
    let invocation = dialogue?.meta.invocation;
    if (answer.kind === "initial_generation" && !answer.payload) {
      const draft = await agentReplyLive.during(input.requestId, "正在根据讨论生成完整初稿…", false, itemKey =>
        runWithLlmUsageTracking({ outlineProjectId: projectId, stage: "outline_initial_generation" }, () =>
          runOutlineProposalStructuredCall({
            // This is already the contextual regeneration. A context-free repair cannot supply a missing story.
            asset: { ...outlineInitialGeneratePrompt, repairPolicy: { maxAttempts: 0 } },
            options: {
              itemKey,
              stage: "outline_initial_generation",
              entrypoint: "outline_workbench",
              taskId: input.requestId,
              ...modelOptions,
            },
            promptInput: {
              idea: input.requestText,
              rough: true,
              conversation: { document, history, priorProposal, draftDirection: replyText },
              ...(extras?.authorMemoryText ? { authorMemoryText: extras.authorMemoryText } : {}),
              ...(extras?.conversationSummary ? { conversationSummary: extras.conversationSummary } : {}),
              ...(extras?.documentAttachments ? { documentAttachments: extras.documentAttachments } : {}),
              ...(extras?.imageAttachments ? { imageAttachments: extras.imageAttachments } : {}),
            },
          }))).catch(error => { throw mapOutlineGenerateFailure(error, "initial_generation"); });
      answer = { kind: "initial_generation", payload: draft.output };
      invocation = draft.meta.invocation;
      replyText = "";
    }
    if (!replyText && answer.kind === "initial_generation" && answer.payload) {
      replyText = `《${answer.payload.storyFields.title}》的初稿已整理好，你可以查看卷章、人物和伏笔，再决定是否采纳。`;
    }
    return { answer, invocation, replyText };
  }

  async interrupt(projectId: string, turnId: string, target?: ReviewTarget, sessionId?: string | null) {
    await this.store.stop(scopeFor(projectId, target, sessionId), turnId, "interrupted", "本轮讨论已结束。");
    agentReplyLive.end(turnId);
  }
}
