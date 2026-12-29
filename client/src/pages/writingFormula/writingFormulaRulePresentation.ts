import { i18n as uiI18n } from "../../i18n/index.ts";
import type {
  CharacterRules,
  LanguageRules,
  NarrativeRules,
  RhythmRules,
} from "@ai-novel/shared/types/styleEngine";

export type RuleSection = "narrativeRules" | "characterRules" | "languageRules" | "rhythmRules";
type RuleObject = NarrativeRules | CharacterRules | LanguageRules | RhythmRules;

export interface RuleEntry {
  key: string;
  label: string;
  value: string;
}

const FIELD_ORDER: Record<RuleSection, string[]> = {
  narrativeRules: [
    "summary",
    "progressionMode",
    "sceneUnitPattern",
    "multiPov",
    "looping",
    "endingStyle",
    "povSwitchStyle",
  ],
  characterRules: [
    "summary",
    "dialogueStyle",
    "emotionExpression",
    "defenseMechanisms",
    "allowSelfReflection",
    "facePriority",
  ],
  languageRules: [
    "summary",
    "register",
    "roughness",
    "sentenceVariation",
    "allowIncompleteSentences",
    "allowSwearing",
    "allowUselessDetails",
    "voiceExemplars",
    "contrastPairs",
  ],
  rhythmRules: [
    "summary",
    "pace",
    "paragraphDensity",
    "allowFragmentedFlow",
    "actionOverExplanation",
  ],
};

const FIELD_LABELS: Record<RuleSection, Record<string, string>> = {
  narrativeRules: {
    get summary(){return uiI18n.t("presentation.overallProgression", {ns: "writingFormula"});},
    get progressionMode(){return uiI18n.t("presentation.progressionMode", {ns: "writingFormula"});},
    get sceneUnitPattern(){return uiI18n.t("presentation.sceneUnit", {ns: "writingFormula"});},
    get multiPov(){return uiI18n.t("presentation.multipleViewpoints", {ns: "writingFormula"});},
    get looping(){return uiI18n.t("presentation.recurringHooks", {ns: "writingFormula"});},
    get endingStyle(){return uiI18n.t("presentation.endingStyle", {ns: "writingFormula"});},
    get povSwitchStyle(){return uiI18n.t("presentation.viewpointSwitching", {ns: "writingFormula"});},
  },
  characterRules: {
    get summary(){return uiI18n.t("presentation.characterExpressionOverview", {ns: "writingFormula"});},
    get dialogueStyle(){return uiI18n.t("presentation.dialogueStyle", {ns: "writingFormula"});},
    get emotionExpression(){return uiI18n.t("presentation.emotionalExpression", {ns: "writingFormula"});},
    get defenseMechanisms(){return uiI18n.t("presentation.defenseMechanisms", {ns: "writingFormula"});},
    get allowSelfReflection(){return uiI18n.t("presentation.selfReflection", {ns: "writingFormula"});},
    get facePriority(){return uiI18n.t("presentation.savingFace", {ns: "writingFormula"});},
  },
  languageRules: {
    get summary(){return uiI18n.t("presentation.languageTextureOverview", {ns: "writingFormula"});},
    get register(){return uiI18n.t("presentation.register", {ns: "writingFormula"});},
    get roughness(){return uiI18n.t("presentation.roughness", {ns: "writingFormula"});},
    get sentenceVariation(){return uiI18n.t("presentation.sentenceVariation", {ns: "writingFormula"});},
    get allowIncompleteSentences(){return uiI18n.t("presentation.sentenceFragments", {ns: "writingFormula"});},
    get allowSwearing(){return uiI18n.t("presentation.colloquialProfanity", {ns: "writingFormula"});},
    get allowUselessDetails(){return uiI18n.t("presentation.everydayBackgroundDetail", {ns: "writingFormula"});},
    get voiceExemplars(){return uiI18n.t("presentation.voiceExamples", {ns: "writingFormula"});},
    get contrastPairs(){return uiI18n.t("presentation.aiPhrasingContrasts", {ns: "writingFormula"});},
  },
  rhythmRules: {
    get summary(){return uiI18n.t("presentation.pacingOverview", {ns: "writingFormula"});},
    get pace(){return uiI18n.t("presentation.pace", {ns: "writingFormula"});},
    get paragraphDensity(){return uiI18n.t("presentation.paragraphDensity", {ns: "writingFormula"});},
    get allowFragmentedFlow(){return uiI18n.t("presentation.fragmentedProgression", {ns: "writingFormula"});},
    get actionOverExplanation(){return uiI18n.t("presentation.actionFirst", {ns: "writingFormula"});},
  },
};

