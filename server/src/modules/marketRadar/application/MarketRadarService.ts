import { randomUUID } from "node:crypto";
import type {
  CreateMarketCreativeBriefRequest,
  MarketCreativeBrief,
  MarketCreativeSeed,
  MarketPlatformStatus,
  MarketProductionFoundationCandidate,
  MarketProductionFoundationSyncState,
  MarketRadarPlatform,
  MarketRadarAnalysisListSelection,
  MarketRankingItem,
  MarketScanRun,
  MarketTrendReport,
} from "@ai-novel/shared/types/marketRadar";
import {
  canStartMarketRadarAnalysis,
  MARKET_RADAR_ANALYSIS_STARTABLE_STATUSES,
  MARKET_RADAR_PLATFORMS,
} from "@ai-novel/shared/types/marketRadar";
import type {
  NovelCreateResourceRecommendation,
  NovelResourceRecommendationOption,
} from "@ai-novel/shared/types/novelResourceRecommendation";
import { prisma } from "../../../db/prisma";
import { StructuredOutputError } from "../../../llm/structuredOutput";
import { runWithLlmUsageTracking } from "../../../llm/usageTracking";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  marketCreativeBriefPrompt,
  marketPlatformDigestPrompt,
  marketTrendSynthesisPrompt,
} from "../../../prompting/prompts/marketRadar/marketRadar.prompts";
import type { MarketProductionFoundationDraft } from "../../../prompting/prompts/marketRadar/marketRadar.promptSchemas";
import { ensureSystemResourceStarterData } from "../../../services/bootstrap/SystemResourceBootstrapService";
import { GenreService, type GenreTreeNode } from "../../../services/genre/GenreService";
import { novelCreateResourceRecommendationService } from "../../../services/novel/NovelCreateResourceRecommendationService";
import { StoryModeService, type StoryModeTreeNode } from "../../../services/storyMode/StoryModeService";
import {
  collectMarketSource,
  hasPrivateUseCharacters,
  MARKET_RADAR_SOURCES,
} from "../infrastructure/marketRadarSources";

const REFRESH_GUARD_MS = 30 * 60 * 1000;
const FRESH_REPORT_MS = 24 * 60 * 60 * 1000;

interface MarketFoundationCatalogOption {
  id: string;
  name: string;
  path: string;
  description?: string | null;
  template?: string | null;
}

interface MarketStoryModeCatalogOption extends MarketFoundationCatalogOption {
  profile: StoryModeTreeNode["profile"];
}

interface StoredMarketBriefSelection {
  signals: MarketTrendReport["signals"];
  creativeSeed?: MarketCreativeSeed | null;
  productionFoundation?: NovelCreateResourceRecommendation | null;
  foundationStatus?: "resolved" | "pending" | "failed";
  foundationWarning?: string | null;
}

class MarketRadarAnalysisStageError extends Error {
  readonly stage: "platform_digest" | "cross_platform_synthesis";
  readonly platform?: MarketRadarPlatform;
  readonly causeError: unknown;

  constructor(stage: "platform_digest" | "cross_platform_synthesis", platform: MarketRadarPlatform | undefined, causeError: unknown) {
    super(causeError instanceof Error ? causeError.message : String(causeError));
    this.name = "MarketRadarAnalysisStageError";
    this.stage = stage;
    this.platform = platform;
    this.causeError = causeError;
  }
}

function formatMarketRadarAnalysisFailure(error: unknown): {
  stage: "platform_digest" | "cross_platform_synthesis" | "unknown";
  platform: MarketRadarPlatform | null;
  userMessage: string;
  diagnostics: Record<string, unknown>;
} {
  const stageError = error instanceof MarketRadarAnalysisStageError ? error : null;
  const stage = stageError?.stage ?? "unknown";
  const platform = stageError?.platform ?? null;
  const rootError = stageError ? stageError.causeError : error;
  const rawMessage = rootError instanceof Error ? rootError.message : String(rootError || "未知错误");
  const structured = rootError instanceof StructuredOutputError ? rootError : null;
  const stageLabel = stage === "platform_digest" && platform
    ? `${platformLabel(platform)}分榜摘要`
    : stage === "cross_platform_synthesis"
      ? "跨平台综合分析"
      : null;
  const userMessage = stageLabel
    ? `AI分析失败（${stageLabel}）：${rawMessage}`
    : `AI分析失败：${rawMessage}`;
  return {
    stage,
    platform,
    userMessage,
    diagnostics: {
      stage,
      platform,
      errorCategory: structured?.category ?? null,
      provider: structured?.diagnostics?.target?.provider ?? null,
      model: structured?.diagnostics?.target?.model ?? null,
      failureReason: structured?.diagnostics?.response?.failureReason ?? null,
      httpStatus: structured?.diagnostics?.response?.httpStatus ?? null,
      message: rawMessage,
    },
  };
}

