import { AsyncLocalStorage } from "node:async_hooks";
import type { ChapterWriteContext } from "@ai-novel/shared/types/chapterRuntime";
import type { CreativeConstraintTier, TieredCreativeConstraint } from "@ai-novel/shared/types/novel/contextReader";
import {
  isCustomEndingHookPreference,
  isLegacyEndingHookConflictModeForEval,
  withLegacyEndingHookConflictModeForEval,
} from "./endingHookPreference";

/**
 * Stage 3 literary constraint profiles:
 * - b0: pre-B1 legacy baseline (reproduces conflicting cliffhanger self-check)
 * - b1: current production default (resolves custom endingHookPreference conflict only)
 * - b2: relaxes default commercial pacing, explicit reward, forced resistance & forced turn
 * - b3: unified provenance & scope tiering (hard / mission / optional) across all stages
 */
export type LiteraryConstraintProfile = "b0" | "b1" | "b2" | "b3";

export const DEFAULT_LITERARY_CONSTRAINT_PROFILE: LiteraryConstraintProfile = "b1";

export const TEMPLATE_FALLBACK_HOOK_TARGET = "Leave a fresh tension point at the ending.";
export const TEMPLATE_FALLBACK_RESISTANCE = "完成本章任务时必须面对具体阻力与代价。";
export const TEMPLATE_FALLBACK_INFO_REVEAL = "本章只交付任务允许的必要信息。";

const literaryConstraintProfileStore = new AsyncLocalStorage<LiteraryConstraintProfile>();

export function withLiteraryConstraintProfileForEval<T>(
  profile: LiteraryConstraintProfile,
  run: () => T,
): T {
  if (profile === "b0") {
    return literaryConstraintProfileStore.run("b0", () => withLegacyEndingHookConflictModeForEval(run));
  }
  return literaryConstraintProfileStore.run(profile, run);
}

export function getActiveLiteraryConstraintProfile(): LiteraryConstraintProfile {
  const scoped = literaryConstraintProfileStore.getStore();
  if (scoped) {
    return scoped;
  }
  if (isLegacyEndingHookConflictModeForEval()) {
    return "b0";
  }
  return DEFAULT_LITERARY_CONSTRAINT_PROFILE;
}

export function isCommercialPacingRelaxedProfile(
  profile: LiteraryConstraintProfile = getActiveLiteraryConstraintProfile(),
): boolean {
  return profile === "b2" || profile === "b3";
}

export function isUnifiedTieredConstraintProfile(
  profile: LiteraryConstraintProfile = getActiveLiteraryConstraintProfile(),
): boolean {
  return profile === "b3";
}

export function isTemplateFallbackHookTarget(value?: string | null): boolean {
  if (typeof value !== "string") return true;
  const trimmed = value.trim();
  return trimmed.length === 0 || trimmed === TEMPLATE_FALLBACK_HOOK_TARGET;
}

export function isTemplateFallbackResistance(value?: string | null): boolean {
  if (typeof value !== "string") return true;
  const trimmed = value.trim();
  return trimmed.length === 0 || trimmed === TEMPLATE_FALLBACK_RESISTANCE;
}

export interface ScopedAuthorPreferenceRecord {
  id: string;
  text: string;
  scope: "book" | "volume" | "chapter" | "once" | "scene" | "character";
  status: "confirmed" | "candidate" | "inferred" | "revoked" | "expired";
  source?: string;
  targetVolumeOrder?: number | null;
  targetChapterOrder?: number | null;
  targetCharacterId?: string | null;
  targetSceneTag?: string | null;
  expiresAtChapter?: number | null;
  exceptedChapterOrders?: ReadonlyArray<number>;
}

export interface DroppedPreferenceAudit {
  id: string;
  text: string;
  scope: ScopedAuthorPreferenceRecord["scope"];
  reason:
    | "unconfirmed_or_inferred"
    | "revoked"
    | "expired"
    | "author_chapter_exception"
    | "out_of_volume_scope"
    | "out_of_chapter_scope"
    | "out_of_character_scope"
    | "out_of_scene_scope";
}

