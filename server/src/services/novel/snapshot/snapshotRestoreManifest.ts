import { createHash, randomUUID } from "node:crypto";
import type { VolumePlan } from "@ai-novel/shared/types/novel";
import type {
  NovelSnapshotMeta,
  NovelSnapshotRestoreChapterField,
  NovelSnapshotRestoreConfirmationManifest,
  NovelSnapshotRestoreManifestChapterTarget,
} from "@ai-novel/shared/types/novelSnapshot";
import { NOVEL_SNAPSHOT_RESTORE_MANIFEST_TYPE } from "../../../modules/director";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { resolveChapterAuthorProvenance } from "../chapterEditor/domain/chapterProvenance";
import {
  normalizeSnapshotText,
  parseSnapshotJsonSafe,
  type StoredNovelSnapshotChapter,
  type StoredNovelSnapshotPayload,
} from "./novelSnapshotPayload";
import {
  computeVolumePlanContentDigest,
  evaluateChapterRestoreDecision,
  evaluateVolumePlanRestoreDecision,
  extractPlannedChapterFields,
  resolveChapterOrderCollisions,
} from "./snapshotRestoreGuards";

const RESTORE_MANIFEST_ARTIFACT_TYPE = NOVEL_SNAPSHOT_RESTORE_MANIFEST_TYPE;
const MAX_STORED_MANIFESTS_PER_NOVEL = 30;
const MANIFEST_ACTIVE_LEDGER_STATUS = "confirmed";
const MANIFEST_CONSUMED_LEDGER_STATUS = "stale";
const LEGACY_MANIFEST_PENDING_STATUS = "pending";
const LEGACY_MANIFEST_CONSUMED_STATUS = "consumed";

type ManifestLifecycle = "pending" | "consumed";

function contentRefWithLifecycle(contentRef: string, lifecycle: ManifestLifecycle): string {
  try {
    const parsed = JSON.parse(contentRef) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return JSON.stringify({ ...parsed, lifecycle });
    }
  } catch {
    // Keep a readable lifecycle marker when a historical payload is not an object.
  }
  return JSON.stringify({ lifecycle, previousContentRef: contentRef });
}

function readManifestLifecycle(status: string, contentRef: string | null | undefined): ManifestLifecycle | "unknown" {
  if (contentRef) {
    try {
      const parsed = JSON.parse(contentRef) as { lifecycle?: unknown };
      if (parsed?.lifecycle === "pending" || parsed?.lifecycle === "consumed") {
        return parsed.lifecycle;
      }
    } catch {
      // Historical rows may predate the lifecycle field and are classified by status below.
    }
  }
  if (status === LEGACY_MANIFEST_PENDING_STATUS || status === MANIFEST_ACTIVE_LEDGER_STATUS) {
    return "pending";
  }
  if (status === LEGACY_MANIFEST_CONSUMED_STATUS || status === MANIFEST_CONSUMED_LEDGER_STATUS) {
    return "consumed";
  }
  return "unknown";
}

function manifestRowId(novelId: string, previewId: string): string {
  return `${novelId}:${RESTORE_MANIFEST_ARTIFACT_TYPE}:${previewId}`;
}

export function hashSnapshotFieldValue(value: string | null | undefined): string {
  return createHash("sha256")
    .update(normalizeSnapshotText(value))
    .digest("hex")
    .slice(0, 32);
}