interface StoredMarketReportData {
  signals: MarketTrendReport["signals"];
  productionFoundationDraft?: MarketProductionFoundationDraft | null;
  productionFoundationSync?: MarketProductionFoundationSyncState | null;
  /** Compatibility for reports produced by the short-lived automatic-sync implementation. */
  productionFoundation?: NovelCreateResourceRecommendation | null;
  analyzedLists?: MarketRadarAnalysisListSelection[];
  analyzedItemIds?: string[];
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function platformLabel(platform: MarketRadarPlatform): string {
  return MARKET_RADAR_SOURCES.find((source) => source.platform === platform)?.platformLabel ?? platform;
}

function normalizePlatforms(platforms?: MarketRadarPlatform[]): MarketRadarPlatform[] {
  const requested = platforms?.filter((platform, index, list) => (
    MARKET_RADAR_PLATFORMS.includes(platform) && list.indexOf(platform) === index
  ));
  return requested?.length ? requested : [...MARKET_RADAR_PLATFORMS];
}

function samePlatforms(left: string, right: MarketRadarPlatform[]): boolean {
  const saved = parseJson<MarketRadarPlatform[]>(left, []).sort();
  return JSON.stringify(saved) === JSON.stringify([...right].sort());
}

function toRankingItem(row: {
  id: string;
  rank: number;
  title: string;
  author: string | null;
  category: string | null;
  tagsJson: string | null;
  synopsis: string | null;
  heatLabel: string | null;
  serialStatus: string | null;
  sourceUrl: string;
  snapshot: { platform: string; listKey: string };
}): MarketRankingItem {
  return {
    id: row.id,
    platform: row.snapshot.platform as MarketRadarPlatform,
    listKey: row.snapshot.listKey,
    rank: row.rank,
    title: row.title,
    author: row.author,
    category: row.category,
    tags: parseJson<string[]>(row.tagsJson, []),
    synopsis: row.synopsis,
    heatLabel: row.heatLabel,
    serialStatus: row.serialStatus,
    sourceUrl: row.sourceUrl,
  };
}

function buildPlatformStatuses(snapshots: Array<{
  platform: string;
  status: string;
  error: string | null;
  capturedAt: Date;
  items: unknown[];
}>): MarketPlatformStatus[] {
  const availablePlatforms = MARKET_RADAR_PLATFORMS.filter((platform) => snapshots.some((snapshot) => snapshot.platform === platform));
  return availablePlatforms.map((platform) => {
    const rows = snapshots.filter((snapshot) => snapshot.platform === platform);
    const succeeded = rows.filter((row) => row.status === "succeeded");
    const failed = rows.filter((row) => row.status === "failed");
    const capturedAt = succeeded.map((row) => row.capturedAt).sort((a, b) => b.getTime() - a.getTime())[0];
    return {
      platform,
      status: succeeded.length > 0 ? failed.length > 0 ? "stale" : "succeeded" : "failed",
      itemCount: succeeded.reduce((sum, row) => sum + row.items.length, 0),
      capturedAt: capturedAt?.toISOString() ?? null,
      error: failed.map((row) => row.error).filter(Boolean).join("；") || null,
    };
  });
}

function formatRankingItems(items: MarketRankingItem[]): string {
  const groups = new Map<string, MarketRankingItem[]>();
  for (const item of items) {
    const key = `${item.title}::${item.author ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const isPrimary = (appearances: MarketRankingItem[]) => appearances.some((item) => item.listKey === "new_book" || item.listKey === "new_author");
  return [...groups.values()].sort((left, right) => Number(isPrimary(right)) - Number(isPrimary(left))).map((appearances) => {
    const item = appearances.sort((left, right) => left.rank - right.rank)[0];
    return [
    `证据层级=${isPrimary(appearances) ? "主要（新书榜或新晋作者榜）" : "辅助（成熟榜单，仅用于验证持续需求）"}`,
    `上榜记录=${appearances.map((appearance) => `${appearance.listKey}第${appearance.rank}名`).join("、")}`,
    `书名=${item.title}`,
    item.author ? `作者=${item.author}` : "",
    item.category ? `分类=${item.category}` : "",
    item.tags.length ? `公开标签=${item.tags.join("、")}` : "",
    item.heatLabel ? `公开热度=${item.heatLabel}` : "",
    item.serialStatus ? `状态=${item.serialStatus}` : "",
    item.synopsis ? `公开简介=${item.synopsis.slice(0, 320)}` : "",
    ].filter(Boolean).join(" | ");
  }).join("\n");
}

function marketSourceKey(value: { platform: string; listKey: string }): string {
  return `${value.platform}:${value.listKey}`;
}

function normalizeAssetName(value: string): string {
  return value.trim().toLocaleLowerCase("zh-CN");
}

function flattenGenreCatalog(nodes: GenreTreeNode[], path: string[] = []): MarketFoundationCatalogOption[] {
  return nodes.flatMap((node) => {
    const nextPath = [...path, node.name];
    return [{
      id: node.id,
      name: node.name,
      path: nextPath.join(" / "),
      description: node.description,
      template: node.template,
    }, ...flattenGenreCatalog(node.children, nextPath)];
  });
}

function flattenStoryModeCatalog(nodes: StoryModeTreeNode[], path: string[] = []): MarketStoryModeCatalogOption[] {
  return nodes.flatMap((node) => {
    const nextPath = [...path, node.name];
    return [{
      id: node.id,
      name: node.name,
      path: nextPath.join(" / "),
      description: node.description,
      template: node.template,
      profile: node.profile,
    }, ...flattenStoryModeCatalog(node.children, nextPath)];
  });
}

function formatFoundationCatalog(options: MarketFoundationCatalogOption[]): string {
  return options.map((option) => [
    `ID=${option.id}`,
    `路径=${option.path}`,
    option.description ? `说明=${option.description}` : "",
  ].filter(Boolean).join(" | ")).join("\n");
}

function formatStoryModeCatalog(options: MarketStoryModeCatalogOption[]): string {
  return options.map((option) => [
    `ID=${option.id}`,
    `路径=${option.path}`,
    option.description ? `说明=${option.description}` : "",
    `核心驱动=${option.profile.coreDrive}`,
    `读者奖励=${option.profile.readerReward}`,
  ].filter(Boolean).join(" | ")).join("\n");
}

export function findMarketFoundationAsset<T extends { id: string; name: string }>(
  options: T[],
  draft: { existingId: string | null; name: string },
): T | null {
  if (draft.existingId) {
    return options.find((option) => option.id === draft.existingId) ?? null;
  }
  const nameKey = normalizeAssetName(draft.name);
  return options.find((option) => normalizeAssetName(option.name) === nameKey) ?? null;
}

export function parseStoredMarketBriefSelection(value: string): StoredMarketBriefSelection {
  const parsed = parseJson<MarketTrendReport["signals"] | StoredMarketBriefSelection>(value, []);
  return Array.isArray(parsed)
    ? { signals: parsed }
    : {
      signals: Array.isArray(parsed.signals) ? parsed.signals : [],
      creativeSeed: parsed.creativeSeed ?? null,
      productionFoundation: parsed.productionFoundation ?? null,
      ...(parsed.foundationStatus ? { foundationStatus: parsed.foundationStatus } : {}),
      ...(parsed.foundationWarning !== undefined ? { foundationWarning: parsed.foundationWarning } : {}),
    };
}

export function stripMarketBriefCreativeSeedSection(promptBlock: string): string {
  const trimmed = promptBlock.trim();
  if (!trimmed) return "";
  const markerIndex = trimmed.indexOf("【开书创意种子】");
  if (markerIndex === -1) {
    return trimmed;
  }
  return trimmed.slice(0, markerIndex).trim();
}

function normalizeComparableText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export interface ResolvedCandidateMarketBrief {
  marketBriefPrompt: string;
  openingConstraintGuidance: string;
  authorOverriddenFields: Array<"idea" | "bookSellingPoint" | "first30ChapterPromise">;
  radarDefaultFields: Array<"idea" | "bookSellingPoint" | "first30ChapterPromise">;
}

/**
 * Resolves a stored market creative brief for opening candidate generation (BUG-07).
 * Strips the embedded `【开书创意种子】` block so old radar opening events/promises are never
 * re-injected alongside (or in conflict with) the author's current fields, and explicitly
 * distinguishes author-modified hard constraints from radar-prefilled flexible examples.
 */
export function resolveMarketBriefForCandidateInput(params: {
  promptBlock: string;
  selectedSignalsJson?: string | null;
  authorInput: {
    idea?: string | null;
    bookSellingPoint?: string | null;
    first30ChapterPromise?: string | null;
  };
}): ResolvedCandidateMarketBrief {
  const cleanedBackground = stripMarketBriefCreativeSeedSection(params.promptBlock);
  const parsed = params.selectedSignalsJson
    ? parseStoredMarketBriefSelection(params.selectedSignalsJson)
    : { signals: [], creativeSeed: null };
  const seed = parsed.creativeSeed;

  const authorOverriddenFields: ResolvedCandidateMarketBrief["authorOverriddenFields"] = [];
  const radarDefaultFields: ResolvedCandidateMarketBrief["radarDefaultFields"] = [];

  if (seed) {
    const pairs: Array<{
      key: "idea" | "bookSellingPoint" | "first30ChapterPromise";
      authorVal: string;
      seedVal: string;
    }> = [
      {
        key: "idea",
        authorVal: normalizeComparableText(params.authorInput.idea),
        seedVal: normalizeComparableText(seed.openingIdea),
      },
      {
        key: "bookSellingPoint",
        authorVal: normalizeComparableText(params.authorInput.bookSellingPoint),
        seedVal: normalizeComparableText(seed.bookSellingPoint),
      },
      {
        key: "first30ChapterPromise",
        authorVal: normalizeComparableText(params.authorInput.first30ChapterPromise),
        seedVal: normalizeComparableText(seed.first30ChapterPromise),
      },
    ];
    for (const pair of pairs) {
      if (!pair.authorVal || !pair.seedVal) continue;
      if (pair.authorVal === pair.seedVal) {
        radarDefaultFields.push(pair.key);
      } else {
        authorOverriddenFields.push(pair.key);
      }
    }
  }

  const fieldNameMap: Record<"idea" | "bookSellingPoint" | "first30ChapterPromise", string> = {
    idea: "起始想法",
    bookSellingPoint: "核心卖点",
    first30ChapterPromise: "前30章承诺",
  };
  const guidanceLines: string[] = [];
  if (authorOverriddenFields.length > 0) {
    const names = authorOverriddenFields.map((k) => fieldNameMap[k]).join("、");
    guidanceLines.push(
      `【作者已手动改写（最高优先级硬约束）】作者已亲自修改「${names}」。必须严格遵守作者当前填写的内容（包括任何否定或反向设定），严禁被原始市场简报中的旧开局、旧角色或旧承诺覆盖。`,
    );
  }
  if (radarDefaultFields.length > 0) {
    const names = radarDefaultFields.map((k) => fieldNameMap[k]).join("、");
    guidanceLines.push(
      `【热门题材雷达自动预填（可自由重构的示范材料）】「${names}」当前沿用雷达默认预填的示例。两套候选只需保留核心题材、世界观基调与金手指大方向，其中的具体开场事件、首遇角色与前30章套路都可以按 A/B 两条路线彻底改写，严禁把同一场示范戏复制进两套方案。`,
    );
  }
  if (cleanedBackground && guidanceLines.length === 0) {
    guidanceLines.push(
      "【市场参考边界】下方市场简报仅作题材与读者偏好背景参考；所有设定均以作者当前填写的起始想法与字段为准。",
    );
  }

  return {
    marketBriefPrompt: cleanedBackground,
    openingConstraintGuidance: guidanceLines.join("\n"),
    authorOverriddenFields,
    radarDefaultFields,
  };
}

export function buildMarketBriefRuntimePromptBlock(
  promptBlock: string,
  creativeSeed: MarketCreativeSeed,
  selectedSignals: MarketTrendReport["signals"],
): string {
  return [
    promptBlock.trim(),
    "【用户确认的市场信号】",
    ...selectedSignals.map((signal) => `- ${signal.kind}｜${signal.label}：${signal.summary}`),
    "【开书创意种子】",
    `起始想法：${creativeSeed.openingIdea}`,
    `金手指 / 核心优势：${creativeSeed.coreAdvantage}`,
    `核心卖点：${creativeSeed.bookSellingPoint}`,
    `前30章承诺：${creativeSeed.first30ChapterPromise}`,
  ].join("\n");
}

function markMarketRecommended(
  recommendation: NovelCreateResourceRecommendation,
): NovelCreateResourceRecommendation {
  const markOption = (option: NovelResourceRecommendationOption): NovelResourceRecommendationOption => ({
    ...option,
    source: "market_recommended",
  });
  return {
    ...recommendation,
    genre: markOption(recommendation.genre),
    primaryStoryMode: markOption(recommendation.primaryStoryMode),
    secondaryStoryMode: recommendation.secondaryStoryMode
      ? markOption(recommendation.secondaryStoryMode)
      : null,
  };
}

export function toMarketFoundationCandidate(data: Pick<StoredMarketReportData, "productionFoundationDraft" | "productionFoundation">): MarketProductionFoundationCandidate | null {
  const draft = data.productionFoundationDraft;
  if (draft) {
    const toCandidate = (asset: MarketProductionFoundationDraft["genre"]) => ({
      existingId: asset.existingId,
      name: asset.name,
      reason: asset.reason,
    });
    return {
      genre: toCandidate(draft.genre),
      primaryStoryMode: toCandidate(draft.primaryStoryMode),
      secondaryStoryMode: draft.secondaryStoryMode ? toCandidate(draft.secondaryStoryMode) : null,
    };
  }
  const legacy = data.productionFoundation;
  return legacy ? {
    genre: { existingId: legacy.genre.id, name: legacy.genre.name, reason: legacy.genre.reason },
    primaryStoryMode: {
      existingId: legacy.primaryStoryMode.id,
      name: legacy.primaryStoryMode.name,
      reason: legacy.primaryStoryMode.reason,
    },
    secondaryStoryMode: legacy.secondaryStoryMode ? {
      existingId: legacy.secondaryStoryMode.id,
      name: legacy.secondaryStoryMode.name,
      reason: legacy.secondaryStoryMode.reason,
    } : null,
  } : null;
}

export function selectMarketAnalysisSnapshots<T extends { platform: string; listKey: string }>(
  snapshots: T[],
  selectedLists?: MarketRadarAnalysisListSelection[],
): T[] {
  if (selectedLists?.length) {
    const selectedKeys = new Set(selectedLists.map(marketSourceKey));
    return snapshots.filter((snapshot) => selectedKeys.has(marketSourceKey(snapshot)));
  }
  const newBookPlatforms = new Set(snapshots
    .filter((snapshot) => snapshot.listKey === "new_book" || snapshot.listKey === "new_author")
    .map((snapshot) => snapshot.platform));
  return snapshots.filter((snapshot) => (
    !newBookPlatforms.has(snapshot.platform)
    || snapshot.listKey === "new_book"
    || snapshot.listKey === "new_author"
  ));
}

export function selectMarketAnalysisItems<T extends { id: string }>(items: T[], selectedItemIds?: string[]): T[] {
  if (!selectedItemIds?.length) return items;
  const selectedIds = new Set(selectedItemIds);
  return items.filter((item) => selectedIds.has(item.id));
}

export class MarketRadarService {
  private readonly genreService = new GenreService();

  private readonly storyModeService = new StoryModeService();

  private readonly startScanChains = new Map<string, Promise<unknown>>();

  private readonly activeAnalysisAttempts = new Map<string, { token: string; controller: AbortController }>();

  private readonly pendingBriefFoundation = new Map<string, Promise<{ brief: MarketCreativeBrief; errorMessage: string | null }>>();

  listSources() {
    return MARKET_RADAR_SOURCES;
  }

  private enqueueStartScan<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.startScanChains.get(key) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    const tail = next.then(() => undefined, () => undefined);
    const cleanup = tail.finally(() => {
      if (this.startScanChains.get(key) === cleanup) {
        this.startScanChains.delete(key);
      }
    });
    this.startScanChains.set(key, cleanup);
    return next;
  }

  async recoverInterruptedRuns(): Promise<void> {
    for (const attempt of this.activeAnalysisAttempts.values()) {
      attempt.controller.abort();
    }
    this.activeAnalysisAttempts.clear();
    await prisma.marketScanRun.updateMany({
      where: { status: { in: ["queued", "running", "analyzing"] } },
      data: { status: "interrupted", analysisToken: null, lastError: "任务因应用重启而中断，请重新扫榜或分析。", finishedAt: new Date() },
    });
  }

  async startScan(
    platforms?: MarketRadarPlatform[],
    options: { force?: boolean } = {},
  ): Promise<MarketScanRun> {
    const requestedPlatforms = normalizePlatforms(platforms);
    const platformKey = [...requestedPlatforms].sort().join(",");
    return this.enqueueStartScan(platformKey, async () => {
      // Layer 1: Active-run dedupe without 30-minute cutoff (always reuse in-progress scans/analyses)
      const activeRuns = await prisma.marketScanRun.findMany({
        where: { status: { in: ["queued", "running", "analyzing"] } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 20,
      });
      const activeSamePlatform = activeRuns.find((item) => samePlatforms(item.requestedPlatformsJson, requestedPlatforms));
      if (activeSamePlatform) {
        const active = await this.getScan(activeSamePlatform.id);
        if (active) return { ...active, reused: true };
      }

      // Layer 2: 30-minute completed-snapshot reuse (checks latest run including failed/interrupted)
      if (!options.force) {
        const recentRuns = await prisma.marketScanRun.findMany({
          where: { createdAt: { gte: new Date(Date.now() - REFRESH_GUARD_MS) } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 20,
          include: { snapshots: { include: { items: true } } },
        });
        const latestSamePlatform = recentRuns.find((item) => samePlatforms(item.requestedPlatformsJson, requestedPlatforms));
        if (latestSamePlatform) {
          const isReusableCompletedStatus = ["ready", "succeeded", "partial"].includes(latestSamePlatform.status);
          const hasObfuscatedFanqieData = latestSamePlatform.snapshots.some((snapshot) => snapshot.platform === "fanqie"
            && snapshot.items.some((item) => hasPrivateUseCharacters(item.title) || hasPrivateUseCharacters(item.author)));
          const hasLegacyCompletedProgress = isReusableCompletedStatus && latestSamePlatform.progress < 1;
          if (isReusableCompletedStatus && !hasObfuscatedFanqieData && !hasLegacyCompletedProgress) {
            const reused = await this.getScan(latestSamePlatform.id);
            if (reused) return { ...reused, reused: true };
          }
        }
      }

      const run = await prisma.marketScanRun.create({
        data: { requestedPlatformsJson: JSON.stringify(requestedPlatforms) },
      });
      setImmediate(() => void this.collectRankings(run.id).catch(async (error) => {
        const message = error instanceof Error ? error.message : "扫榜失败";
        console.error("[market-radar] scan failed", error);
        await prisma.marketScanRun.updateMany({
          where: { id: run.id, status: { in: ["queued", "running"] } },
          data: { status: "failed", progress: 1, lastError: message, finishedAt: new Date() },
        });
      }));
      const created = await this.getScan(run.id);
      return { ...(created as MarketScanRun), reused: false };
    });
  }

  async startAnalysis(
    runId: string,
    input: { selectedLists?: MarketRadarAnalysisListSelection[]; selectedItemIds?: string[] } = {},
  ): Promise<MarketScanRun> {
    const run = await prisma.marketScanRun.findUnique({
      where: { id: runId },
      include: { snapshots: { include: { items: true } } },
    });
    if (!run) throw new Error("扫榜任务不存在。");
    if (run.status === "queued" || run.status === "running") throw new Error("榜单仍在采集中，请稍后再分析。");
    if (run.status === "analyzing") return this.getScan(runId) as Promise<MarketScanRun>;
    if (!canStartMarketRadarAnalysis(run.status as MarketScanRun["status"])) throw new Error("当前扫榜任务无法启动AI分析，请重新扫榜。");
    const successful = run.snapshots.filter((snapshot) => snapshot.status === "succeeded" && snapshot.items.length > 0);
    if (successful.length === 0) throw new Error("没有可供AI分析的榜单数据。");
    const requestedItemIds = [...new Set(input.selectedItemIds ?? [])];
    const availableItemIds = new Set(successful.flatMap((snapshot) => snapshot.items.map((item) => item.id)));
    if (requestedItemIds.some((id) => !availableItemIds.has(id))) throw new Error("选择中包含不属于本次榜单的作品，请重新选择。");
    const requestedSelections = requestedItemIds.length > 0
      ? successful.filter((snapshot) => snapshot.items.some((item) => requestedItemIds.includes(item.id))).map((snapshot) => ({
        platform: snapshot.platform as MarketRadarPlatform,
        listKey: snapshot.listKey,
      }))
      : input.selectedLists?.length
        ? input.selectedLists
        : selectMarketAnalysisSnapshots(successful).map((snapshot) => ({
          platform: snapshot.platform as MarketRadarPlatform,
          listKey: snapshot.listKey,
        }));
    const uniqueSelections = [...new Map(requestedSelections.map((selection) => [marketSourceKey(selection), selection])).values()];
    const selectedSnapshots = selectMarketAnalysisSnapshots(successful, uniqueSelections);
    if (selectedSnapshots.length !== uniqueSelections.length) throw new Error("选择中包含未成功获取的榜单，请重新选择。");

    const analysisToken = randomUUID();
    const claimed = await prisma.marketScanRun.updateMany({
      where: { id: runId, status: { in: [...MARKET_RADAR_ANALYSIS_STARTABLE_STATUSES] } },
      data: { status: "analyzing", analysisToken, progress: 0.05, lastError: null, finishedAt: null },
    });
    if (claimed.count > 0) {
      this.activeAnalysisAttempts.get(runId)?.controller.abort();
      const controller = new AbortController();
      this.activeAnalysisAttempts.set(runId, { token: analysisToken, controller });
      setImmediate(() => void this.analyzeRankings(runId, analysisToken, controller, uniqueSelections, requestedItemIds)
        .catch(async (error) => {
          controller.abort();
          const failure = formatMarketRadarAnalysisFailure(error);
          console.error("[market-radar] analysis failed", { runId, analysisToken, ...failure.diagnostics });
          const snapshots = await prisma.marketRankingSnapshot.findMany({ where: { runId }, include: { items: true } });
          const hasFailures = snapshots.some((snapshot) => snapshot.status === "failed");
          await prisma.marketScanRun.updateMany({
            where: { id: runId, status: "analyzing", analysisToken },
            data: {
              status: hasFailures ? "partial" : "ready",
              analysisToken: null,
              lastError: failure.userMessage,
              finishedAt: new Date(),
            },
          });
        })
        .finally(() => {
          if (this.activeAnalysisAttempts.get(runId)?.token === analysisToken) {
            this.activeAnalysisAttempts.delete(runId);
          }
        }));
    }
    return this.getScan(runId) as Promise<MarketScanRun>;
  }

  async getLatest(): Promise<MarketTrendReport | null> {
    const report = await prisma.marketTrendReport.findFirst({
      orderBy: { createdAt: "desc" },
      include: { run: { include: { snapshots: { include: { items: true } } } } },
    });
    return report ? this.serializeReport(report) : null;
  }

  async getLatestDisplayableScan(): Promise<MarketScanRun | null> {
    const run = await prisma.marketScanRun.findFirst({
      where: { snapshots: { some: { items: { some: {} } } } },
      orderBy: { createdAt: "desc" },
    });
    return run ? this.getScan(run.id) : null;
  }

  async getScan(id: string): Promise<MarketScanRun | null> {
    const run = await prisma.marketScanRun.findUnique({
      where: { id },
      include: {
        snapshots: { include: { items: true } },
        reports: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
      },
    });
    if (!run) return null;
    const latestReport = run.reports[0];
    const report = latestReport ? await this.getReport(latestReport.id) : null;
    return {
      id: run.id,
      status: run.status as MarketScanRun["status"],
      progress: run.progress,
      requestedPlatforms: parseJson<MarketRadarPlatform[]>(run.requestedPlatformsJson, []),
      platformStatuses: buildPlatformStatuses(run.snapshots),
      rankingItems: run.snapshots.flatMap((snapshot) => snapshot.items.map((item) => toRankingItem({ ...item, snapshot }))),
      report,
      provider: run.provider ?? null,
      model: run.model ?? null,
      lastError: run.lastError,
      createdAt: run.createdAt.toISOString(),
      startedAt: run.startedAt?.toISOString() ?? null,
      finishedAt: run.finishedAt?.toISOString() ?? null,
    };
  }

  async getReport(id: string): Promise<MarketTrendReport | null> {
    const report = await prisma.marketTrendReport.findUnique({
      where: { id },
      include: { run: { include: { snapshots: { include: { items: true } } } } },
    });
    return report ? this.serializeReport(report) : null;
  }

  async createBrief(input: CreateMarketCreativeBriefRequest): Promise<MarketCreativeBrief> {
    const report = await this.getReport(input.reportId);
    if (!report) throw new Error("市场分析报告不存在。");
    const uniqueIds = [...new Set(input.signalIds)];
    if (uniqueIds.length < 1 || uniqueIds.length > 5) throw new Error("请选择1至5项市场信号。");
    const selectedSignals = uniqueIds.map((id) => report.signals.find((signal) => signal.id === id)).filter(Boolean) as MarketTrendReport["signals"];
    if (selectedSignals.length !== uniqueIds.length) throw new Error("选择中包含不属于当前报告的市场信号。");
    return runWithLlmUsageTracking({ marketScanRunId: report.scanRunId, stage: "market_radar" }, async () => {
      const result = await runStructuredPrompt({
        asset: marketCreativeBriefPrompt,
        promptInput: {
          influenceMode: input.influenceMode,
          selectedSignalsText: selectedSignals.map((signal) => `${signal.kind}｜${signal.label}｜${signal.summary}`).join("\n"),
        },
        options: {
          temperature: 0.25,
          maxTokens: 2_800,
          reasoningEnabled: false,
          taskId: report.scanRunId,
          stage: "market_radar",
          itemKey: "creative_brief",
          entrypoint: "market_radar",
        },
      });
      const runtimePromptBlock = buildMarketBriefRuntimePromptBlock(
        result.output.promptBlock,
        result.output.creativeSeed,
        selectedSignals,
      );
      const baseSelection: StoredMarketBriefSelection = {
        signals: selectedSignals,
        creativeSeed: result.output.creativeSeed,
        productionFoundation: null,
        foundationStatus: "pending",
        foundationWarning: null,
      };
      const savedRow = await prisma.marketCreativeBrief.create({
        data: {
          reportId: report.id,
          influenceMode: input.influenceMode,
          selectedSignalsJson: JSON.stringify(baseSelection),
          summary: result.output.summary,
          promptBlock: runtimePromptBlock,
        },
      });
      const outcome = await this.resolveBriefFoundationSingleFlight(savedRow.id, report);
      return outcome.brief;
    });
  }

  async retryBriefFoundation(id: string): Promise<MarketCreativeBrief> {
    const row = await prisma.marketCreativeBrief.findUnique({ where: { id } });
    if (!row) throw new Error("市场创作简报不存在。");
    const selection = parseStoredMarketBriefSelection(row.selectedSignalsJson);
    if (selection.productionFoundation) {
      return this.serializeBrief(row);
    }
    const report = await this.getReport(row.reportId);
    const outcome = await this.resolveBriefFoundationSingleFlight(row.id, report);
    if (outcome.brief.productionFoundation) {
      return outcome.brief;
    }
    throw new Error(`补全题材与推进推荐失败：${outcome.errorMessage || "题材与推进推荐暂未生成。"}`);
  }

  private resolveBriefFoundationSingleFlight(
    briefId: string,
    report: MarketTrendReport | null,
  ): Promise<{ brief: MarketCreativeBrief; errorMessage: string | null }> {
    const existing = this.pendingBriefFoundation.get(briefId);
    if (existing) {
      return existing;
    }
    const task = this.executeBriefFoundationResolution(briefId, report).finally(() => {
      if (this.pendingBriefFoundation.get(briefId) === task) {
        this.pendingBriefFoundation.delete(briefId);
      }
    });
    this.pendingBriefFoundation.set(briefId, task);
    return task;
  }

  private async executeBriefFoundationResolution(
    briefId: string,
    report: MarketTrendReport | null,
  ): Promise<{ brief: MarketCreativeBrief; errorMessage: string | null }> {
    const row = await prisma.marketCreativeBrief.findUnique({ where: { id: briefId } });
    if (!row) throw new Error("市场创作简报不存在。");
    const selection = parseStoredMarketBriefSelection(row.selectedSignalsJson);
    if (selection.productionFoundation) {
      return { brief: this.serializeBrief(row), errorMessage: null };
    }
    const scanRunId = report?.scanRunId ?? null;
    return runWithLlmUsageTracking({ marketScanRunId: scanRunId, stage: "market_radar" }, async () => {
      try {
        const foundation = await novelCreateResourceRecommendationService.resolveRequired({
          marketBriefPrompt: row.promptBlock,
          genreId: report?.productionFoundationSync?.genre?.id,
          primaryStoryModeId: report?.productionFoundationSync?.storyModes?.primaryStoryMode.id,
          secondaryStoryModeId: report?.productionFoundationSync?.storyModes?.secondaryStoryMode?.id,
          description: selection.creativeSeed?.openingIdea,
          bookSellingPoint: selection.creativeSeed?.bookSellingPoint,
          first30ChapterPromise: selection.creativeSeed?.first30ChapterPromise,
          reasoningEnabled: false,
          taskId: scanRunId ?? undefined,
          stage: "market_radar",
          itemKey: "brief_resource_recommendation",
          entrypoint: "market_radar",
        });
        const productionFoundation = markMarketRecommended(foundation.recommendation);
        const persisted = await this.persistBriefFoundationMonotonic(briefId, {
          productionFoundation,
          foundationStatus: "resolved",
          foundationWarning: null,
        });
        return { brief: this.serializeBrief(persisted), errorMessage: null };
      } catch (error) {
        const warning = error instanceof Error ? error.message : "题材与推进推荐暂未生成。";
        console.error("[market-radar] brief resource recommendation failed", {
          briefId,
          reportId: row.reportId,
          scanRunId,
          message: warning,
        });
        const persisted = await this.persistBriefFoundationMonotonic(briefId, {
          productionFoundation: null,
          foundationStatus: "failed",
          foundationWarning: warning,
        });
        const serialized = this.serializeBrief(persisted);
        return {
          brief: serialized,
          errorMessage: serialized.productionFoundation ? null : warning,
        };
      }
    });
  }

  private async persistBriefFoundationMonotonic(
    briefId: string,
    patch: Pick<StoredMarketBriefSelection, "productionFoundation" | "foundationStatus" | "foundationWarning">,
  ) {
    return prisma.$transaction(async (tx) => {
      const latest = await tx.marketCreativeBrief.findUnique({ where: { id: briefId } });
      if (!latest) throw new Error("市场创作简报不存在。");
      const latestSelection = parseStoredMarketBriefSelection(latest.selectedSignalsJson);
      // Monotonic terminal invariant: once productionFoundation is resolved, never overwrite it with null/failed.
      if (latestSelection.productionFoundation) {
        return latest;
      }
      return tx.marketCreativeBrief.update({
        where: { id: briefId },
        data: {
          selectedSignalsJson: JSON.stringify({
            ...latestSelection,
            ...patch,
          } satisfies StoredMarketBriefSelection),
        },
      });
    });
  }

  async getBrief(id: string): Promise<MarketCreativeBrief | null> {
    const row = await prisma.marketCreativeBrief.findUnique({ where: { id } });
    return row ? this.serializeBrief(row) : null;
  }

  async getBriefForCandidateInput(
    id: string | null | undefined,
    authorInput: {
      idea?: string | null;
      bookSellingPoint?: string | null;
      first30ChapterPromise?: string | null;
    },
  ): Promise<ResolvedCandidateMarketBrief> {
    if (!id?.trim()) {
      return {
        marketBriefPrompt: "",
        openingConstraintGuidance: "",
        authorOverriddenFields: [],
        radarDefaultFields: [],
      };
    }
    const brief = await prisma.marketCreativeBrief.findUnique({
      where: { id: id.trim() },
      select: { promptBlock: true, selectedSignalsJson: true },
    });
    if (!brief) {
      return {
        marketBriefPrompt: "",
        openingConstraintGuidance: "",
        authorOverriddenFields: [],
        radarDefaultFields: [],
      };
    }
    return resolveMarketBriefForCandidateInput({
      promptBlock: brief.promptBlock,
      selectedSignalsJson: brief.selectedSignalsJson,
      authorInput,
    });
  }

  async getBriefPromptBlock(id?: string | null): Promise<string> {
    if (!id?.trim()) return "";
    const brief = await prisma.marketCreativeBrief.findUnique({ where: { id: id.trim() }, select: { promptBlock: true } });
    return brief?.promptBlock.trim() ?? "";
  }

  async listSavedTopics() {
    const rows = await prisma.marketSavedTopic.findMany({ orderBy: { createdAt: "desc" } });
    return rows.map((row) => ({ id: row.id, reportId: row.reportId, signalId: row.signalId, kind: row.kind as MarketTrendReport["signals"][number]["kind"], label: row.label || row.name || "未命名题材", summary: row.summary || row.reason || "", direction: row.direction as MarketTrendReport["signals"][number]["direction"], heat: row.heat, crowding: row.crowding, createdAt: row.createdAt.toISOString() }));
  }

  async saveTopic(input: { reportId: string; signalId: string }) {
    const report = await prisma.marketTrendReport.findUnique({ where: { id: input.reportId } });
    if (!report) throw new Error("市场分析报告不存在。");
    const stored = parseJson<StoredMarketReportData>(report.structuredDataJson, { signals: [] });
    const signal = stored.signals.find((item) => item.id === input.signalId);
    if (!signal) throw new Error("这条市场信号不属于当前报告。");
    const row = await prisma.marketSavedTopic.upsert({
      where: { reportId_signalId: { reportId: report.id, signalId: signal.id } },
      create: { reportId: report.id, signalId: signal.id, kind: signal.kind, label: signal.label, summary: signal.summary, direction: signal.direction, heat: signal.heat, crowding: signal.crowding },
      update: { kind: signal.kind, label: signal.label, summary: signal.summary, direction: signal.direction, heat: signal.heat, crowding: signal.crowding },
    });
    return { id: row.id, reportId: row.reportId, signalId: row.signalId, kind: row.kind as MarketTrendReport["signals"][number]["kind"], label: row.label, summary: row.summary, direction: row.direction as MarketTrendReport["signals"][number]["direction"], heat: row.heat, crowding: row.crowding, createdAt: row.createdAt.toISOString() };
  }

  async deleteSavedTopic(id: string): Promise<void> {
    await prisma.marketSavedTopic.delete({ where: { id } });
  }

  private async collectRankings(runId: string): Promise<void> {
    const run = await prisma.marketScanRun.update({
      where: { id: runId },
      data: { status: "running", startedAt: new Date(), progress: 0.05, lastError: null },
    });
    const requested = parseJson<MarketRadarPlatform[]>(run.requestedPlatformsJson, []);
    const sources = MARKET_RADAR_SOURCES.filter((source) => requested.includes(source.platform));
    await Promise.all(sources.map(async (source) => {
      try {
        const items = await collectMarketSource(source);
        await prisma.marketRankingSnapshot.create({
          data: {
            runId, platform: source.platform, listKey: source.listKey, listLabel: source.listLabel,
            channel: source.channel, sourceUrl: source.sourceUrl,
            items: { create: items.map((item) => ({
              rank: item.rank,
              title: item.title,
              author: item.author,
              category: item.category,
              tagsJson: JSON.stringify(item.tags),
              synopsis: item.synopsis,
              heatLabel: item.heatLabel,
              serialStatus: item.serialStatus,
              sourceUrl: item.sourceUrl,
            })) },
          },
        });
      } catch (error) {
        await prisma.marketRankingSnapshot.create({
          data: {
            runId, platform: source.platform, listKey: source.listKey, listLabel: source.listLabel,
            channel: source.channel, sourceUrl: source.sourceUrl, status: "failed",
            error: error instanceof Error ? error.message : "榜单采集失败",
          },
        });
      } finally {
        await prisma.marketScanRun.update({ where: { id: runId }, data: { progress: { increment: 0.9 / sources.length } } });
      }
    }));

    const snapshots = await prisma.marketRankingSnapshot.findMany({ where: { runId }, include: { items: true } });
    const successful = snapshots.filter((snapshot) => snapshot.status === "succeeded" && snapshot.items.length > 0);
    if (successful.length === 0) {
      await prisma.marketScanRun.update({ where: { id: runId }, data: { status: "failed", progress: 1, finishedAt: new Date(), lastError: "三个平台均未获取到可分析的公开榜单元数据。" } });
      return;
    }

    const hasFailures = snapshots.some((snapshot) => snapshot.status === "failed");
    await prisma.marketScanRun.update({
      where: { id: runId },
      data: { status: hasFailures ? "partial" : "ready", progress: 1, finishedAt: new Date() },
    });
  }

  private async analyzeRankings(
    runId: string,
    analysisToken: string,
    controller: AbortController,
    selectedLists: MarketRadarAnalysisListSelection[],
    selectedItemIds?: string[],
  ): Promise<void> {
    return runWithLlmUsageTracking({ marketScanRunId: runId, stage: "market_radar" }, async () => {
      const snapshots = await prisma.marketRankingSnapshot.findMany({ where: { runId }, include: { items: true } });
      const successful = snapshots.filter((snapshot) => snapshot.status === "succeeded" && snapshot.items.length > 0);
      const analysisSnapshots = selectMarketAnalysisSnapshots(successful, selectedLists)
        .map((snapshot) => ({ ...snapshot, items: selectMarketAnalysisItems(snapshot.items, selectedItemIds) }))
        .filter((snapshot) => snapshot.items.length > 0);
      const requested = [...new Set(snapshots.map((snapshot) => snapshot.platform as MarketRadarPlatform))];
      const allRows = analysisSnapshots.flatMap((snapshot) => snapshot.items.map((item) => ({ ...item, snapshot })));
      const allItems = allRows.map(toRankingItem);
      const activePlatforms = requested.filter((platform) => allItems.some((item) => item.platform === platform));
      let completedDigests = 0;
      const platformDigests = await Promise.all(activePlatforms.map(async (platform) => {
        const items = allItems.filter((item) => item.platform === platform);
        try {
          const result = await runStructuredPrompt({
            asset: marketPlatformDigestPrompt,
            promptInput: { platformLabel: platformLabel(platform), rankingText: formatRankingItems(items) },
            options: {
              temperature: 0.2,
              maxTokens: 3_000,
              reasoningEnabled: false,
              signal: controller.signal,
              taskId: runId,
              stage: "market_radar",
              itemKey: `digest_${platform}`,
              entrypoint: "market_radar",
            },
          });
          if (controller.signal.aborted) {
            return null;
          }
          completedDigests += 1;
          const progress = Math.min(0.75, Number((0.05 + (completedDigests / Math.max(activePlatforms.length, 1)) * 0.7).toFixed(2)));
          await prisma.marketScanRun.updateMany({
            where: { id: runId, status: "analyzing", analysisToken },
            data: { progress },
          });
          return { platform, ...result.output };
        } catch (error) {
          controller.abort();
          throw new MarketRadarAnalysisStageError("platform_digest", platform, error);
        }
      }));
      if (controller.signal.aborted) {
        return;
      }
      const reachedSynthesis = await prisma.marketScanRun.updateMany({
        where: { id: runId, status: "analyzing", analysisToken },
        data: { progress: 0.75 },
      });
      if (reachedSynthesis.count === 0) {
        return;
      }

      await ensureSystemResourceStarterData();
      const [genreTree, storyModeTree, history] = await Promise.all([
        this.genreService.listGenreTree(),
        this.storyModeService.listStoryModeTree(),
        this.buildHistorySummary(analysisSnapshots),
      ]);
      const genreCatalog = flattenGenreCatalog(genreTree);
      const storyModeCatalog = flattenStoryModeCatalog(storyModeTree);
      let synthesis;
      try {
        synthesis = await runStructuredPrompt({
          asset: marketTrendSynthesisPrompt,
          promptInput: {
            platformDigestsText: platformDigests.filter(Boolean).map((digest) => `${platformLabel(digest!.platform)}\n${digest!.platformSummary}\n${JSON.stringify(digest!.signals)}`).join("\n\n"),
            historyText: history.text,
            genreCatalogText: formatFoundationCatalog(genreCatalog),
            storyModeCatalogText: formatStoryModeCatalog(storyModeCatalog),
            allowedGenreIds: genreCatalog.map((item) => item.id),
            allowedStoryModeIds: storyModeCatalog.map((item) => item.id),
            hasComparableHistory: history.hasComparableHistory,
          },
          options: {
            temperature: 0.2,
            maxTokens: 6_000,
            reasoningEnabled: false,
            signal: controller.signal,
            taskId: runId,
            stage: "market_radar",
            itemKey: "cross_platform_synthesis",
            entrypoint: "market_radar",
          },
        });
      } catch (error) {
        throw new MarketRadarAnalysisStageError("cross_platform_synthesis", undefined, error);
      }

      const { productionFoundation: productionFoundationDraft, ...reportOutput } = synthesis.output;
      const hasFailures = snapshots.some((snapshot) => snapshot.status === "failed");
      await prisma.$transaction(async (tx) => {
        const finalized = await tx.marketScanRun.updateMany({
          where: { id: runId, status: "analyzing", analysisToken },
          data: {
            status: hasFailures ? "partial" : "succeeded",
            analysisToken: null,
            progress: 1,
            provider: synthesis.meta.resolvedProvider ?? synthesis.meta.provider ?? null,
            model: synthesis.meta.resolvedModel ?? synthesis.meta.model ?? null,
            finishedAt: new Date(),
          },
        });
        if (finalized.count === 0) {
          return;
        }
        await tx.marketTrendReport.create({
          data: {
            runId,
            summary: synthesis.output.summary,
            structuredDataJson: JSON.stringify({
              ...reportOutput,
              productionFoundationDraft,
              productionFoundationSync: {},
              analyzedLists: selectedLists,
              analyzedItemIds: selectedItemIds,
            }),
          },
        });
      });
    });
  }

  private async buildHistorySummary(currentSnapshots: Array<{ platform: string; listKey: string; capturedAt: Date; items: Array<{ title: string; author: string | null; rank: number }> }>): Promise<{ text: string; hasComparableHistory: boolean }> {
    const lines: string[] = [];
    for (const current of currentSnapshots) {
      const previous = await prisma.marketRankingSnapshot.findFirst({
        where: { platform: current.platform, listKey: current.listKey, status: "succeeded", capturedAt: { lt: current.capturedAt } },
        orderBy: { capturedAt: "desc" }, include: { items: true },
      });
      if (!previous) continue;
      const previousRanks = new Map(previous.items.map((item) => [`${item.title}::${item.author ?? ""}`, item.rank]));
      const changes = current.items.flatMap((item) => {
        const oldRank = previousRanks.get(`${item.title}::${item.author ?? ""}`);
        return oldRank ? [`${item.title}: ${oldRank}→${item.rank}`] : [];
      }).slice(0, 20);
      lines.push(`${current.platform}/${current.listKey}: ${changes.join("，") || "没有重复上榜作品"}`);
    }
    return { text: lines.join("\n"), hasComparableHistory: lines.length > 0 };
  }

  private serializeReport(report: {
    id: string; runId: string; summary: string; structuredDataJson: string; createdAt: Date;
    run: { snapshots: Array<{ platform: string; listKey: string; status: string; error: string | null; capturedAt: Date; items: any[] }> };
  }): MarketTrendReport {
    const structured = parseJson<StoredMarketReportData>(report.structuredDataJson, { signals: [] });
    const successfulSnapshots = report.run.snapshots.filter((snapshot) => snapshot.status === "succeeded" && snapshot.items.length > 0);
    const analyzedLists = structured.analyzedLists?.length
      ? structured.analyzedLists
      : selectMarketAnalysisSnapshots(successfulSnapshots).map((snapshot) => ({
        platform: snapshot.platform as MarketRadarPlatform,
        listKey: snapshot.listKey,
      }));
    const platformStatuses = buildPlatformStatuses(report.run.snapshots).map((status) => (
      Date.now() - report.createdAt.getTime() > FRESH_REPORT_MS && status.status === "succeeded"
        ? { ...status, status: "stale" as const }
        : status
    ));
    return {
      id: report.id, scanRunId: report.runId, summary: report.summary, signals: structured.signals,
      analyzedLists, analyzedItemIds: structured.analyzedItemIds,
      productionFoundationCandidate: toMarketFoundationCandidate(structured),
      productionFoundationSync: structured.productionFoundationSync ?? null,
      platformStatuses, createdAt: report.createdAt.toISOString(),
    };
  }

  private serializeBrief(row: { id: string; reportId: string; influenceMode: string; selectedSignalsJson: string; summary: string; promptBlock: string; createdAt: Date }): MarketCreativeBrief {
    const selection = parseStoredMarketBriefSelection(row.selectedSignalsJson);
    const foundationStatus = selection.productionFoundation
      ? "resolved"
      : selection.foundationStatus === "failed"
        ? "failed"
        : selection.foundationStatus === "pending"
          ? "pending"
          : "legacy";
    return {
      id: row.id, reportId: row.reportId, influenceMode: row.influenceMode as MarketCreativeBrief["influenceMode"],
      selectedSignals: selection.signals, summary: row.summary, promptBlock: row.promptBlock,
      creativeSeed: selection.creativeSeed ?? null,
      productionFoundation: selection.productionFoundation ?? null,
      foundationStatus,
      foundationWarning: selection.foundationWarning ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

export const marketRadarService = new MarketRadarService();
