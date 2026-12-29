import type { VolumePlan } from "@ai-novel/shared/types/novel";
import type {
  NovelSnapshotMeta,
  NovelSnapshotSource,
} from "@ai-novel/shared/types/novelSnapshot";
import { prisma } from "../../../db/prisma";
import { buildChapterArtifactContentHash } from "../runtime/artifactSync/ChapterArtifactContentVersion";
import { deriveNovelSnapshotCoverage } from "./snapshotCoverage";

export interface StoredNovelSnapshotChapter {
  id: string;
  title?: string;
  order?: number;
  content?: string | null;
  contentHash?: string | null;
  authorProvenance?: string | null;
  humanEditedAt?: string | null;
}

export interface StoredNovelSnapshotPayload {
  meta?: Partial<NovelSnapshotMeta>;
  outline?: string | null;
  structuredOutline?: string | null;
  chapters?: StoredNovelSnapshotChapter[];
  volumes?: VolumePlan[];
  activeVolumeVersionId?: string | null;
  activeVolumeVersionNumber?: number | null;
  outlineBinding?: {
    projectId: string;
    revisionId: string;
    revisionVersion: number;
  } | null;
  worldSlice?: {
    schemaVersion: number;
    hash: string | null;
    summary: string | null;
  } | null;
}

export interface SnapshotCreateMetaInput {
  source?: NovelSnapshotSource;
  scopeSummary?: string | null;
  changesSummary?: string | null;
}

export function normalizeSnapshotText(value: string | null | undefined): string {
  return String(value ?? "").replace(/\r\n?/g, "\n");
}

export function parseSnapshotJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function inferDefaultSnapshotSource(triggerType: string, label?: string | null): NovelSnapshotSource {
  if (label?.startsWith("before-restore-")) return "before_restore";
  if (triggerType === "auto_milestone") return "auto_milestone";
  if (triggerType === "before_pipeline") return "before_pipeline";
  return "manual";
}

export function parseStoredNovelSnapshot(
  snapshotData: string,
  triggerType: string,
  label?: string | null,
): { payload: StoredNovelSnapshotPayload; meta: NovelSnapshotMeta } {
  const payload = parseSnapshotJsonSafe<StoredNovelSnapshotPayload>(snapshotData, {});
  const source = payload.meta?.source ?? inferDefaultSnapshotSource(triggerType, label);
  const schemaVersion: 1 | 2 = payload.meta?.schemaVersion === 2 ? 2 : 1;
  const coverage = deriveNovelSnapshotCoverage(payload);
  const meta: NovelSnapshotMeta = {
    schemaVersion,
    source,
    scopeSummary: coverage.scopeSummary,
    changesSummary: payload.meta?.changesSummary ?? null,
    activeVolumeVersionId: payload.meta?.activeVolumeVersionId ?? payload.activeVolumeVersionId ?? null,
    activeVolumeVersionNumber: payload.meta?.activeVolumeVersionNumber ?? payload.activeVolumeVersionNumber ?? null,
    outlineProjectId: payload.meta?.outlineProjectId ?? payload.outlineBinding?.projectId ?? null,
    outlineRevisionId: payload.meta?.outlineRevisionId ?? payload.outlineBinding?.revisionId ?? null,
    coverage,
  };
  return { payload, meta };
}

export function summarizeWorldSlice(rawJson: string | null | undefined): {
  hash: string | null;
  summary: string | null;
  title: string;
} {
  if (!rawJson?.trim()) {
    return { hash: null, summary: null, title: "当前世界切片" };
  }
  const parsed = parseSnapshotJsonSafe<Record<string, unknown>>(rawJson, {});
  const title = typeof parsed.title === "string" && parsed.title.trim()
    ? parsed.title.trim()
    : typeof parsed.name === "string" && parsed.name.trim()
      ? parsed.name.trim()
      : "当前世界切片";
  const summary = typeof parsed.summary === "string" && parsed.summary.trim()
    ? parsed.summary.trim().slice(0, 160)
    : null;
  return {
    hash: buildChapterArtifactContentHash(rawJson),
    summary,
    title,
  };
}