const FIELD_VALUE_MAPS: Record<string, Record<string, string>> = {
  progressionMode: {
    get time_sequence(){return uiI18n.t("presentation.chronologicalProgression", {ns: "writingFormula"});},
    get goal_driven(){return uiI18n.t("presentation.goalDrivenProgression", {ns: "writingFormula"});},
    get mystery_escalation(){return uiI18n.t("presentation.escalatingMystery", {ns: "writingFormula"});},
    get relationship_push_pull(){return uiI18n.t("presentation.relationshipTension", {ns: "writingFormula"});},
    get multi_thread(){return uiI18n.t("presentation.interwovenStorylines", {ns: "writingFormula"});},
    get scene_immersion(){return uiI18n.t("presentation.sceneImmersion", {ns: "writingFormula"});},
    get fact_driven(){return uiI18n.t("presentation.factDrivenProgression", {ns: "writingFormula"});},
    get contrast_driven(){return uiI18n.t("presentation.contrastDrivenProgression", {ns: "writingFormula"});},
  },
  endingStyle: {
    get unresolved(){return uiI18n.t("presentation.leaveTheCentralDilemmaUnresolved", {ns: "writingFormula"});},
    get hook(){return uiI18n.t("presentation.endWithAHook", {ns: "writingFormula"});},
    get suspense(){return uiI18n.t("presentation.endWithSuspense", {ns: "writingFormula"});},
    get emotional_hook(){return uiI18n.t("presentation.endWithAnEmotionalHook", {ns: "writingFormula"});},
    get cross_hook(){return uiI18n.t("presentation.endWithACrossStorylineHook", {ns: "writingFormula"});},
    get soft_open(){return uiI18n.t("presentation.softOpenEnding", {ns: "writingFormula"});},
    get pressure_continue(){return uiI18n.t("presentation.sustainThePressure", {ns: "writingFormula"});},
    get bitter_aftertaste(){return uiI18n.t("presentation.leaveABitterAftertaste", {ns: "writingFormula"});},
  },
  povSwitchStyle: {
    get controlled(){return uiI18n.t("presentation.controlledSwitching", {ns: "writingFormula"});},
  },
  emotionExpression: {
    get behavior_only(){return uiI18n.t("presentation.throughActionsOnly", {ns: "writingFormula"});},
    get dialogue_and_action(){return uiI18n.t("presentation.throughDialogueAndActions", {ns: "writingFormula"});},
    get reaction_only(){return uiI18n.t("presentation.mainlyThroughReactions", {ns: "writingFormula"});},
    get subtext(){return uiI18n.t("presentation.throughSubtext", {ns: "writingFormula"});},
    get mixed(){return uiI18n.t("presentation.throughDialogueActionsAndReactions", {ns: "writingFormula"});},
    get light_behavior(){return uiI18n.t("presentation.throughSubtleActionsAndReactions", {ns: "writingFormula"});},
    get suppressed(){return uiI18n.t("presentation.suppressedRatherThanStated", {ns: "writingFormula"});},
    get deadpan(){return uiI18n.t("presentation.throughDeadpanReactions", {ns: "writingFormula"});},
  },
  dialogueStyle: {
    get short_colloquial(){return uiI18n.t("presentation.shortConversationalSentences", {ns: "writingFormula"});},
    get direct(){return uiI18n.t("presentation.directAndFirm", {ns: "writingFormula"});},
    get restrained(){return uiI18n.t("presentation.restrainedDialogue", {ns: "writingFormula"});},
    get subtext_heavy(){return uiI18n.t("presentation.richInSubtext", {ns: "writingFormula"});},
    get distinct_by_role(){return uiI18n.t("presentation.distinctVoicesForEachCharacter", {ns: "writingFormula"});},
    get daily_natural(){return uiI18n.t("presentation.naturalEverydayDialogue", {ns: "writingFormula"});},
    get informational(){return uiI18n.t("presentation.restrainedInformativeDialogue", {ns: "writingFormula"});},
    get deadpan_colloquial(){return uiI18n.t("presentation.deadpanColloquialDialogue", {ns: "writingFormula"});},
  },
  register: {
    get colloquial(){return uiI18n.t("presentation.conversational", {ns: "writingFormula"});},
    get direct(){return uiI18n.t("presentation.directAndBrisk", {ns: "writingFormula"});},
    get restrained(){return uiI18n.t("presentation.restrained", {ns: "writingFormula"});},
    get natural(){return uiI18n.t("presentation.naturalAndEveryday", {ns: "writingFormula"});},
    get flexible(){return uiI18n.t("presentation.adaptToEachCharacter", {ns: "writingFormula"});},
    get professional(){return uiI18n.t("presentation.professionalAndRestrained", {ns: "writingFormula"});},
  },
  sentenceVariation: {
    get high(){return uiI18n.t("presentation.highVariation", {ns: "writingFormula"});},
    get medium(){return uiI18n.t("presentation.moderateVariation", {ns: "writingFormula"});},
    get medium_high(){return uiI18n.t("presentation.moderatelyHighVariation", {ns: "writingFormula"});},
  },
  pace: {
    get medium_fast(){return uiI18n.t("presentation.moderatelyFast", {ns: "writingFormula"});},
    get fast(){return uiI18n.t("presentation.fast", {ns: "writingFormula"});},
    get medium(){return uiI18n.t("presentation.moderate", {ns: "writingFormula"});},
    get medium_slow(){return uiI18n.t("presentation.moderatelySlow", {ns: "writingFormula"});},
    get balanced(){return uiI18n.t("presentation.balanced", {ns: "writingFormula"});},
    get slow(){return uiI18n.t("presentation.slow", {ns: "writingFormula"});},
  },
  paragraphDensity: {
    get high(){return uiI18n.t("presentation.highDensity", {ns: "writingFormula"});},
    get medium(){return uiI18n.t("presentation.mediumDensity", {ns: "writingFormula"});},
    get medium_high(){return uiI18n.t("presentation.mediumHighDensity", {ns: "writingFormula"});},
  },
};

