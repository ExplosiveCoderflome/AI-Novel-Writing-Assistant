import type { Prisma } from "@prisma/client";
import type { VolumeChapterPlan, VolumePlan, VolumePlanDocument } from "@ai-novel/shared/types/novel";
import type { WriteGuardItemOutcome, WriteGuardSummary } from "@ai-novel/shared/types/writeGuard";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { readPreservedChapterFields } from "../../../modules/planning/outline/constraints";
import { resolveChapterAuthorProvenance } from "../chapterEditor/domain/chapterProvenance";
import { evaluateWriteGuard, summarizeWriteGuardOutcomes } from "../writeGuard";
import { computeVolumePlanContentDigest } from "../snapshot/snapshotRestoreGuards";
import { mergeSavedRouteRows } from "./routeWindow";
import { buildVolumeWorkspaceDocument, normalizeVolumeWorkspaceDocument } from "./volumeWorkspaceDocument";
import { getActiveVersionRow, listActiveVolumeRows } from "./volumeWorkspacePersistence";

export const VOLUME_VERSION_SWITCHED_ERROR_CODE = "VOLUME_VERSION_SWITCHED";
export const VOLUME_CONTENT_CONFLICT_ERROR_CODE = "VOLUME_CONTENT_CONFLICT";

export async function assertExpectedActiveVolumeVersion(
  tx: Prisma.TransactionClient,
  novelId: string,
  expectedActiveVersionId: string | null | undefined,
  expectedVolumeContentDigest?: string | null,
): Promise<void> {
  if (expectedActiveVersionId === undefined && !expectedVolumeContentDigest) return;
  const activeVersion = await getActiveVersionRow(novelId, tx);
  const actualActiveVersionId = activeVersion?.id ?? null;
  if (expectedActiveVersionId !== undefined && actualActiveVersionId !== (expectedActiveVersionId ?? null)) {
    throw new AppError(
      "当前分卷规划版本在保存期间已切换，为避免覆盖新版本，已停止本次写入。",
      409,
      {
        uiMessage: { key: "serviceErrors:theActiveVolumePlanChangedWhileSavingSavingStoppedTo" },
        code: VOLUME_VERSION_SWITCHED_ERROR_CODE,
        expectedActiveVersionId: expectedActiveVersionId ?? null,
        actualActiveVersionId,
      },
    );
  }
  if (expectedVolumeContentDigest) {
    const activeVolumes = await listActiveVolumeRows(novelId, tx);
    const liveBase = activeVersion
      ? normalizeVolumeWorkspaceDocument(novelId, activeVersion.contentJson, { activeVersionId: activeVersion.id })
      : buildVolumeWorkspaceDocument({ novelId, volumes: activeVolumes });
    const liveWorkspace = activeVolumes.length > 0 ? mergeSavedRouteRows(liveBase, activeVolumes) : liveBase;
    const actualDigest = computeVolumePlanContentDigest(liveWorkspace.volumes);
    if (actualDigest !== expectedVolumeContentDigest) {
      throw new AppError(
        "当前分卷规划在备份后已被修改，为避免覆盖最新编辑，已停止覆盖分卷规划。",
        409,
        {
          uiMessage: { key: "serviceErrors:theVolumePlanChangedAfterBackupTheOverwriteStoppedTo" },
          code: VOLUME_CONTENT_CONFLICT_ERROR_CODE,
          expectedVolumeContentDigest,
          actualVolumeContentDigest: actualDigest,
          activeVersionId: actualActiveVersionId,
        },
      );
    }
  }
}

const GUARDED_VOLUME_TEXT_FIELDS = [
  "title",
  "summary",
  "openingHook",
  "mainPromise",
  "primaryPressureSource",
  "coreSellingPoint",
  "escalationMode",
  "protagonistChange",
  "midVolumeRisk",
  "climax",
  "payoffType",
  "nextVolumeHook",
  "resetPoint",
] as const;

const GUARDED_CHAPTER_TEXT_FIELDS = [
  "title",
  "summary",
  "purpose",
  "exclusiveEvent",
  "endingState",
  "nextChapterEntryState",
  "mustAvoid",
  "taskSheet",
  "sceneCards",
  "styleContract",
] as const;

export interface ExecutionChapterGuardSnapshot {
  id: string;
  order: number;
  title: string;
  expectation: string | null;
  targetWordCount: number | null;
  conflictLevel: number | null;
  revealLevel: number | null;
  mustAvoid: string | null;
  taskSheet: string | null;
  sceneCards: string | null;
  authorProvenance: string | null;
}

const EXEC_CHAPTER_GUARD_SELECT = {
  id: true,
  order: true,
  title: true,
  expectation: true,
  targetWordCount: true,
  conflictLevel: true,
  revealLevel: true,
  mustAvoid: true,
  taskSheet: true,
  sceneCards: true,
  authorProvenance: true,
} as const;

const SYNCED_EXEC_TEXT_FIELD_TO_COLUMN = {
  title: "title",
  summary: "expectation",
  mustAvoid: "mustAvoid",
  taskSheet: "taskSheet",
  sceneCards: "sceneCards",
} as const;