/**
 * Deterministic provenance, confirmation, expiration & scope filter for author preferences.
 * Never infers semantics via keywords; strictly inspects structured scope & authority metadata.
 */
export function filterScopedAuthorPreferencesForChapter(input: {
  preferences: ReadonlyArray<ScopedAuthorPreferenceRecord>;
  currentChapterOrder: number;
  currentVolumeOrder?: number | null;
  participantCharacterIds?: ReadonlyArray<string>;
  chapterSceneTags?: ReadonlyArray<string>;
}): {
  effective: ScopedAuthorPreferenceRecord[];
  dropped: DroppedPreferenceAudit[];
} {
  const participantSet = new Set((input.participantCharacterIds ?? []).filter(Boolean));
  const sceneTagSet = new Set((input.chapterSceneTags ?? []).filter(Boolean));
  const effective: ScopedAuthorPreferenceRecord[] = [];
  const dropped: DroppedPreferenceAudit[] = [];

  for (const pref of input.preferences) {
    if (!pref || typeof pref.text !== "string" || !pref.text.trim()) {
      continue;
    }
    if (pref.status === "revoked") {
      dropped.push({ id: pref.id, text: pref.text, scope: pref.scope, reason: "revoked" });
      continue;
    }
    if (pref.status === "expired") {
      dropped.push({ id: pref.id, text: pref.text, scope: pref.scope, reason: "expired" });
      continue;
    }
    if (pref.status !== "confirmed") {
      dropped.push({ id: pref.id, text: pref.text, scope: pref.scope, reason: "unconfirmed_or_inferred" });
      continue;
    }
    if (typeof pref.expiresAtChapter === "number" && pref.expiresAtChapter < input.currentChapterOrder) {
      dropped.push({ id: pref.id, text: pref.text, scope: pref.scope, reason: "expired" });
      continue;
    }
    if (Array.isArray(pref.exceptedChapterOrders) && pref.exceptedChapterOrders.includes(input.currentChapterOrder)) {
      dropped.push({ id: pref.id, text: pref.text, scope: pref.scope, reason: "author_chapter_exception" });
      continue;
    }
    if (pref.scope === "volume") {
      if (
        typeof pref.targetVolumeOrder !== "number"
        || typeof input.currentVolumeOrder !== "number"
        || pref.targetVolumeOrder !== input.currentVolumeOrder
      ) {
        dropped.push({ id: pref.id, text: pref.text, scope: pref.scope, reason: "out_of_volume_scope" });
        continue;
      }
    }
    if (pref.scope === "once" || pref.scope === "chapter") {
      if (pref.targetChapterOrder !== input.currentChapterOrder) {
        dropped.push({ id: pref.id, text: pref.text, scope: pref.scope, reason: "out_of_chapter_scope" });
        continue;
      }
    }
    if (pref.scope === "character") {
      if (!pref.targetCharacterId || !participantSet.has(pref.targetCharacterId)) {
        dropped.push({ id: pref.id, text: pref.text, scope: pref.scope, reason: "out_of_character_scope" });
        continue;
      }
    }
    if (pref.scope === "scene") {
      if (!pref.targetSceneTag || !sceneTagSet.has(pref.targetSceneTag)) {
        dropped.push({ id: pref.id, text: pref.text, scope: pref.scope, reason: "out_of_scene_scope" });
        continue;
      }
    }
    effective.push(pref);
  }

  return { effective, dropped };
}

export interface TieredConstraintLedger {
  hard: TieredCreativeConstraint[];
  mission: TieredCreativeConstraint[];
  optional: TieredCreativeConstraint[];
  droppedPreferences: DroppedPreferenceAudit[];
  hasExplicitAuthorEndingRequirement: boolean;
  requiresAuthorConflictArbitration: boolean;
  deliveryVsRequirementNote: string;
}