function canonicalizeManifestBody(
  manifest: Omit<NovelSnapshotRestoreConfirmationManifest, "manifestToken">,
): string {
  const normalizedSelected = manifest.options.selectedChapterIds
    ? [...manifest.options.selectedChapterIds].sort()
    : null;
  const normalizedChapterIds = [...manifest.expectedChapterIds].sort();
  const normalizedTargets = [...manifest.targets]
    .map((target) => ({
      chapterId: target.chapterId,
      expectedOrder: target.expectedOrder,
      expectedTitleHash: target.expectedTitleHash,
      expectedContentHash: target.expectedContentHash,
      expectedProvenance: target.expectedProvenance,
      expectedUpdatedAt: target.expectedUpdatedAt,
      plannedFields: [...target.plannedFields].sort(),
    }))
    .sort((left, right) => left.chapterId.localeCompare(right.chapterId));

  return JSON.stringify({
    version: manifest.version,
    previewId: manifest.previewId,
    novelId: manifest.novelId,
    snapshotId: manifest.snapshotId,
    options: {
      preserveManualLocked: manifest.options.preserveManualLocked,
      restoreVolumePlan: manifest.options.restoreVolumePlan,
      forceRestoreVolumePlan: manifest.options.forceRestoreVolumePlan,
      skipUnchanged: manifest.options.skipUnchanged,
      selectedChapterIds: normalizedSelected,
    },
    expectedOutlineHash: manifest.expectedOutlineHash,
    expectedStructuredOutlineHash: manifest.expectedStructuredOutlineHash,
    plannedOutlineApply: manifest.plannedOutlineApply,
    plannedStructuredOutlineApply: manifest.plannedStructuredOutlineApply,
    expectedActiveVolumeVersionId: manifest.expectedActiveVolumeVersionId,
    expectedVolumeContentDigest: manifest.expectedVolumeContentDigest,
    plannedVolumePlanApply: manifest.plannedVolumePlanApply,
    expectedChapterIds: normalizedChapterIds,
    targets: normalizedTargets,
  });
}

export function computeRestoreManifestToken(
  manifest: Omit<NovelSnapshotRestoreConfirmationManifest, "manifestToken">,
): string {
  return createHash("sha256")
    .update(`novel-snapshot-restore-manifest:v1:${canonicalizeManifestBody(manifest)}`)
    .digest("hex");
}

export function buildRestoreConfirmationManifest(input: {
  novelId: string;
  snapshotId: string;
  options: NovelSnapshotRestoreConfirmationManifest["options"];
  currentOutline: string | null | undefined;
  currentStructuredOutline: string | null | undefined;
  plannedOutlineApply: boolean;
  plannedStructuredOutlineApply: boolean;
  expectedActiveVolumeVersionId: string | null;
  expectedVolumeContentDigest: string | null;
  plannedVolumePlanApply: boolean;
  expectedChapterIds: string[];
  targets: NovelSnapshotRestoreManifestChapterTarget[];
}): NovelSnapshotRestoreConfirmationManifest {
  const previewId = randomUUID();
  const body: Omit<NovelSnapshotRestoreConfirmationManifest, "manifestToken"> = {
    version: 1,
    previewId,
    novelId: input.novelId,
    snapshotId: input.snapshotId,
    options: {
      preserveManualLocked: input.options.preserveManualLocked,
      restoreVolumePlan: input.options.restoreVolumePlan,
      forceRestoreVolumePlan: input.options.forceRestoreVolumePlan,
      skipUnchanged: input.options.skipUnchanged,
      selectedChapterIds: input.options.selectedChapterIds
        ? [...input.options.selectedChapterIds].sort()
        : null,
    },
    expectedOutlineHash: hashSnapshotFieldValue(input.currentOutline),
    expectedStructuredOutlineHash: hashSnapshotFieldValue(input.currentStructuredOutline),
    plannedOutlineApply: input.plannedOutlineApply,
    plannedStructuredOutlineApply: input.plannedStructuredOutlineApply,
    expectedActiveVolumeVersionId: input.expectedActiveVolumeVersionId,
    expectedVolumeContentDigest: input.expectedVolumeContentDigest,
    plannedVolumePlanApply: input.plannedVolumePlanApply,
    expectedChapterIds: [...input.expectedChapterIds].sort(),
    targets: [...input.targets]
      .map((target) => ({
        ...target,
        plannedFields: [...new Set(target.plannedFields)].sort() as NovelSnapshotRestoreChapterField[],
      }))
      .sort((left, right) => left.chapterId.localeCompare(right.chapterId)),
  };
  return {
    ...body,
    manifestToken: computeRestoreManifestToken(body),
  };
}

