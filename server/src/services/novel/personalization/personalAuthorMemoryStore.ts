import { z } from "zod";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  AUTHOR_PREFERENCE_DIMENSIONS,
  NOVEL_PERSONAL_INHERIT_MODES,
  PERSONAL_AUTHOR_PREFERENCE_SOURCES,
  PERSONAL_GENRE_TAGS_MAX,
  PERSONAL_MEMORY_KINDS,
  PERSONAL_RED_LINES_MAX,
  PERSONAL_RULES_MAX,
  personalAuthorMemoryExportRuleSchema,
  type AuthorPreferenceDimension,
  type ManagedNovelPersonalMemorySummary,
  type NovelPersonalInheritMode,
  type NovelPersonalPreferencePolicy,
  type PersonalAuthorMemoryExportBundle,
  type PersonalAuthorMemoryImportResult,
  type PersonalAuthorMemoryProfile,
  type PersonalAuthorPreferenceRule,
  type PersonalAuthorPreferenceSource,
  type PersonalAuthorPreferenceRuleUpdate,
  type PersonalMemoryKind,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { isMissingTableError } from "../../settings/ragLegacyCompatibility";

export const PERSONAL_AUTHOR_MEMORY_SETTING_KEY = "author.personalPreferenceArchive.v1";
export const NOVEL_PERSONAL_POLICY_KEY_PREFIX = "author.novelPreferencePolicy.v1:";

const VALID_DIMENSIONS = new Set<string>(AUTHOR_PREFERENCE_DIMENSIONS);
const VALID_MEMORY_KINDS = new Set<string>(PERSONAL_MEMORY_KINDS);
const VALID_SOURCES = new Set<string>(PERSONAL_AUTHOR_PREFERENCE_SOURCES);
const VALID_INHERIT_MODES = new Set<string>(NOVEL_PERSONAL_INHERIT_MODES);
const UNIVERSAL_GENRE_TAGS = new Set(["通用", "全部", "所有题材", "all", "any", "general"]);

const DIMENSION_LABELS: Record<AuthorPreferenceDimension, string> = {
  language: "语言",
  emotion: "情绪",
  character: "人物",
  plot: "剧情",
  structure: "结构",
  dialogue: "对话",
  conflict: "冲突",
  ending: "结局",
};

type AppSettingReadClient = {
  appSetting?: Pick<typeof prisma.appSetting, "findUnique">;
};

export function novelPersonalPolicyKey(novelId: string): string {
  return `${NOVEL_PERSONAL_POLICY_KEY_PREFIX}${novelId}`;
}

export function normalizeGenreTags(tags?: ReadonlyArray<string> | null): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim().slice(0, 40);
    if (!trimmed) continue;
    const key = trimmed.toLocaleLowerCase("zh-Hans-CN");
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(trimmed);
    if (normalized.length >= PERSONAL_GENRE_TAGS_MAX) break;
  }
  return normalized;
}

function collectRedLines(lines: readonly string[], existing: readonly string[] = []) {
  const keyFor = (value: string) => value.toLocaleLowerCase("zh-Hans-CN");
  const seen = new Set(existing.map(keyFor));
  const normalized = [...existing];
  let duplicates = 0;
  let overLimit = 0;
  for (const raw of lines) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim().slice(0, 200);
    if (!trimmed) continue;
    const key = keyFor(trimmed);
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    if (normalized.length >= PERSONAL_RED_LINES_MAX) {
      overLimit++;
      continue;
    }
    normalized.push(trimmed);
  }
  return { normalized, duplicates, overLimit, added: normalized.length - existing.length };
}

export function normalizeRedLines(lines?: ReadonlyArray<string> | null): string[] {
  return Array.isArray(lines) ? collectRedLines(lines).normalized : [];
}

export function buildPersonalRuleDedupeKey(
  rule: Pick<PersonalAuthorPreferenceRule, "dimension" | "title" | "ruleStatement">,
): string {
  const norm = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase("zh-Hans-CN");
  return JSON.stringify([rule.dimension, norm(rule.title), norm(rule.ruleStatement)]);
}

