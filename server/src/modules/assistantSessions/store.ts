import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  ASSISTANT_CONTEXT_SECTIONS_BY_KIND,
  assistantCompressedSummarySchema,
  assistantContextConfigSchema,
  assistantSessionRetentionPolicySchema,
  assistantTurnAttachmentSummarySchema,
  createDefaultAssistantContextConfig,
  type AssistantCompressedSummary,
  type AssistantContextConfig,
  type AssistantContextConfigPatch,
  type AssistantKind,
  type AssistantSessionRetentionPolicy,
  type AssistantTurnAttachmentSummary,
} from "@ai-novel/shared/types/assistantEnhancements";
import {
  ASSISTANT_RETENTION_POLICY_KEY,
  ASSISTANT_SESSION_META_PREFIX,
  deletedOutlineProposalsKey,
  parseScopeKeyFromMetaKey,
  sessionMetaKey,
  turnAttachmentsKey,
} from "./scopes";

export const assistantSessionMetaSchema = z.object({
  title: z.string().trim().max(120).nullable().default(null),
  contextConfig: assistantContextConfigSchema.optional(),
  compressedSummary: assistantCompressedSummarySchema.nullable().default(null),
  createdAt: z.string().trim().min(1),
  updatedAt: z.string().trim().min(1),
});

export type AssistantSessionMeta = z.infer<typeof assistantSessionMetaSchema>;

type MaybeAppSettingDb = Partial<Pick<PrismaClient, "appSetting">>;

function hasAppSetting(db: MaybeAppSettingDb): db is Pick<PrismaClient, "appSetting"> {
  return Boolean(db && db.appSetting && typeof db.appSetting.findUnique === "function");
}

export function normalizeAssistantContextConfig(
  kind: AssistantKind,
  existing?: AssistantContextConfig | null,
  patch?: AssistantContextConfigPatch | null,
): AssistantContextConfig {
  const defaults = createDefaultAssistantContextConfig(kind);
  const allowed = new Set(ASSISTANT_CONTEXT_SECTIONS_BY_KIND[kind]);
  const rawSections = patch?.includedSections ?? existing?.includedSections ?? defaults.includedSections;
  const filteredSections = rawSections
    ? Array.from(new Set(rawSections.filter((section) => allowed.has(section))))
    : [...ASSISTANT_CONTEXT_SECTIONS_BY_KIND[kind]];

  const rawRange = patch && "chapterRange" in patch
    ? patch.chapterRange
    : (existing?.chapterRange ?? null);
  let chapterRange: AssistantContextConfig["chapterRange"] = null;
  if (rawRange && (rawRange.from != null || rawRange.to != null)) {
    const from = typeof rawRange.from === "number" && rawRange.from > 0 ? Math.floor(rawRange.from) : null;
    const to = typeof rawRange.to === "number" && rawRange.to > 0 ? Math.floor(rawRange.to) : null;
    chapterRange = from != null && to != null && from > to
      ? { from: to, to: from }
      : { from, to };
  }

  return assistantContextConfigSchema.parse({
    includedSections: filteredSections,
    chapterRange,
    maxHistoryTurns: patch?.maxHistoryTurns ?? existing?.maxHistoryTurns ?? defaults.maxHistoryTurns,
    autoSummarize: patch?.autoSummarize ?? existing?.autoSummarize ?? defaults.autoSummarize,
    summarizeThresholdTurns: patch?.summarizeThresholdTurns ?? existing?.summarizeThresholdTurns ?? defaults.summarizeThresholdTurns,
  });
}

export class AssistantSessionStore {
  constructor(private readonly db: MaybeAppSettingDb) {}