function pushUniqueEntry(
  target: TieredCreativeConstraint[],
  seen: Set<string>,
  entry: Omit<TieredCreativeConstraint, "id"> & { id?: string },
): void {
  const text = entry.text.trim();
  if (!text) return;
  const dedupeKey = `${entry.tier}::${text}`;
  if (seen.has(dedupeKey)) return;
  seen.add(dedupeKey);
  target.push({
    ...entry,
    id: entry.id ?? `${entry.tier}_${entry.source}_${target.length + 1}`,
    text,
  });
}

/**
 * Classifies chapter constraints into hard / mission / optional strictly by provenance,
 * confirmation status, and scope. Default template hooks and resistance hints stay optional
 * and can never self-promote into mission or hard obligations.
 */
export function classifyTieredChapterConstraints(input: {
  writeContext: Pick<
    ChapterWriteContext,
    | "chapterMission"
    | "obligationContract"
    | "chapterBoundary"
    | "readerExperience"
    | "bookContract"
    | "characterHardFacts"
    | "characterEpistemicBoundaries"
    | "authorPreferences"
  >;
  customEndingHookPreference?: string | null;
  scopedAuthorPreferences?: ReadonlyArray<ScopedAuthorPreferenceRecord>;
  currentVolumeOrder?: number | null;
  participantCharacterIds?: ReadonlyArray<string>;
  chapterSceneTags?: ReadonlyArray<string>;
  existingTieredConstraints?: ReadonlyArray<TieredCreativeConstraint>;
}): TieredConstraintLedger {
  const seen = new Set<string>();
  const hard: TieredCreativeConstraint[] = [];
  const mission: TieredCreativeConstraint[] = [];
  const optional: TieredCreativeConstraint[] = [];
  const ctx = input.writeContext;

  // 1. Existing tiered constraints from CreativeIntentReader (filtered by confirmation/authority)
  for (const item of input.existingTieredConstraints ?? []) {
    if (item.authority === "model_inferred" && item.confirmed !== true) {
      // Unconfirmed model inferences cannot masquerade as hard or mission author requirements.
      pushUniqueEntry(optional, seen, {
        ...item,
        tier: "optional",
      });
      continue;
    }
    const bucket = item.tier === "hard" ? hard : item.tier === "mission" ? mission : optional;
    pushUniqueEntry(bucket, seen, item);
  }

  // 2. Hard floor: book red lines, protected reveals, forbidden crossings, epistemic boundaries
  for (const rule of ctx.bookContract?.hardConstraints ?? []) {
    pushUniqueEntry(hard, seen, {
      tier: "hard",
      source: "book_contract_redline",
      scope: "book",
      authority: "author_confirmed",
      confirmed: true,
      text: rule,
    });
  }
  for (const crossing of ctx.obligationContract?.forbiddenCrossings ?? []) {
    pushUniqueEntry(hard, seen, {
      tier: "hard",
      source: "obligation_forbidden_crossing",
      scope: "chapter",
      authority: "author_confirmed",
      confirmed: true,
      text: crossing,
    });
  }
  for (const secret of ctx.chapterBoundary?.protectedReveals ?? []) {
    pushUniqueEntry(hard, seen, {
      tier: "hard",
      source: "protected_reveal",
      scope: "chapter",
      authority: "prose_occurred",
      confirmed: true,
      text: `不得提前揭露：${secret}`,
    });
  }
  for (const epistemic of ctx.characterEpistemicBoundaries ?? []) {
    pushUniqueEntry(hard, seen, {
      tier: "hard",
      source: "character_epistemic_boundary",
      scope: "chapter",
      authority: "prose_occurred",
      confirmed: true,
      text: epistemic,
    });
  }
  for (const fact of ctx.characterHardFacts ?? []) {
    for (const prohibition of fact.prohibitions ?? []) {
      pushUniqueEntry(hard, seen, {
        tier: "hard",
        source: "character_hard_fact",
        scope: "character",
        authority: "author_confirmed",
        confirmed: true,
        text: `${fact.name}：${prohibition}`,
      });
    }
  }

  // 3. Scoped author preferences (strict confirmation & scope check)
  const prefFilter = filterScopedAuthorPreferencesForChapter({
    preferences: input.scopedAuthorPreferences ?? [],
    currentChapterOrder: ctx.chapterMission.chapterOrder,
    currentVolumeOrder: input.currentVolumeOrder,
    participantCharacterIds: input.participantCharacterIds,
    chapterSceneTags: input.chapterSceneTags,
  });
  for (const pref of prefFilter.effective) {
    const scope: TieredCreativeConstraint["scope"] = pref.scope === "once" ? "chapter" : pref.scope;
    pushUniqueEntry(hard, seen, {
      id: `pref_${pref.id}`,
      tier: "hard",
      source: pref.source || `author_preference_${pref.scope}`,
      scope,
      authority: "author_confirmed",
      confirmed: true,
      expiresAtChapter: pref.expiresAtChapter ?? null,
      text: pref.text,
    });
  }
  // Legacy flat string authorPreferences already filtered upstream by authorPreferencesReader
  if ((input.scopedAuthorPreferences?.length ?? 0) === 0) {
    for (const prefText of ctx.authorPreferences ?? []) {
      pushUniqueEntry(hard, seen, {
        tier: "hard",
        source: "author_preference_confirmed",
        scope: "book",
        authority: "author_confirmed",
        confirmed: true,
        text: prefText,
      });
    }
  }

  // 4. Chapter mission: confirmed chapter objective, mustHitNow, mustPreserve, explicit author ending
  if (ctx.chapterMission.objective?.trim()) {
    pushUniqueEntry(mission, seen, {
      tier: "mission",
      source: "chapter_mission_objective",
      scope: "chapter",
      authority: "planned",
      confirmed: true,
      text: ctx.chapterMission.objective,
    });
  }
  for (const hit of ctx.obligationContract?.mustHitNow ?? []) {
    pushUniqueEntry(mission, seen, {
      tier: "mission",
      source: "obligation_must_hit",
      scope: "chapter",
      authority: "author_confirmed",
      confirmed: true,
      text: hit,
    });
  }
  for (const preserve of ctx.obligationContract?.mustPreserve ?? []) {
    pushUniqueEntry(mission, seen, {
      tier: "mission",
      source: "obligation_must_preserve",
      scope: "chapter",
      authority: "author_confirmed",
      confirmed: true,
      text: preserve,
    });
  }

  const hasExplicitAuthorEndingRequirement = isCustomEndingHookPreference(input.customEndingHookPreference);
  if (hasExplicitAuthorEndingRequirement && input.customEndingHookPreference) {
    pushUniqueEntry(mission, seen, {
      tier: "mission",
      source: "author_ending_preference",
      scope: "chapter",
      authority: "author_confirmed",
      confirmed: true,
      text: `已生效章末偏好：${input.customEndingHookPreference.trim()}`,
    });
  }

  // Plan hookTarget: only keep as mission when explicitly written in plan (NOT template fallback)
  // AND not shadowed by a custom author ending preference; template fallbacks stay optional.
  const planHook = ctx.chapterMission.hookTarget?.trim() || "";
  if (planHook) {
    if (isTemplateFallbackHookTarget(planHook)) {
      pushUniqueEntry(optional, seen, {
        tier: "optional",
        source: "template_default_ending_hook",
        scope: "chapter",
        authority: "default_template",
        confirmed: false,
        text: planHook,
      });
    } else if (hasExplicitAuthorEndingRequirement) {
      pushUniqueEntry(optional, seen, {
        tier: "optional",
        source: "plan_hook_target_reference",
        scope: "chapter",
        authority: "planned",
        confirmed: false,
        text: `规划章末参考（以已生效章末偏好及硬任务为准）：${planHook}`,
      });
    } else {
      pushUniqueEntry(optional, seen, {
        tier: "optional",
        source: "plan_hook_target",
        scope: "chapter",
        authority: "planned",
        confirmed: false,
        text: planHook,
      });
    }
  }

  // 5. Optional suggestions: commercial reader experience template items
  const rx = ctx.readerExperience;
  if (rx) {
    if (rx.promisedReward?.trim()) {
      pushUniqueEntry(optional, seen, {
        tier: "optional",
        source: "reader_experience_reward",
        scope: "chapter",
        authority: "default_template",
        confirmed: false,
        text: `读者回报参考：${rx.promisedReward}`,
      });
    }
    if (rx.primaryResistance?.trim()) {
      pushUniqueEntry(optional, seen, {
        tier: "optional",
        source: isTemplateFallbackResistance(rx.primaryResistance)
          ? "template_default_resistance"
          : "reader_experience_resistance",
        scope: "chapter",
        authority: "default_template",
        confirmed: false,
        text: `阻力参考：${rx.primaryResistance}`,
      });
    }
    if (rx.keyTurn?.trim()) {
      pushUniqueEntry(optional, seen, {
        tier: "optional",
        source: "reader_experience_turn",
        scope: "chapter",
        authority: "default_template",
        confirmed: false,
        text: `转折参考：${rx.keyTurn}`,
      });
    }
    if (rx.emotionalShift?.trim()) {
      pushUniqueEntry(optional, seen, {
        tier: "optional",
        source: "reader_experience_emotion",
        scope: "chapter",
        authority: "default_template",
        confirmed: false,
        text: `情绪位移参考：${rx.emotionalShift}`,
      });
    }
  }

  // When both a custom author ending preference AND explicit mustHitNow obligations exist,
  // remind downstream stages never to silently drop mission obligations and to escalate real conflicts to the author.
  const requiresAuthorConflictArbitration =
    hasExplicitAuthorEndingRequirement && (ctx.obligationContract?.mustHitNow?.length ?? 0) > 0;

  return {
    hard,
    mission,
    optional,
    droppedPreferences: prefFilter.dropped,
    hasExplicitAuthorEndingRequirement,
    requiresAuthorConflictArbitration,
    deliveryVsRequirementNote:
      "材料送达不等于必须硬写进正文：硬底线(hard)与本章任务(mission)须由正文可观察证据兑现；可选建议(optional)可用动作、沉默或关系微变自然表达，未采用本身不得触发补写、阻塞问题、质量阻断或重规划。",
  };
}

