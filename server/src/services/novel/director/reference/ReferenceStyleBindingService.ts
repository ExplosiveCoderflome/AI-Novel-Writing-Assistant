import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { CreativeCarryoverClosenessMode } from "@ai-novel/shared/types/creativeCarryoverContract";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { buildStyleRuleSetFromFeatures, decideStyleFeatureDecision } from "@ai-novel/shared/types/styleEngine";
import { prisma } from "../../../../db/prisma";
import { StyleBindingService } from "../../../styleEngine/StyleBindingService";
import { styleExtractionTaskService } from "../../../styleEngine/StyleExtractionTaskService";
import { StyleProfileService } from "../../../styleEngine/StyleProfileService";
import { normalizeProfileFeaturesForRead, parseJsonArray } from "../../../styleEngine/helpers";
import { REFERENCE_STYLE_SETTLED, referenceStyleBindingStateKey, settlePendingReferenceStyle } from "../../../styleEngine/bindings/referenceBindingState";

const SOURCE_TYPE = "from_knowledge_document" as const;
type ReferencePreset = "balanced" | "transfer";
type Source = { documentId: string; document: { title: string } };
type PendingBinding = { bookAnalysisId: string; presetKey: ReferencePreset };

export interface ReferenceStyleOpeningInput {
  novelId: string;
  referenceBookAnalysisId?: string | null;
  writingMode?: string | null;
  closenessMode?: CreativeCarryoverClosenessMode | null;
  styleProfileId?: string | null;
  provider?: LLMProvider;
  model?: string;
}

export function referenceStylePreset(closenessMode?: CreativeCarryoverClosenessMode | null): ReferencePreset {
  return closenessMode === "structure_only" ? "transfer" : "balanced";
}

function referenceStyleName(title: string, presetKey: ReferencePreset): string {
  return `《${title}》· 仿写写法（${presetKey === "transfer" ? "写法迁移" : "平衡保留"}）`;
}

function parsePendingBinding(value?: string): PendingBinding | null {
  if (!value || value === REFERENCE_STYLE_SETTLED) return null;
  const parsed = JSON.parse(value) as Partial<PendingBinding> | null;
  return parsed && typeof parsed.bookAnalysisId === "string"
    && (parsed.presetKey === "balanced" || parsed.presetKey === "transfer")
    ? { bookAnalysisId: parsed.bookAnalysisId, presetKey: parsed.presetKey }
    : null;
}

export class ReferenceStyleBindingService {
  private readonly resolvingProfiles = new Map<string, Promise<string | null>>();
  private readonly enqueuingTasks = new Map<string, Promise<void>>();

  constructor(
    private readonly db: Pick<PrismaClient, "appSetting" | "bookAnalysis" | "novel" | "styleBinding" | "styleProfile" | "styleExtractionTask" | "$transaction"> = prisma,
    private readonly styles: Pick<StyleProfileService, "createManualProfile"> = new StyleProfileService(),
    private readonly extraction: Pick<typeof styleExtractionTaskService, "createTask"> = styleExtractionTaskService,
    private readonly bindings: Pick<StyleBindingService, "ensureNovelDefault"> = new StyleBindingService(),
  ) {}

  async scheduleOrBindForNovel(input: ReferenceStyleOpeningInput): Promise<void> {
    const bookAnalysisId = input.referenceBookAnalysisId?.trim();
    if (!bookAnalysisId || input.writingMode === "continuation" || input.styleProfileId?.trim()) return;
    const { novelId } = input;
    const key = referenceStyleBindingStateKey(novelId);
    try {
      const state = await this.db.appSetting.findUnique({ where: { key }, select: { value: true } });
      if (state?.value === REFERENCE_STYLE_SETTLED) return;
      if (await this.hasNovelBinding(novelId)) {
        await this.db.appSetting.upsert({ where: { key }, create: { key, value: REFERENCE_STYLE_SETTLED }, update: { value: REFERENCE_STYLE_SETTLED } });
        return;
      }

      const source = await this.db.bookAnalysis.findUnique({
        where: { id: bookAnalysisId, status: "succeeded" },
        select: {
          documentId: true,
          documentVersion: { select: { content: true } },
          document: { select: { title: true, status: true, activeVersion: { select: { content: true } } } },
        },
      });
      const sourceText = source?.documentVersion?.content?.trim()
        || (source?.document.status === "enabled" ? source.document.activeVersion?.content?.trim() : undefined);
      if (!source || !sourceText) {
        console.warn("[reference-style] Source text unavailable", { novelId, bookAnalysisId });
        return;
      }

      const presetKey = referenceStylePreset(input.closenessMode);
      const value = JSON.stringify({ bookAnalysisId, presetKey } satisfies PendingBinding);
      const pending = await this.db.appSetting.upsert({ where: { key }, create: { key, value }, update: {}, select: { value: true } });
      if (pending.value !== value) return;
      const profileId = await this.findReadyProfile(source, presetKey);
      if (profileId) await this.bindReadyProfile(novelId, value, bookAnalysisId, profileId);
      else await this.queueExtraction(source, presetKey, sourceText, input.provider, input.model);
    } catch (error) {
      this.warn(novelId, "opening", error);
    }
  }