function compactText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.replace(/\s+/g, " ").trim();
}

function humanizeUnknownToken(value: string): string {
  return value.replace(/_/g, " ").trim();
}

function formatBooleanValue(key: string, value: boolean): string {
  if (key === "multiPov") {
    return value ? uiI18n.t("presentation.allowMultipleViewpoints", {ns: "writingFormula"}) : uiI18n.t("presentation.preferASingleViewpoint", {ns: "writingFormula"});
  }
  if (key === "looping") {
    return value ? uiI18n.t("presentation.allowRecurringHooks", {ns: "writingFormula"}) : uiI18n.t("presentation.preferLinearProgression", {ns: "writingFormula"});
  }
  if (key === "allowSelfReflection") {
    return value ? uiI18n.t("presentation.allowExplicitSelfReflection", {ns: "writingFormula"}) : uiI18n.t("presentation.limitExplicitSelfReflection", {ns: "writingFormula"});
  }
  if (key === "facePriority") {
    return value ? uiI18n.t("presentation.prioritizeSavingFace", {ns: "writingFormula"}) : uiI18n.t("presentation.doNotPrioritizeSavingFace", {ns: "writingFormula"});
  }
  if (key === "allowIncompleteSentences") {
    return value ? uiI18n.t("presentation.allowSentenceFragments", {ns: "writingFormula"}) : uiI18n.t("presentation.preferCompleteSentences", {ns: "writingFormula"});
  }
  if (key === "allowSwearing") {
    return value ? uiI18n.t("presentation.allowSomeProfanity", {ns: "writingFormula"}) : uiI18n.t("presentation.avoidProfanity", {ns: "writingFormula"});
  }
  if (key === "allowUselessDetails") {
    return value ? uiI18n.t("presentation.allowEverydayBackgroundDetail", {ns: "writingFormula"}) : uiI18n.t("presentation.minimizeUnrelatedDetail", {ns: "writingFormula"});
  }
  if (key === "allowFragmentedFlow") {
    return value ? uiI18n.t("presentation.allowFragmentedProgression", {ns: "writingFormula"}) : uiI18n.t("presentation.preferContinuousProgression", {ns: "writingFormula"});
  }
  if (key === "actionOverExplanation") {
    return value ? uiI18n.t("presentation.actionBeforeExplanation", {ns: "writingFormula"}) : uiI18n.t("presentation.explanationBeforeAction", {ns: "writingFormula"});
  }
  return value ? uiI18n.t("presentation.yes", {ns: "writingFormula"}) : uiI18n.t("presentation.no", {ns: "writingFormula"});
}

const PREFERRED_GROUP_SUMMARY_KEYS = ["应该怎么写", "summary", "howToWrite"] as const;

function formatRuleKeyValue(label: string, value: string): string {
  return uiI18n.t("presentation.ruleKeyValue", { ns: "writingFormula", label, value });
}

function getRuleListSeparator(): string {
  return uiI18n.t("presentation.ruleListSeparator", { ns: "writingFormula" });
}

function truncateByCodePoints(text: string, maxCodePoints: number): string {
  const chars = Array.from(text);
  return chars.length > maxCodePoints ? `${chars.slice(0, maxCodePoints - 1).join("")}…` : text;
}

function readPreferredGroupSummary(section: RuleSection, group: Record<string, unknown> | null): string {
  if (!group) {
    return "";
  }
  for (const candidateKey of PREFERRED_GROUP_SUMMARY_KEYS) {
    if (candidateKey in group) {
      const text = formatRuleFieldValue(section, candidateKey, group[candidateKey]);
      if (text) {
        return text;
      }
    }
  }
  return "";
}

