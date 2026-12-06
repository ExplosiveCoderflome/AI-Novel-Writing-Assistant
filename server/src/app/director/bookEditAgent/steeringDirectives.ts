import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import {
  bookSteeringDirectiveSchema,
  type BookSteeringDirective,
  type BookSteeringScope,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { prisma } from "../../../db/prisma";
import { artifactContentHash } from "../../../modules/director";
import { AppError } from "../../../middleware/errorHandler";

export const STEERING_DIRECTIVES_ARTIFACT_TYPE = "steering_directives";
export const STEERING_DIRECTIVES_SCOPE = "book";
const MAX_DIRECTIVES = 24;

type ArtifactDb = Pick<PrismaClient, "directorNextArtifact"> | Pick<Prisma.TransactionClient, "directorNextArtifact">;

function parseDirectives(raw: string | null | undefined): BookSteeringDirective[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const results: BookSteeringDirective[] = [];
    for (const item of parsed) {
      const checked = bookSteeringDirectiveSchema.safeParse(item);
      if (checked.success) results.push(checked.data);
    }
    return results;
  } catch {
    return [];
  }
}

export async function readBookSteeringDirectives(
  novelId: string,
  db: ArtifactDb = prisma,
): Promise<BookSteeringDirective[]> {
  try {
    const row = await db.directorNextArtifact.findFirst({
      where: {
        novelId,
        type: STEERING_DIRECTIVES_ARTIFACT_TYPE,
        scope: STEERING_DIRECTIVES_SCOPE,
      },
      orderBy: { version: "desc" },
      select: { contentRef: true },
    });
    return parseDirectives(row?.contentRef);
  } catch {
    // Keep planning/writing resilient in fixture DBs without directorNextArtifact rows.
    return [];
  }
}

export async function saveBookSteeringDirectives(
  novelId: string,
  directives: BookSteeringDirective[],
  db: ArtifactDb = prisma,
): Promise<BookSteeringDirective[]> {
  const normalized = directives.slice(0, MAX_DIRECTIVES);
  const latest = await db.directorNextArtifact.findFirst({
    where: {
      novelId,
      type: STEERING_DIRECTIVES_ARTIFACT_TYPE,
      scope: STEERING_DIRECTIVES_SCOPE,
    },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  const nextVersion = (latest?.version ?? 0) + 1;
  const serialized = JSON.stringify(normalized);
  await db.directorNextArtifact.create({
    data: {
      id: `${novelId}:${STEERING_DIRECTIVES_ARTIFACT_TYPE}:${nextVersion}`,
      novelId,
      type: STEERING_DIRECTIVES_ARTIFACT_TYPE,
      scope: STEERING_DIRECTIVES_SCOPE,
      version: nextVersion,
      status: "confirmed",
      protectedUserContent: true,
      contentRef: serialized,
      contentHash: artifactContentHash(normalized),
    },
  });
  return normalized;
}

export async function addBookSteeringDirective(
  novelId: string,
  input: {
    scope: BookSteeringScope;
    title: string;
    content: string;
    sourceTurnId?: string | null;
  },
  db: ArtifactDb = prisma,
): Promise<{ directive: BookSteeringDirective; directives: BookSteeringDirective[] }> {
  const current = await readBookSteeringDirectives(novelId, db);
  if (current.length >= MAX_DIRECTIVES) {
    throw new AppError(`每本书最多保存 ${MAX_DIRECTIVES} 条持久创作指令，请先清理不需要的旧指令。`, 400);
  }
  const directive: BookSteeringDirective = {
    id: `dir_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
    scope: input.scope,
    title: input.title.trim(),
    content: input.content.trim(),
    enabled: true,
    createdAt: new Date().toISOString(),
    sourceTurnId: input.sourceTurnId ?? null,
  };
  const directives = await saveBookSteeringDirectives(novelId, [directive, ...current], db);
  return { directive, directives };
}

export async function toggleBookSteeringDirective(
  novelId: string,
  directiveId: string,
  enabled: boolean,
  db: ArtifactDb = prisma,
): Promise<BookSteeringDirective[]> {
  const current = await readBookSteeringDirectives(novelId, db);
  if (!current.some(item => item.id === directiveId)) {
    throw new AppError("找不到这条持久创作指令。", 404);
  }
  const next = current.map(item => (item.id === directiveId ? { ...item, enabled } : item));
  return saveBookSteeringDirectives(novelId, next, db);
}

export async function removeBookSteeringDirective(
  novelId: string,
  directiveId: string,
  db: ArtifactDb = prisma,
): Promise<BookSteeringDirective[]> {
  const current = await readBookSteeringDirectives(novelId, db);
  const next = current.filter(item => item.id !== directiveId);
  if (next.length === current.length) {
    throw new AppError("找不到这条持久创作指令。", 404);
  }
  return saveBookSteeringDirectives(novelId, next, db);
}

const SCOPE_LABELS_ZH: Record<BookSteeringScope, string> = {
  all_future: "全局",
  pacing: "节奏",
  style: "文风",
  character: "人物",
  plot: "剧情",
};

const SCOPE_LABELS_EN: Record<BookSteeringScope, string> = {
  all_future: "Global",
  pacing: "Pacing",
  style: "Style",
  character: "Character",
  plot: "Plot",
};

export function formatActiveSteeringDirectivesForPrompt(
  directives: readonly BookSteeringDirective[],
  writingLanguage?: WritingLanguage,
): string | null {
  const active = directives.filter(item => item.enabled && item.content.trim());
  if (active.length === 0) return null;
  if (writingLanguage === "en") {
    const lines = active.map(
      (item, index) => `${index + 1}. [${SCOPE_LABELS_EN[item.scope]}] ${item.title}: ${item.content}`,
    );
    return [
      "Author Steering Directives (Persistent — follow these across upcoming planning and drafting):",
      ...lines,
    ].join("\n");
  }
  const lines = active.map(
    (item, index) => `${index + 1}. 【${SCOPE_LABELS_ZH[item.scope]}】${item.title}：${item.content}`,
  );
  return [
    "【作者后续创作纠偏指令（持久生效，后续排章与写章必须遵守）】",
    ...lines,
  ].join("\n");
}