  async readSessionMeta(scopeKey: string): Promise<AssistantSessionMeta | null> {
    if (!hasAppSetting(this.db)) return null;
    const row = await this.db.appSetting.findUnique({ where: { key: sessionMetaKey(scopeKey) } });
    if (!row?.value) return null;
    try {
      const parsed = assistantSessionMetaSchema.safeParse(JSON.parse(row.value));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async saveSessionMeta(scopeKey: string, meta: AssistantSessionMeta): Promise<AssistantSessionMeta> {
    const validated = assistantSessionMetaSchema.parse(meta);
    if (!hasAppSetting(this.db)) return validated;
    const key = sessionMetaKey(scopeKey);
    const value = JSON.stringify(validated);
    await this.db.appSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
    return validated;
  }

  async patchSessionMeta(
    kind: AssistantKind,
    scopeKey: string,
    patch: {
      title?: string | null;
      contextConfig?: AssistantContextConfigPatch;
      compressedSummary?: AssistantCompressedSummary | null;
    },
  ): Promise<AssistantSessionMeta> {
    const now = new Date().toISOString();
    const existing = await this.readSessionMeta(scopeKey);
    const nextTitle = patch.title !== undefined
      ? (patch.title?.trim() || null)
      : (existing?.title ?? null);
    const nextConfig = patch.contextConfig !== undefined
      ? normalizeAssistantContextConfig(kind, existing?.contextConfig, patch.contextConfig)
      : (existing?.contextConfig ?? createDefaultAssistantContextConfig(kind));
    const nextSummary = patch.compressedSummary !== undefined
      ? patch.compressedSummary
      : (existing?.compressedSummary ?? null);

    return this.saveSessionMeta(scopeKey, {
      title: nextTitle,
      contextConfig: nextConfig,
      compressedSummary: nextSummary,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  }

  async deleteSessionMeta(scopeKey: string): Promise<void> {
    if (!hasAppSetting(this.db)) return;
    await this.db.appSetting.deleteMany({ where: { key: sessionMetaKey(scopeKey) } });
  }

  async listSessionMetaByPrefix(scopePrefix: string): Promise<Map<string, AssistantSessionMeta>> {
    const map = new Map<string, AssistantSessionMeta>();
    if (!hasAppSetting(this.db)) return map;
    const rows = await this.db.appSetting.findMany({
      where: { key: { startsWith: `${ASSISTANT_SESSION_META_PREFIX}${scopePrefix}` } },
    });
    for (const row of rows) {
      const scopeKey = parseScopeKeyFromMetaKey(row.key);
      if (!scopeKey) continue;
      try {
        const parsed = assistantSessionMetaSchema.safeParse(JSON.parse(row.value));
        if (parsed.success) map.set(scopeKey, parsed.data);
      } catch {
        // Ignore malformed metadata rows.
      }
    }
    return map;
  }

  async saveTurnAttachments(turnId: string, attachments: AssistantTurnAttachmentSummary[]): Promise<void> {
    if (!attachments.length || !hasAppSetting(this.db)) return;
    const validated = z.array(assistantTurnAttachmentSummarySchema).parse(attachments);
    const key = turnAttachmentsKey(turnId);
    const value = JSON.stringify(validated);
    await this.db.appSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }

  async readTurnAttachmentsMap(turnIds: readonly string[]): Promise<Map<string, AssistantTurnAttachmentSummary[]>> {
    const map = new Map<string, AssistantTurnAttachmentSummary[]>();
    if (!turnIds.length || !hasAppSetting(this.db)) return map;
    const keys = turnIds.map((id) => turnAttachmentsKey(id));
    const rows = await this.db.appSetting.findMany({
      where: { key: { in: keys } },
    });
    const byKey = new Map(rows.map((row) => [row.key, row.value]));
    for (const turnId of turnIds) {
      const raw = byKey.get(turnAttachmentsKey(turnId));
      if (!raw) continue;
      try {
        const parsed = z.array(assistantTurnAttachmentSummarySchema).safeParse(JSON.parse(raw));
        if (parsed.success && parsed.data.length > 0) {
          map.set(turnId, parsed.data);
        }
      } catch {
        // Ignore malformed attachment metadata rows.
      }
    }
    return map;
  }

  async deleteTurnAttachments(turnIds: readonly string[]): Promise<void> {
    if (!turnIds.length || !hasAppSetting(this.db)) return;
    await this.db.appSetting.deleteMany({
      where: { key: { in: turnIds.map((id) => turnAttachmentsKey(id)) } },
    });
  }

  async readRetentionPolicy(): Promise<AssistantSessionRetentionPolicy> {
    if (!hasAppSetting(this.db)) {
      return assistantSessionRetentionPolicySchema.parse({});
    }
    const row = await this.db.appSetting.findUnique({ where: { key: ASSISTANT_RETENTION_POLICY_KEY } });
    if (!row?.value) return assistantSessionRetentionPolicySchema.parse({});
    try {
      const parsed = assistantSessionRetentionPolicySchema.safeParse(JSON.parse(row.value));
      return parsed.success ? parsed.data : assistantSessionRetentionPolicySchema.parse({});
    } catch {
      return assistantSessionRetentionPolicySchema.parse({});
    }
  }

  async saveRetentionPolicy(input: AssistantSessionRetentionPolicy): Promise<AssistantSessionRetentionPolicy> {
    const validated = assistantSessionRetentionPolicySchema.parse(input);
    if (!hasAppSetting(this.db)) return validated;
    const value = JSON.stringify(validated);
    await this.db.appSetting.upsert({
      where: { key: ASSISTANT_RETENTION_POLICY_KEY },
      create: { key: ASSISTANT_RETENTION_POLICY_KEY, value },
      update: { value },
    });
    return validated;
  }

  async readDeletedOutlineProposalIds(projectId: string): Promise<Set<string>> {
    if (!projectId || !hasAppSetting(this.db)) return new Set();
    const row = await this.db.appSetting.findUnique({ where: { key: deletedOutlineProposalsKey(projectId) } });
    if (!row?.value) return new Set();
    try {
      const parsed: unknown = JSON.parse(row.value);
      return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string" && id.trim().length > 0) : []);
    } catch {
      return new Set();
    }
  }

  async addDeletedOutlineProposalIds(projectId: string, proposalIds: ReadonlyArray<string>): Promise<void> {
    const cleaned = proposalIds.map((id) => id.trim()).filter(Boolean);
    if (!projectId || cleaned.length === 0 || !hasAppSetting(this.db)) return;
    const existing = await this.readDeletedOutlineProposalIds(projectId);
    for (const id of cleaned) existing.add(id);
    const key = deletedOutlineProposalsKey(projectId);
    const value = JSON.stringify(Array.from(existing));
    await this.db.appSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
}