function formatArrayValue(section: RuleSection, key: string, value: unknown[], depth: number, seen: WeakSet<object>): string {
  const items = value
    .map((item) => {
      if (typeof item === "string") {
        return humanizeUnknownToken(item);
      }
      if (item && typeof item === "object" && "aiPattern" in item && "preferred" in item) {
        const pair = item as { aiPattern?: unknown; preferred?: unknown };
        const ai = typeof pair.aiPattern === "string" ? pair.aiPattern.trim() : "";
        const preferred = typeof pair.preferred === "string" ? pair.preferred.trim() : "";
        return ai && preferred
          ? uiI18n.t("presentation.contrastPair", { ns: "writingFormula", ai, preferred })
          : "";
      }
      return formatRuleFieldValue(section, key, item, depth + 1, seen);
    })
    .filter(Boolean);
  const listSep = getRuleListSeparator();
  if (depth === 0 && items.some((item) => item.includes("\n") || item.includes(listSep))) {
    return items.join("\n");
  }
  return items.join(" / ");
}

export function formatRuleFieldLabel(section: RuleSection, key: string): string {
  return FIELD_LABELS[section][key] ?? humanizeUnknownToken(key);
}

export function formatRuleFieldValue(
  section: RuleSection,
  key: string,
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): string {
  if (depth > 8 || value === null || value === undefined) {
    return "";
  }

  if (typeof value === "boolean") {
    return formatBooleanValue(key, value);
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return "";
    }
    if (key === "roughness") {
      return `${Math.round(value * 100)} / 100`;
    }
    return String(value);
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "";
    }
    seen.add(value);
    try {
      return formatArrayValue(section, key, value, depth, seen);
    } finally {
      seen.delete(value);
    }
  }

  if (typeof value === "object") {
    if (seen.has(value)) {
      return "";
    }
    seen.add(value);
    try {
      return Object.entries(value).flatMap(([child, item]) => {
        const text = formatRuleFieldValue(section, child, item, depth + 1, seen);
        if (!text) {
          return [];
        }
        const label = formatRuleFieldLabel(section, child);
        return [label ? formatRuleKeyValue(label, text) : text];
      }).join(depth === 0 ? "\n" : getRuleListSeparator());
    } finally {
      seen.delete(value);
    }
  }

  if (typeof value === "string") {
    const normalized = compactText(value);
    if (!normalized) {
      return "";
    }
    return FIELD_VALUE_MAPS[key]?.[normalized] ?? normalized;
  }

  return "";
}

export function buildReadableRuleEntries(section: RuleSection, rules: RuleObject | Record<string, unknown>): RuleEntry[] {
  const record = rules as Record<string, unknown>;
  const keySet = new Set<string>([
    ...FIELD_ORDER[section],
    ...Object.keys(record),
  ]);

  return Array.from(keySet)
    .map((key) => ({
      key,
      label: formatRuleFieldLabel(section, key),
      value: formatRuleFieldValue(section, key, record[key]),
    }))
    .filter((entry) => Boolean(entry.value))
    .sort((left, right) => {
      const leftIndex = FIELD_ORDER[section].indexOf(left.key);
      const rightIndex = FIELD_ORDER[section].indexOf(right.key);
      const normalizedLeft = leftIndex === -1 ? Number.MAX_SAFE_INTEGER : leftIndex;
      const normalizedRight = rightIndex === -1 ? Number.MAX_SAFE_INTEGER : rightIndex;
      return normalizedLeft - normalizedRight;
    });
}

export function buildReadableRuleSummary(
  section: RuleSection,
  rules: RuleObject | Record<string, unknown>,
  fallback: string,
): string {
  const entries = buildReadableRuleEntries(section, rules);
  if (entries.length === 0) {
    return fallback;
  }

  const record = rules as Record<string, unknown>;
  const listSep = getRuleListSeparator();
  const summaryEntry = entries.find((entry) => entry.key === "summary");
  const grouped = entries.some(({ key }) => {
    const value = record[key];
    return value !== null && typeof value === "object" && !Array.isArray(value);
  });
  if (grouped) {
    if (summaryEntry) {
      return summaryEntry.value;
    }
    return entries.slice(0, 3).map(({ key, label, value }) => {
      const raw = record[key];
      const group = raw !== null && typeof raw === "object" && !Array.isArray(raw)
        ? raw as Record<string, unknown>
        : null;
      const preferred = readPreferredGroupSummary(section, group);
      const line = (preferred || value).split("\n")[0];
      const text = formatRuleKeyValue(label, line);
      return truncateByCodePoints(text, 46);
    }).join(listSep);
  }
  return entries
    .slice(0, 3)
    .map((entry) => (entry.key === "summary" ? entry.value : formatRuleKeyValue(entry.label, entry.value)))
    .join(listSep);
}