export async function recordRestoreConfirmationManifest(
  manifest: NovelSnapshotRestoreConfirmationManifest,
): Promise<void> {
  if (typeof prisma.directorNextArtifact?.upsert !== "function") {
    return;
  }
  const id = manifestRowId(manifest.novelId, manifest.previewId);
  const contentRef = JSON.stringify({
    snapshotId: manifest.snapshotId,
    manifestToken: manifest.manifestToken,
    createdAt: new Date().toISOString(),
    lifecycle: "pending" satisfies ManifestLifecycle,
  });
  await prisma.directorNextArtifact.upsert({
    where: { id },
    create: {
      id,
      novelId: manifest.novelId,
      type: RESTORE_MANIFEST_ARTIFACT_TYPE,
      scope: manifest.previewId,
      version: 1,
      status: MANIFEST_ACTIVE_LEDGER_STATUS,
      protectedUserContent: false,
      contentRef,
      contentHash: manifest.manifestToken.slice(0, 24),
    },
    update: {
      status: MANIFEST_ACTIVE_LEDGER_STATUS,
      contentRef,
      contentHash: manifest.manifestToken.slice(0, 24),
    },
  });

  if (typeof prisma.directorNextArtifact?.findMany === "function"
    && typeof prisma.directorNextArtifact?.deleteMany === "function") {
    try {
      const existing = await prisma.directorNextArtifact.findMany({
        where: {
          novelId: manifest.novelId,
          type: RESTORE_MANIFEST_ARTIFACT_TYPE,
        },
        orderBy: [{ createdAt: "desc" }],
        select: { id: true },
        skip: MAX_STORED_MANIFESTS_PER_NOVEL,
      });
      if (existing.length > 0) {
        await prisma.directorNextArtifact.deleteMany({
          where: { id: { in: existing.map((item) => item.id) } },
        });
      }
    } catch {
      // Best-effort pruning of historical preview receipts
    }
  }
}

export async function assertRestoreManifestPending(
  manifest: NovelSnapshotRestoreConfirmationManifest,
): Promise<void> {
  if (typeof prisma.directorNextArtifact?.findUnique !== "function") {
    return;
  }
  const id = manifestRowId(manifest.novelId, manifest.previewId);
  const existing = await prisma.directorNextArtifact.findUnique({
    where: { id },
    select: { id: true, status: true, contentHash: true, contentRef: true },
  });
  if (!existing) {
    throw new AppError(
      "恢复确认清单不存在或已过期，请重新预览差异后再确认恢复。",
      409,
      { uiMessage: { key: "serviceErrors:theRestoreChecklistIsMissingOrExpiredPreviewTheChanges" }, code: "SNAPSHOT_RESTORE_MANIFEST_UNKNOWN" },
    );
  }
  if (existing.contentHash !== manifest.manifestToken.slice(0, 24)) {
    throw new AppError(
      "恢复确认清单校验失败，请重新预览后再确认恢复。",
      409,
      { uiMessage: { key: "serviceErrors:theRestoreChecklistCouldntBeVerifiedPreviewAndConfirmAgain" }, code: "SNAPSHOT_RESTORE_MANIFEST_INVALID" },
    );
  }
  if (readManifestLifecycle(existing.status, existing.contentRef) !== "pending") {
    throw new AppError(
      "该恢复确认清单已提交过，已阻止重复回退；如需再次恢复，请重新预览当前差异。",
      409,
      { uiMessage: { key: "serviceErrors:thisRestoreChecklistHasAlreadyBeenUsedPreviewTheCurrent" }, code: "SNAPSHOT_RESTORE_MANIFEST_REPLAYED" },
    );
  }
}