type SyncedExecTextField = keyof typeof SYNCED_EXEC_TEXT_FIELD_TO_COLUMN;

function isSyncedExecTextField(field: string): field is SyncedExecTextField {
  return field in SYNCED_EXEC_TEXT_FIELD_TO_COLUMN;
}

function serializeMetaValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function norm(value: string | null | undefined): string {
  return String(value ?? "").replace(/\r\n?/g, "\n").trim();
}

function mergeChapterWithGuard(params: {
  baselineChapter: VolumeChapterPlan | undefined;
  latestChapter: VolumeChapterPlan | undefined;
  generatedChapter: VolumeChapterPlan;
  draftedChapterIds: ReadonlySet<string>;
  draftedChapterOrders: ReadonlySet<number>;
  preservedFields: ReadonlySet<string> | undefined;
  baselineChapterTitlesById?: ReadonlyMap<string, string>;
  baselineExecChaptersById?: ReadonlyMap<string, ExecutionChapterGuardSnapshot>;
  liveExecChapter?: ExecutionChapterGuardSnapshot | undefined;
  sourceVersionId: string | null;
  currentVersionId: string | null;
  outcomes: WriteGuardItemOutcome[];
}): VolumeChapterPlan | null {
  const {
    baselineChapter,
    latestChapter,
    generatedChapter,
    draftedChapterIds,
    draftedChapterOrders,
    preservedFields,
    baselineChapterTitlesById,
    baselineExecChaptersById,
    liveExecChapter,
    sourceVersionId,
    currentVersionId,
    outcomes,
  } = params;

  if (!latestChapter) {
    if (baselineChapter) {
      // Existed at regeneration baseline but was deleted by the author while AI was running:
      // preserve the deletion instead of resurrecting it.
      outcomes.push(evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: baselineChapter.id,
        field: "chapter",
        label: `第 ${baselineChapter.chapterOrder} 章规划`,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        targetMissing: true,
        canRegenerate: false,
      }));
      return null;
    }
    // W3: If the author created a new execution chapter at this order AFTER generation started,
    // do not silently attach and overwrite it with an AI-generated chapter plan.
    if (
      liveExecChapter
      && baselineExecChaptersById
      && !baselineExecChaptersById.has(liveExecChapter.id)
    ) {
      outcomes.push(evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: generatedChapter.id,
        field: "chapter",
        label: `第 ${generatedChapter.chapterOrder} 章规划`,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: "",
        currentValue: liveExecChapter.title,
        nextValue: generatedChapter.title,
        relatedContextChanged: true,
        relatedContextReason: `第 ${generatedChapter.chapterOrder} 章在生成期间已有作者新建章节《${liveExecChapter.title}》，未自动关联覆盖，请确认后再关联。`,
        canRegenerate: true,
      }));
      return null;
    }
    outcomes.push(evaluateWriteGuard({
      targetType: "chapter_plan",
      targetId: generatedChapter.id,
      field: "chapter",
      label: `第 ${generatedChapter.chapterOrder} 章规划`,
      sourceVersion: sourceVersionId,
      currentVersion: currentVersionId,
      nextValue: generatedChapter.title,
      canRegenerate: false,
    }));
    return generatedChapter;
  }

  const isDrafted = Boolean(
    (latestChapter.chapterId && draftedChapterIds.has(latestChapter.chapterId))
    || draftedChapterOrders.has(latestChapter.chapterOrder),
  );
  const execChapterLocked = Boolean(
    liveExecChapter && resolveChapterAuthorProvenance(liveExecChapter) === "human_locked",
  );
  const baselineExecChapter = liveExecChapter ? baselineExecChaptersById?.get(liveExecChapter.id) : undefined;
  const nextChapter: VolumeChapterPlan = { ...latestChapter };

  // Mirror any concurrent chapter-editor text edits onto nextChapter so the planning document
  // stays consistent with live Chapter execution rows even on unchanged fields.
  const driftedExecTextFields = new Set<SyncedExecTextField>();
  if (liveExecChapter) {
    for (const planField of Object.keys(SYNCED_EXEC_TEXT_FIELD_TO_COLUMN) as SyncedExecTextField[]) {
      const col = SYNCED_EXEC_TEXT_FIELD_TO_COLUMN[planField];
      const baseExecVal = baselineExecChapter
        ? baselineExecChapter[col]
        : (planField === "title" ? baselineChapterTitlesById?.get(liveExecChapter.id) : undefined);
      if (baseExecVal === undefined) continue;
      const liveExecVal = liveExecChapter[col];
      if (norm(liveExecVal) !== norm(baseExecVal)) {
        driftedExecTextFields.add(planField);
        if (planField === "title") {
          nextChapter.title = liveExecChapter.title;
        } else if (planField === "summary") {
          nextChapter.summary = liveExecChapter.expectation ?? "";
        } else {
          nextChapter[planField] = liveExecVal ?? null;
        }
      }
    }
  }

  for (const field of GUARDED_CHAPTER_TEXT_FIELDS) {
    const baseVal = baselineChapter ? (baselineChapter[field] ?? "") : "";
    const isSyncedText = isSyncedExecTextField(field);
    const execFieldDrifted = Boolean(isSyncedText && driftedExecTextFields.has(field) && liveExecChapter);
    const execCol = isSyncedText ? SYNCED_EXEC_TEXT_FIELD_TO_COLUMN[field] : null;
    const baseExecVal = isSyncedText && liveExecChapter && execCol
      ? (baselineExecChapter
        ? (baselineExecChapter[execCol] ?? "")
        : (field === "title" ? baselineChapterTitlesById?.get(liveExecChapter.id) : undefined))
      : undefined;
    const latestVal = execFieldDrifted && liveExecChapter && execCol
      ? (liveExecChapter[execCol] ?? "")
      : (latestChapter[field] ?? "");
    const expectedVal = execFieldDrifted && baseExecVal !== undefined
      ? baseExecVal
      : baseVal;
    const genVal = generatedChapter[field] ?? "";
    // Only evaluate fields that the generation actually changed relative to its baseline.
    if (norm(genVal) === norm(baseVal)) {
      continue;
    }
    const isPreserved = Boolean(preservedFields?.has(field));
    const isLockedExecField = isSyncedText && execChapterLocked;
    const outcome = evaluateWriteGuard({
      targetType: "chapter_plan",
      targetId: latestChapter.id,
      field,
      label: `第 ${latestChapter.chapterOrder} 章·${field}`,
      sourceVersion: sourceVersionId,
      currentVersion: currentVersionId,
      expectedValue: baselineChapter || execFieldDrifted ? expectedVal : undefined,
      currentValue: latestVal,
      nextValue: genVal,
      manualLock: isPreserved || isLockedExecField,
      manualLockReason: isLockedExecField
        ? `第 ${latestChapter.chapterOrder} 章已人工锁定，已保留作者的 ${field}。`
        : isPreserved
          ? `第 ${latestChapter.chapterOrder} 章的 ${field} 已设为大纲保留字段，已保留原内容。`
          : undefined,
      proseProtected: isDrafted && (field === "title" || field === "summary"),
      canRegenerate: !isPreserved && !isLockedExecField && !isDrafted,
    });
    outcomes.push(outcome);
    if (outcome.decision === "apply") {
      if (field === "title" || field === "summary") {
        nextChapter[field] = genVal;
      } else {
        nextChapter[field] = genVal.trim() ? genVal : null;
      }
    }
  }

  // Evaluate non-text metadata via evaluateWriteGuard so changes to targetWordCount, conflictLevel,
  // revealLevel, beatKey, payoffRefs, and plannedCharacterIds produce explicit outcomes and persist
  // even when no text field changed.
  const evaluateChapterMetaField = <K extends "beatKey" | "conflictLevel" | "revealLevel" | "targetWordCount" | "payoffRefs" | "plannedCharacterIds">(
    field: K,
    options: {
      baseVal: VolumeChapterPlan[K];
      latestVal: VolumeChapterPlan[K];
      genVal: VolumeChapterPlan[K];
      expectedOverride?: VolumeChapterPlan[K];
      hasExpectedOverride?: boolean;
      manualLock?: boolean;
      manualLockReason?: string;
    },
  ): boolean => {
    const baseStr = serializeMetaValue(options.baseVal);
    const genStr = serializeMetaValue(options.genVal);
    if (genStr === baseStr) {
      return false;
    }
    const latestStr = serializeMetaValue(options.latestVal);
    const expectedStr = options.hasExpectedOverride
      ? serializeMetaValue(options.expectedOverride)
      : baseStr;
    const isPreserved = Boolean(preservedFields?.has(field));
    const outcome = evaluateWriteGuard({
      targetType: "chapter_plan",
      targetId: latestChapter.id,
      field,
      label: `第 ${latestChapter.chapterOrder} 章·${field}`,
      sourceVersion: sourceVersionId,
      currentVersion: currentVersionId,
      expectedValue: baselineChapter || options.hasExpectedOverride ? expectedStr : undefined,
      currentValue: latestStr,
      nextValue: genStr,
      manualLock: Boolean(options.manualLock || isPreserved),
      manualLockReason: options.manualLock
        ? options.manualLockReason
        : isPreserved
          ? `第 ${latestChapter.chapterOrder} 章的 ${field} 已设为大纲保留字段，已保留原内容。`
          : undefined,
      canRegenerate: !options.manualLock && !isPreserved,
    });
    outcomes.push(outcome);
    return outcome.decision === "apply";
  };

  const resolveSyncedExecMeta = <K extends "conflictLevel" | "revealLevel" | "targetWordCount">(
    field: K,
  ): {
    latestVal: number | null;
    expectedOverride?: number | null;
    hasExpectedOverride: boolean;
  } => {
    if (liveExecChapter && baselineExecChapter) {
      const baseExec = baselineExecChapter[field] ?? null;
      const liveExec = liveExecChapter[field] ?? null;
      if (serializeMetaValue(liveExec) !== serializeMetaValue(baseExec)) {
        nextChapter[field] = liveExec;
        return {
          latestVal: liveExec,
          expectedOverride: baseExec,
          hasExpectedOverride: true,
        };
      }
    }
    return {
      latestVal: latestChapter[field] ?? null,
      hasExpectedOverride: false,
    };
  };

  if (
    generatedChapter.beatKey !== undefined
    && evaluateChapterMetaField("beatKey", {
      baseVal: baselineChapter?.beatKey ?? null,
      latestVal: latestChapter.beatKey ?? null,
      genVal: generatedChapter.beatKey ?? null,
    })
  ) {
    nextChapter.beatKey = generatedChapter.beatKey;
  }
  const conflictExec = resolveSyncedExecMeta("conflictLevel");
  if (
    evaluateChapterMetaField("conflictLevel", {
      baseVal: baselineChapter?.conflictLevel ?? null,
      latestVal: conflictExec.latestVal,
      genVal: generatedChapter.conflictLevel ?? null,
      expectedOverride: conflictExec.expectedOverride,
      hasExpectedOverride: conflictExec.hasExpectedOverride,
      manualLock: latestChapter.conflictLevelSource === "user" || execChapterLocked,
      manualLockReason: execChapterLocked
        ? `第 ${latestChapter.chapterOrder} 章已人工锁定，已保留作者的冲突强度。`
        : `第 ${latestChapter.chapterOrder} 章的冲突强度由作者手动设定，已保留原值。`,
    })
  ) {
    nextChapter.conflictLevel = generatedChapter.conflictLevel;
    nextChapter.conflictLevelSource = generatedChapter.conflictLevelSource;
  }
  const revealExec = resolveSyncedExecMeta("revealLevel");
  if (
    evaluateChapterMetaField("revealLevel", {
      baseVal: baselineChapter?.revealLevel ?? null,
      latestVal: revealExec.latestVal,
      genVal: generatedChapter.revealLevel ?? null,
      expectedOverride: revealExec.expectedOverride,
      hasExpectedOverride: revealExec.hasExpectedOverride,
      manualLock: execChapterLocked,
      manualLockReason: `第 ${latestChapter.chapterOrder} 章已人工锁定，已保留作者的揭秘强度。`,
    })
  ) {
    nextChapter.revealLevel = generatedChapter.revealLevel;
  }
  const targetWordCountExec = resolveSyncedExecMeta("targetWordCount");
  if (
    evaluateChapterMetaField("targetWordCount", {
      baseVal: baselineChapter?.targetWordCount ?? null,
      latestVal: targetWordCountExec.latestVal,
      genVal: generatedChapter.targetWordCount ?? null,
      expectedOverride: targetWordCountExec.expectedOverride,
      hasExpectedOverride: targetWordCountExec.hasExpectedOverride,
      manualLock: execChapterLocked,
      manualLockReason: `第 ${latestChapter.chapterOrder} 章已人工锁定，已保留作者的目标字数。`,
    })
  ) {
    nextChapter.targetWordCount = generatedChapter.targetWordCount;
  }
  if (
    evaluateChapterMetaField("payoffRefs", {
      baseVal: baselineChapter?.payoffRefs ?? [],
      latestVal: latestChapter.payoffRefs ?? [],
      genVal: generatedChapter.payoffRefs ?? [],
    })
  ) {
    nextChapter.payoffRefs = generatedChapter.payoffRefs;
  }
  if (
    generatedChapter.plannedCharacterIds !== undefined
    && evaluateChapterMetaField("plannedCharacterIds", {
      baseVal: baselineChapter?.plannedCharacterIds,
      latestVal: latestChapter.plannedCharacterIds,
      genVal: generatedChapter.plannedCharacterIds,
    })
  ) {
    nextChapter.plannedCharacterIds = generatedChapter.plannedCharacterIds;
  }

  return nextChapter;
}

