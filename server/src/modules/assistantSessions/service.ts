import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type {
  AssistantKind,
  AssistantSessionCleanupInput,
  AssistantSessionRetentionPolicy,
  CompressAssistantSessionInput,
  CreateAssistantSessionInput,
  UpdateAssistantSessionInput,
} from "@ai-novel/shared/types/assistantEnhancements";
import { prisma } from "../../db/prisma";
import { AppError } from "../../middleware/errorHandler";
import { parseOpeningTurnPayload } from "../../app/director/bookOpeningAgent/brief";
import { assertNovelDirectorVersion } from "../novel/director-routing";
import { PrismaRunRepository } from "../director";
import { resolveModel } from "../../llm/modelRouter";
import { requestWritingModel } from "../../platform/llm/execution/WritingModelScope";
import { getLLMSelectionSettings } from "../../services/settings/LLMSelectionSettingsService";
import { resolveNovelWritingLanguage } from "../../prompting/execution/writingLanguage";
import { compressSessionHistoryNow } from "./contextCompression";
import {
  deleteAssistantSessionByScope,
  loadAssistantSessionSummaries,
  runAssistantSessionCleanup,
} from "./retention";
import {
  buildAssistantScopeKey,
  generateAssistantSessionId,
  normalizeSessionId,
} from "./scopes";
import { AssistantSessionStore, normalizeAssistantContextConfig } from "./store";

function inferBookOpeningWritingLanguage(
  rows: readonly { resultPayloadJson?: string | null }[],
): WritingLanguage | undefined {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const payload = parseOpeningTurnPayload(rows[i].resultPayloadJson);
    const lang = payload?.brief?.writingLanguage;
    if (lang === "en" || lang === "zh-CN") {
      return lang;
    }
  }
  return undefined;
}

export class AssistantSessionService {
  private readonly store: AssistantSessionStore;

  constructor(private readonly db: PrismaClient = prisma) {
    this.store = new AssistantSessionStore(db);
  }

  private async assertResourceAccess(kind: AssistantKind, resourceId: string): Promise<string> {
    if (kind === "book_opening") {
      return "global";
    }
    if (kind === "book_edit") {
      await assertNovelDirectorVersion(resourceId, "v2", undefined, this.db);
      return resourceId;
    }
    const project = await this.db.outlineProject.findFirst({
      where: { id: resourceId, status: "active" },
      select: { id: true },
    });
    if (!project) {
      throw new AppError("找不到可编辑的大纲。", 404, {
        uiMessage: { key: "serviceErrors:noEditableOutlineWasFound" },
      });
    }
    return resourceId;
  }

  async listSessions(kind: AssistantKind, resourceId: string) {
    const normalizedResource = await this.assertResourceAccess(kind, resourceId);
    return loadAssistantSessionSummaries(this.db, {
      assistantKind: kind,
      resourceId: normalizedResource,
    });
  }

  async createSession(kind: AssistantKind, resourceId: string, input: CreateAssistantSessionInput) {
    const normalizedResource = await this.assertResourceAccess(kind, resourceId);
    const sessionId = generateAssistantSessionId(kind);
    const scopeKey = buildAssistantScopeKey(kind, normalizedResource, sessionId);
    const meta = await this.store.patchSessionMeta(kind, scopeKey, {
      title: input.title ?? null,
      contextConfig: input.contextConfig,
    });
    return {
      sessionId,
      assistantKind: kind,
      resourceId: normalizedResource,
      title: meta.title || "新对话",
      customTitle: meta.title,
      ...(!meta.title ? { fallbackTitleKind: "new" as const } : {}),
      contextConfig: meta.contextConfig,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
    };
  }