export async function consumeRestoreConfirmationManifest(
  manifest: NovelSnapshotRestoreConfirmationManifest,
): Promise<void> {
  await assertRestoreManifestPending(manifest);
  if (typeof prisma.directorNextArtifact?.updateMany !== "function") {
    return;
  }
  const id = manifestRowId(manifest.novelId, manifest.previewId);
  const current = typeof prisma.directorNextArtifact?.findUnique === "function"
    ? await prisma.directorNextArtifact.findUnique({
      where: { id },
      select: { status: true, contentRef: true },
    })
    : null;
  if (!current || readManifestLifecycle(current.status, current.contentRef) !== "pending") {
    throw new AppError(
      "该恢复确认清单已被其他请求提交，已阻止重复回退；如需再次恢复，请重新预览当前差异。",
      409,
      { uiMessage: { key: "serviceErrors:anotherRequestAlreadyUsedThisRestoreChecklistPreviewChangesAgain" }, code: "SNAPSHOT_RESTORE_MANIFEST_REPLAYED" },
    );
  }
  const claimed = await prisma.directorNextArtifact.updateMany({
    where: {
      id,
      status: { in: [LEGACY_MANIFEST_PENDING_STATUS, MANIFEST_ACTIVE_LEDGER_STATUS] },
      contentHash: manifest.manifestToken.slice(0, 24),
    },
    data: {
      status: MANIFEST_CONSUMED_LEDGER_STATUS,
      contentRef: contentRefWithLifecycle(current.contentRef, "consumed"),
    },
  });
  if (claimed.count !== 1) {
    throw new AppError(
      "该恢复确认清单已被其他请求提交，已阻止重复回退；如需再次恢复，请重新预览当前差异。",
      409,
      { uiMessage: { key: "serviceErrors:anotherRequestAlreadyUsedThisRestoreChecklistPreviewChangesAgain" }, code: "SNAPSHOT_RESTORE_MANIFEST_REPLAYED" },
    );
  }
}

export interface LiveRestoreManifestValidationInput {
  manifest: NovelSnapshotRestoreConfirmationManifest;
  novelId: string;
  snapshotId: string;
  options: NovelSnapshotRestoreConfirmationManifest["options"];
  liveOutline: string | null | undefined;
  liveStructuredOutline: string | null | undefined;
  liveOutlineWillApply: boolean;
  liveStructuredOutlineWillApply: boolean;
  liveActiveVolumeVersionId: string | null;
  liveVolumeContentDigest: string | null;
  liveVolumePlanWillApply: boolean;
  liveChapters: ReadonlyArray<{
    id: string;
    order: number;
    title: string;
    content: string | null;
    provenance: "ai_generated" | "human_edited" | "human_locked";
    updatedAt: Date | null;
    willApply: boolean;
    plannedFields: NovelSnapshotRestoreChapterField[];
  }>;
}

export interface ManifestValidationDrift {
  code: string;
  reason: string;
  details: string[];
}