export function mergeRegeneratedWorkspaceWithLatest(params: {
  baselineWorkspace: VolumePlanDocument;
  latestWorkspace: VolumePlanDocument;
  generatedWorkspace: VolumePlanDocument;
  baselineActiveVersionId: string | null;
  latestActiveVersionId: string | null;
  draftedChapterIds: ReadonlySet<string>;
  draftedChapterOrders: ReadonlySet<number>;
  preservedChapterFields: ReadonlyMap<string, ReadonlySet<string>>;
  baselineChapterTitlesById?: ReadonlyMap<string, string>;
  baselineExecChaptersById?: ReadonlyMap<string, ExecutionChapterGuardSnapshot>;
  liveExecChaptersById?: ReadonlyMap<string, ExecutionChapterGuardSnapshot>;
  liveExecChaptersByOrder?: ReadonlyMap<number, ExecutionChapterGuardSnapshot>;
}): {
  workspace: VolumePlanDocument;
  versionSwitched: boolean;
  hasApplicableChanges: boolean;
  writeGuardSummary: WriteGuardSummary;
} {
  const {
    baselineWorkspace,
    latestWorkspace,
    generatedWorkspace,
    baselineActiveVersionId,
    latestActiveVersionId,
    draftedChapterIds,
    draftedChapterOrders,
    preservedChapterFields,
    baselineChapterTitlesById,
    baselineExecChaptersById,
    liveExecChaptersById,
    liveExecChaptersByOrder,
  } = params;

  if ((latestActiveVersionId ?? null) !== (baselineActiveVersionId ?? null)) {
    const outcome = evaluateWriteGuard({
      targetType: "volume_plan",
      targetId: latestWorkspace.novelId,
      field: "activeVersionId",
      label: "分卷规划版本",
      sourceVersion: baselineActiveVersionId,
      currentVersion: latestActiveVersionId,
      canRegenerate: true,
    });
    return {
      workspace: latestWorkspace,
      versionSwitched: true,
      hasApplicableChanges: false,
      writeGuardSummary: summarizeWriteGuardOutcomes("volume_regenerate", [outcome]),
    };
  }

  const outcomes: WriteGuardItemOutcome[] = [];
  const baselineVolById = new Map(baselineWorkspace.volumes.map((v) => [v.id, v]));
  const latestVolById = new Map(latestWorkspace.volumes.map((v) => [v.id, v]));
  const generatedVolIds = new Set(generatedWorkspace.volumes.map((v) => v.id));

  const mergedVolumes: VolumePlan[] = [];
  let volumeStatusChanged = false;
  for (const genVol of generatedWorkspace.volumes) {
    const baseVol = baselineVolById.get(genVol.id);
    const latestVol = latestVolById.get(genVol.id);
    if (!latestVol) {
      if (baseVol) {
        // Volume existed at baseline but was deleted by the author while AI was running:
        // preserve the deletion instead of resurrecting it.
        outcomes.push(evaluateWriteGuard({
          targetType: "volume_plan",
          targetId: baseVol.id,
          field: "volume",
          label: `第 ${baseVol.sortOrder} 卷《${baseVol.title}》`,
          sourceVersion: baselineActiveVersionId,
          currentVersion: latestActiveVersionId,
          targetMissing: true,
          canRegenerate: false,
        }));
        continue;
      }
      outcomes.push(evaluateWriteGuard({
        targetType: "volume_plan",
        targetId: genVol.id,
        field: "volume",
        label: `第 ${genVol.sortOrder} 卷《${genVol.title}》`,
        sourceVersion: baselineActiveVersionId,
        currentVersion: latestActiveVersionId,
        nextValue: genVol.title,
        canRegenerate: false,
      }));
      mergedVolumes.push(genVol);
      continue;
    }

    const nextVol: VolumePlan = { ...latestVol };
    for (const field of GUARDED_VOLUME_TEXT_FIELDS) {
      const baseVal = baseVol ? (baseVol[field] ?? "") : "";
      const latestVal = latestVol[field] ?? "";
      const genVal = genVol[field] ?? "";
      if (norm(genVal) === norm(baseVal)) {
        continue;
      }
      const outcome = evaluateWriteGuard({
        targetType: "volume_plan",
        targetId: latestVol.id,
        field,
        label: `第 ${latestVol.sortOrder} 卷·${field}`,
        sourceVersion: baselineActiveVersionId,
        currentVersion: latestActiveVersionId,
        expectedValue: baseVol ? baseVal : undefined,
        currentValue: latestVal,
        nextValue: genVal,
        canRegenerate: true,
      });
      outcomes.push(outcome);
      if (outcome.decision === "apply") {
        if (field === "title") {
          nextVol.title = genVal;
        } else {
          nextVol[field] = genVal.trim() ? genVal : null;
        }
      }
    }

    if (JSON.stringify(genVol.openPayoffs ?? []) !== JSON.stringify(baseVol?.openPayoffs ?? [])) {
      const openPayoffsOutcome = evaluateWriteGuard({
        targetType: "volume_plan",
        targetId: latestVol.id,
        field: "openPayoffs",
        label: `第 ${latestVol.sortOrder} 卷·openPayoffs`,
        sourceVersion: baselineActiveVersionId,
        currentVersion: latestActiveVersionId,
        expectedValue: baseVol ? JSON.stringify(baseVol.openPayoffs ?? []) : undefined,
        currentValue: JSON.stringify(latestVol.openPayoffs ?? []),
        nextValue: JSON.stringify(genVol.openPayoffs ?? []),
        canRegenerate: true,
      });
      outcomes.push(openPayoffsOutcome);
      if (openPayoffsOutcome.decision === "apply") {
        nextVol.openPayoffs = genVol.openPayoffs;
      }
    }

    // Preserve generator checkpoint status transitions (e.g. `active` <-> `chapter_list_partial:*`)
    // so interrupted beat-chunked chapter generation can resume from persisted progress.
    if (genVol.status && genVol.status !== (baseVol?.status ?? latestVol.status)) {
      nextVol.status = genVol.status;
      if (genVol.status !== latestVol.status) {
        volumeStatusChanged = true;
      }
    }

    const baseChapById = new Map((baseVol?.chapters ?? []).map((c) => [c.id, c]));
    const latestChapById = new Map(latestVol.chapters.map((c) => [c.id, c]));
    const generatedChapIds = new Set(genVol.chapters.map((c) => c.id));
    const mergedChapters: VolumeChapterPlan[] = [];
    for (const genChap of genVol.chapters) {
      const latestChap = latestChapById.get(genChap.id);
      const liveExecChapter = latestChap?.chapterId
        ? liveExecChaptersById?.get(latestChap.chapterId)
        : liveExecChaptersByOrder?.get(latestChap?.chapterOrder ?? genChap.chapterOrder);
      const mergedChap = mergeChapterWithGuard({
        baselineChapter: baseChapById.get(genChap.id),
        latestChapter: latestChap,
        generatedChapter: genChap,
        draftedChapterIds,
        draftedChapterOrders,
        preservedFields: preservedChapterFields.get(genChap.id),
        baselineChapterTitlesById,
        baselineExecChaptersById,
        liveExecChapter,
        sourceVersionId: baselineActiveVersionId,
        currentVersionId: latestActiveVersionId,
        outcomes,
      });
      if (mergedChap) {
        mergedChapters.push(mergedChap);
      }
    }

    // Preserve any chapters added concurrently by the author while regeneration was in flight.
    for (const latestChap of latestVol.chapters) {
      if (!generatedChapIds.has(latestChap.id) && !baseChapById.has(latestChap.id)) {
        mergedChapters.push(latestChap);
      }
    }

    mergedChapters.sort((a, b) => a.chapterOrder - b.chapterOrder);
    nextVol.chapters = mergedChapters;
    mergedVolumes.push(nextVol);
  }

  // Preserve any brand-new volumes added concurrently by the author while regeneration was in flight.
  for (const latestVol of latestWorkspace.volumes) {
    if (!generatedVolIds.has(latestVol.id) && !baselineVolById.has(latestVol.id)) {
      mergedVolumes.push(latestVol);
    }
  }
  mergedVolumes.sort((a, b) => a.sortOrder - b.sortOrder);

  // Merge beatSheets and strategy/critique only when generated changed relative to baseline.
  const nextBeatSheets = JSON.stringify(generatedWorkspace.beatSheets) !== JSON.stringify(baselineWorkspace.beatSheets)
    ? generatedWorkspace.beatSheets
    : latestWorkspace.beatSheets;
  const nextStrategyPlan = JSON.stringify(generatedWorkspace.strategyPlan) !== JSON.stringify(baselineWorkspace.strategyPlan)
    ? generatedWorkspace.strategyPlan
    : latestWorkspace.strategyPlan;
  const nextCritiqueReport = JSON.stringify(generatedWorkspace.critiqueReport) !== JSON.stringify(baselineWorkspace.critiqueReport)
    ? generatedWorkspace.critiqueReport
    : latestWorkspace.critiqueReport;
  const nextRebalanceDecisions = JSON.stringify(generatedWorkspace.rebalanceDecisions) !== JSON.stringify(baselineWorkspace.rebalanceDecisions)
    ? generatedWorkspace.rebalanceDecisions
    : latestWorkspace.rebalanceDecisions;

  const writeGuardSummary = summarizeWriteGuardOutcomes("volume_regenerate", outcomes);
  const nextWorkspace: VolumePlanDocument = {
    ...latestWorkspace,
    volumes: mergedVolumes,
    beatSheets: nextBeatSheets,
    strategyPlan: nextStrategyPlan,
    critiqueReport: nextCritiqueReport,
    rebalanceDecisions: nextRebalanceDecisions,
    readiness: generatedWorkspace.readiness,
    derivedOutline: generatedWorkspace.derivedOutline,
    derivedStructuredOutline: generatedWorkspace.derivedStructuredOutline,
    writeGuardSummary,
  };

  const hasApplicableChanges = writeGuardSummary.appliedCount > 0
    || volumeStatusChanged
    || nextBeatSheets !== latestWorkspace.beatSheets
    || nextStrategyPlan !== latestWorkspace.strategyPlan
    || nextCritiqueReport !== latestWorkspace.critiqueReport
    || nextRebalanceDecisions !== latestWorkspace.rebalanceDecisions;

  return {
    workspace: nextWorkspace,
    versionSwitched: false,
    hasApplicableChanges,
    writeGuardSummary,
  };
}