  async updateSession(
    kind: AssistantKind,
    resourceId: string,
    sessionId: string,
    input: UpdateAssistantSessionInput,
  ) {
    const normalizedResource = await this.assertResourceAccess(kind, resourceId);
    const normalizedSession = normalizeSessionId(sessionId);
    const scopeKey = buildAssistantScopeKey(kind, normalizedResource, normalizedSession);
    const meta = await this.store.patchSessionMeta(kind, scopeKey, {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.contextConfig !== undefined ? { contextConfig: input.contextConfig } : {}),
    });
    return {
      sessionId: normalizedSession,
      customTitle: meta.title,
      contextConfig: meta.contextConfig,
      compressedSummary: meta.compressedSummary,
      updatedAt: meta.updatedAt,
    };
  }

  async deleteSession(
    kind: AssistantKind,
    resourceId: string,
    sessionId: string,
    options?: { force?: boolean },
  ) {
    const normalizedResource = await this.assertResourceAccess(kind, resourceId);
    const normalizedSession = normalizeSessionId(sessionId);
    await deleteAssistantSessionByScope(this.db, kind, normalizedResource, normalizedSession, options);
  }

  async compressSession(
    kind: AssistantKind,
    resourceId: string,
    sessionId: string,
    input: CompressAssistantSessionInput,
  ) {
    const normalizedResource = await this.assertResourceAccess(kind, resourceId);
    const normalizedSession = normalizeSessionId(sessionId);
    const scopeKey = buildAssistantScopeKey(kind, normalizedResource, normalizedSession);

    const [rows, meta] = await Promise.all([
      this.db.agentConversationTurn.findMany({
        where: { scopeKey },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      this.store.readSessionMeta(scopeKey),
    ]);

    let provider = input.provider as LLMProvider | undefined;
    let model = input.model;
    if (!provider && !model) {
      const selected = requestWritingModel({ provider, model });
      if (selected) {
        provider = selected.provider as LLMProvider;
        model = selected.model;
      }
    }
    if (!provider || !model) {
      if (kind === "book_opening") {
        const selection = await getLLMSelectionSettings();
        provider = (provider ?? selection?.provider) as LLMProvider | undefined;
        model = model ?? selection?.model;
      } else if (kind === "book_edit") {
        const runRepo = new PrismaRunRepository(this.db);
        const activeRunId = await runRepo.findActiveRunIdByNovel(normalizedResource);
        const contract = activeRunId ? await runRepo.getContract(activeRunId) : null;
        provider = (provider ?? contract?.modelConfig?.route) as LLMProvider | undefined;
        model = model ?? contract?.modelConfig?.model;
      }
      if (!provider || !model) {
        try {
          const fallback = await resolveModel("planner");
          provider = provider ?? fallback.provider;
          model = model ?? fallback.model;
        } catch (error) {
          console.warn("[assistant-sessions] planner model route unavailable for compression", error);
        }
      }
    }

    const inferredLanguage = kind === "book_opening"
      ? inferBookOpeningWritingLanguage(rows)
      : undefined;
    const writingLanguage = await resolveNovelWritingLanguage({
      novelId: kind === "book_edit" ? normalizedResource : undefined,
      writingLanguage: input.writingLanguage ?? inferredLanguage,
    }) ?? "zh-CN";

    const contextConfig = normalizeAssistantContextConfig(kind, meta?.contextConfig);
    const keepRecentTurns = input.keepRecentTurns ?? contextConfig.maxHistoryTurns;
    const summary = await compressSessionHistoryNow({
      db: this.db,
      assistantKind: kind,
      scopeKey,
      rows,
      existingSummary: meta?.compressedSummary ?? null,
      keepRecentTurns,
      provider,
      model,
      writingLanguage,
      novelId: kind === "book_edit" ? normalizedResource : undefined,
    });
    return summary;
  }

  async clearSessionSummary(kind: AssistantKind, resourceId: string, sessionId: string) {
    const normalizedResource = await this.assertResourceAccess(kind, resourceId);
    const normalizedSession = normalizeSessionId(sessionId);
    const scopeKey = buildAssistantScopeKey(kind, normalizedResource, normalizedSession);
    await this.store.patchSessionMeta(kind, scopeKey, { compressedSummary: null });
  }

  getRetentionPolicy(): Promise<AssistantSessionRetentionPolicy> {
    return this.store.readRetentionPolicy();
  }

  saveRetentionPolicy(policy: AssistantSessionRetentionPolicy): Promise<AssistantSessionRetentionPolicy> {
    return this.store.saveRetentionPolicy(policy);
  }

  async cleanup(input: AssistantSessionCleanupInput) {
    if (input.assistantKind && input.resourceId && input.assistantKind !== "book_opening") {
      await this.assertResourceAccess(input.assistantKind, input.resourceId);
    }
    return runAssistantSessionCleanup(this.db, input);
  }
}

export const assistantSessionService = new AssistantSessionService();