function sameStringArray(left: readonly string[] | null, right: readonly string[] | null): boolean {
  if (left === null && right === null) return true;
  if (!left || !right || left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((value, idx) => value === b[idx]);
}

/**
 * Validates that the live book state at restore confirmation time has not expanded the restore
 * scope or altered any planned target/field/lock/outline/volume option relative to the previewed
 * confirmation manifest. Unrelated edits that keep the exact same target scope and field values
 * are allowed to proceed and stay untouched.
 */
export function validateRestoreManifestAgainstLiveState(
  input: LiveRestoreManifestValidationInput,
): ManifestValidationDrift | null {
  const { manifest } = input;
  if (!manifest || manifest.version !== 1 || !manifest.previewId || !manifest.manifestToken) {
    return {
      code: "SNAPSHOT_RESTORE_MANIFEST_INVALID",
      reason: "恢复确认清单缺失或格式无效，请重新预览后再确认。",
      details: ["确认清单格式无效。"],
    };
  }

  const { manifestToken, ...body } = manifest;
  if (computeRestoreManifestToken(body) !== manifestToken) {
    return {
      code: "SNAPSHOT_RESTORE_MANIFEST_INVALID",
      reason: "恢复确认清单校验未通过，请重新预览后再确认。",
      details: ["确认清单签名不匹配。"],
    };
  }

  if (manifest.novelId !== input.novelId || manifest.snapshotId !== input.snapshotId) {
    return {
      code: "SNAPSHOT_RESTORE_MANIFEST_SCOPE_MISMATCH",
      reason: "恢复确认清单与目标作品或快照不匹配，已中止恢复。",
      details: ["目标作品或快照与预览不一致。"],
    };
  }

  const opts = input.options;
  if (
    manifest.options.preserveManualLocked !== opts.preserveManualLocked
    || manifest.options.restoreVolumePlan !== opts.restoreVolumePlan
    || manifest.options.forceRestoreVolumePlan !== opts.forceRestoreVolumePlan
    || manifest.options.skipUnchanged !== opts.skipUnchanged
    || !sameStringArray(manifest.options.selectedChapterIds, opts.selectedChapterIds)
  ) {
    return {
      code: "SNAPSHOT_RESTORE_MANIFEST_OPTIONS_CHANGED",
      reason: "恢复选项与预览清单不一致，请重新预览后再确认。",
      details: ["锁定保护、分卷恢复或章节选择范围已变更。"],
    };
  }

  const details: string[] = [];

  if (input.liveOutlineWillApply && !manifest.plannedOutlineApply) {
    details.push("作品大纲在预览后被修改，已超出预览恢复范围。");
  }

  if (input.liveStructuredOutlineWillApply && !manifest.plannedStructuredOutlineApply) {
    details.push("结构化大纲在预览后被修改，已超出预览恢复范围。");
  }

  if (input.liveVolumePlanWillApply && !manifest.plannedVolumePlanApply) {
    details.push("分卷规划在预览后发生变化，已超出预览恢复范围。");
  }

  const manifestTargetById = new Map(manifest.targets.map((target) => [target.chapterId, target]));

  for (const live of input.liveChapters) {
    const expected = manifestTargetById.get(live.id);
    if (live.willApply && !expected) {
      details.push(`第 ${live.order} 章《${live.title}》不在预览待恢复清单中，但在预览后发生了变化。`);
      continue;
    }
    if (!expected) {
      continue;
    }
    if (!live.willApply) {
      if (live.provenance === expected.expectedProvenance) {
        details.push(`第 ${live.order} 章《${live.title}》在预览后已变动，不再符合原恢复计划。`);
      }
      continue;
    }

    const expectedFieldSet = new Set(expected.plannedFields);
    const expandedFields = live.plannedFields.filter((field) => !expectedFieldSet.has(field));
    if (expandedFields.length > 0) {
      details.push(`第 ${live.order} 章《${live.title}》新增了未在预览中确认的字段变更（${expandedFields.join("、")}）。`);
    }
  }
  return validateConfirmedRestoreTargets(input, details);
}

type RestoreBaseline = Pick<LiveRestoreManifestValidationInput,
  "manifest" | "liveOutline" | "liveStructuredOutline" | "liveActiveVolumeVersionId" | "liveVolumeContentDigest"
> & {
  liveChapters: ReadonlyArray<Pick<LiveRestoreManifestValidationInput["liveChapters"][number],
    "id" | "title" | "order" | "content" | "provenance">>;
};

// The backup can already contain a concurrent edit. Always bind the write baseline to what the author saw.
export function validateConfirmedRestoreTargets(input: RestoreBaseline, details: string[] = []): ManifestValidationDrift | null {
  const { manifest } = input;
  if (manifest.plannedOutlineApply && hashSnapshotFieldValue(input.liveOutline) !== manifest.expectedOutlineHash) {
    details.push("作品大纲在预览后发生新改动。");
  }
  if (manifest.plannedStructuredOutlineApply
    && hashSnapshotFieldValue(input.liveStructuredOutline) !== manifest.expectedStructuredOutlineHash) {
    details.push("结构化大纲在预览后发生新改动。");
  }
  if (manifest.plannedVolumePlanApply) {
    if (input.liveActiveVolumeVersionId !== manifest.expectedActiveVolumeVersionId) {
      details.push("当前生效的分卷规划版本在预览后已切换。");
    } else if (input.liveVolumeContentDigest !== manifest.expectedVolumeContentDigest) {
      details.push("分卷规划内容在预览后发生新改动。");
    }
  }

  const liveById = new Map(input.liveChapters.map((chapter) => [chapter.id, chapter]));
  for (const expected of manifest.targets) {
    const live = liveById.get(expected.chapterId);
    if (!live) {
      details.push(`预览清单中的章节（${expected.chapterId}）已不存在。`);
      continue;
    }
    if (live.provenance !== expected.expectedProvenance) {
      details.push(`第 ${live.order} 章《${live.title}》的锁定或人工编辑状态在预览后已变化。`);
    }
    if (live.order !== expected.expectedOrder) {
      details.push(`第 ${live.order} 章《${live.title}》的章序在预览后已变化。`);
    }
    if (hashSnapshotFieldValue(live.title) !== expected.expectedTitleHash) {
      details.push(`第 ${live.order} 章《${live.title}》的标题在预览后已变化。`);
    }
    if (hashSnapshotFieldValue(live.content) !== expected.expectedContentHash) {
      details.push(`第 ${live.order} 章《${live.title}》的正文在预览后已变化。`);
    }
  }

  if (details.length > 0) {
    return {
      code: "SNAPSHOT_RESTORE_PREVIEW_STALE",
      reason: "预览后书稿内容、恢复范围或锁定状态已变化，已中止恢复以保护新修改，请重新预览最新差异后再确认。",
      details,
    };
  }

  return null;
}

export async function rejectRestoreDrift(
  drift: ManifestValidationDrift | null,
  loadLatestPreview: () => Promise<unknown>,
): Promise<void> {
  if (!drift) return;
  let latestPreview: unknown;
  try {
    latestPreview = await loadLatestPreview();
  } catch (error) {
    // The conflict still blocks the restore even if a fresh preview is unavailable.
    console.warn("[novel.snapshot.restore] Failed to refresh preview after a conflict.", { code: drift.code, error });
  }
  throw new AppError(drift.reason, 409, {
    code: drift.code,
    driftDetails: drift.details,
    ...(latestPreview ? { latestPreview } : {}),
  });
}

export async function enforceRestoreManifestOrThrow<TPreview>(params: {
  liveInput: LiveRestoreManifestValidationInput;
  loadLatestPreview: () => Promise<TPreview>;
}): Promise<void> {
  await assertRestoreManifestPending(params.liveInput.manifest);
  await rejectRestoreDrift(validateRestoreManifestAgainstLiveState(params.liveInput), params.loadLatestPreview);
  await consumeRestoreConfirmationManifest(params.liveInput.manifest);
}

export function digestActiveVolumeVersionContent(contentJson: string | null | undefined): string | null {
  if (!contentJson?.trim()) return null;
  const parsed = parseSnapshotJsonSafe<{ volumes?: VolumePlan[] } | VolumePlan[] | null>(contentJson, null);
  const volumes = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.volumes)
      ? parsed.volumes
      : null;
  return volumes ? computeVolumePlanContentDigest(volumes) : null;
}