/**
 * Advances the regeneration baseline ONLY for fields/sections that were actually applied
 * by the guarded merge. Skipped or conflicted fields keep their pre-generation baseline so
 * subsequent chunks from the same generator cannot overwrite concurrent author edits.
 */
export function advanceRegenerationBaseline(
  previousBaseline: VolumePlanDocument,
  mergedWorkspace: VolumePlanDocument,
  writeGuardSummary: WriteGuardSummary,
): VolumePlanDocument {
  const nextBaseline = structuredClone(previousBaseline);
  const appliedKeys = new Set(
    writeGuardSummary.items
      .filter((item) => item.decision === "apply")
      .map((item) => `${item.targetType}:${item.targetId}:${item.field}`),
  );
  const baseVolById = new Map(nextBaseline.volumes.map((v) => [v.id, v]));

  for (const mergedVol of mergedWorkspace.volumes) {
    const existingBaseVol = baseVolById.get(mergedVol.id);
    if (!existingBaseVol) {
      if (appliedKeys.has(`volume_plan:${mergedVol.id}:volume`)) {
        const cloned = structuredClone(mergedVol);
        nextBaseline.volumes.push(cloned);
        baseVolById.set(cloned.id, cloned);
      }
      continue;
    }

    for (const field of GUARDED_VOLUME_TEXT_FIELDS) {
      if (appliedKeys.has(`volume_plan:${mergedVol.id}:${field}`)) {
        if (field === "title") {
          existingBaseVol.title = mergedVol.title;
        } else {
          existingBaseVol[field] = mergedVol[field];
        }
      }
    }

    if (appliedKeys.has(`volume_plan:${mergedVol.id}:openPayoffs`)) {
      existingBaseVol.openPayoffs = structuredClone(mergedVol.openPayoffs);
    }
    if (mergedVol.status && mergedVol.status !== existingBaseVol.status) {
      existingBaseVol.status = mergedVol.status;
    }

    const baseChapById = new Map(existingBaseVol.chapters.map((c) => [c.id, c]));
    for (const mergedChap of mergedVol.chapters) {
      const existingBaseChap = baseChapById.get(mergedChap.id);
      if (!existingBaseChap) {
        if (appliedKeys.has(`chapter_plan:${mergedChap.id}:chapter`)) {
          const clonedChap = structuredClone(mergedChap);
          existingBaseVol.chapters.push(clonedChap);
          baseChapById.set(clonedChap.id, clonedChap);
        }
        continue;
      }
      for (const field of GUARDED_CHAPTER_TEXT_FIELDS) {
        if (appliedKeys.has(`chapter_plan:${mergedChap.id}:${field}`)) {
          if (field === "title" || field === "summary") {
            existingBaseChap[field] = mergedChap[field];
          } else {
            existingBaseChap[field] = mergedChap[field];
          }
        }
      }
      if (appliedKeys.has(`chapter_plan:${mergedChap.id}:beatKey`)) {
        existingBaseChap.beatKey = mergedChap.beatKey;
      }
      if (appliedKeys.has(`chapter_plan:${mergedChap.id}:conflictLevel`)) {
        existingBaseChap.conflictLevel = mergedChap.conflictLevel;
        existingBaseChap.conflictLevelSource = mergedChap.conflictLevelSource;
      }
      if (appliedKeys.has(`chapter_plan:${mergedChap.id}:revealLevel`)) {
        existingBaseChap.revealLevel = mergedChap.revealLevel;
      }
      if (appliedKeys.has(`chapter_plan:${mergedChap.id}:targetWordCount`)) {
        existingBaseChap.targetWordCount = mergedChap.targetWordCount;
      }
      if (appliedKeys.has(`chapter_plan:${mergedChap.id}:payoffRefs`)) {
        existingBaseChap.payoffRefs = structuredClone(mergedChap.payoffRefs);
      }
      if (appliedKeys.has(`chapter_plan:${mergedChap.id}:plannedCharacterIds`)) {
        existingBaseChap.plannedCharacterIds = structuredClone(mergedChap.plannedCharacterIds);
      }
    }
    existingBaseVol.chapters.sort((a, b) => a.chapterOrder - b.chapterOrder);
  }
  nextBaseline.volumes.sort((a, b) => a.sortOrder - b.sortOrder);

  if (JSON.stringify(mergedWorkspace.beatSheets) !== JSON.stringify(previousBaseline.beatSheets)) {
    nextBaseline.beatSheets = structuredClone(mergedWorkspace.beatSheets);
  }
  if (JSON.stringify(mergedWorkspace.strategyPlan) !== JSON.stringify(previousBaseline.strategyPlan)) {
    nextBaseline.strategyPlan = structuredClone(mergedWorkspace.strategyPlan);
  }
  if (JSON.stringify(mergedWorkspace.critiqueReport) !== JSON.stringify(previousBaseline.critiqueReport)) {
    nextBaseline.critiqueReport = structuredClone(mergedWorkspace.critiqueReport);
  }
  if (JSON.stringify(mergedWorkspace.rebalanceDecisions) !== JSON.stringify(previousBaseline.rebalanceDecisions)) {
    nextBaseline.rebalanceDecisions = structuredClone(mergedWorkspace.rebalanceDecisions);
  }

  return nextBaseline;
}