export function renderTieredConstraintLedgerBlock(ledger: TieredConstraintLedger): string {
  const formatEntries = (items: TieredCreativeConstraint[], emptyLabel: string, limit: number): string[] => {
    if (items.length === 0) return [`- ${emptyLabel}`];
    return items.slice(0, limit).map((item) => `- [${item.source}|${item.scope ?? "chapter"}] ${item.text}`);
  };
  return [
    "【三级创作约束台账（按来源与确认状态分级，硬底线 > 本章任务 > 可选建议）】",
    ledger.deliveryVsRequirementNote,
    ...(ledger.requiresAuthorConflictArbitration
      ? ["【冲突仲裁提醒】本章同时存在已生效章末偏好与明确必达任务（mustHitNow）；若两者直接互斥，严禁静默降级或删减硬任务，须保留硬底线并交还作者决定。"]
      : []),
    "1. 硬底线 hard（全链不可违背，不得静默降级）：",
    ...formatEntries(ledger.hard, "按上下文既有事实与边界执行", 12),
    "2. 本章任务 mission（须以正文可观察证据兑现；若与偏好直接互斥，交还作者决定）：",
    ...formatEntries(ledger.mission, "按章节任务推进", 10),
    "3. 可选建议 optional（仅作写作参考；可用细微关系变化、留白或动作表达，未采用不触发返工或阻断）：",
    ...formatEntries(ledger.optional, "无额外可选建议", 8),
  ].join("\n");
}