export async function verifyAndConsumeLiveRestoreManifest<TPreview>(params: {
  manifest: NovelSnapshotRestoreConfirmationManifest;
  novelId: string;
  snapshotId: string;
  payload: StoredNovelSnapshotPayload;
  meta: NovelSnapshotMeta;
  options: NovelSnapshotRestoreConfirmationManifest["options"];
  loadLatestPreview: () => Promise<TPreview>;
}): Promise<void> {
  const { manifest, novelId, snapshotId, payload, meta, options, loadLatestPreview } = params;
  const selectedChapterSet = Array.isArray(options.selectedChapterIds)
    ? new Set(options.selectedChapterIds)
    : null;

  const [preBackupNovel, preBackupActiveVersion] = await Promise.all([
    prisma.novel.findUnique({
      where: { id: novelId },
      select: {
        id: true,
        outline: true,
        structuredOutline: true,
        chapters: {
          orderBy: { order: "asc" },
          select: {
            id: true,
            order: true,
            title: true,
            content: true,
            authorProvenance: true,
            humanEditedAt: true,
            updatedAt: true,
          },
        },
      },
    }),
    typeof prisma.volumePlanVersion?.findFirst === "function"
      ? prisma.volumePlanVersion.findFirst({
        where: { novelId, status: "active" },
        orderBy: [{ version: "desc" }],
        select: { id: true, version: true, contentJson: true },
      })
      : Promise.resolve(null),
  ]);
  if (!preBackupNovel) {
    throw new AppError("Novel not found.", 404, { uiMessage: { key: "serviceErrors:novelNotFound" } });
  }

  const preChaptersById = new Map(preBackupNovel.chapters.map((chapter) => [chapter.id, chapter]));
  const preEvaluations: Array<{
    snapChapter: StoredNovelSnapshotChapter;
    current: (typeof preBackupNovel.chapters)[number];
    evaluation: ReturnType<typeof evaluateChapterRestoreDecision>;
  }> = [];
  for (const snapChapter of payload.chapters ?? []) {
    if (!snapChapter.id) continue;
    const current = preChaptersById.get(snapChapter.id);
    if (!current) continue;
    preEvaluations.push({
      snapChapter,
      current,
      evaluation: evaluateChapterRestoreDecision({
        current,
        snapChapter,
        selectedChapterSet,
        preserveManualLocked: options.preserveManualLocked,
        skipUnchanged: options.skipUnchanged,
        isPreview: false,
      }),
    });
  }

  const preBlockedOrders = resolveChapterOrderCollisions({
    allChapters: preBackupNovel.chapters,
    plannedCandidates: preEvaluations
      .filter((item) => item.evaluation.outcome.decision === "apply" && item.evaluation.orderChanged && item.snapChapter.order != null)
      .map((item) => ({
        chapterId: item.current.id,
        currentOrder: item.current.order,
        targetOrder: item.snapChapter.order!,
      })),
  });
  const preEvalByChapterId = new Map(preEvaluations.map((item) => [item.current.id, item]));
  const preHasVolumePlan = Array.isArray(payload.volumes) && payload.volumes.length > 0;
  const preVolumeDecision = evaluateVolumePlanRestoreDecision({
    novelId,
    hasSnapshotVolumePlan: preHasVolumePlan,
    volumeCount: payload.volumes?.length ?? 0,
    chapterPlanCount: preHasVolumePlan
      ? payload.volumes!.reduce((sum, vol) => sum + (Array.isArray(vol.chapters) ? vol.chapters.length : 0), 0)
      : 0,
    restoreVolumePlan: options.restoreVolumePlan,
    forceRestoreVolumePlan: options.forceRestoreVolumePlan,
    snapshotVersionId: meta.activeVolumeVersionId ?? null,
    currentVersionId: preBackupActiveVersion?.id ?? null,
    isPreview: false,
  });
  const preOutlineChanged = payload.outline !== undefined
    && normalizeSnapshotText(payload.outline) !== normalizeSnapshotText(preBackupNovel.outline);
  const preStructuredChanged = payload.structuredOutline !== undefined
    && normalizeSnapshotText(payload.structuredOutline) !== normalizeSnapshotText(preBackupNovel.structuredOutline);

  await enforceRestoreManifestOrThrow({
    liveInput: {
      manifest,
      novelId,
      snapshotId,
      options,
      liveOutline: preBackupNovel.outline,
      liveStructuredOutline: preBackupNovel.structuredOutline,
      liveOutlineWillApply: payload.outline !== undefined && (preOutlineChanged || !options.skipUnchanged),
      liveStructuredOutlineWillApply:
        payload.structuredOutline !== undefined && (preStructuredChanged || !options.skipUnchanged),
      liveActiveVolumeVersionId: preBackupActiveVersion?.id ?? null,
      liveVolumeContentDigest: digestActiveVolumeVersionContent(
        (preBackupActiveVersion as { contentJson?: string | null } | null)?.contentJson,
      ),
      liveVolumePlanWillApply: Boolean(preVolumeDecision && preVolumeDecision.decision === "apply"),
      liveChapters: preBackupNovel.chapters.map((chapter) => {
        const entry = preEvalByChapterId.get(chapter.id);
        const orderBlocked = Boolean(
          entry && entry.evaluation.outcome.decision === "apply" && entry.evaluation.orderChanged
          && preBlockedOrders.has(chapter.id),
        );
        const plannedFields = entry && entry.evaluation.outcome.decision === "apply"
          ? extractPlannedChapterFields(entry.evaluation, entry.snapChapter, orderBlocked)
          : [];
        return {
          id: chapter.id,
          order: chapter.order,
          title: chapter.title,
          content: chapter.content,
          provenance: resolveChapterAuthorProvenance(chapter),
          updatedAt: chapter.updatedAt ?? null,
          willApply: plannedFields.length > 0,
          plannedFields,
        };
      }),
    },
    loadLatestPreview,
  });
}