/**
 * Merges WriteGuardSummary items across multiple intermediate generation chunks,
 * preserving earlier conflicts/skips while replacing repeated outcomes for the same field.
 */
export function mergeWriteGuardSummaries(
  previous: WriteGuardSummary | undefined,
  next: WriteGuardSummary | undefined,
): WriteGuardSummary | undefined {
  if (!previous) return next;
  if (!next) return previous;
  const byKey = new Map<string, WriteGuardItemOutcome>();
  for (const item of previous.items) {
    byKey.set(`${item.targetType}:${item.targetId}:${item.field}`, item);
  }
  for (const item of next.items) {
    byKey.set(`${item.targetType}:${item.targetId}:${item.field}`, item);
  }
  return summarizeWriteGuardOutcomes(next.source, Array.from(byKey.values()));
}

export function extractAppliedChapterFieldsByPlanId(
  summary: WriteGuardSummary | undefined,
): Map<string, Set<string>> {
  const byPlanId = new Map<string, Set<string>>();
  for (const item of summary?.items ?? []) {
    if (item.targetType !== "chapter_plan" || item.decision !== "apply") continue;
    let fields = byPlanId.get(item.targetId);
    if (!fields) {
      fields = new Set<string>();
      byPlanId.set(item.targetId, fields);
    }
    fields.add(item.field);
  }
  return byPlanId;
}