/**
 * Checks whether a personal long-term rule applies to a given novel genre.
 * Rules with no genre tags (or an explicit universal tag) apply to all genres.
 */
export function doesPersonalRuleMatchGenre(
  genreTags: ReadonlyArray<string>,
  novelGenreName?: string | null,
): boolean {
  if (genreTags.length === 0) return true;
  if (genreTags.some((tag) => UNIVERSAL_GENRE_TAGS.has(tag.trim().toLocaleLowerCase("zh-Hans-CN")))) {
    return true;
  }
  const bookGenre = novelGenreName?.trim().toLocaleLowerCase("zh-Hans-CN") ?? "";
  if (!bookGenre) return false;
  return genreTags.some((tag) => {
    const normalizedTag = tag.trim().toLocaleLowerCase("zh-Hans-CN");
    return normalizedTag.length > 0 && (bookGenre.includes(normalizedTag) || normalizedTag.includes(bookGenre));
  });
}

export function resolveEffectiveCrossBookInheritance(
  explicitOptIn: boolean | undefined,
  policy: Pick<NovelPersonalPreferencePolicy, "inheritMode">,
  profile: Pick<PersonalAuthorMemoryProfile, "defaultInheritForNovels">,
): boolean {
  if (explicitOptIn === true) return true;
  if (explicitOptIn === false) return false;
  if (policy.inheritMode === "enabled") return true;
  if (policy.inheritMode === "disabled") return false;
  return profile.defaultInheritForNovels === true;
}

export function createEmptyPersonalAuthorMemoryProfile(now: string = new Date().toISOString()): PersonalAuthorMemoryProfile {
  return {
    version: 1,
    defaultInheritForNovels: false,
    writingIdentity: "",
    personalRedLines: [],
    rules: [],
    updatedAt: now,
  };
}

export function createDefaultNovelPersonalPreferencePolicy(
  novelId: string,
  now: string = new Date().toISOString(),
): NovelPersonalPreferencePolicy {
  return {
    novelId,
    inheritMode: "default",
    mutedPersonalRuleIds: [],
    muteWritingIdentity: false,
    mutedRedLines: [],
    updatedAt: now,
  };
}

function parsePersonalRule(raw: unknown): PersonalAuthorPreferenceRule | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Partial<PersonalAuthorPreferenceRule>;
  if (
    typeof item.id !== "string"
    || !item.id.trim()
    || typeof item.dimension !== "string"
    || !VALID_DIMENSIONS.has(item.dimension)
    || typeof item.title !== "string"
    || !item.title.trim()
    || typeof item.ruleStatement !== "string"
    || !item.ruleStatement.trim()
  ) {
    return null;
  }
  const now = new Date().toISOString();
  const source: PersonalAuthorPreferenceSource = (
    typeof item.source === "string" && VALID_SOURCES.has(item.source)
      ? item.source as PersonalAuthorPreferenceSource
      : "manual"
  );
  const memoryKind = typeof item.memoryKind === "string" && VALID_MEMORY_KINDS.has(item.memoryKind)
    ? item.memoryKind as PersonalMemoryKind
    : undefined;
  return {
    id: item.id.trim(),
    dimension: item.dimension as AuthorPreferenceDimension,
    ...(memoryKind ? { memoryKind } : {}),
    title: item.title.trim().slice(0, 120),
    ruleStatement: item.ruleStatement.trim().slice(0, 600),
    rationale: typeof item.rationale === "string" && item.rationale.trim()
      ? item.rationale.trim().slice(0, 400)
      : null,
    genreTags: normalizeGenreTags(item.genreTags),
    active: item.active !== false,
    source,
    sourceNovelId: typeof item.sourceNovelId === "string" && item.sourceNovelId.trim()
      ? item.sourceNovelId.trim().slice(0, 120)
      : null,
    sourceNovelTitle: typeof item.sourceNovelTitle === "string" && item.sourceNovelTitle.trim()
      ? item.sourceNovelTitle.trim().slice(0, 160)
      : null,
    createdAt: typeof item.createdAt === "string" && item.createdAt ? item.createdAt : now,
    updatedAt: typeof item.updatedAt === "string" && item.updatedAt ? item.updatedAt : new Date(0).toISOString(),
  };
}