  async tryBindExistingReadyProfile(novelId: string): Promise<void> {
    try {
      const state = await this.db.appSetting.findUnique({ where: { key: referenceStyleBindingStateKey(novelId) }, select: { value: true } });
      const pending = parsePendingBinding(state?.value);
      if (!state || !pending) return;
      if (await this.hasNovelBinding(novelId)) {
        await settlePendingReferenceStyle(this.db, novelId);
        return;
      }
      const source = await this.db.bookAnalysis.findUnique({
        where: { id: pending.bookAnalysisId, status: "succeeded" },
        select: { documentId: true, document: { select: { title: true } } },
      });
      if (!source) return;
      const profileId = await this.findReadyProfile(source, pending.presetKey);
      if (profileId) await this.bindReadyProfile(novelId, state.value, pending.bookAnalysisId, profileId);
    } catch (error) {
      this.warn(novelId, "chapter", error);
    }
  }

  private async hasNovelBinding(novelId: string): Promise<boolean> {
    return Boolean(await this.db.styleBinding.findFirst({ where: { targetType: "novel", targetId: novelId }, select: { id: true } }));
  }

  private async bindReadyProfile(novelId: string, expected: string, bookAnalysisId: string, profileId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const claimed = await tx.appSetting.updateMany({
        where: { key: referenceStyleBindingStateKey(novelId), value: expected },
        data: { value: REFERENCE_STYLE_SETTLED },
      });
      if (claimed.count === 0) return;
      const novel = await tx.novel.findUnique({ where: { id: novelId }, select: { writingMode: true, referenceBookAnalysisId: true } });
      if (novel?.writingMode !== "continuation" && novel?.referenceBookAnalysisId === bookAnalysisId) {
        await this.bindings.ensureNovelDefault(novelId, profileId, tx);
      }
    });
  }

  private async findReadyProfile(source: Source, presetKey: ReferencePreset): Promise<string | null> {
    const key = JSON.stringify([source.documentId, presetKey]);
    const inFlight = this.resolvingProfiles.get(key);
    if (inFlight) return inFlight;
    const work = this.readOrDeriveProfile(source, presetKey);
    this.resolvingProfiles.set(key, work);
    try { return await work; } finally { this.resolvingProfiles.delete(key); }
  }

  private async readOrDeriveProfile(source: Source, presetKey: ReferencePreset): Promise<string | null> {
    const sourceKey = { sourceType: SOURCE_TYPE, sourceRefId: source.documentId };
    const where = { status: "active", ...sourceKey };
    const latest = await this.db.styleProfile.findFirst({
      where: { ...where, selectedExtractionPresetKey: presetKey }, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], select: { id: true },
    });
    if (latest) return latest.id;

    const profiles = await this.db.styleProfile.findMany({
      where: { ...where, extractedFeaturesJson: { not: null }, NOT: { extractedFeaturesJson: "[]" } },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: { extractedFeaturesJson: true, category: true, tagsJson: true, applicableGenresJson: true,
        extractionAntiAiRuleKeysJson: true, antiAiBindings: { where: { enabled: true }, select: { antiAiRuleId: true } } },
    });
    for (const profile of profiles) {
      const features = normalizeProfileFeaturesForRead(profile.extractedFeaturesJson);
      if (!features.length) continue;
      const extractedFeatures = features.map(feature => {
        const decision = decideStyleFeatureDecision(feature, presetKey);
        return { ...feature, selectedDecision: decision, enabled: decision !== "remove" };
      });
      const created = await this.styles.createManualProfile({
        ...sourceKey,
        ...buildStyleRuleSetFromFeatures(extractedFeatures),
        name: referenceStyleName(source.document.title, presetKey),
        category: profile.category ?? undefined,
        tags: parseJsonArray(profile.tagsJson),
        applicableGenres: parseJsonArray(profile.applicableGenresJson),
        extractedFeatures,
        extractionAntiAiRuleKeys: parseJsonArray(profile.extractionAntiAiRuleKeysJson),
        antiAiRuleIds: profile.antiAiBindings.map(binding => binding.antiAiRuleId),
        selectedExtractionPresetKey: presetKey,
      });
      return created.id;
    }
    return null;
  }

  private async queueExtraction(source: Source, presetKey: ReferencePreset, sourceText: string, provider?: LLMProvider, model?: string): Promise<void> {
    const key = JSON.stringify([source.documentId, presetKey]);
    const inFlight = this.enqueuingTasks.get(key);
    if (inFlight) return inFlight;
    const work = (async () => {
      const fields = { sourceType: SOURCE_TYPE, sourceRefId: source.documentId, presetKey };
      const active = await this.db.styleExtractionTask.findFirst({
        where: { ...fields, status: { in: ["queued", "running"] } }, select: { id: true },
      });
      if (active) return;
      const latestTask = await this.db.styleExtractionTask.findFirst({
        where: fields, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true, status: true },
      });
      if (latestTask?.status === "queued" || latestTask?.status === "running"
        || await this.findReadyProfile(source, presetKey)) return;
      // The same source, preset and previous attempt produce one queue row across server processes.
      const taskId = `reference-style-${createHash("sha256").update(JSON.stringify([key, latestTask?.id ?? null])).digest("hex")}`;
      try {
        await this.extraction.createTask({
          ...fields, taskId, name: referenceStyleName(source.document.title, presetKey), sourceText,
          sourceProcessingMode: "representative_sample", provider, model,
        });
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "P2002"
          && await this.db.styleExtractionTask.findUnique({ where: { id: taskId }, select: { id: true } }))) throw error;
      }
    })();
    this.enqueuingTasks.set(key, work);
    try { await work; } finally { this.enqueuingTasks.delete(key); }
  }

  private warn(novelId: string, phase: "opening" | "chapter", error: unknown): void {
    console.warn("[reference-style] Automatic binding skipped", { novelId, phase, errorType: error instanceof Error ? error.name : "UnknownError" });
  }
}

export const referenceStyleBindingService = new ReferenceStyleBindingService();
