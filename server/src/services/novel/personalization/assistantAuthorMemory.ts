import type { PrismaClient } from "@prisma/client";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import {
  PERSONAL_MEMORY_KINDS,
  inferPersonalMemoryKind,
  type ConfirmedAuthorPreferenceRule,
  type PersonalAuthorMemoryProfile,
  type PersonalAuthorPreferenceRule,
  type PersonalMemoryKind,
  type ResolvedAuthorPreferenceStack,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { prisma } from "../../../db/prisma";
import { isMissingTableError } from "../../settings/ragLegacyCompatibility";
import {
  formatAuthorPreferenceRuleForPrompt,
  resolveEffectiveAuthorPreferences,
} from "./AuthorPersonalizationService";
import {
  doesPersonalRuleMatchGenre,
  getPersonalAuthorMemoryProfile,
} from "./personalAuthorMemoryStore";

type AssistantMemoryReadClient = Pick<PrismaClient, "appSetting" | "creativeDecision" | "novel">;
type PreBookMemoryReadClient = {
  appSetting?: Pick<PrismaClient["appSetting"], "findUnique">;
};

const DEFAULT_MAX_ASSISTANT_MEMORY_RULES = 18;

const MEMORY_KIND_LABELS_ZH: Record<PersonalMemoryKind, string> = {
  collaboration: "合作习惯",
  taste: "故事品味",
  craft: "表达偏好",
};

const MEMORY_KIND_LABELS_EN: Record<PersonalMemoryKind, string> = {
  collaboration: "Collaboration Habits",
  taste: "Story Taste",
  craft: "Expression & Craft Preferences",
};

export interface FormatPersonalMemoryForAssistantOptions {
  writingLanguage?: WritingLanguage;
  genreName?: string | null;
  allowedKinds?: ReadonlyArray<PersonalMemoryKind>;
  /**
   * When true and `genreName` is not yet known (e.g., Turn 1 of Book Opening or global chat),
   * genre-tagged rules are included with an explicit genre qualifier so the assistant can apply
   * them if the author chooses that genre in this conversation.
   */
  includeGenreTaggedWhenGenreUnknown?: boolean;
  maxRules?: number;
  /** Defaults to true: only inject when `profile.defaultInheritForNovels === true`. */
  requireDefaultInherit?: boolean;
}

export interface FormatBookMemoryForAssistantOptions {
  writingLanguage?: WritingLanguage;
  allowedKinds?: ReadonlyArray<PersonalMemoryKind>;
  maxRules?: number;
}

function isUniversalRule(genreTags?: ReadonlyArray<string> | null): boolean {
  if (!genreTags || genreTags.length === 0) return true;
  return doesPersonalRuleMatchGenre(genreTags, "__probe_non_matching_genre__");
}

function formatRuleBullet(
  rule: Pick<PersonalAuthorPreferenceRule, "title" | "ruleStatement" | "rationale" | "genreTags">,
  isEn: boolean,
  annotateGenre: boolean,
): string {
  const statement = rule.ruleStatement.trim();
  const title = rule.title.trim();
  const genreQualifier = annotateGenre && !isUniversalRule(rule.genreTags)
    ? (isEn ? ` [only for genre: ${rule.genreTags.join(" / ")}]` : `（仅适用于题材：${rule.genreTags.join(" / ")}）`)
    : "";
  const rationale = rule.rationale?.trim()
    ? (isEn ? ` (why: ${rule.rationale.trim()})` : `（原因：${rule.rationale.trim()}）`)
    : "";
  const body = title && !statement.startsWith(title)
    ? `${title}${isEn ? ": " : "："}${statement}`
    : statement;
  return `- ${body}${genreQualifier}${rationale}`;
}

function groupByMemoryKind<T extends { dimension: PersonalAuthorPreferenceRule["dimension"]; memoryKind?: PersonalMemoryKind }>(
  rules: ReadonlyArray<T>,
  kindOrder: ReadonlyArray<PersonalMemoryKind>,
): Array<{ kind: PersonalMemoryKind; items: T[] }> {
  const buckets = new Map<PersonalMemoryKind, T[]>();
  for (const kind of kindOrder) {
    buckets.set(kind, []);
  }
  for (const rule of rules) {
    const kind = inferPersonalMemoryKind(rule);
    const list = buckets.get(kind);
    if (list) list.push(rule);
  }
  return kindOrder
    .map((kind) => ({ kind, items: buckets.get(kind) ?? [] }))
    .filter((group) => group.items.length > 0);
}

/**
 * Formats the author's global Personal Writing Memory for pre-book assistants
 * (AI Book Opening, Book Opening Trial Scene, unbound Outline Workbench, global Creative Hub / Chat).
 */
export function formatPersonalAuthorMemoryForAssistant(
  profile: PersonalAuthorMemoryProfile,
  options: FormatPersonalMemoryForAssistantOptions = {},
): string {
  const requireDefaultInherit = options.requireDefaultInherit !== false;
  if (requireDefaultInherit && !profile.defaultInheritForNovels) {
    return "";
  }

  const isEn = options.writingLanguage === "en";
  const kindOrder: ReadonlyArray<PersonalMemoryKind> = options.allowedKinds?.length
    ? options.allowedKinds
    : PERSONAL_MEMORY_KINDS;
  const allowedKindSet = new Set<PersonalMemoryKind>(kindOrder);
  const maxRules = Math.max(1, options.maxRules ?? DEFAULT_MAX_ASSISTANT_MEMORY_RULES);
  const normalizedGenre = options.genreName?.trim() || "";
  const includeGenreTaggedWhenUnknown = options.includeGenreTaggedWhenGenreUnknown === true;

  const eligibleRules = profile.rules
    .filter((rule) => {
      if (!rule.active) return false;
      if (!allowedKindSet.has(inferPersonalMemoryKind(rule))) return false;
      if (normalizedGenre) {
        return doesPersonalRuleMatchGenre(rule.genreTags, normalizedGenre);
      }
      if (isUniversalRule(rule.genreTags)) return true;
      return includeGenreTaggedWhenUnknown;
    })
    .sort((a, b) => {
      const aUniversal = isUniversalRule(a.genreTags) ? 0 : 1;
      const bUniversal = isUniversalRule(b.genreTags) ? 0 : 1;
      if (aUniversal !== bUniversal) return aUniversal - bUniversal;
      return kindOrder.indexOf(inferPersonalMemoryKind(a)) - kindOrder.indexOf(inferPersonalMemoryKind(b));
    })
    .slice(0, maxRules);

  const includeLegacyIdentity = Boolean(
    profile.writingIdentity.trim()
    && (allowedKindSet.has("taste") || allowedKindSet.has("craft")),
  );
  const legacyRedLines = profile.personalRedLines
    .map((line) => line.trim())
    .filter(Boolean);

  if (eligibleRules.length === 0 && !includeLegacyIdentity && legacyRedLines.length === 0) {
    return "";
  }

  const sections: string[] = [
    isEn
      ? "Saved author preferences from \"My Memory\" (default guidance only—always defer to the author's latest request, locked story choices, and established facts if they conflict):"
      : "以下是作者保存在「我的记忆」中的长期偏好（仅作默认参考；若与作者本轮新要求、已锁定设定或已写正文事实冲突，一律以当前要求与作品事实为准）：",
  ];

  const kindLabels = isEn ? MEMORY_KIND_LABELS_EN : MEMORY_KIND_LABELS_ZH;
  for (const group of groupByMemoryKind(eligibleRules, kindOrder)) {
    sections.push(`\n[${kindLabels[group.kind]}]`);
    for (const rule of group.items) {
      sections.push(formatRuleBullet(rule, isEn, !normalizedGenre));
    }
  }

  if (includeLegacyIdentity) {
    sections.push(
      isEn
        ? `\n[Writing Identity]\n- ${profile.writingIdentity.trim()}`
        : `\n[个人创作底色]\n- ${profile.writingIdentity.trim()}`,
    );
  }

  if (legacyRedLines.length > 0) {
    sections.push(isEn ? "\n[Standing Avoidances]" : "\n[长期规避]");
    for (const line of legacyRedLines) {
      sections.push(`- ${line}`);
    }
  }

  return sections.join("\n").trim();
}

/**
 * Formats a novel's resolved effective author preferences (book-level rules + opted-in personal memory
 * honoring per-book inheritance toggle, mute list, and genre match) for book-scoped assistants
 * (Book Edit Assistant, V2 stage/prose review discussions, book-bound Outline Workbench, Creative Hub / Chat).
 */
export function formatBookAuthorMemoryForAssistant(
  stack: ResolvedAuthorPreferenceStack,
  options: FormatBookMemoryForAssistantOptions = {},
): string {
  const isEn = options.writingLanguage === "en";
  const kindOrder: ReadonlyArray<PersonalMemoryKind> = options.allowedKinds?.length
    ? options.allowedKinds
    : PERSONAL_MEMORY_KINDS;
  const allowedKindSet = new Set<PersonalMemoryKind>(kindOrder);
  const maxRules = Math.max(1, options.maxRules ?? DEFAULT_MAX_ASSISTANT_MEMORY_RULES);

  const bookRules: ConfirmedAuthorPreferenceRule[] = [];
  const personalRules: ConfirmedAuthorPreferenceRule[] = [];

  for (const rule of stack.effectiveRules) {
    if (rule.sourceOrigin === "personal_profile" || rule.scope === "author_long_term") {
      if (allowedKindSet.has(inferPersonalMemoryKind(rule))) {
        personalRules.push(rule);
      }
    } else {
      bookRules.push(rule);
    }
  }

  const cappedBookRules = bookRules.slice(0, maxRules);
  const remainingBudget = Math.max(0, maxRules - cappedBookRules.length);
  const cappedPersonalRules = personalRules.slice(0, remainingBudget);
  const identity = stack.personalWritingIdentity?.trim() ?? "";
  const redLines = (stack.personalRedLines ?? []).map((line) => line.trim()).filter(Boolean);

  if (
    cappedBookRules.length === 0
    && cappedPersonalRules.length === 0
    && !identity
    && redLines.length === 0
  ) {
    return "";
  }

  const sections: string[] = [
    isEn
      ? "Author preferences & personal memory active for this book (default guidance only—always defer to the author's latest request, locked book goals, and established written prose if they conflict):"
      : "以下是本书当前生效的作者偏好与「我的记忆」（仅作默认参考；若与作者本轮要求、已锁定全书目标或已写正文事实冲突，一律以当前要求与既定事实为准）：",
  ];

  if (cappedBookRules.length > 0) {
    sections.push(isEn ? "\n[Book-Level Confirmed Preferences]" : "\n[本书已确认偏好]");
    for (const rule of cappedBookRules) {
      sections.push(`- ${formatAuthorPreferenceRuleForPrompt(rule)}`);
    }
  }

  const kindLabels = isEn ? MEMORY_KIND_LABELS_EN : MEMORY_KIND_LABELS_ZH;
  for (const group of groupByMemoryKind(cappedPersonalRules, kindOrder)) {
    sections.push(`\n[${kindLabels[group.kind]}]`);
    for (const rule of group.items) {
      sections.push(
        formatRuleBullet(
          {
            title: rule.title,
            ruleStatement: rule.ruleStatement,
            rationale: rule.rationale ?? null,
            genreTags: rule.genreTags ?? [],
          },
          isEn,
          false,
        ),
      );
    }
  }

  if (identity) {
    sections.push(
      isEn
        ? `\n[Writing Identity]\n- ${identity}`
        : `\n[个人创作底色]\n- ${identity}`,
    );
  }

  if (redLines.length > 0) {
    sections.push(isEn ? "\n[Standing Avoidances]" : "\n[长期规避]");
    for (const line of redLines) {
      sections.push(`- ${line}`);
    }
  }

  return sections.join("\n").trim();
}

export async function resolvePreBookAssistantAuthorMemoryText(
  options: FormatPersonalMemoryForAssistantOptions & {
    db?: PreBookMemoryReadClient;
  } = {},
): Promise<string> {
  const profile = await getPersonalAuthorMemoryProfile(options.db ?? prisma);
  return formatPersonalAuthorMemoryForAssistant(profile, options);
}

export async function resolveNovelAssistantAuthorMemoryText(options: {
  novelId: string;
  chapterOrder?: number;
  writingLanguage?: WritingLanguage;
  allowedKinds?: ReadonlyArray<PersonalMemoryKind>;
  maxRules?: number;
  db?: AssistantMemoryReadClient;
}): Promise<string> {
  const stack = await resolveEffectiveAuthorPreferences({
    novelId: options.novelId,
    chapterOrder: options.chapterOrder,
    db: options.db,
  });
  return formatBookAuthorMemoryForAssistant(stack, {
    writingLanguage: options.writingLanguage,
    allowedKinds: options.allowedKinds,
    maxRules: options.maxRules,
  });
}

/**
 * Resolves active author memory for conversational assistants that may run with or without
 * a bound novel (Creative Hub composers and general `/api/chat`).
 */
export async function resolveAssistantAuthorMemoryForContext(options: {
  novelId?: string | null;
  genreName?: string | null;
  writingLanguage?: WritingLanguage;
  allowedKinds?: ReadonlyArray<PersonalMemoryKind>;
  maxRules?: number;
  db?: AssistantMemoryReadClient;
}): Promise<string> {
  if (options.novelId?.trim()) {
    return resolveNovelAssistantAuthorMemoryText({
      novelId: options.novelId.trim(),
      writingLanguage: options.writingLanguage,
      allowedKinds: options.allowedKinds,
      maxRules: options.maxRules,
      db: options.db,
    });
  }
  return resolvePreBookAssistantAuthorMemoryText({
    db: options.db,
    writingLanguage: options.writingLanguage,
    genreName: options.genreName,
    allowedKinds: options.allowedKinds,
    includeGenreTaggedWhenGenreUnknown: true,
    maxRules: options.maxRules,
  });
}

/**
 * Loads optional assistant author memory for conversational endpoints that may also execute in
 * DB-less unit test harnesses, logging unexpected store failures instead of silently swallowing them.
 */
export async function resolveOptionalAssistantAuthorMemoryForContext(options: {
  novelId?: string | null;
  genreName?: string | null;
  writingLanguage?: WritingLanguage;
  allowedKinds?: ReadonlyArray<PersonalMemoryKind>;
  maxRules?: number;
  db?: AssistantMemoryReadClient;
  callerTag: string;
}): Promise<string> {
  try {
    return await resolveAssistantAuthorMemoryForContext(options);
  } catch (error) {
    if (!isMissingTableError(error)) {
      console.warn(`[author-memory:${options.callerTag}] skipped optional personal memory lookup:`, error);
    }
    return "";
  }
}