export async function loadBaselineChapterTitles(novelId: string): Promise<Map<string, string>> {
  const rows = await prisma.chapter.findMany({
    where: { novelId },
    select: { id: true, title: true },
  });
  return new Map(rows.map((row) => [row.id, row.title]));
}

export async function loadBaselineExecutionChapters(
  novelId: string,
): Promise<Map<string, ExecutionChapterGuardSnapshot>> {
  const rows = await prisma.chapter.findMany({
    where: { novelId },
    select: EXEC_CHAPTER_GUARD_SELECT,
  });
  return new Map(rows.map((row) => [row.id, row]));
}

export function mergeSyncGuardOutcomes(
  previous: WriteGuardSummary | undefined,
  syncOutcomes: readonly WriteGuardItemOutcome[],
): WriteGuardSummary | undefined {
  if (syncOutcomes.length === 0) return previous;
  return mergeWriteGuardSummaries(previous, summarizeWriteGuardOutcomes("volume_regenerate", [...syncOutcomes]));
}

export async function prepareGuardedRegenerationCommit(params: {
  tx: Prisma.TransactionClient;
  novelId: string;
  baselineWorkspace: VolumePlanDocument;
  baselineActiveVersionId: string | null;
  baselineChapterTitlesById?: ReadonlyMap<string, string>;
  baselineExecChaptersById?: ReadonlyMap<string, ExecutionChapterGuardSnapshot>;
  generatedWorkspace: VolumePlanDocument;
}): Promise<{
  workspace: VolumePlanDocument;
  versionSwitched: boolean;
  hasApplicableChanges: boolean;
  writeGuardSummary: WriteGuardSummary;
}> {
  const {
    tx,
    novelId,
    baselineWorkspace,
    baselineActiveVersionId,
    baselineChapterTitlesById,
    baselineExecChaptersById,
    generatedWorkspace,
  } = params;
  const [activeVersion, activeVolumes, preservedChapterFields] = await Promise.all([
    getActiveVersionRow(novelId, tx),
    listActiveVolumeRows(novelId, tx),
    readPreservedChapterFields(tx, novelId),
  ]);

  const latestBase = activeVersion
    ? normalizeVolumeWorkspaceDocument(novelId, activeVersion.contentJson, { activeVersionId: activeVersion.id })
    : buildVolumeWorkspaceDocument({ novelId, volumes: activeVolumes });
  const latestWorkspace = activeVolumes.length > 0
    ? mergeSavedRouteRows(latestBase, activeVolumes)
    : latestBase;

  // Never select `content` on Chapter rows inside the regeneration transaction:
  // 2000-chapter novels carry tens of MB of prose. Instead filter non-empty prose
  // on the database side (returning only `{ id, order }`) and fetch lightweight
  // metadata columns scoped to chapters referenced by this workspace.
  const candidateChapterIds = new Set<string>();
  const candidateChapterOrders = new Set<number>();
  for (const doc of [baselineWorkspace, latestWorkspace, generatedWorkspace]) {
    for (const volume of doc.volumes) {
      for (const chapter of volume.chapters) {
        if (chapter.chapterId) candidateChapterIds.add(chapter.chapterId);
        candidateChapterOrders.add(chapter.chapterOrder);
      }
    }
  }
  const hasCandidates = candidateChapterIds.size > 0 || candidateChapterOrders.size > 0;
  const scopeFilters: Prisma.ChapterWhereInput[] = [];
  if (candidateChapterIds.size > 0) scopeFilters.push({ id: { in: Array.from(candidateChapterIds) } });
  if (candidateChapterOrders.size > 0) scopeFilters.push({ order: { in: Array.from(candidateChapterOrders) } });
  const chapterScopeWhere: Prisma.ChapterWhereInput = hasCandidates
    && candidateChapterIds.size + candidateChapterOrders.size <= 400
    ? { novelId, OR: scopeFilters }
    : { novelId };

  const [draftedRows, chapterRows] = hasCandidates
    ? await Promise.all([
      tx.chapter.findMany({
        where: {
          ...chapterScopeWhere,
          AND: [{ content: { not: null } }, { content: { not: "" } }],
        },
        select: { id: true, order: true },
      }),
      tx.chapter.findMany({
        where: chapterScopeWhere,
        select: EXEC_CHAPTER_GUARD_SELECT,
      }),
    ])
    : [[], []];

  return mergeRegeneratedWorkspaceWithLatest({
    baselineWorkspace,
    latestWorkspace,
    generatedWorkspace,
    baselineActiveVersionId,
    latestActiveVersionId: activeVersion?.id ?? null,
    draftedChapterIds: new Set(draftedRows.map((row) => row.id)),
    draftedChapterOrders: new Set(draftedRows.map((row) => row.order)),
    preservedChapterFields,
    baselineChapterTitlesById,
    baselineExecChaptersById,
    liveExecChaptersById: new Map(chapterRows.map((row) => [row.id, row])),
    liveExecChaptersByOrder: new Map(chapterRows.map((row) => [row.order, row])),
  });
}
