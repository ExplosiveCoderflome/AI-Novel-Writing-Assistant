import { createHash } from "node:crypto";
import {
  BOOK_EDIT_CHARACTER_CAST_ROLES,
  BOOK_EDIT_CHARACTER_GENDERS,
  type BookEditChapterPlanField,
  type BookEditCharacterCastRole,
  type BookEditCharacterField,
  type BookEditCharacterGender,
  type BookEditContractField,
  type BookEditVolumeField,
  type BookEditWorldField,
} from "@ai-novel/shared/types/director/bookEditAgent";

export const PENDING_CHARACTER_ID_PREFIX = "pending_char:";

export function buildPendingCharacterId(opId: string): string {
  return `${PENDING_CHARACTER_ID_PREFIX}${opId}`;
}

export function parsePendingCharacterOpId(refId: string): string | null {
  if (!refId.startsWith(PENDING_CHARACTER_ID_PREFIX)) return null;
  const opId = refId.slice(PENDING_CHARACTER_ID_PREFIX.length).trim();
  return opId || null;
}

const VALID_CAST_ROLES = new Set<string>(BOOK_EDIT_CHARACTER_CAST_ROLES);
const VALID_GENDERS = new Set<string>(BOOK_EDIT_CHARACTER_GENDERS);

export function isValidBookEditCastRole(value: string): value is BookEditCharacterCastRole {
  return VALID_CAST_ROLES.has(value);
}

export function isValidBookEditGender(value: string): value is BookEditCharacterGender {
  return VALID_GENDERS.has(value);
}

export interface PendingCharacterIndex {
  acceptedOpIds: Set<string>;
  resolveEndpoint: (
    rawId: string,
    charById: ReadonlyMap<string, { id: string; name: string }>,
  ) => { id: string; name: string; pendingOpId: string | null } | null;
}

export function buildPendingCharacterIndex(
  rawOperations: ReadonlyArray<{ targetType: string; name?: string | null; clientOpKey?: string | null }>,
  existingCharacters: ReadonlyArray<{ name: string }>,
): PendingCharacterIndex {
  const existingNames = new Set(existingCharacters.map(c => c.name.trim()));
  const acceptedOpIds = new Set<string>();
  const byRef = new Map<string, { opId: string; pendingId: string; name: string }>();
  const byName = new Map<string, { opId: string; pendingId: string; name: string }>();

  for (let index = 0; index < rawOperations.length; index += 1) {
    const candidate = rawOperations[index];
    if (candidate.targetType !== "character_create") continue;
    const name = (candidate.name ?? "").trim();
    if (!name || existingNames.has(name) || byName.has(name)) continue;
    const opId = `op_${index + 1}`;
    const entry = { opId, pendingId: buildPendingCharacterId(opId), name };
    acceptedOpIds.add(opId);
    byName.set(name, entry);
    byRef.set(opId, entry);
    byRef.set(entry.pendingId, entry);
    byRef.set(name, entry);
    byRef.set(`new:${name}`, entry);
    byRef.set(`pending:${name}`, entry);
    const clientKey = (candidate.clientOpKey ?? "").trim();
    if (clientKey && !byRef.has(clientKey)) {
      byRef.set(clientKey, entry);
    }
  }

  return {
    acceptedOpIds,
    resolveEndpoint(rawId, charById) {
      const trimmed = (rawId ?? "").trim();
      if (!trimmed) return null;
      const existing = charById.get(trimmed);
      if (existing) return { id: existing.id, name: existing.name, pendingOpId: null };
      const directPending = byRef.get(trimmed);
      if (directPending) return { id: directPending.pendingId, name: directPending.name, pendingOpId: directPending.opId };
      const stripped = trimmed.replace(/^(?:new|pending|pending_char):/i, "").trim();
      const namedPending = stripped ? byName.get(stripped) : undefined;
      if (namedPending) return { id: namedPending.pendingId, name: namedPending.name, pendingOpId: namedPending.opId };
      return null;
    },
  };
}

export const CONTRACT_FIELD_LABELS: Record<BookEditContractField, string> = {
  readingPromise: "阅读承诺",
  protagonistFantasy: "主角期待感",
  coreSellingPoint: "核心卖点",
  chapter3Payoff: "前 3 章爽点",
  chapter10Payoff: "前 10 章爽点",
  chapter30Payoff: "前 30 章爽点",
  escalationLadder: "升级与递进阶梯",
  relationshipMainline: "核心关系主线",
  absoluteRedLines: "创作红线",
};

export const CHARACTER_FIELD_LABELS: Record<BookEditCharacterField, string> = {
  role: "角色定位",
  castRole: "角色分类",
  gender: "性别",
  relationToProtagonist: "与主角关系",
  storyFunction: "剧情职能",
  personality: "性格特征",
  background: "背景经历",
  outerGoal: "外在目标",
  innerNeed: "内在需求",
  fear: "核心恐惧",
  secret: "隐藏秘密",
  moralLine: "道德底线",
  appearance: "外貌特征",
  voiceTexture: "说话口吻",
  currentGoal: "当前阶段目标",
};

export const VOLUME_FIELD_LABELS: Record<BookEditVolumeField, string> = {
  title: "卷名",
  summary: "卷摘要",
  mainPromise: "本卷主承诺",
  escalationMode: "升级方式",
  protagonistChange: "主角成长变化",
  climax: "本卷高潮",
  nextVolumeHook: "下卷钩子",
};

export const CHAPTER_PLAN_FIELD_LABELS: Record<BookEditChapterPlanField, string> = {
  title: "章节标题",
  summary: "章节摘要",
  purpose: "章节作用",
  taskSheet: "章节任务单",
  mustAvoid: "本章避坑要求",
};

export const WORLD_FIELD_LABELS: Record<BookEditWorldField, string> = {
  title: "世界名称",
  summary: "世界总览",
  identity: "世界定位",
  tone: "世界基调",
  coreConflict: "核心矛盾",
  rulesSummary: "运行规则与力量体系",
};

export function formatWorldForceBeforeSummary(force: {
  name?: string | null;
  type?: string | null;
  summary?: string | null;
  pressure?: string | null;
  currentObjective?: string | null;
}): string {
  const parts = [
    force.type?.trim() ? `类型：${force.type.trim()}` : "",
    force.summary?.trim() ? `简介：${force.summary.trim()}` : "",
    force.pressure?.trim() ? `施压：${force.pressure.trim()}` : "",
    force.currentObjective?.trim() ? `目标：${force.currentObjective.trim()}` : "",
  ].filter(Boolean).join("；");
  return parts || (force.name?.trim() ?? "");
}

export function formatCharacterRelationBeforeSummary(rel: {
  surfaceRelation?: string | null;
  dynamicLabel?: string | null;
  hiddenTension?: string | null;
  nextTurnPoint?: string | null;
}): string {
  return [
    rel.surfaceRelation?.trim() ? `表面关系：${rel.surfaceRelation.trim()}` : "",
    rel.dynamicLabel?.trim() ? `关系定位：${rel.dynamicLabel.trim()}` : "",
    rel.hiddenTension?.trim() ? `暗流张力：${rel.hiddenTension.trim()}` : "",
    rel.nextTurnPoint?.trim() ? `下个转折：${rel.nextTurnPoint.trim()}` : "",
  ].filter(Boolean).join("；");
}

export function fingerprintBookEditProse(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}
