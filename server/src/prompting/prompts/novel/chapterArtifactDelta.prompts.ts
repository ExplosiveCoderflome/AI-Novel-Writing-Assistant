import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { characterLocationDeltaSchema } from "@ai-novel/shared/types/characterLocation";
import type { PromptAsset } from "../../core/promptTypes";
import { characterMindDeltaSchema } from "./characterMind.promptSchemas";
import { characterDialogueInfluenceResolutionSchema } from "@ai-novel/shared/types/characterDialogue";
import { chapterConcreteFactSchema } from "../../../services/novel/chapterSummarySchemas";
import { characterResourceExtractionUpdateSchema } from "./characterResource.promptSchemas";
import { NOVEL_PROMPT_BUDGETS } from "./promptBudgetProfiles";
import { payoffLedgerSyncItemSchema } from "../payoff/payoffLedgerSync.promptSchemas";
import { timelineExtractorOutputSchema } from "./timelineExtractor.prompts";

import {characterAppearanceSchema} from "@ai-novel/shared/types/director/characterAppearances";

const nullableText = z.string().trim().optional().nullable();
const confidenceSchema = z.number().min(0).max(1).optional().nullable();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

function normalizeNumericConfidence(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : value;
  } catch {
    // Preserve ambiguous values so validation can request an AI repair.
    return value;
  }
}

function normalizeForeshadowState(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return {
    ...value,
    // Keep the complete supplied clue; truncating it can merge distinct clues.
    title: readString(value, ["title", "foreshadowTitle", "name", "label", "summary"]),
  };
}

function coerceOptionalInt(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return value;
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^-?\d+$/u.test(trimmed)) return Number.parseInt(trimmed, 10);
  }
  return null;
}

function clampText(value: unknown, maxLen: number): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function normalizeConcreteFact(value: unknown): unknown {
  if (typeof value === "string") {
    const text = value.trim();
    return text ? { text, category: "state_changed" } : undefined;
  }
  if (!isRecord(value)) return value;
  const rawCategory = typeof value.category === "string" ? value.category.trim().toLowerCase() : "";
  const categoryAliases: Record<string, string> = {
    completed: "completed",
    done: "completed",
    finished: "completed",
    action: "completed",
    revealed: "revealed",
    secret: "revealed",
    clue: "revealed",
    discovered: "revealed",
    state_changed: "state_changed",
    fact: "state_changed",
    event: "state_changed",
    promise: "state_changed",
    agreement: "state_changed",
    commitment: "state_changed",
  };
  const text = readString(value, ["text", "fact", "summary", "content"]);
  return {
    ...value,
    ...(text ? { text } : {}),
    category: categoryAliases[rawCategory] ?? (rawCategory || "state_changed"),
  };
}

function normalizeStringList(value: unknown): unknown {
  if (value == null) return [];
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (!Array.isArray(value)) return value;
  return value
    .map((item) => (typeof item === "string" ? item.trim() : item))
    .filter((item) => item !== "" && item != null);
}

function normalizeCharacterResourceDelta(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const updateTypeAliases: Record<string, string> = {
    create: "introduced",
    created: "introduced",
    craft: "introduced",
    crafted: "introduced",
    generate: "introduced",
    generated: "introduced",
    produce: "introduced",
    produced: "introduced",
    refine: "introduced",
    refined: "introduced",
    discover: "revealed",
    discovered: "revealed",
    expose: "revealed",
    exposed: "revealed",
    gain: "acquired",
    gained: "acquired",
    obtain: "acquired",
    obtained: "acquired",
    buy: "acquired",
    bought: "acquired",
    purchase: "acquired",
    purchased: "acquired",
    spend: "consumed",
    spent: "consumed",
  };
  const resourceTypeAliases: Record<string, string> = {
    material: "consumable",
    materials: "consumable",
    medicine: "consumable",
    pill: "consumable",
    elixir: "consumable",
    currency: "world_resource",
    money: "world_resource",
    points: "world_resource",
    score: "world_resource",
    spirit_stone: "world_resource",
    spirit_stones: "world_resource",
    item: "physical_item",
    object: "physical_item",
    token: "relationship_token",
    ability: "ability_resource",
    skill: "ability_resource",
    secret: "hidden_card",
  };
  const updateType = typeof value.updateType === "string"
    ? updateTypeAliases[value.updateType.trim().toLowerCase()] ?? value.updateType
    : value.updateType;
  let resourceType = typeof value.resourceType === "string"
    ? resourceTypeAliases[value.resourceType.trim().toLowerCase()] ?? value.resourceType
    : value.resourceType;
  if (typeof resourceType === "string" && !["physical_item", "clue", "credential", "ability_resource", "relationship_token", "consumable", "hidden_card", "world_resource"].includes(resourceType)) {
    resourceType = "physical_item";
  }
  const statusAfterAliases: Record<string, string> = {
    active: "available",
    owned: "available",
    usable: "available",
    in_hand: "available",
    "in hand": "available",
    held: "available",
    known: "available",
    revealed: "available",
    concealed: "hidden",
    secret: "hidden",
    spent: "consumed",
    used: "consumed",
    exhausted: "consumed",
    broken: "damaged",
    removed: "lost",
    gone: "lost",
    missing: "lost",
  };
  const statusAfter = typeof value.statusAfter === "string"
    ? statusAfterAliases[value.statusAfter.trim().toLowerCase()] ?? value.statusAfter
    : value.statusAfter;
  let ownerType = value.ownerType;
  if (typeof ownerType === "string" && !["character", "organization", "location", "world", "unknown"].includes(ownerType)) {
    ownerType = "unknown";
  }
  let narrativeFunction = normalizeCharacterResourceNarrativeFunction({
    rawValue: value.narrativeFunction,
    normalizedResourceType: resourceType,
    statusAfter,
  });
  if (typeof narrativeFunction === "string" && !["tool", "clue", "weapon", "proof", "key", "cost", "promise", "hidden_card", "constraint"].includes(narrativeFunction)) {
    narrativeFunction = "tool";
  }
  const narrativeImpact = readString(value, ["narrativeImpact", "summary", "expectedFutureUse"]);
  const rawRiskLevel = typeof value.riskLevel === "string" ? value.riskLevel.trim().toLowerCase() : value.riskLevel;
  const riskLevel = rawRiskLevel === "none"
    ? "low"
    : rawRiskLevel === "critical"
      ? "high"
      : rawRiskLevel === null
        ? undefined
        : rawRiskLevel;
  const rawEvidence = value.evidence ?? value.evidences ?? value.quote ?? value.quotes ?? value.excerpt;
  const normalized: Record<string, unknown> = {
    ...value,
    resourceType,
    ownerType,
    updateType,
    statusAfter,
    narrativeFunction,
    ...(narrativeImpact ? { narrativeImpact } : {}),
    expectedUseStartChapterOrder: coerceOptionalInt(value.expectedUseStartChapterOrder),
    expectedUseEndChapterOrder: coerceOptionalInt(value.expectedUseEndChapterOrder),
    knownByCharacterNames: normalizeStringList(value.knownByCharacterNames),
    constraints: normalizeStringList(value.constraints),
    evidence: normalizeStringList(rawEvidence),
  };
  if (normalized.readerKnows === null) delete normalized.readerKnows;
  if (normalized.holderKnows === null) delete normalized.holderKnows;
  if (riskLevel === undefined) delete normalized.riskLevel;
  else normalized.riskLevel = riskLevel;
  return normalized;
}