export async function buildEnrichedSnapshotData(params: {
  novelId: string;
  basePayload: StoredNovelSnapshotPayload;
  triggerType: string;
  label?: string | null;
  volumes?: VolumePlan[] | null;
  activeVolumeVersionId?: string | null;
  metaInput?: SnapshotCreateMetaInput;
  db?: Pick<typeof prisma, "novel" | "volumePlanVersion" | "outlineBookBinding" | "chapter">;
}): Promise<string> {
  const { novelId, basePayload, triggerType, label, volumes, activeVolumeVersionId, metaInput } = params;
  const db = params.db ?? prisma;
  const [novelRow, activeVersionRow, outlineBindingRow, chapterMetaRows] = await Promise.all([
    db.novel.findUnique({
      where: { id: novelId },
      select: { storyWorldSliceJson: true, storyWorldSliceSchemaVersion: true },
    }),
    typeof db.volumePlanVersion?.findFirst === "function"
      ? db.volumePlanVersion.findFirst({
        where: { novelId, status: "active" },
        orderBy: [{ version: "desc" }],
        select: { id: true, version: true },
      })
      : Promise.resolve(null),
    typeof db.outlineBookBinding?.findUnique === "function"
      ? db.outlineBookBinding.findUnique({
        where: { novelId },
        select: { projectId: true, revisionId: true, revisionVersion: true },
      })
      : Promise.resolve(null),
    db.chapter.findMany({
      where: { novelId },
      select: { id: true, authorProvenance: true, humanEditedAt: true },
    }),
  ]);

  const chapterMetaById = new Map(chapterMetaRows.map((row) => [row.id, row]));
  const enrichedChapters = (basePayload.chapters ?? []).map((chapter) => {
    const liveMeta = chapterMetaById.get(chapter.id);
    return {
      ...chapter,
      contentHash: chapter.content ? buildChapterArtifactContentHash(chapter.content) : null,
      authorProvenance: chapter.authorProvenance !== undefined
        ? chapter.authorProvenance
        : (liveMeta?.authorProvenance ?? null),
      humanEditedAt: chapter.humanEditedAt !== undefined
        ? chapter.humanEditedAt
        : (liveMeta?.humanEditedAt ? liveMeta.humanEditedAt.toISOString() : null),
    };
  });

  const resolvedVersionId = activeVolumeVersionId ?? activeVersionRow?.id ?? null;
  const resolvedVersionNumber = activeVersionRow && (!resolvedVersionId || activeVersionRow.id === resolvedVersionId)
    ? activeVersionRow.version
    : null;
  const sliceInfo = summarizeWorldSlice(novelRow?.storyWorldSliceJson);
  const resolvedSource = metaInput?.source ?? inferDefaultSnapshotSource(triggerType, label);
  const volumeList = Array.isArray(volumes) ? volumes : basePayload.volumes;

  const baseEnriched: StoredNovelSnapshotPayload = {
    ...basePayload,
    chapters: enrichedChapters,
    ...(Array.isArray(volumeList) ? { volumes: volumeList } : {}),
    activeVolumeVersionId: resolvedVersionId,
    activeVolumeVersionNumber: resolvedVersionNumber,
    outlineBinding: outlineBindingRow
      ? {
        projectId: outlineBindingRow.projectId,
        revisionId: outlineBindingRow.revisionId,
        revisionVersion: outlineBindingRow.revisionVersion,
      }
      : null,
    worldSlice: sliceInfo.hash
      ? {
        schemaVersion: novelRow?.storyWorldSliceSchemaVersion ?? 1,
        hash: sliceInfo.hash,
        summary: sliceInfo.summary,
      }
      : null,
  };
  const coverage = deriveNovelSnapshotCoverage(baseEnriched);
  const enriched: StoredNovelSnapshotPayload = {
    ...baseEnriched,
    meta: {
      schemaVersion: 2,
      source: resolvedSource,
      scopeSummary: metaInput?.scopeSummary ?? coverage.scopeSummary,
      changesSummary: metaInput?.changesSummary ?? null,
      activeVolumeVersionId: resolvedVersionId,
      activeVolumeVersionNumber: resolvedVersionNumber,
      outlineProjectId: outlineBindingRow?.projectId ?? null,
      outlineRevisionId: outlineBindingRow?.revisionId ?? null,
      coverage,
    },
  };

  return JSON.stringify(enriched);
}