export function parsePersonalAuthorMemoryProfile(raw: string | null | undefined): PersonalAuthorMemoryProfile {
  if (raw == null) return createEmptyPersonalAuthorMemoryProfile();
  try {
    const parsed = JSON.parse(raw) as PersonalAuthorMemoryProfile;
    storedProfile.parse(parsed);
    const rules = Array.isArray(parsed.rules)
      ? parsed.rules.map(parsePersonalRule).filter((item): item is PersonalAuthorPreferenceRule => Boolean(item)).slice(0, PERSONAL_RULES_MAX)
      : [];
    return {
      version: 1,
      defaultInheritForNovels: parsed.defaultInheritForNovels === true,
      writingIdentity: typeof parsed.writingIdentity === "string" ? parsed.writingIdentity.trim().slice(0, 1200) : "",
      personalRedLines: normalizeRedLines(parsed.personalRedLines),
      rules,
      updatedAt: typeof parsed.updatedAt === "string" && parsed.updatedAt ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return unreadableMemory();
  }
}

export function parseNovelPersonalPreferencePolicy(
  novelId: string,
  raw: string | null | undefined,
): NovelPersonalPreferencePolicy {
  if (raw == null) return createDefaultNovelPersonalPreferencePolicy(novelId);
  try {
    const parsed = storedPolicy.parse(JSON.parse(raw));
    if (parsed.novelId !== novelId) return unreadableMemory();
    const inheritMode: NovelPersonalInheritMode = (
      typeof parsed.inheritMode === "string" && VALID_INHERIT_MODES.has(parsed.inheritMode)
        ? parsed.inheritMode as NovelPersonalInheritMode
        : "default"
    );
    const mutedPersonalRuleIds = Array.isArray(parsed.mutedPersonalRuleIds)
      ? Array.from(new Set(
        parsed.mutedPersonalRuleIds
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.trim()),
      )).slice(0, PERSONAL_RULES_MAX)
      : [];
    return {
      novelId,
      inheritMode,
      mutedPersonalRuleIds,
      muteWritingIdentity: parsed.muteWritingIdentity === true,
      mutedRedLines: normalizeRedLines(parsed.mutedRedLines),
      updatedAt: typeof parsed.updatedAt === "string" && parsed.updatedAt ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return unreadableMemory();
  }
}

const storedProfile = z.object({
  version: z.literal(1),
  defaultInheritForNovels: z.boolean(),
  writingIdentity: z.string().max(1200),
  personalRedLines: z.array(z.string()).max(PERSONAL_RED_LINES_MAX),
  rules: z.array(personalAuthorMemoryExportRuleSchema.extend({
    id: z.string().trim().min(1),
  })).max(PERSONAL_RULES_MAX),
});

const storedPolicy = z.object({
  updatedAt: z.string().optional(),
  novelId: z.string(),
  inheritMode: z.enum(NOVEL_PERSONAL_INHERIT_MODES),
  mutedPersonalRuleIds: z.array(z.string()).max(PERSONAL_RULES_MAX),
  muteWritingIdentity: z.boolean(),
  mutedRedLines: z.array(z.string()).max(PERSONAL_RED_LINES_MAX),
});

function unreadableMemory(): never {
  throw new AppError("无法读取已有创作记忆，已保留原数据。请检查备份后再试。", 409, {
    uiMessage: { key: "serviceErrors:authorMemoryUnreadable" },
  });
}

type MemoryWriter = Pick<typeof prisma, "appSetting">;

async function saveSetting(key: string, previous: string | undefined, value: string, db: MemoryWriter = prisma) {
  if (previous === undefined) {
    try {
      await db.appSetting.create({ data: { key, value } });
      return;
    } catch (error) {
      if ((error as { code?: string })?.code !== "P2002") throw error;
    }
  } else {
    const result = await db.appSetting.updateMany({ where: { key, value: previous }, data: { value } });
    if (result.count === 1) return;
  }
  memoryChanged();
}

function nextRuleVersion(previous: string) {
  const timestamp = Date.parse(previous);
  return new Date(Number.isFinite(timestamp) ? Math.max(Date.now(), timestamp + 1) : Date.now()).toISOString();
}

function memoryChanged(): never {
  throw new AppError("创作记忆已在别处修改，请刷新后重试。", 409, {
    uiMessage: { key: "serviceErrors:authorMemoryChanged" },
  });
}

async function readProfileForUpdate(db: MemoryWriter = prisma) {
  const row = await db.appSetting.findUnique({ where: { key: PERSONAL_AUTHOR_MEMORY_SETTING_KEY } });
  return { previous: row?.value, current: parsePersonalAuthorMemoryProfile(row?.value) };
}

async function saveProfile(previous: string | undefined, profile: PersonalAuthorMemoryProfile, db: MemoryWriter = prisma): Promise<PersonalAuthorMemoryProfile> {
  const next: PersonalAuthorMemoryProfile = {
    ...profile,
    version: 1,
    writingIdentity: profile.writingIdentity.trim().slice(0, 1200),
    personalRedLines: normalizeRedLines(profile.personalRedLines),
    rules: profile.rules.slice(0, PERSONAL_RULES_MAX),
    updatedAt: new Date().toISOString(),
  };
  await saveSetting(PERSONAL_AUTHOR_MEMORY_SETTING_KEY, previous, JSON.stringify(next), db);
  return next;
}

export async function getPersonalAuthorMemoryProfile(
  db: AppSettingReadClient = prisma,
): Promise<PersonalAuthorMemoryProfile> {
  if (!db.appSetting) return createEmptyPersonalAuthorMemoryProfile();
  try {
    const row = await db.appSetting.findUnique({ where: { key: PERSONAL_AUTHOR_MEMORY_SETTING_KEY } });
    return parsePersonalAuthorMemoryProfile(row?.value);
  } catch (error) {
    if (isMissingTableError(error)) return createEmptyPersonalAuthorMemoryProfile();
    throw error;
  }
}

export async function updatePersonalAuthorMemoryOverview(patch: {
  defaultInheritForNovels?: boolean;
  writingIdentity?: string;
  personalRedLines?: string[];
}): Promise<PersonalAuthorMemoryProfile> {
  const { current, previous } = await readProfileForUpdate();
  return saveProfile(previous, {
    ...current,
    ...(patch.defaultInheritForNovels !== undefined ? { defaultInheritForNovels: patch.defaultInheritForNovels } : {}),
    ...(patch.writingIdentity !== undefined ? { writingIdentity: patch.writingIdentity } : {}),
    ...(patch.personalRedLines !== undefined ? { personalRedLines: patch.personalRedLines } : {}),
  });
}

function duplicateMemory(): never {
  throw new AppError("已有相同的个人记忆，请修改内容后再保存。", 409, {
    uiMessage: { key: "serviceErrors:authorMemoryDuplicate" },
  });
}

export async function createPersonalAuthorPreferenceRule(input: {
  dimension: AuthorPreferenceDimension;
  memoryKind?: PersonalMemoryKind;
  title: string;
  ruleStatement: string;
  rationale?: string | null;
  genreTags?: string[];
  active?: boolean;
  source?: PersonalAuthorPreferenceSource;
  sourceNovelId?: string | null;
  sourceNovelTitle?: string | null;
}, db: MemoryWriter = prisma, createOnly = false): Promise<{ rule: PersonalAuthorPreferenceRule; created: boolean; profile: PersonalAuthorMemoryProfile }> {
  const { current, previous } = await readProfileForUpdate(db);
  const now = new Date().toISOString();
  const title = input.title.trim().slice(0, 120);
  const ruleStatement = input.ruleStatement.trim().slice(0, 600);
  const rationale = input.rationale?.trim() ? input.rationale.trim().slice(0, 400) : null;
  const genreTags = normalizeGenreTags(input.genreTags);
  const dedupeKey = buildPersonalRuleDedupeKey({ dimension: input.dimension, title, ruleStatement });

  const matches = current.rules.filter(item => buildPersonalRuleDedupeKey(item) === dedupeKey);
  if (matches.length > 1 || (createOnly && current.rules.some((item) => item.ruleStatement === ruleStatement))) duplicateMemory();
  const existing = matches[0];
  if (existing) {
    const mergedTags = existing.genreTags.length === 0 || genreTags.length === 0
      ? []
      : normalizeGenreTags([...existing.genreTags, ...genreTags]);
    const updatedRule: PersonalAuthorPreferenceRule = {
      ...existing,
      ...(input.memoryKind ? { memoryKind: input.memoryKind } : {}),
      active: input.active ?? true,
      rationale: rationale ?? existing.rationale ?? null,
      genreTags: mergedTags,
      updatedAt: nextRuleVersion(existing.updatedAt),
    };
    const nextRules = current.rules.map(item => item === existing ? updatedRule : item);
    const profile = await saveProfile(previous, { ...current, rules: nextRules }, db);
    return { rule: updatedRule, created: false, profile };
  }

  if (current.rules.length >= PERSONAL_RULES_MAX) {
    throw new AppError(`个人长期偏好最多保存 ${PERSONAL_RULES_MAX} 条，请先整理或删除不再使用的偏好。`, 400, {
      uiMessage: {
        key: "serviceErrors:personalAuthorPreferenceLimitReached",
        params: { max: PERSONAL_RULES_MAX },
      },
    });
  }

  const rule: PersonalAuthorPreferenceRule = {
    id: `pap-${randomUUID().replace(/-/g, "").slice(0, 12)}`,
    dimension: input.dimension,
    ...(input.memoryKind ? { memoryKind: input.memoryKind } : {}),
    title,
    ruleStatement,
    rationale,
    genreTags,
    active: input.active !== false,
    source: input.source ?? "manual",
    sourceNovelId: input.sourceNovelId?.trim() || null,
    sourceNovelTitle: input.sourceNovelTitle?.trim() || null,
    createdAt: now,
    updatedAt: now,
  };
  const profile = await saveProfile(previous, {
    ...current,
    rules: [rule, ...current.rules],
  }, db);
  return { rule, created: true, profile };
}

export async function updatePersonalAuthorPreferenceRule(
  ruleId: string,
  patch: PersonalAuthorPreferenceRuleUpdate,
): Promise<{ rule: PersonalAuthorPreferenceRule; profile: PersonalAuthorMemoryProfile }> {
  const { current, previous } = await readProfileForUpdate();
  const existing = current.rules.find((item) => item.id === ruleId);
  if (!existing) {
    throw new AppError("找不到这条个人长期偏好，可能已被删除。", 404, {
      uiMessage: { key: "serviceErrors:personalAuthorPreferenceNotFound" },
    });
  }
  if (patch.expectedUpdatedAt !== existing.updatedAt) memoryChanged();
  const updatedRule: PersonalAuthorPreferenceRule = {
    ...existing,
    ...(patch.dimension !== undefined ? { dimension: patch.dimension } : {}),
    ...(patch.memoryKind !== undefined ? { memoryKind: patch.memoryKind } : {}),
    ...(patch.title !== undefined ? { title: patch.title.trim().slice(0, 120) } : {}),
    ...(patch.ruleStatement !== undefined ? { ruleStatement: patch.ruleStatement.trim().slice(0, 600) } : {}),
    ...(patch.rationale !== undefined ? { rationale: patch.rationale?.trim() ? patch.rationale.trim().slice(0, 400) : null } : {}),
    ...(patch.genreTags !== undefined ? { genreTags: normalizeGenreTags(patch.genreTags) } : {}),
    ...(patch.active !== undefined ? { active: patch.active } : {}),
    updatedAt: nextRuleVersion(existing.updatedAt),
  };
  const nextKey = buildPersonalRuleDedupeKey(updatedRule);
  if (nextKey !== buildPersonalRuleDedupeKey(existing)
    && current.rules.some(rule => rule.id !== ruleId && buildPersonalRuleDedupeKey(rule) === nextKey)) {
    duplicateMemory();
  }
  const profile = await saveProfile(previous, {
    ...current,
    rules: current.rules.map((item) => (item.id === ruleId ? updatedRule : item)),
  });
  return { rule: updatedRule, profile };
}

export async function deletePersonalAuthorPreferenceRule(
  ruleId: string,
): Promise<{ deleted: boolean; profile: PersonalAuthorMemoryProfile }> {
  const { current, previous } = await readProfileForUpdate();
  const exists = current.rules.some((item) => item.id === ruleId);
  if (!exists) {
    return { deleted: false, profile: current };
  }
  const profile = await saveProfile(previous, {
    ...current,
    rules: current.rules.filter((item) => item.id !== ruleId),
  });
  return { deleted: true, profile };
}

/**
 * Formats the author's personal writing memory as a portable, human-readable Markdown profile
 * (inspired by personal agent `USER.md` / `MEMORY.md`, strictly without private manuscript prose).
 */
export function formatPersonalAuthorMemoryAsMarkdown(profile: PersonalAuthorMemoryProfile): string {
  const lines: string[] = [
    "# 个人创作记忆档案 (Personal Writing Memory)",
    "",
    `> 更新时间：${profile.updatedAt}`,
    "> 说明：本档案与具体模型、具体单部作品解耦，不包含任何私密正文片段。",
    "",
  ];
  if (profile.writingIdentity.trim()) {
    lines.push("## 个人创作底色", "", profile.writingIdentity.trim(), "");
  }
  if (profile.personalRedLines.length > 0) {
    lines.push("## 长期创作雷区", "");
    for (const redLine of profile.personalRedLines) {
      lines.push(`- ${redLine}`);
    }
    lines.push("");
  }
  lines.push("## 跨书长期偏好规则", "");
  if (profile.rules.length === 0) {
    lines.push("（暂无长期偏好规则）");
  } else {
    for (const rule of profile.rules) {
      const dimLabel = DIMENSION_LABELS[rule.dimension] ?? rule.dimension;
      const scopeTag = rule.genreTags.length > 0 ? `题材：${rule.genreTags.join(" / ")}` : "通用";
      const statusTag = rule.active ? "" : "（已停用）";
      lines.push(`- **[${dimLabel}] ${rule.title}**${statusTag}（${scopeTag}）：${rule.ruleStatement}`);
      if (rule.rationale) {
        lines.push(`  - 原因：${rule.rationale}`);
      }
    }
  }
  return `${lines.join("\n").trim()}\n`;
}

type ArchivedRule = PersonalAuthorMemoryExportBundle["profile"]["rules"][number];

function archiveRule(rule: ArchivedRule): ArchivedRule {
  return {
    dimension: rule.dimension,
    ...(rule.memoryKind ? { memoryKind: rule.memoryKind } : {}),
    title: rule.title,
    ruleStatement: rule.ruleStatement,
    rationale: rule.rationale ?? null,
    genreTags: [...rule.genreTags],
    active: rule.active,
  };
}

// Old editors allowed several rules with one dedupe key. Never pair one rule's
// active state with another rule's ID, which may be muted in a different book.
function matchRestoreTargets(local: PersonalAuthorPreferenceRule[], incoming: ArchivedRule[]) {
  const localGroups = new Map<string, PersonalAuthorPreferenceRule[]>();
  for (const rule of local) {
    const key = buildPersonalRuleDedupeKey(rule);
    const group = localGroups.get(key);
    if (group) group.push(rule);
    else localGroups.set(key, [rule]);
  }
  const claimed = new Set<string>();
  const keys = incoming.map(buildPersonalRuleDedupeKey);
  return incoming.map((raw, index) => {
    const key = keys[index]!;
    const candidates = localGroups.get(key);
    if (!candidates) return undefined;
    const count = keys.filter(value => value === key).length;
    if (count === 1 && candidates.length === 1) return candidates[0];
    const target = archiveRule(raw);
    const match = candidates.find(rule =>
      !claimed.has(rule.id) && isDeepStrictEqual(archiveRule(rule), target));
    if (!match || count !== candidates.length) {
      throw new AppError("重复记忆无法与本机记录逐条对应。已保留现有记忆，请核对后再恢复。", 409, {
        uiMessage: { key: "serviceErrors:authorMemoryRestoreAmbiguous" },
      });
    }
    claimed.add(match.id);
    return match;
  });
}

/**
 * Exports sanitized, model-agnostic personal preferences (zero API keys, zero novel IDs,
 * zero private manuscript excerpts).
 */
export async function exportPersonalAuthorMemory(): Promise<{
  bundle: PersonalAuthorMemoryExportBundle;
  markdown: string;
}> {
  const profile = await getPersonalAuthorMemoryProfile();
  const exportedAt = new Date().toISOString();
  const bundle: PersonalAuthorMemoryExportBundle = {
    schemaVersion: 1,
    exportedAt,
    profile: {
      writingIdentity: profile.writingIdentity,
      personalRedLines: [...profile.personalRedLines],
      rules: profile.rules.map(archiveRule),
    },
  };
  return {
    bundle,
    markdown: formatPersonalAuthorMemoryAsMarkdown(profile),
  };
}

export async function importPersonalAuthorMemory(input: {
  mode: "merge" | "replace";
  bundle: PersonalAuthorMemoryExportBundle;
}): Promise<PersonalAuthorMemoryImportResult> {
  const { current, previous } = await readProfileForUpdate();
  const now = new Date().toISOString();
  const incoming = input.bundle.profile;

  const baseRules: PersonalAuthorPreferenceRule[] = input.mode === "replace" ? [] : [...current.rules];
  const restoreTargets = input.mode === "replace" ? matchRestoreTargets(current.rules, incoming.rules) : [];
  const existingKeys = new Set(baseRules.map((item) => buildPersonalRuleDedupeKey(item)));

  let importedCount = 0;
  let skippedDuplicateCount = 0;
  let skippedLimitCount = 0;
  const importedRules: PersonalAuthorPreferenceRule[] = [];

  for (const [index, rawRule] of incoming.rules.entries()) {
    const local = restoreTargets[index];
    const dedupeKey = buildPersonalRuleDedupeKey(rawRule);
    if (input.mode === "merge" && existingKeys.has(dedupeKey)) {
      skippedDuplicateCount += 1;
      continue;
    }
    if (baseRules.length + importedRules.length >= PERSONAL_RULES_MAX) {
      skippedLimitCount += 1;
      continue;
    }
    existingKeys.add(dedupeKey);
    importedRules.push({
      id: local?.id ?? `pap-${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      dimension: rawRule.dimension,
      ...(rawRule.memoryKind ? { memoryKind: rawRule.memoryKind } : {}),
      title: rawRule.title.trim().slice(0, 120),
      ruleStatement: rawRule.ruleStatement.trim().slice(0, 600),
      rationale: rawRule.rationale?.trim() ? rawRule.rationale.trim().slice(0, 400) : null,
      genreTags: normalizeGenreTags(rawRule.genreTags),
      active: rawRule.active !== false,
      source: "imported",
      sourceNovelId: null,
      sourceNovelTitle: null,
      createdAt: local?.createdAt ?? now,
      updatedAt: local ? nextRuleVersion(local.updatedAt) : now,
    });
    importedCount += 1;
  }

  const nextWritingIdentity = input.mode === "replace"
    ? incoming.writingIdentity.trim().slice(0, 1200)
    : (current.writingIdentity.trim() || incoming.writingIdentity.trim().slice(0, 1200));

  const redLines = collectRedLines(incoming.personalRedLines, input.mode === "merge" ? current.personalRedLines : []);

  const profile = await saveProfile(previous, {
    ...current,
    writingIdentity: nextWritingIdentity,
    personalRedLines: redLines.normalized,
    rules: [...importedRules, ...baseRules],
  });

  return {
    importedCount,
    skippedDuplicateCount,
    skippedLimitCount,
    importedRedLineCount: redLines.added,
    skippedDuplicateRedLineCount: redLines.duplicates,
    skippedRedLineLimitCount: redLines.overLimit,
    profile,
  };
}

export async function getNovelPersonalPreferencePolicy(
  novelId: string,
  db: AppSettingReadClient = prisma,
): Promise<NovelPersonalPreferencePolicy> {
  if (!novelId || !db.appSetting) return createDefaultNovelPersonalPreferencePolicy(novelId);
  try {
    const row = await db.appSetting.findUnique({ where: { key: novelPersonalPolicyKey(novelId) } });
    return parseNovelPersonalPreferencePolicy(novelId, row?.value);
  } catch (error) {
    if (isMissingTableError(error)) return createDefaultNovelPersonalPreferencePolicy(novelId);
    throw error;
  }
}

export async function saveNovelPersonalPreferencePolicy(
  novelId: string,
  patch: {
    inheritMode?: NovelPersonalInheritMode;
    mutedPersonalRuleIds?: string[];
    muteWritingIdentity?: boolean;
    mutedRedLines?: string[];
  },
  db: MemoryWriter = prisma,
): Promise<NovelPersonalPreferencePolicy> {
  const key = novelPersonalPolicyKey(novelId);
  const row = await db.appSetting.findUnique({ where: { key } });
  const current = parseNovelPersonalPreferencePolicy(novelId, row?.value);
  const next: NovelPersonalPreferencePolicy = {
    ...current,
    novelId,
    ...(patch.inheritMode !== undefined ? { inheritMode: patch.inheritMode } : {}),
    ...(patch.mutedPersonalRuleIds !== undefined
      ? {
        mutedPersonalRuleIds: Array.from(new Set(
          patch.mutedPersonalRuleIds.map((id) => id.trim()).filter(Boolean),
        )).slice(0, PERSONAL_RULES_MAX),
      }
      : {}),
    ...(patch.muteWritingIdentity !== undefined ? { muteWritingIdentity: patch.muteWritingIdentity } : {}),
    ...(patch.mutedRedLines !== undefined ? { mutedRedLines: normalizeRedLines(patch.mutedRedLines) } : {}),
    updatedAt: new Date().toISOString(),
  };
  await saveSetting(key, row?.value, JSON.stringify(next), db);
  return next;
}

export async function deleteNovelPersonalPreferencePolicy(novelId: string): Promise<void> {
  try {
    await prisma.appSetting.deleteMany({ where: { key: novelPersonalPolicyKey(novelId) } });
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
  }
}

export function buildManagedNovelPersonalMemorySummary(input: {
  profile: PersonalAuthorMemoryProfile;
  policy: NovelPersonalPreferencePolicy;
  novelGenreName?: string | null;
}): ManagedNovelPersonalMemorySummary {
  const mutedIds = new Set(input.policy.mutedPersonalRuleIds);
  const effectiveInherited = resolveEffectiveCrossBookInheritance(undefined, input.policy, input.profile);
  return {
    globalDefaultInherit: input.profile.defaultInheritForNovels,
    inheritMode: input.policy.inheritMode,
    effectiveInherited,
    novelGenreName: input.novelGenreName ?? null,
    writingIdentity: input.profile.writingIdentity,
    muteWritingIdentity: input.policy.muteWritingIdentity,
    personalRedLines: [...input.profile.personalRedLines],
    mutedRedLines: [...input.policy.mutedRedLines],
    rules: input.profile.rules.map((rule) => ({
      ...rule,
      mutedForBook: mutedIds.has(rule.id),
      genreMatched: doesPersonalRuleMatchGenre(rule.genreTags, input.novelGenreName),
    })),
  };
}