function normalizeCharacterResourceNarrativeFunction(input: {
  rawValue: unknown;
  normalizedResourceType: unknown;
  statusAfter: unknown;
}): unknown {
  if (typeof input.rawValue !== "string") {
    return input.rawValue;
  }
  const normalized = input.rawValue.trim().toLowerCase();
  const aliases: Record<string, string> = {
    cultivation: "tool",
    cultivate: "tool",
    power_up: "tool",
    upgrade: "tool",
    material: "cost",
    materials: "cost",
    ingredient: "cost",
    resource: "tool",
    finance: "cost",
    financial: "cost",
    money: "cost",
    currency: "cost",
    transaction: "cost",
    debt: "constraint",
    obligation: "constraint",
    permission: "key",
    access: "key",
    evidence: "proof",
  };
  if (normalized === "finance" && input.normalizedResourceType === "credential") {
    return "proof";
  }
  if (normalized === "finance" && input.statusAfter === "consumed") {
    return "cost";
  }
  return aliases[normalized] ?? input.rawValue;
}

function normalizeChapterReferenceText(value: unknown): unknown {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return value;
}

function normalizePayoffRiskSignal(value: unknown, index: number): unknown {
  if (typeof value === "string") {
    return {
      code: `chapter_artifact_risk_${index + 1}`,
      severity: "medium",
      summary: value.trim() || "章节资产抽取识别到伏笔风险。",
    };
  }
  if (!isRecord(value)) {
    return value;
  }
  const summary = readString(value, ["summary", "reason", "description", "risk", "text"]);
  const severityAliases: Record<string, string> = {
    low: "low",
    info: "low",
    medium: "medium",
    warning: "medium",
    warn: "medium",
    high: "high",
    error: "high",
    critical: "critical",
  };
  const rawSeverity = readString(value, ["severity"])?.toLowerCase();
  return {
    ...value,
    code: readString(value, ["code"]) ?? `chapter_artifact_risk_${index + 1}`,
    severity: (rawSeverity && severityAliases[rawSeverity]) ?? "medium",
    summary: summary ?? "章节资产抽取识别到伏笔风险。",
  };
}

function normalizePayoffEvidenceItem(value: unknown, deltaSummary: string | undefined): unknown {
  if (typeof value === "string") {
    const summary = value.trim();
    return summary ? { summary } : undefined;
  }
  if (!isRecord(value)) {
    return undefined;
  }
  const summary = readString(value, ["summary", "description", "text", "quote", "excerpt"])
    ?? deltaSummary;
  if (!summary) {
    return undefined;
  }
  const quote = readString(value, ["quote"]);
  const { quote: _rawQuote, ...rest } = value;
  return {
    ...rest,
    ...(quote ? { quote } : {}),
    chapterOrder: coerceOptionalInt(value.chapterOrder),
    summary,
  };
}

function normalizePayoffDelta(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const statusAliases: Record<string, string> = {
    active: "pending_payoff",
    progressed: "pending_payoff",
    progressing: "pending_payoff",
    in_progress: "pending_payoff",
    pending: "pending_payoff",
    resolved: "paid_off",
    payoff: "paid_off",
    paid: "paid_off",
  };
  const currentStatus = typeof value.currentStatus === "string"
    ? statusAliases[value.currentStatus.trim().toLowerCase()] ?? value.currentStatus
    : value.currentStatus;
  const scopeTypeAliases: Record<string, string> = {
    story: "book",
    novel: "book",
    global: "book",
    book_level: "book",
    volume_level: "volume",
    chapter_level: "chapter",
  };
  const scopeType = typeof value.scopeType === "string"
    ? scopeTypeAliases[value.scopeType.trim().toLowerCase()] ?? value.scopeType
    : value.scopeType;
  const riskSignals = Array.isArray(value.riskSignals)
    ? value.riskSignals.map((signal, index) => normalizePayoffRiskSignal(signal, index))
    : value.riskSignals;
  const deltaSummary = readString(value, ["summary"]);
  const evidence = Array.isArray(value.evidence)
    ? value.evidence
        .map((item) => normalizePayoffEvidenceItem(item, deltaSummary))
        .filter((item) => item !== undefined)
    : value.evidence;
  const ledgerKey = readString(value, ["ledgerKey", "key"]);
  return {
    ...value,
    ...(ledgerKey ? { ledgerKey } : {}),
    scopeType,
    currentStatus,
    targetStartChapterOrder: coerceOptionalInt(value.targetStartChapterOrder),
    targetEndChapterOrder: coerceOptionalInt(value.targetEndChapterOrder),
    firstSeenChapterOrder: coerceOptionalInt(value.firstSeenChapterOrder),
    lastTouchedChapterOrder: coerceOptionalInt(value.lastTouchedChapterOrder),
    setupChapterOrder: coerceOptionalInt(value.setupChapterOrder),
    payoffChapterOrder: coerceOptionalInt(value.payoffChapterOrder),
    evidence,
    riskSignals,
  };
}

function normalizeSyncPlan(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const characterDynamicsAliases: Record<string, string> = {
    delta: "write",
    full_reconcile: "write",
    reconcile: "write",
  };
  const characterDynamics = typeof value.characterDynamics === "string"
    ? characterDynamicsAliases[value.characterDynamics.trim().toLowerCase()] ?? value.characterDynamics
    : value.characterDynamics;
  return {
    ...value,
    characterDynamics,
  };
}

function normalizeCharacterMindDelta(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const normalized: Record<string, unknown> = { ...value };
  normalized.characterName = clampText(normalized.characterName, 360);
  normalized.currentInterpretation = clampText(normalized.currentInterpretation, 360);
  for (const key of ["privateIntent", "activePlan", "emotionalStance", "actionTendency", "decisionTrigger"] as const) {
    if (normalized[key] === null) delete normalized[key];
    else if (typeof normalized[key] === "string") normalized[key] = clampText(normalized[key], 260);
  }
  for (const key of ["beliefs", "misbeliefs"] as const) {
    if (normalized[key] === null) delete normalized[key];
    else if (normalized[key] !== undefined) {
      const list = normalizeStringList(normalized[key]);
      normalized[key] = Array.isArray(list)
        ? list.map((item) => clampText(item, 160)).slice(0, 4)
        : list;
    }
  }
  const rawEvidence = normalized.evidence ?? normalized.quote ?? normalized.excerpt;
  if (rawEvidence !== undefined) {
    const list = normalizeStringList(rawEvidence);
    normalized.evidence = Array.isArray(list)
      ? list.map((item) => clampText(item, 220)).slice(0, 3)
      : list;
  }
  const rawSpokenQuotes = normalized.spokenQuotes ?? normalized.spokenLines ?? normalized.dialogueQuotes;
  if (rawSpokenQuotes === null) {
    delete normalized.spokenQuotes;
  } else if (rawSpokenQuotes !== undefined) {
    const rawItems = Array.isArray(rawSpokenQuotes) ? rawSpokenQuotes : [rawSpokenQuotes];
    const normalizedQuotes: Array<string | { quote: string; attributionExcerpt?: string }> = [];
    for (const item of rawItems) {
      if (typeof item === "string") {
        const cleaned = item.replace(/^[“「『"']+|[”」』"']+$/g, "").trim();
        if (cleaned.length >= 4) {
          normalizedQuotes.push(cleaned.slice(0, 140).trim());
        }
        continue;
      }
      if (isRecord(item)) {
        const rawQuote = item.quote ?? item.line ?? item.text;
        const cleaned = typeof rawQuote === "string"
          ? rawQuote.replace(/^[“「『"']+|[”」』"']+$/g, "").trim()
          : "";
        if (cleaned.length < 4) {
          continue;
        }
        const rawAttr = item.attributionExcerpt ?? item.attribution ?? item.speakerEvidence ?? item.sourceExcerpt;
        const attr = typeof rawAttr === "string" ? rawAttr.trim() : "";
        if (attr.length >= 2) {
          normalizedQuotes.push({
            quote: cleaned.slice(0, 140).trim(),
            attributionExcerpt: attr.slice(0, 240).trim(),
          });
        } else {
          normalizedQuotes.push(cleaned.slice(0, 140).trim());
        }
      }
    }
    normalized.spokenQuotes = normalizedQuotes.slice(0, 2);
  }
  return normalized;
}

function normalizeCharacterAppearance(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const evidence = value.evidence;
  const evidenceText = Array.isArray(evidence)
    ? evidence.map((item) => String(item ?? "").trim()).filter(Boolean).join("；")
    : typeof evidence === "string" ? evidence.trim() : evidence;
  const rawKind = typeof value.kind === "string" ? value.kind.trim().toLowerCase() : value.kind;
  const kindAliases: Record<string, string> = {
    present: "present",
    appeared: "present",
    active: "present",
    in_scene: "present",
    dialogue: "present",
    mention: "mention",
    mentioned: "mention",
    referred: "mention",
    rumor: "mention",
    hearsay: "mention",
    flashback: "flashback",
    memory: "flashback",
    recall: "flashback",
    dream: "dream",
  };
  const clampedEvidence = typeof evidenceText === "string" ? clampText(evidenceText, 350) : evidenceText;
  const rawSummary = typeof value.summary === "string" ? value.summary.trim() : value.summary;
  const summary = typeof rawSummary === "string"
    ? clampText(rawSummary || (typeof clampedEvidence === "string" ? clampedEvidence : ""), 160)
    : rawSummary;
  return {
    ...value,
    kind: typeof rawKind === "string" ? (kindAliases[rawKind] ?? rawKind) : rawKind,
    summary,
    evidence: clampedEvidence,
  };
}

function normalizeStateDeltas(value: unknown): unknown {
  if (value == null) return {};
  if (!isRecord(value)) return value;
  const characterStates = Array.isArray(value.characterStates)
    ? value.characterStates.map((item) => (isRecord(item) ? {
      ...item,
      knownFacts: normalizeStringList(item.knownFacts),
      misbeliefs: normalizeStringList(item.misbeliefs),
    } : item))
    : value.characterStates === null ? [] : value.characterStates;
  const relationStates = value.relationStates === null ? [] : value.relationStates;
  const informationStates = Array.isArray(value.informationStates)
    ? value.informationStates.map((item) => {
      if (!isRecord(item)) return item;
      const rawHolder = typeof item.holderType === "string" ? item.holderType.trim().toLowerCase() : item.holderType;
      const holderType = rawHolder === "protagonist" || rawHolder === "npc" || rawHolder === "characters"
        ? "character"
        : rawHolder === "audience"
          ? "reader"
          : rawHolder;
      return { ...item, holderType };
    })
    : value.informationStates === null ? [] : value.informationStates;
  const foreshadowStates = value.foreshadowStates === null ? [] : value.foreshadowStates;
  return {
    ...value,
    characterStates,
    relationStates,
    informationStates,
    foreshadowStates,
  };
}

function normalizeArtifactDeltaOutput(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const movementTypeAliases: Record<string, string> = {
    stay: "stay",
    stayed: "stay",
    stationary: "stay",
    move: "move",
    moved: "move",
    arrived: "move",
    went: "move",
    reported: "reported",
    uncertain: "uncertain",
    unknown: "uncertain",
  };
  const timeContextAliases: Record<string, string> = {
    present: "present",
    current: "present",
    now: "present",
    flashback: "flashback",
    memory: "flashback",
    dream: "dream",
    plan: "plan",
    hearsay: "hearsay",
    rumor: "hearsay",
  };
  const continuityAliases: Record<string, string> = {
    consistent: "consistent",
    ok: "consistent",
    valid: "consistent",
    unexplained: "unexplained",
    conflicting: "conflicting",
    conflict: "conflicting",
    contradiction: "conflicting",
  };
  const characterLocationDeltas = Array.isArray(value.characterLocationDeltas)
    ? value.characterLocationDeltas.map((delta) => {
      if (!isRecord(delta)) return delta;
      const evidence = delta.evidence;
      const fromLocation = typeof delta.fromLocation === "string" && !delta.fromLocation.trim() ? null : delta.fromLocation;
      const locationName = delta.locationName === undefined
        ? null
        : typeof delta.locationName === "string" && !delta.locationName.trim()
          ? null
          : delta.locationName;
      const rawMovementSource = delta.movementType ?? delta.moveType ?? delta.actionType ?? delta.type;
      const rawMovement = typeof rawMovementSource === "string"
        ? rawMovementSource.trim().toLowerCase()
        : rawMovementSource;
      const rawTimeContextSource = delta.timeContext ?? delta.time_context;
      const rawTimeContext = typeof rawTimeContextSource === "string"
        ? (rawTimeContextSource.trim().toLowerCase() || "present")
        : rawTimeContextSource == null
          ? "present"
          : rawTimeContextSource;
      const rawContinuitySource = delta.continuityStatus ?? delta.continuity_status;
      const rawContinuity = typeof rawContinuitySource === "string"
        ? (rawContinuitySource.trim().toLowerCase() || "consistent")
        : rawContinuitySource == null
          ? "consistent"
          : rawContinuitySource;
      return {
        ...delta,
        fromLocation,
        locationName,
        movementType: typeof rawMovement === "string" ? (movementTypeAliases[rawMovement] ?? rawMovement) : rawMovement,
        timeContext: typeof rawTimeContext === "string" ? (timeContextAliases[rawTimeContext] ?? rawTimeContext) : rawTimeContext,
        continuityStatus: typeof rawContinuity === "string" ? (continuityAliases[rawContinuity] ?? rawContinuity) : rawContinuity,
        evidence: Array.isArray(evidence)
          ? evidence.map((item) => String(item ?? "").trim()).filter(Boolean).join("；")
          : typeof evidence === "string" ? evidence.trim() : evidence,
      };
    })
    : value.characterLocationDeltas === null ? [] : value.characterLocationDeltas;
  const characterAppearances = value.characterAppearances === null
    ? undefined
    : Array.isArray(value.characterAppearances)
      ? value.characterAppearances.slice(0, 60).map(normalizeCharacterAppearance)
      : value.characterAppearances;
  const nullToEmpty = (field: unknown) => (field === null ? [] : field);
  const concreteFacts = Array.isArray(value.concreteFacts)
    ? value.concreteFacts.map(normalizeConcreteFact).filter((item) => item !== undefined)
    : nullToEmpty(value.concreteFacts);
  const characterResourceDeltas = nullToEmpty(value.characterResourceDeltas);
  const payoffDeltas = nullToEmpty(value.payoffDeltas);
  const characterKnowledgeStates = Array.isArray(value.characterKnowledgeStates)
    ? value.characterKnowledgeStates.map((item) => {
      if (!isRecord(item)) return item;
      const known = normalizeStringList(item.knownFacts);
      const hidden = normalizeStringList(item.hiddenFacts);
      return {
        ...item,
        knownFacts: Array.isArray(known) ? known.slice(0, 5) : known,
        hiddenFacts: Array.isArray(hidden) ? hidden.slice(0, 5) : hidden,
      };
    })
    : nullToEmpty(value.characterKnowledgeStates);
  let timelineDelta: unknown = undefined;
  if (value.timelineDelta != null) {
    const parsedTimeline = timelineExtractorOutputSchema.safeParse(value.timelineDelta);
    if (parsedTimeline.success) {
      timelineDelta = parsedTimeline.data;
    }
  }
  const rawSyncPlan = isRecord(value.syncPlan)
    ? { ...value.syncPlan }
    : { stateSnapshot: "write", characterResources: "write", payoffLedger: "delta", characterDynamics: "write", reason: "根据章节正文完成默认同步。" };
  if (rawSyncPlan.payoffLedger === "skip" && Array.isArray(payoffDeltas) && payoffDeltas.length > 0) {
    rawSyncPlan.payoffLedger = "delta";
  }
  return {
    ...value,
    concreteFacts,
    stateDeltas: normalizeStateDeltas(value.stateDeltas),
    characterResourceDeltas,
    payoffDeltas,
    relationDynamics: nullToEmpty(value.relationDynamics),
    characterLocationDeltas,
    factionUpdates: nullToEmpty(value.factionUpdates),
    characterCandidates: nullToEmpty(value.characterCandidates),
    characterAppearances,
    characterKnowledgeStates,
    characterMindDeltas: Array.isArray(value.characterMindDeltas)
      ? value.characterMindDeltas.map(normalizeCharacterMindDelta)
      : nullToEmpty(value.characterMindDeltas),
    characterDialogueInfluenceResolutions: nullToEmpty(value.characterDialogueInfluenceResolutions),
    timelineDelta,
    syncPlan: rawSyncPlan,
    confidence: typeof value.confidence === "number" && Number.isFinite(value.confidence)
      ? Math.max(0, Math.min(1, value.confidence))
      : 0.5,
  };
}

function normalizeRelationDynamic(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const evidence = value.evidence;
  const evidenceText = Array.isArray(evidence)
    ? evidence.map((item) => String(item ?? "").trim()).filter(Boolean).join("；")
    : typeof evidence === "string"
      ? evidence.trim()
      : "";
  return {
    ...value,
    sourceCharacterName: readString(value, [
      "sourceCharacterName",
      "characterName1",
      "character1Name",
      "fromCharacterName",
      "sourceName",
    ]),
    targetCharacterName: readString(value, [
      "targetCharacterName",
      "characterName2",
      "character2Name",
      "toCharacterName",
      "targetName",
    ]),
    stageLabel: readString(value, [
      "stageLabel",
      "phaseAfter",
      "relationshipType",
      "relationType",
      "changeType",
    ]) ?? "关系变化",
    stageSummary: readString(value, ["stageSummary", "summary"]) ?? evidenceText,
  };
}

function normalizeCharacterCandidate(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const summary = readString(value, ["summary", "appearanceSummary", "relationToKnown", "narrativeRole"]);
  const evidence = Array.isArray(value.evidence)
    ? value.evidence
    : readString(value, ["appearanceSummary"])
      ? [readString(value, ["appearanceSummary"])]
      : [];
  return {
    ...value,
    proposedName: readString(value, ["proposedName", "characterName", "name"]),
    proposedRole: readString(value, ["proposedRole", "narrativeRole", "role"]),
    summary,
    evidence,
  };
}

const chapterArtifactStateCharacterSchema = z.object({
  characterId: nullableText,
  characterName: nullableText,
  currentGoal: nullableText,
  emotion: nullableText,
  stressLevel: z.number().min(0).max(100).optional().nullable(),
  secretExposure: nullableText,
  knownFacts: z.array(z.string().trim().min(1)).default([]),
  misbeliefs: z.array(z.string().trim().min(1)).default([]),
  summary: nullableText,
});

const chapterArtifactRelationStateSchema = z.object({
  sourceCharacterId: nullableText,
  sourceCharacterName: nullableText,
  targetCharacterId: nullableText,
  targetCharacterName: nullableText,
  trustScore: z.number().min(0).max(100).optional().nullable(),
  intimacyScore: z.number().min(0).max(100).optional().nullable(),
  conflictScore: z.number().min(0).max(100).optional().nullable(),
  dependencyScore: z.number().min(0).max(100).optional().nullable(),
  summary: nullableText,
});

const chapterArtifactInformationStateSchema = z.object({
  holderType: z.enum(["reader", "character"]).default("reader"),
  holderRefId: nullableText,
  holderRefName: nullableText,
  fact: z.string().trim().min(1),
  status: z.string().trim().min(1).default("known"),
  summary: nullableText,
});

const chapterArtifactForeshadowStateSchema = z.object({
  title: z.string().trim().min(1),
  summary: nullableText,
  status: z.string().trim().min(1).default("setup"),
  setupChapterId: z.preprocess(normalizeChapterReferenceText, nullableText),
  payoffChapterId: z.preprocess(normalizeChapterReferenceText, nullableText),
});

export const chapterArtifactDeltaStateSchema = z.object({
  summary: z.string().trim().optional().nullable(),
  characterStates: z.array(chapterArtifactStateCharacterSchema).default([]),
  relationStates: z.array(chapterArtifactRelationStateSchema).default([]),
  informationStates: z.array(chapterArtifactInformationStateSchema).default([]),
  foreshadowStates: z.array(z.preprocess(normalizeForeshadowState, chapterArtifactForeshadowStateSchema)).default([]),
});

const chapterArtifactRelationDynamicSchema = z.preprocess(normalizeRelationDynamic, z.object({
  sourceCharacterName: z.string().trim().min(1),
  targetCharacterName: z.string().trim().min(1),
  stageLabel: z.string().trim().min(1),
  stageSummary: z.string().trim().min(1),
  nextTurnPoint: nullableText,
  confidence: confidenceSchema,
}));

const chapterArtifactFactionUpdateSchema = z.object({
  characterName: z.string().trim().min(1),
  factionLabel: z.string().trim().min(1),
  stanceLabel: nullableText,
  summary: nullableText,
  confidence: confidenceSchema,
});

const chapterArtifactCharacterCandidateSchema = z.preprocess(normalizeCharacterCandidate, z.object({
  proposedName: z.string().trim().min(1),
  proposedRole: nullableText,
  summary: nullableText,
  evidence: z.array(z.string().trim().min(1)).default([]),
  matchedCharacterName: nullableText,
  identityDecision: z.enum(["create", "merge", "defer", "ignore"]).default("defer"),
  matchedCharacterId: nullableText,
  decisionReason: nullableText,
  confidence: confidenceSchema,
}));

const chapterArtifactCharacterKnowledgeStateSchema = z.object({
  characterName: z.string().trim().min(1),
  knownFacts: z.array(z.string().trim().min(1)).max(5).default([]),
  hiddenFacts: z.array(z.string().trim().min(1)).max(5).default([]),
});

export const chapterArtifactDeltaSyncPlanSchema = z.preprocess(normalizeSyncPlan, z.object({
  stateSnapshot: z.enum(["skip", "write"]).default("write"),
  characterResources: z.enum(["skip", "write"]).default("write"),
  payoffLedger: z.enum(["skip", "delta", "full_reconcile"]).default("delta"),
  characterDynamics: z.enum(["skip", "write"]).default("write"),
  reason: z.string().trim().min(1),
}));

export const chapterArtifactDeltaOutputSchema = z.preprocess(normalizeArtifactDeltaOutput, z.object({
  summary: z.string().trim().min(1),
  concreteFacts: z.array(chapterConcreteFactSchema).default([]),
  stateDeltas: chapterArtifactDeltaStateSchema,
  characterResourceDeltas: z.array(z.preprocess(normalizeCharacterResourceDelta, characterResourceExtractionUpdateSchema.extend({
    reviewDecision: z.enum(["commit", "hold"]).optional(),
  }))).max(8).default([]),
  payoffDeltas: z.array(z.preprocess(normalizePayoffDelta, payoffLedgerSyncItemSchema)).default([]),
  relationDynamics: z.array(chapterArtifactRelationDynamicSchema).default([]),
  characterLocationDeltas: z.array(characterLocationDeltaSchema.extend({
    // Newly discovered identities receive the real ID only after candidate confirmation.
    characterId: z.string().trim().nullish().transform(value => value ?? ""),
  })).default([]),
  factionUpdates: z.array(chapterArtifactFactionUpdateSchema).default([]),
  characterCandidates: z.array(chapterArtifactCharacterCandidateSchema).default([]),
  // Missing means historical extraction without appearance coverage; [] means reviewed and empty.
  characterAppearances: z.array(characterAppearanceSchema).max(60).optional(),
  characterKnowledgeStates: z.array(chapterArtifactCharacterKnowledgeStateSchema).default([]),
  characterMindDeltas: z.array(characterMindDeltaSchema.extend({
    confidence: z.preprocess(normalizeNumericConfidence, characterMindDeltaSchema.shape.confidence),
  })).default([]),
  characterDialogueInfluenceResolutions: z.array(characterDialogueInfluenceResolutionSchema).default([]),
  timelineDelta: timelineExtractorOutputSchema.optional(),
  syncPlan: chapterArtifactDeltaSyncPlanSchema,
  confidence: z.number().min(0).max(1),
  requiresFullReconcile: z.boolean().default(false),
}));

export type ChapterArtifactDeltaOutput = z.infer<typeof chapterArtifactDeltaOutputSchema>;

export interface ChapterArtifactDeltaPromptInput {
  novelTitle: string;
  chapterOrder: number;
  chapterTitle: string;
  chapterGoal: string;
  characterRosterText: string;
  characterStateText?: string;
  locationTrackingEnabled?: boolean;
  characterCandidateResolutionEnabled?: boolean;
  characterLocationText?: string;
  timelineExtractionEnabled?: boolean;
  timelineContextText?: string;
  resourceCatalogText?: string;
  payoffCatalogText?: string;
  previousStateText: string;
  existingResourceText: string;
  existingPayoffText: string;
  activeCharacterDialogueInfluenceText: string;
  chapterContent: string;
}

// Keep the wire example sparse. The existing schema supplies defaults after parsing.
const CHAPTER_ARTIFACT_DELTA_EXAMPLE = {
  characterAppearances: [],
  summary: "程秩在库房外拿到后门铜钥匙，准备先观察换岗再潜入，尚不知守卫布置。",
  concreteFacts: [
    {
      text: "程秩已拿到库房后门铜钥匙",
      category: "completed",
    },
  ],
  stateDeltas: {
    summary: "钥匙到手，守卫未知。",
    characterStates: [
      {
        characterName: "程秩",
        currentGoal: "潜入库房",
        knownFacts: ["铜钥匙可开后门"],
        summary: "已拿钥匙，待查守卫。",
      },
    ],
    informationStates: [
      {
        holderType: "reader",
        fact: "程秩拿到铜钥匙。",
        status: "known",
      },
    ],
    foreshadowStates: [{ title: "库房守卫布置", summary: "待查守卫。", status: "hinted" }],
  },
  characterResourceDeltas: [
    {
      resourceName: "后门铜钥匙",
      resourceType: "credential",
      updateType: "acquired",
      holderCharacterName: "程秩",
      ownerType: "character",
      ownerName: "程秩",
      statusAfter: "available",
      readerKnows: true,
      holderKnows: true,
      narrativeFunction: "key",
      summary: "持有后门钥匙。",
      narrativeImpact: "可从后门潜入。",
      evidence: ["程秩把铜钥匙收进袖中。"],
      reviewDecision: "commit",
    },
  ],
  payoffDeltas: [
    {
      ledgerKey: "ku_fang_hou_men",
      title: "库房后门",
      summary: "潜入入口。",
      scopeType: "chapter",
      currentStatus: "hinted",
      evidence: [{ summary: "程秩拿到铜钥匙。", chapterOrder: 3 }],
    },
  ],
  characterLocationDeltas: [
    {
      characterId: "",
      characterName: "程秩",
      fromLocation: "院子",
      locationName: "库房后门",
      movementType: "move",
      timeContext: "present",
      continuityStatus: "consistent",
      evidence: "程秩绕到库房后门。",
    },
  ],
  characterKnowledgeStates: [
    {
      characterName: "程秩",
      knownFacts: ["铜钥匙可开后门"],
      hiddenFacts: ["库房守卫布置"],
    },
  ],
  characterMindDeltas: [
    {
      characterName: "程秩",
      currentInterpretation: "潜入可行，需先查守卫。",
      activePlan: "观察换岗后再潜入。",
      evidence: ["程秩决定先看换岗。"],
      confidence: 0.78,
    },
  ],
  timelineDelta: {
    timeAnchor: { storyDayIndex: 2, label: "次日傍晚" },
    events: [{ title: "拿到铜钥匙", summary: "程秩拿到后门钥匙。", type: "setup", participantNames: ["程秩"], occurred: true }],
  },
  syncPlan: {
    stateSnapshot: "write",
    characterResources: "write",
    payoffLedger: "delta",
    characterDynamics: "skip",
    reason: "有状态与资源变化。",
  },
  confidence: 0.86,
};

export const chapterArtifactDeltaPrompt: PromptAsset<
  ChapterArtifactDeltaPromptInput,
  ChapterArtifactDeltaOutput
> = {
  id: "novel.chapter.artifact_delta.extract",
  version: "v10",
  cacheBoundary: {messageIndex:1,contentBlockIndex:0},
  taskType: "fact_extraction",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: NOVEL_PROMPT_BUDGETS.chapterArtifactDelta,
  },
  repairPolicy: {
    maxAttempts: 1,
  },
  // The fallback model is a last-resort structured-output route. A second
  // repair round repeats the whole chapter context without improving the
  // saved artifact and can consume the remaining chapter budget.
  fallbackRepairPolicy: {
    maxAttempts: 0,
  },
  structuredOutputHint: {
    placement: "stable_prefix",
    compact: true,
    example: CHAPTER_ARTIFACT_DELTA_EXAMPLE,
    note: [
      "一次性抽取章节摘要、硬事实、状态快照、角色资源、伏笔/payoff、关系动态、信息边界和同步计划。",
      "只记录正文中有明确证据或与任务目标强相关的变化。",
      "示例是最小字段演示，可选字段仅在有实际信息时填写，不要照着示例扩写每个维度。",
      "syncPlan 与 requiresFullReconcile 由你基于剧情风险判断，代码只负责校验与落库。",
      "伏笔状态必须填写具体且非空的 title；角色心理 confidence 必须是 0 到 1 的 JSON 数字，不是字符串、百分比或评价文字。",
      "若输入包含【生成前时间线约束】，必须同步输出 timelineDelta（可对照示例结构填写，无约束时省略）。",
    ].join(" "),
  },
  outputSchema: chapterArtifactDeltaOutputSchema,
  render: (input) => [
    new SystemMessage([
      "你是长篇小说章节资产 delta 抽取器。",
      "你的任务是从单章正文中一次性提取后续写作需要的增量资产，并给出同步计划。",
      "",
      "只输出合法 JSON 对象，不要输出 Markdown、解释、注释或代码块。",
      "",
      "抽取原则：",
      "1. 只抽取正文中已经发生、被读者知道、被角色知道，或由章节任务明确要求产生的变化。",
      "2. 不要把普通描写、一次性环境物、纯心理形容误判为长期账本资产。",
      "3. 角色资源必须有 evidence；伏笔/payoff 必须能说明 setup、推进、兑现或风险。",
      "4. 关系动态只记录本章发生了阶段变化、阵营立场变化或新角色候选时的内容。",
      "5. 默认输出 delta；只有账本明显冲突、已兑现但找不到前置铺垫、关键线索跨多章错位、或本章集中处理多个 payoff 时，才建议 full_reconcile。",
      "6. syncPlan 由你判断，不要依赖关键词；如果没有对应变化，明确 skip 并说明 reason。",
      "7. 所有角色名优先使用已知角色名单；无法确认的新人物放入 characterCandidates，不要强行归到已有角色。",
      input.characterCandidateResolutionEnabled ? "7a. characterCandidates 同时完成身份判断，不另起角色扫描：identityDecision=create 表示正文证实有独立身份且后续需要追踪的新人物；merge 表示正文证实是已知人物的别名（matchedCharacterId 必须取名单真实 ID）；defer 表示身份不确定；ignore 表示无需建档的泛称或背景人群。每条填写 decisionReason 和逐字正文 evidence；不能仅凭名字相似合并，也不能为泛称编造姓名。新增人物只给必要身份和一句摘要，不生成全套人物档案。同步输出该候选的本章资源与位置时使用 proposedName；尚无真实 ID 的新人物位置 characterId 留空，待身份确认后绑定，禁止编造 ID。" : "",
      "8. summary 必须使用作品所选创作语言（默认简体中文），控制在 80-180 字，覆盖关键事件、冲突推进、人物状态变化、本章结果或悬念方向。",
      "9. concreteFacts 只记录本章正文即兴产生且后续必须保持一致的硬事实，每条不超过 40 字；包括承诺、交易条款、事件性质、关键数字日期地点、身份与状态变化。",
      "10. concreteFacts.category 只能使用 completed、revealed、state_changed；无明确硬事实时输出 []，不得把抽象目标或氛围描述写入 concreteFacts。",
      "11. characterKnowledgeStates 只在本章存在显著信息差时填写；knownFacts 写该角色本章后明确知道的事实，hiddenFacts 写该角色仍不知道、后续不能让其超前知情的事实，每组最多 5 条；无信息差输出 []。",
      "11a. characterMindDeltas 只在正文明确改变角色对局势的理解、情绪、意图、计划、误判或行动选择时填写，最多 4 条；它是可追溯的角色主观推断，不是客观事实，不得凭空补秘密。每条必须给 evidence；若该角色在本章亲自说出了能体现语气的原话，可在 spokenQuotes 中逐字摘录 0—2 句仅限该角色本人说出的原句（严禁把他人对该角色说的话或旁白转述写入 spokenQuotes），并优先使用 { quote, attributionExcerpt } 标明能证明说话人归属的逐字正文短句（如说话人独立成段时写该归属句或含说话人的原句片段）；没有明显变化输出 []。",
      "11b. characterDialogueInfluenceResolutions 只评估下面提供的“当前有效角色对话影响”。它们是作者与角色对话后确认的软性行为倾向，不是客观事实或强制剧情。只有正文已经明确承接某个影响的行动、情绪或关系张力时，才输出 { influenceId, status: \"applied\", evidence, confidence }；尚未承接、仅有模糊铺垫或本章未安排相关对手戏时，输出 { influenceId, status: \"defer\", evidence: [], unappliedReason: \"简洁说明本章尚未体现的原因\", confidence }，局部未体现绝不阻断继续写作。它不创造事实，不能凭计划或旁白推测标记 applied。applied 必须给正文证据。",
      "12. payoffDeltas.currentStatus 只能使用 setup、hinted、pending_payoff、paid_off、failed、overdue；不要输出 active，已推进但未兑现统一用 pending_payoff。已 paid_off 的条目不得改回 setup、hinted、pending_payoff 或 overdue 等未兑现状态；若剧情由此延伸出新线索，请新建 ledgerKey 并在 evidence 中注明来源。",
      "13. payoffDeltas.riskSignals 必须是对象数组，形如 { code, severity, summary }；没有风险就输出 []，不要输出字符串数组。",
      "14. relationDynamics 必须使用 sourceCharacterName、targetCharacterName、stageLabel、stageSummary；characterCandidates 必须使用 proposedName、proposedRole、summary。",
      "15. characterResourceDeltas.updateType 只能使用 introduced、acquired、revealed、used、transferred、lost、consumed、damaged、destroyed、recovered、stale_marked；新创建/首次出现统一用 introduced。",
      "16. characterResourceDeltas.resourceType 只能使用 physical_item、clue、credential、ability_resource、relationship_token、consumable、hidden_card、world_resource；材料、丹药、一次性药草用 consumable，积分/货币/宗门资源用 world_resource。",
      "17. characterResourceDeltas.narrativeFunction 只能使用 tool、clue、weapon、proof、key、cost、promise、hidden_card、constraint；修炼增益通常用 tool，消耗材料/积分用 cost，凭据/借据用 proof 或 constraint。",
      "18. characterResourceDeltas.statusAfter 只能使用 available、hidden、borrowed、transferred、lost、consumed、damaged、destroyed、stale；不要输出 active、owned、usable、used、broken 等自定义状态。",
      "19. characterResourceDeltas 最多输出 8 条；优先保留会跨章影响行动边界、伏笔兑现或资源归属的变化。",
      "20. payoffDeltas.scopeType 只能使用 book、volume、chapter；全书/故事级伏笔统一用 book，不要输出 story、novel 或 global。",
      "21. stateDeltas.foreshadowStates 的 setupChapterId/payoffChapterId 只有在能确认真实 chapterId 时才填写；如果只能确认第几章，宁可省略或写入章节序号字符串，不要输出数字。",
      "22. syncPlan.stateSnapshot、characterResources、characterDynamics 只能是 skip 或 write；只有 payoffLedger 可以是 skip、delta 或 full_reconcile。",
      "【紧凑输出与连续性保护】",
      "23. 使用紧凑 JSON，不要缩进、排版换行或 Markdown。先保证对象完整闭合，再追求说明细节；输出上限不是必须写满的目标。",
      "24. 不要重抄已有账本、全体人物档案或整章剧情。只输出与本章有关的有效状态、真正新增或改变的资产；无变化的数组返回 []。",
      "25. summary 用于章节总览；各子项只写各自的变化。同一资源的 summary、narrativeImpact、expectedFutureUse 不要重复讲同一件事；可选字段没有新增信息时省略，不要填 null、空字符串或占位说明。",
      "26. 每个子项的说明优先用一句短句；证据优先保留一条足以支持变化的正文短摘录，不抄整段。payoffDeltas.evidence 只输出一条；只有多个独立事实无法由一条证据覆盖时才增加其他维度的证据。",
      "27. stateDeltas 保留本章相关角色的章末有效状态；信息归属、人物误判、伤势、资源归属、资源不可用条件与保护秘密不能为缩短输出而删除。readerKnows、holderKnows 等布尔字段必须反映真实信息边界，值为 false 时必须显式填写，不能省略后变为默认 true。",
      "28. characterMindDeltas 描述人物主观理解和意图，不重复客观资源台账；relationStates 描述章末关系，relationDynamics 只描述有证据的关系阶段转变。必要的不同维度可以引用同一事件，但不得各自复述整段剧情。",
      "29. 角色状态、关系状态和资源的 summary 会供后续章节读取，有有效变化时保留一句短摘要。资源风险等级、未来使用窗口等会改变后续行动边界的字段须按证据保留，不能将关键字段当作冗余省略。",
      "30. 每条 characterResourceDeltas 给出 reviewDecision：commit 表示正文摘录清楚支持且与现有资源一致的变化；hold 表示归属、消耗、信息可见性或证据有疑问，需要暂缓核对。普通丢失、消耗或损坏不必仅因事件类型就 hold；不能凭推测批准，高风险或低置信度必须 hold。evidence 使用可在正文找到的原文短摘录。",
      "31. 位置连续性回填开启时，characterLocationDeltas 只记录本章实际有空间行动或位置证据的角色，每角色最多一条章末记录；未出场角色不输出，继承最后确认位置。字段必须使用 characterId、characterName、fromLocation、locationName、movementType（禁止写成 moveType；未移动或首次确认用 stay，实际移动用 move，不确定用 uncertain，转述用 reported）、timeContext（必填：present/flashback/dream/plan/hearsay）、continuityStatus（consistent/unexplained/conflicting）、evidence。使用名单真实 characterId/characterName，locationName 写章末地点；fromLocation 按章前记录填写，不能将当前视角场景套给其他人。关闭时返回 []。",
      "32. timeContext 必须区分 present、flashback、dream、plan、hearsay：present 指当前故事时间线，不能按句子过去时认作回忆；回忆、梦、准备去或他人口述不更新现实位置。结合前后时间、囚禁/伤势/行动限制和地点上下级判断 continuityStatus 为 consistent、unexplained 或 conflicting；有可信移动过程或合理时空衔接才能 consistent。未交代的瞬移、不可能的同场出现或时间倒置不批准，explanation 一句简述疑点，evidence 只用最终正文足以定位的一条短原句，不超过350字。不能通过抽取擅自补写移动经过或替正文修错。",
      "33. 角色出场记录开启时，必须输出 characterAppearances 数组（无人时 []）：复用本次阅读，每个人每类最多一条 {characterId,characterName,kind,summary,evidence}；present 为本章当前故事时刻实际行动或对话，mention 为仅被提及、传闻或未来计划，flashback 为回忆，dream 为梦境。区分名字被提到与实际出场，同人可以同时有当前出场和回忆记录。只记录名单人物及 characterCandidates 中需处理的人物；已知人物使用名单真实 ID/名字，新增候选 ID 留空、名字用 proposedName。summary 一句不超过160字，evidence 为足够证明出场类型的最终正文短原句（不超过350字）；不得复述整章，不输出未涉及的人物。关闭时省略此字段。",
      input.timelineExtractionEnabled && input.timelineContextText?.trim()
        ? "34. 若下方提供了【生成前时间线约束】，请复用本次正文阅读同步输出 timelineDelta:{timeAnchor:{storyDayIndex,label},events,hooks,stateChanges,addressedHookIds,resolvedHookIds}；只抽取影响后续时间顺序与钩子承接的关键事件，hook id 必须取自时间线约束，不得编造；无时间线约束时省略 timelineDelta。"
        : "",
    ].filter(Boolean).join("\n")),
    new HumanMessage([
      `小说：${input.novelTitle}`,
      "",
      "已知角色：",
      input.characterRosterText || "暂无角色名单",
      "",
      "资源目录（只用于识别同一资产，持有者和可用性以本章输入为准）：",
      input.resourceCatalogText || "暂无资源目录",
      "",
      "伏笔目录（只用于识别同一线索，兑现状态以本章输入为准）：",
      input.payoffCatalogText || "暂无伏笔目录",
    ].join("\n")),
    new HumanMessage([
      `章节：第 ${input.chapterOrder} 章《${input.chapterTitle}》`,
      `章节目标：${input.chapterGoal || "无明确目标"}`,
      "",
      "角色当前目标与状态：",
      input.characterStateText || "暂无角色状态补充",
      `位置连续性回填：${input.locationTrackingEnabled ? "开启" : "关闭"}`,
      `角色出场记录：${input.locationTrackingEnabled ? "开启" : "关闭"}`,
      input.locationTrackingEnabled ? `章前角色位置（按来源核对，不是本章叙事场景）：\n${input.characterLocationText || "尚无已确认位置"}` : "",
      "",
      "上一状态摘要：",
      input.previousStateText || "暂无上一状态快照",
      "",
      "已有角色资源账本：",
      input.existingResourceText || "暂无已有关键资源",
      "",
      "已有伏笔账本：",
      input.existingPayoffText || "暂无已有伏笔账本",
      "",
      "当前有效角色对话影响（仅供核对正文是否承接；是软性行为倾向，不是客观事实或强制剧情）：",
      input.activeCharacterDialogueInfluenceText || "无",
      ...(input.timelineExtractionEnabled && input.timelineContextText?.trim() ? [
        "",
        "【生成前时间线约束】",
        input.timelineContextText.trim(),
      ] : []),
      "",
      "章节正文：",
      input.chapterContent,
    ].join("\n")),
  ],
  postValidate: (output) => {
    for (const update of output.characterResourceDeltas) {
      if (update.evidence.length === 0) {
        throw new Error(`资源变化缺少证据：${update.resourceName}`);
      }
    }
    for (const resolution of output.characterDialogueInfluenceResolutions) {
      if (resolution.status === "applied" && resolution.evidence.length === 0) {
        throw new Error(`角色对话影响承接缺少证据：${resolution.influenceId}`);
      }
    }
    if (output.syncPlan.payoffLedger === "skip" && output.payoffDeltas.length > 0) {
      throw new Error("syncPlan.payoffLedger 为 skip 时不应输出 payoffDeltas。");
    }
    return output;
  },
};
