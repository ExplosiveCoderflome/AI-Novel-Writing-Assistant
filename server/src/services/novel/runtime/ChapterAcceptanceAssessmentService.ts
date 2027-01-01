import type {
  AuditReport,
  AuditType,
  PromptConstraintMode,
  QualityScore,
  ReviewIssue,
} from "@ai-novel/shared/types/novel";

function resolvePromptConstraintMode(value?: PromptConstraintMode | null): PromptConstraintMode {
  return value === "free" ? "free" : "strict";
}
import type {
  ChapterExecutionMissingObligation,
  GenerationContextPackage,
  RuntimeStyleDetectionReport,
} from "@ai-novel/shared/types/chapterRuntime";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { resolveChapterReviewRetryPolicy } from "@ai-novel/shared/types/directorIssue";
import { directorIssuePolicyService } from "../director/issues/DirectorIssuePolicyService";
import { addAdaptationProperNounAssessment } from "../director/reference/AdaptationProperNounCheck";
import { prisma } from "../../../db/prisma";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { resolveNovelWritingLanguage } from "../../../prompting/execution/writingLanguage";
import { resolvePromptContextBlocksForAsset } from "../../../prompting/context/promptContextResolution";
import { buildChapterReviewContextBlocks } from "../../../prompting/prompts/novel/chapterLayeredContext";
import { resolveLengthBudgetContract } from "@ai-novel/shared/types/chapterLengthControl";
import { resolveTargetWordRange } from "../../../prompting/prompts/novel/chapterLayeredContextShared";
import {
  CHAPTER_OVER_LENGTH_ISSUE_CODES,
  CHAPTER_UNDER_LENGTH_ISSUE_CODES,
  chapterAcceptanceAssessmentPrompt,
  type ChapterAcceptanceAssessmentOutput,
  type ChapterAcceptancePromptInput,
  resolveChapterAcceptanceOutputTokens,
} from "../../../prompting/prompts/novel/chapterAcceptance.prompts";
import { openConflictService } from "../../state/OpenConflictService";
import { normalizeScore } from "../novelP0Utils";
import { detectProseQuality } from "./proseQuality/ProseQualityDetector";
import { ChapterContentVersionConflictError, hashChapterContent } from "./lifecycle";
import { buildAcceptanceCacheIdentity, prepareAcceptanceExecution, prepareAcceptancePromptInputs, type PreparedAcceptanceExecution, isAcceptanceStyleReviewEnabled, applyAcceptanceStyleContext, buildAcceptanceStyleReport,
  getAcceptanceStyleRuleIds, applyAcceptanceStyleRepairPolicy, buildAcceptanceStyleSignals, getAcceptanceNarrativePov, describeAcceptanceFailure,
  currentChapterReviewRetryBudget, createTransientChapterReviewRetryBudget, ReviewRetryPersistenceError } from "./acceptance";

export interface ChapterAcceptanceAssessmentInput {
  novelId: string;
  chapterId: string;
  novelTitle: string;
  chapterTitle: string;
  chapterOrder: number;
  targetWordCount?: number | null;
  repairReviewBaseline?: ChapterAcceptancePromptInput["repairReviewBaseline"];
  styleRewriteBaseline?: ChapterAcceptancePromptInput["styleRewriteBaseline"];
  content: string;
  contextPackage: GenerationContextPackage;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  /** Candidate evaluations must not overwrite the selected chapter's reports. */
  persist?: boolean;
  /** Optional content hash fence checked before persisting acceptance reports. */
  expectedContentHash?: string | null;
  /** Optional pre-prepared execution shared with cache identity to eliminate duplicate resolution. */
  preparedExecution?: PreparedAcceptanceExecution;
  /** Optional execution ownership check re-verified inside persistence transaction. */
  assertExecutionOwnership?: () => Promise<void>;
  /** Optional per-chapter serialized write wrapper for persistence. */
  runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
}

export interface ChapterAcceptanceAssessmentResult {
  assessment: ChapterAcceptanceAssessmentOutput;
  score: QualityScore;
  issues: ReviewIssue[];
  auditReports: AuditReport[];
  styleReviewReport?: RuntimeStyleDetectionReport | null;
  styleSignalScan?: import("@ai-novel/shared/types/styleEngine").StyleSignalScan;
}

type AcceptanceIssue = ChapterAcceptanceAssessmentOutput["blockingIssues"][number];
type AcceptanceRepairDirective = ChapterAcceptanceAssessmentOutput["repairDirectives"][number];

const UNDER_LENGTH_CODE_SET = new Set<string>(CHAPTER_UNDER_LENGTH_ISSUE_CODES);
const OVER_LENGTH_CODE_SET = new Set<string>(CHAPTER_OVER_LENGTH_ISSUE_CODES);
const ALL_LENGTH_CODE_SET = new Set<string>([
  ...CHAPTER_UNDER_LENGTH_ISSUE_CODES,
  ...CHAPTER_OVER_LENGTH_ISSUE_CODES,
]);

let acceptanceSideEffectWarningCount = 0;

function warnAcceptanceSideEffectFailure(
  operation: string,
  input: Pick<ChapterAcceptanceAssessmentInput, "novelId" | "chapterId">,
  error: unknown,
): void {
  acceptanceSideEffectWarningCount += 1;
  const message = error instanceof Error ? error.message : String(error);
  const sanitized = message
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]+/gi, "$1[REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_\-]{8,})\b/g, "[REDACTED_KEY]")
    .slice(0, 240);
  console.warn(
    `[chapter-runtime] acceptance_side_effect_failed operation=${operation} count=${acceptanceSideEffectWarningCount} novelId=${input.novelId} chapterId=${input.chapterId} error=${JSON.stringify(sanitized)}`,
  );
}

export function getAcceptanceSideEffectWarningCount(): number {
  return acceptanceSideEffectWarningCount;
}

export function resetAcceptanceSideEffectWarningCountForTests(): void {
  acceptanceSideEffectWarningCount = 0;
}

const ISSUE_SEVERITY_RANK: Record<AcceptanceIssue["severity"], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function categoryToAuditType(category: AcceptanceIssue["category"]): AuditType {
  if (category === "continuity") return "continuity";
  if (category === "character") return "character";
  if (category === "plot") return "plot";
  return "mode_fit";
}

function categoryToReviewIssueCategory(category: AcceptanceIssue["category"]): ReviewIssue["category"] {
  if (category === "character") return "logic";
  if (category === "plot") return "pacing";
  if (category === "voice") return "voice";
  if (category === "mode_fit") return "coherence";
  return "coherence";
}

function missingObligationToReviewIssue(obligation: ChapterExecutionMissingObligation): ReviewIssue {
  const category: ReviewIssue["category"] = obligation.kind === "character_appearance"
    || obligation.kind === "goal_change"
    ? "logic"
    : obligation.kind === "forbidden_crossing"
      ? "coherence"
      : "pacing";
  return {
    severity: obligation.kind === "forbidden_crossing" ? "high" : "medium",
    category,
    evidence: obligation.evidence?.trim() || obligation.summary,
    fixSuggestion: obligation.summary,
  };
}

function countChapterCharacters(content: string): number {
  return content.replace(/\s+/g, "").trim().length;
}

function normalizeIssueCode(code: string | null | undefined): string {
  return String(code ?? "").trim().toLowerCase();
}

function isUnderLengthIssue(issue: AcceptanceIssue): boolean {
  return UNDER_LENGTH_CODE_SET.has(normalizeIssueCode(issue.code));
}

function isOverLengthIssue(issue: AcceptanceIssue): boolean {
  return OVER_LENGTH_CODE_SET.has(normalizeIssueCode(issue.code));
}

function isLengthIssue(issue: AcceptanceIssue): boolean {
  return ALL_LENGTH_CODE_SET.has(normalizeIssueCode(issue.code));
}

function isLengthRiskTag(tag: string): boolean {
  return ALL_LENGTH_CODE_SET.has(normalizeIssueCode(tag));
}

function isMandatoryLengthIssue(issue: AcceptanceIssue): boolean {
  return isLengthIssue(issue) && (issue.severity === "high" || issue.severity === "critical");
}

function prioritizeBlockingIssues(issues: AcceptanceIssue[]): AcceptanceIssue[] {
  const MAX_REGULAR_ISSUES = 5;
  const entries = issues
    .filter((issue) => issue.code !== "style_review_unavailable")
    .map((issue, index) => ({
      issue,
      index,
      severityRank: ISSUE_SEVERITY_RANK[issue.severity] ?? 3,
      lengthRank: isLengthIssue(issue) ? 1 : 0,
      mandatoryLength: isMandatoryLengthIssue(issue),
    }))
    .sort((left, right) => (
      left.severityRank - right.severityRank
      || left.lengthRank - right.lengthRank
      || left.index - right.index
    ));

  let selected = entries.slice(0, MAX_REGULAR_ISSUES);
  const mandatoryLength = entries.find((entry) => entry.mandatoryLength);
  if (
    mandatoryLength
    && !selected.includes(mandatoryLength)
    && selected.filter((entry) => entry.severityRank === 0).length < MAX_REGULAR_ISSUES
  ) {
    // Preserve mandatory hard-length enforcement without displacing any critical issue.
    selected = [...selected.slice(0, MAX_REGULAR_ISSUES - 1), mandatoryLength];
  }
  const regular = selected.map((entry) => entry.issue);
  const styleUnavailable = issues
    .filter((issue) => issue.code === "style_review_unavailable")
    .slice(0, 1);
  return [...regular, ...styleUnavailable];
}

function prioritizeRepairDirectives(
  directives: AcceptanceRepairDirective[],
  issues: AcceptanceIssue[],
): AcceptanceRepairDirective[] {
  const MAX_STORY_DIRECTIVES = 4;

  // Strictly match directives to issues via structured issueCode; legacy directives
  // without issueCode keep neutral priority in their original AI order instead of
  // guessing correspondence via text similarity or category heuristics.
  // Mandatory hard-length directives get 1 dedicated slot so they never crowd out
  // story/continuity directives (whether coded or uncoded).
  const severityByCode = new Map<string, number>();
  const mandatoryLengthByCode = new Map<string, boolean>();
  for (const issue of issues) {
    const code = normalizeIssueCode(issue.code);
    if (!code) {
      continue;
    }
    const rank = ISSUE_SEVERITY_RANK[issue.severity] ?? 3;
    const prevRank = severityByCode.get(code);
    if (prevRank === undefined || rank < prevRank) {
      severityByCode.set(code, rank);
    }
    if (isMandatoryLengthIssue(issue)) {
      mandatoryLengthByCode.set(code, true);
    }
  }
  const hasMandatoryOverLength = issues.some((issue) => isMandatoryLengthIssue(issue) && isOverLengthIssue(issue));
  const hasMandatoryUnderLength = issues.some((issue) => isMandatoryLengthIssue(issue) && isUnderLengthIssue(issue));

  const scored = directives.map((directive, index) => {
    const lengthDir = isLengthDirective(directive);
    const normalizedCode = normalizeIssueCode(directive.issueCode);
    const matchedRank = normalizedCode ? severityByCode.get(normalizedCode) : undefined;
    const matchesMandatoryDirection = (isOverLengthDirective(directive) && hasMandatoryOverLength)
      || (isUnderLengthDirective(directive) && hasMandatoryUnderLength);
    const mandatoryLength = lengthDir
      && Boolean((normalizedCode && mandatoryLengthByCode.get(normalizedCode)) || matchesMandatoryDirection);
    const severityRank = matchedRank !== undefined
      ? matchedRank
      : (mandatoryLength ? 1 : 2);
    return {
      directive,
      index,
      severityRank,
      lengthDir,
      mandatoryLength,
    };
  });

  const mandatoryLengthEntry = scored.find((entry) => entry.mandatoryLength);
  const storyDirectives = scored
    .filter((entry) => !entry.mandatoryLength)
    .sort((left, right) => (
      left.severityRank - right.severityRank
      || (left.lengthDir ? 1 : 0) - (right.lengthDir ? 1 : 0)
      || left.index - right.index
    ))
    .slice(0, MAX_STORY_DIRECTIVES)
    .map((entry) => entry.directive);

  return mandatoryLengthEntry
    ? [...storyDirectives, mandatoryLengthEntry.directive]
    : storyDirectives;
}

function isLengthDirective(directive: AcceptanceRepairDirective): boolean {
  return Boolean(directive.issueCode && ALL_LENGTH_CODE_SET.has(normalizeIssueCode(directive.issueCode)));
}

function isOverLengthDirective(directive: AcceptanceRepairDirective): boolean {
  return Boolean(directive.issueCode && OVER_LENGTH_CODE_SET.has(normalizeIssueCode(directive.issueCode)));
}

function isUnderLengthDirective(directive: AcceptanceRepairDirective): boolean {
  return Boolean(directive.issueCode && UNDER_LENGTH_CODE_SET.has(normalizeIssueCode(directive.issueCode)));
}

type LengthBudgetContract = NonNullable<ReturnType<typeof resolveLengthBudgetContract>>;

type ObjectiveLengthState =
  | { kind: "unconstrained" }
  | { kind: "within_range"; actualWordCount: number; minWordCount: number | null; maxWordCount: number | null }
  | { kind: "slightly_short"; actualWordCount: number; budget: LengthBudgetContract }
  | { kind: "severely_short"; actualWordCount: number; budget: LengthBudgetContract }
  | { kind: "slightly_over"; actualWordCount: number; budget: LengthBudgetContract }
  | { kind: "over_hard_max"; actualWordCount: number; budget: LengthBudgetContract };

function resolveObjectiveLengthState(
  output: ChapterAcceptanceAssessmentOutput,
  content: string,
  targetWordCount?: number | null,
  promptConstraintMode: PromptConstraintMode = "strict",
): ObjectiveLengthState {
  const budget = resolveLengthBudgetContract(targetWordCount);
  const range = resolveTargetWordRange(targetWordCount);
  if (
    (range.minWordCount == null && range.maxWordCount == null)
    || output.riskTags.includes("acceptance_gate_unavailable")
  ) {
    return { kind: "unconstrained" };
  }
  const actualWordCount = countChapterCharacters(content);
  if (budget) {
    if (actualWordCount > budget.hardMaxWordCount) {
      return { kind: "over_hard_max", actualWordCount, budget };
    }
    if (actualWordCount > budget.softMaxWordCount) {
      return { kind: "slightly_over", actualWordCount, budget };
    }
    if (promptConstraintMode === "free") {
      // Free mode accepts natural length variation down to 75% of target without forcing padding;
      // drafts below 75% trigger severely_short recovery so chapters stay balanced around target length.
      const freeShortFloor = Math.min(budget.softMinWordCount, Math.max(400, Math.floor(budget.targetWordCount * 0.75)));
      if (actualWordCount < freeShortFloor) {
        return { kind: "severely_short", actualWordCount, budget };
      }
      return {
        kind: "within_range",
        actualWordCount,
        minWordCount: freeShortFloor,
        maxWordCount: range.maxWordCount,
      };
    }
    if (actualWordCount < Math.floor(budget.targetWordCount * 0.7)) {
      return { kind: "severely_short", actualWordCount, budget };
    }
    if (actualWordCount < budget.softMinWordCount) {
      return { kind: "slightly_short", actualWordCount, budget };
    }
  }
  return {
    kind: "within_range",
    actualWordCount,
    minWordCount: range.minWordCount,
    maxWordCount: range.maxWordCount,
  };
}

function isContradictoryLengthCode(code: string, state: ObjectiveLengthState): boolean {
  const normalized = normalizeIssueCode(code);
  if (!normalized || !ALL_LENGTH_CODE_SET.has(normalized)) {
    return false;
  }
  if (state.kind === "within_range") {
    if (state.minWordCount != null && state.actualWordCount >= state.minWordCount && UNDER_LENGTH_CODE_SET.has(normalized)) {
      return true;
    }
    if (state.maxWordCount != null && state.actualWordCount <= state.maxWordCount && OVER_LENGTH_CODE_SET.has(normalized)) {
      return true;
    }
    return false;
  }
  if (state.kind === "slightly_short" || state.kind === "severely_short") {
    return OVER_LENGTH_CODE_SET.has(normalized);
  }
  if (state.kind === "slightly_over" || state.kind === "over_hard_max") {
    return UNDER_LENGTH_CODE_SET.has(normalized);
  }
  return false;
}

interface ReconciledLengthResult {
  output: ChapterAcceptanceAssessmentOutput;
  lengthAdjusted: boolean;
  droppedOrDowngradedLengthWork: boolean;
  droppedHighLengthIssue: boolean;
}

function reconcileLengthAssessment(
  output: ChapterAcceptanceAssessmentOutput,
  content: string,
  targetWordCount?: number | null,
  promptConstraintMode: PromptConstraintMode = "strict",
): ReconciledLengthResult {
  // Step 1: Resolve objective chapter length state from actual prose character count.
  const state = resolveObjectiveLengthState(output, content, targetWordCount, promptConstraintMode);
  if (state.kind === "unconstrained") {
    return {
      output,
      lengthAdjusted: false,
      droppedOrDowngradedLengthWork: false,
      droppedHighLengthIssue: false,
    };
  }

  // Step 2: Strip contradictory structured length issues/directives/tags independently.
  // Untagged directives and non-length plot/continuity directives are NEVER discarded.
  let droppedHighLengthIssue = false;
  let blockingIssues = output.blockingIssues.filter((issue) => {
    const drop = isContradictoryLengthCode(issue.code, state);
    if (drop && (issue.severity === "high" || issue.severity === "critical")) {
      droppedHighLengthIssue = true;
    }
    return !drop;
  });
  let repairDirectives = output.repairDirectives.filter((directive) => (
    !directive.issueCode || !isContradictoryLengthCode(directive.issueCode, state)
  ));
  let riskTags = output.riskTags.filter((tag) => !isContradictoryLengthCode(tag, state));

  let droppedOrDowngradedLengthWork = (
    blockingIssues.length !== output.blockingIssues.length
    || repairDirectives.length !== output.repairDirectives.length
    || riskTags.length !== output.riskTags.length
  );
  let repairability = output.repairability;
  let changed = droppedOrDowngradedLengthWork;

  // Step 3: Reconcile length issues, directives, and risk tags for the active objective length band.
  if (state.kind === "over_hard_max") {
    const { actualWordCount, budget } = state;
    changed = true;
    const existingOverIssues = blockingIssues.filter((issue) => isOverLengthIssue(issue));
    const nonOverIssues = blockingIssues.filter((issue) => !isOverLengthIssue(issue));
    const hardEvidence = `正文实际约 ${actualWordCount} 字，已超过字数硬上限 ${budget.hardMaxWordCount} 字（目标 ${budget.targetWordCount} 字，可接受区间 ${budget.softMinWordCount}-${budget.softMaxWordCount} 字）。`;
    const hardFixSuggestion = `保留全部核心事件、人物动作与章末落点，精简冗余铺陈、重复描写与越界延展，将篇幅压缩至 ${budget.softMinWordCount}-${budget.softMaxWordCount} 字。`;
    const hardDirectiveInstruction = `正文实际约 ${actualWordCount} 字，超出硬上限 ${budget.hardMaxWordCount} 字。请在保留本章必达剧情、关键冲突和章末状态的前提下精简冗余描写与过渡，压缩至 ${budget.softMinWordCount}-${budget.softMaxWordCount} 字以内。`;
    if (existingOverIssues.length > 0) {
      const primaryHardIssue = existingOverIssues.find((issue) => normalizeIssueCode(issue.code) === "length_over_hard_max")
        ?? existingOverIssues[0]!;
      const wasHardCode = normalizeIssueCode(primaryHardIssue.code) === "length_over_hard_max";
      const hasCriticalOver = existingOverIssues.some((issue) => issue.severity === "critical");
      const firstOverIndex = blockingIssues.findIndex((issue) => isOverLengthIssue(issue));
      const canonicalHardIssue: AcceptanceIssue = {
        ...primaryHardIssue,
        severity: hasCriticalOver ? "critical" : "high",
        code: "length_over_hard_max",
        evidence: wasHardCode && primaryHardIssue.evidence.trim() ? primaryHardIssue.evidence : hardEvidence,
        fixSuggestion: wasHardCode && primaryHardIssue.fixSuggestion.trim() ? primaryHardIssue.fixSuggestion : hardFixSuggestion,
      };
      const mergedIssues = [...nonOverIssues];
      mergedIssues.splice(Math.min(firstOverIndex, mergedIssues.length), 0, canonicalHardIssue);
      blockingIssues = mergedIssues;
    } else {
      blockingIssues = [
        {
          severity: "high",
          category: "plot",
          code: "length_over_hard_max",
          evidence: hardEvidence,
          fixSuggestion: hardFixSuggestion,
        },
        ...nonOverIssues,
      ];
    }
    const existingOverDirectives = repairDirectives.filter((directive) => isOverLengthDirective(directive));
    const nonLengthDirectives = repairDirectives.filter((directive) => !isLengthDirective(directive));
    const existingHardPatch = existingOverDirectives.find(
      (directive) => directive.mode === "patch" && normalizeIssueCode(directive.issueCode) === "length_over_hard_max",
    );
    const canonicalHardDirective: AcceptanceRepairDirective = existingHardPatch
      ? {
          ...existingHardPatch,
          issueCode: "length_over_hard_max",
          instruction: existingHardPatch.instruction.trim() ? existingHardPatch.instruction : hardDirectiveInstruction,
        }
      : {
          mode: "patch",
          target: "plot",
          issueCode: "length_over_hard_max",
          instruction: hardDirectiveInstruction,
        };
    repairDirectives = [canonicalHardDirective, ...nonLengthDirectives];
    riskTags = riskTags.filter((tag) => normalizeIssueCode(tag) !== "length_over_soft_max");
    if (!riskTags.includes("length_over_hard_max")) {
      riskTags = [...riskTags, "length_over_hard_max"];
    }
    if (repairability === "none") {
      repairability = "patchable_obligation_gap";
    }
  } else if (state.kind === "slightly_over") {
    const { actualWordCount, budget } = state;
    changed = true;
    const existingOverIssues = blockingIssues.filter((issue) => isOverLengthIssue(issue));
    const nonOverIssues = blockingIssues.filter((issue) => !isOverLengthIssue(issue));
    if (existingOverIssues.some((issue) => issue.severity !== "low")) {
      droppedOrDowngradedLengthWork = true;
    }
    if (existingOverIssues.length > 0) {
      const primarySoft = existingOverIssues[0]!;
      blockingIssues = [
        ...nonOverIssues,
        {
          ...primarySoft,
          severity: "low" as const,
          code: "length_over_soft_max",
        },
      ];
    } else {
      blockingIssues = [
        ...nonOverIssues,
        {
          severity: "low",
          category: "plot",
          code: "length_over_soft_max",
          evidence: `正文实际约 ${actualWordCount} 字，已超过软上限 ${budget.softMaxWordCount} 字（目标 ${budget.targetWordCount} 字，硬上限 ${budget.hardMaxWordCount} 字）。`,
          fixSuggestion: `适度收紧冗余描写与对话过渡，使篇幅尽量回到 ${budget.softMinWordCount}-${budget.softMaxWordCount} 字区间。`,
        },
      ];
    }
    const beforeDirectiveCount = repairDirectives.length;
    repairDirectives = repairDirectives.filter((directive) => !isLengthDirective(directive));
    if (repairDirectives.length !== beforeDirectiveCount) {
      droppedOrDowngradedLengthWork = true;
    }
    riskTags = riskTags.filter((tag) => normalizeIssueCode(tag) !== "length_over_hard_max");
    if (!riskTags.includes("length_over_soft_max")) {
      riskTags = [...riskTags, "length_over_soft_max"];
    }
  } else if (state.kind === "severely_short") {
    const { actualWordCount, budget } = state;
    changed = true;
    const existingUnderIssues = blockingIssues.filter((issue) => isUnderLengthIssue(issue));
    const nonUnderIssues = blockingIssues.filter((issue) => !isUnderLengthIssue(issue));
    const underEvidence = `正文实际约 ${actualWordCount} 字，低于可接受字数下限 ${budget.softMinWordCount} 字（目标 ${budget.targetWordCount} 字）。`;
    const underFixSuggestion = `围绕本章已有场景与冲突展开必要动作、感官与对手戏细节，将篇幅补足至 ${budget.softMinWordCount}-${budget.softMaxWordCount} 字。`;
    if (existingUnderIssues.length > 0) {
      const primaryUnder = existingUnderIssues[0]!;
      const hasCriticalUnder = existingUnderIssues.some((issue) => issue.severity === "critical");
      blockingIssues = [
        {
          ...primaryUnder,
          severity: hasCriticalUnder ? "critical" : "high",
          code: primaryUnder.code || "length_under_soft_min",
        },
        ...nonUnderIssues,
      ];
    } else {
      blockingIssues = [
        {
          severity: "high",
          category: "plot",
          code: "length_under_soft_min",
          evidence: underEvidence,
          fixSuggestion: underFixSuggestion,
        },
        ...nonUnderIssues,
      ];
    }
    repairDirectives = repairDirectives.filter((directive) => !isOverLengthDirective(directive));
    if (!repairDirectives.some((directive) => isUnderLengthDirective(directive))) {
      repairDirectives = [
        {
          mode: "patch",
          target: "plot",
          issueCode: "length_under_soft_min",
          instruction: `正文实际约 ${actualWordCount} 字，显著低于目标下限 ${budget.softMinWordCount} 字。请围绕既有场景补足行动过程、阻力交锋与关键细节，扩充至 ${budget.softMinWordCount}-${budget.softMaxWordCount} 字。`,
        },
        ...repairDirectives,
      ];
    }
    if (repairability === "none") {
      repairability = "patchable_obligation_gap";
    }
    if (!riskTags.includes("length_under_soft_min")) {
      riskTags = [...riskTags, "length_under_soft_min"];
    }
  } else if (state.kind === "slightly_short") {
    const { actualWordCount, budget } = state;
    changed = true;
    const existingUnderIssues = blockingIssues.filter((issue) => isUnderLengthIssue(issue));
    const nonUnderIssues = blockingIssues.filter((issue) => !isUnderLengthIssue(issue));
    if (existingUnderIssues.some((issue) => issue.severity !== "low")) {
      droppedOrDowngradedLengthWork = true;
    }
    const underEvidence = `正文实际约 ${actualWordCount} 字，低于可接受字数下限 ${budget.softMinWordCount} 字（目标 ${budget.targetWordCount} 字）。`;
    const underFixSuggestion = `围绕本章已有场景与冲突展开必要动作、感官与对手戏细节，将篇幅补足至 ${budget.softMinWordCount}-${budget.softMaxWordCount} 字。`;
    if (existingUnderIssues.length > 0) {
      const primaryUnder = existingUnderIssues[0]!;
      blockingIssues = [
        {
          ...primaryUnder,
          severity: "low",
          code: primaryUnder.code || "length_under_soft_min",
        },
        ...nonUnderIssues,
      ];
    } else {
      blockingIssues = [
        {
          severity: "low",
          category: "plot",
          code: "length_under_soft_min",
          evidence: underEvidence,
          fixSuggestion: underFixSuggestion,
        },
        ...nonUnderIssues,
      ];
    }
    const beforeDirectiveCount = repairDirectives.length;
    repairDirectives = repairDirectives.filter((directive) => !isLengthDirective(directive));
    if (repairDirectives.length !== beforeDirectiveCount) {
      droppedOrDowngradedLengthWork = true;
    }
    if (!riskTags.includes("length_under_soft_min")) {
      riskTags = [...riskTags, "length_under_soft_min"];
    }
  }

  // Step 4: Align repairability with remaining non-length actionable work.
  // Never override plan_misalignment or independent repair bases.
  const hasRemainingRepairBasis = blockingIssues.some((issue) => issue.severity !== "low")
    || repairDirectives.length > 0
    || (output.missingObligations ?? []).length > 0;
  if (
    droppedOrDowngradedLengthWork
    && !hasRemainingRepairBasis
    && (repairability === "patchable_obligation_gap" || repairability === "rewrite_needed")
  ) {
    repairability = "none";
    changed = true;
  }

  if (!changed) {
    return {
      output,
      lengthAdjusted: false,
      droppedOrDowngradedLengthWork: false,
      droppedHighLengthIssue: false,
    };
  }
  return {
    output: {
      ...output,
      blockingIssues,
      repairDirectives,
      riskTags,
      repairability,
    },
    lengthAdjusted: true,
    droppedOrDowngradedLengthWork,
    droppedHighLengthIssue,
  };
}

export function normalizeAssessment(
  output: ChapterAcceptanceAssessmentOutput,
  content: string,
  targetWordCount?: number | null,
  promptConstraintMode: PromptConstraintMode = "strict",
): ChapterAcceptanceAssessmentOutput {
  const {
    output: reconciled,
    lengthAdjusted,
    droppedOrDowngradedLengthWork,
    droppedHighLengthIssue,
  } = reconcileLengthAssessment(output, content, targetWordCount, promptConstraintMode);
  const score = normalizeScore(reconciled.score);
  const missingObligations = reconciled.missingObligations ?? [];
  const hasHighRisk = reconciled.blockingIssues.some((issue) => issue.severity === "high" || issue.severity === "critical");
  const hasMandatoryLength = reconciled.blockingIssues.some((issue) => isMandatoryLengthIssue(issue));
  const hasActionableBlockingIssue = reconciled.blockingIssues.some((issue) => issue.severity !== "low");
  const hasManualDirective = reconciled.repairDirectives.some((directive) => directive.mode === "manual");
  const hasActionableRepairWork = hasActionableBlockingIssue
    || reconciled.repairDirectives.length > 0
    || missingObligations.length > 0
    || reconciled.repairability === "patchable_obligation_gap"
    || reconciled.repairability === "rewrite_needed";
  let status: ChapterAcceptanceAssessmentOutput["status"] = reconciled.status;
  if (
    (status === "accepted" && (hasHighRisk || hasActionableRepairWork))
    || (status === "continue_with_risk" && hasMandatoryLength)
  ) {
    status = "repairable";
  } else if (status === "accepted" && reconciled.blockingIssues.length > 0) {
    status = "continue_with_risk";
  }
  if (status === "needs_manual_review" && lengthAdjusted && !hasHighRisk && !hasManualDirective && hasActionableRepairWork) {
    status = "repairable";
  } else if (
    status === "needs_manual_review"
    && droppedHighLengthIssue
    && !hasActionableRepairWork
    && reconciled.repairability !== "plan_misalignment"
  ) {
    status = reconciled.blockingIssues.length > 0 ? "continue_with_risk" : "accepted";
  }
  if (status === "repairable" && !hasActionableRepairWork) {
    status = (droppedOrDowngradedLengthWork && reconciled.blockingIssues.length === 0)
      ? "accepted"
      : "continue_with_risk";
  }
  if (reconciled.repairability === "plan_misalignment") {
    status = "needs_manual_review";
  }
  const continuePolicy = status === "needs_manual_review"
    ? "pause"
    : status === "repairable"
      ? "repair_once"
      : (status === "accepted" || (status === "continue_with_risk" && (reconciled.continuePolicy === "pause" || !hasActionableRepairWork)))
        ? "continue"
        : reconciled.continuePolicy;
  const prioritizedBlockingIssues = prioritizeBlockingIssues(reconciled.blockingIssues);
  const prioritizedRepairDirectives = prioritizeRepairDirectives(
    reconciled.repairDirectives,
    reconciled.blockingIssues,
  );
  return {
    ...reconciled,
    status,
    score,
    continuePolicy,
    riskTags: Array.from(new Set(reconciled.riskTags.map((item) => item.trim()).filter(Boolean))),
    blockingIssues: prioritizedBlockingIssues,
    repairDirectives: prioritizedRepairDirectives,
    missingObligations: missingObligations.slice(0, 8),
  };
}

function buildFallbackAssessment(failure: ReturnType<typeof describeAcceptanceFailure>): ChapterAcceptanceAssessmentOutput {
  // Compatibility transport only: unavailable checks have no quality grade and are never published as scores.
  const score = {coherence: 0, repetition: 0, pacing: 0, voice: 0, engagement: 0, overall: 0};
  return {
    status: "continue_with_risk",
    score,
    summary: `${failure.message}保留正文并标记后续复查风险。`,
    blockingIssues: [{
      severity: "medium",
      category: "mode_fit",
      code: "acceptance_gate_unavailable",
      evidence: failure.message,
      fixSuggestion: "保留正文，后续可重新执行章节审校或局部修文。",
    }],
    repairDirectives: [],
    missingObligations: [],
    repairability: "none",
    decisionReason: `${failure.message}本章留作复查风险。`,
    riskTags: ["acceptance_gate_unavailable", failure.code],
    assetSyncRecommendation: {
      priority: "normal",
      reason: "正文已保存，但建议后续补跑章节审校或资产同步。",
      requiresFullPayoffReconcile: false,
    },
    continuePolicy: "continue",
  };
}

export class ChapterAcceptanceAssessmentService {
  async prepareExecution(input: ChapterAcceptanceAssessmentInput): Promise<PreparedAcceptanceExecution> {
    return input.preparedExecution ?? prepareAcceptanceExecution(input);
  }

  async getCacheIdentity(input: ChapterAcceptanceAssessmentInput): Promise<string> {
    if (input.preparedExecution) {
      return input.preparedExecution.cacheIdentity;
    }
    return buildAcceptanceCacheIdentity(input);
  }

  async assess(input: ChapterAcceptanceAssessmentInput): Promise<ChapterAcceptanceAssessmentResult> {
    const retryBudget = currentChapterReviewRetryBudget() ?? createTransientChapterReviewRetryBudget(
      resolveChapterReviewRetryPolicy((await directorIssuePolicyService.getNovelPolicy(input.novelId)).effectivePolicy));
    const scope = input.repairReviewBaseline ? "candidate" : "initial";
    const assessment = await retryBudget.runCheck(scope, () => this.invokeAssessment(input)).catch((error: unknown) => {
      retryBudget.throwIfUnsafe();
      if (error instanceof ReviewRetryPersistenceError) throw error;
      const failure = describeAcceptanceFailure(error);
      console.warn("[chapter-runtime] acceptance unavailable", {
        novelId: input.novelId, chapterId: input.chapterId,
        promptId: chapterAcceptanceAssessmentPrompt.id, promptVersion: chapterAcceptanceAssessmentPrompt.version,
        code: failure.code, reason: failure.message,
      });
      return buildFallbackAssessment(failure);
    });
    await retryBudget.recordResult(scope, !assessment.riskTags.some(tag => tag === "acceptance_gate_unavailable" || tag === "style_review_unavailable"));
    const styleReviewReport = buildAcceptanceStyleReport(input.contextPackage, assessment);
    const controlledAssessment = applyAcceptanceStyleRepairPolicy(input.contextPackage, assessment);
    const promptConstraintMode = resolvePromptConstraintMode(
      input.contextPackage.promptConstraintMode ?? input.contextPackage.chapterWriteContext?.promptConstraintMode,
    );
    const isFreeMode = promptConstraintMode === "free";
    const proseQuality = detectProseQuality(input.content);
    const FREE_MODE_BLOCKING_PROSE_CODES = new Set([
      "prose_ai_self_reference",
      "prose_placeholder_leak",
      "prose_engineering_term_leak",
      "prose_truncation",
      "prose_verbatim_repeat",
    ]);
    const blockingProseFindings = isFreeMode
      ? proseQuality.findings.filter((finding) => FREE_MODE_BLOCKING_PROSE_CODES.has(finding.code))
      : proseQuality.findings;
    const proseIssues = blockingProseFindings.slice(0, 5).map((finding) => ({
      severity: finding.severity,
      category: "voice" as const,
      code: finding.code,
      evidence: `第 ${finding.line} 行：${finding.excerpt}`,
      fixSuggestion: finding.fixSuggestion,
    }));
    const normalizedAssessment = normalizeAssessment({
      ...controlledAssessment,
      blockingIssues: [...controlledAssessment.blockingIssues, ...proseIssues],
      riskTags: [...controlledAssessment.riskTags, ...proseQuality.findings.map((finding) => finding.code)],
    }, input.content, input.targetWordCount, promptConstraintMode);
    const sourceNames = input.contextPackage.adaptationForbiddenSourceProperNouns;
    const normalized = sourceNames?.length ? addAdaptationProperNounAssessment(normalizedAssessment, {
      content: input.content,
      sourceNames,
      writingLanguage: await resolveNovelWritingLanguage({ novelId: input.novelId }),
      ownedNames: [input.novelTitle, ...input.contextPackage.characterRoster.flatMap(({ name, aliases }) => [name, ...(aliases ?? [])])],
    }) : normalizedAssessment;
    const score = normalizeScore(normalized.score);
    const issues = normalized.blockingIssues.map((issue) => ({
      severity: issue.severity,
      category: categoryToReviewIssueCategory(issue.category),
      evidence: issue.evidence,
      fixSuggestion: issue.fixSuggestion,
    })).concat(normalized.missingObligations.map((obligation) => missingObligationToReviewIssue(obligation)));
    const auditReports = input.persist === false
      ? this.buildAcceptanceReports(input, normalized, score)
      : await this.persistAcceptanceReports(input, normalized, score);
    if (input.persist !== false) {
      await openConflictService.syncFromAuditReports({
        novelId: input.novelId,
        chapterId: input.chapterId,
        chapterOrder: input.chapterOrder,
        sourceSnapshotId: null,
        auditReports,
      }).catch((error: unknown) => {
        warnAcceptanceSideEffectFailure("open_conflict_sync", input, error);
        return null;
      });
    }
    return {
      assessment: normalized,
      score,
      issues,
      auditReports,
      styleReviewReport,
      styleSignalScan: buildAcceptanceStyleSignals(input.contextPackage, input.content),
    };
  }

  async persistAssessmentResult(
    input: ChapterAcceptanceAssessmentInput,
    result: ChapterAcceptanceAssessmentResult,
  ): Promise<ChapterAcceptanceAssessmentResult> {
    const auditReports = await this.persistAcceptanceReports(input, result.assessment, result.score);
    await openConflictService.syncFromAuditReports({
      novelId: input.novelId,
      chapterId: input.chapterId,
      chapterOrder: input.chapterOrder,
      sourceSnapshotId: null,
      auditReports,
    }).catch((error: unknown) => {
      warnAcceptanceSideEffectFailure("open_conflict_sync_persist", input, error);
      return null;
    });
    return { ...result, auditReports };
  }

  private async invokeAssessment(input: ChapterAcceptanceAssessmentInput): Promise<ChapterAcceptanceAssessmentOutput> {
    // Unified path: when quality-gate (or callers) pass preparedExecution, reuse frozen
    // messages + resolvedModel with no second prompt render or route resolution.
    if (input.preparedExecution) {
      const prepared = input.preparedExecution;
      const result = await runStructuredPrompt({
        asset: chapterAcceptanceAssessmentPrompt,
        promptInput: prepared.promptInput,
        contextBlocks: prepared.contextBlocks,
        frozenMessages: prepared.messages,
        frozenContext: prepared.context,
        options: {
          provider: prepared.resolvedModel.provider ?? input.provider,
          model: prepared.resolvedModel.model ?? input.model,
          temperature: prepared.resolvedModel.temperature ?? prepared.temperature,
          maxTokens: prepared.resolvedModel.maxTokens,
          automaticMaxTokens: prepared.automaticMaxTokens,
          reasoningEnabled: prepared.resolvedModel.reasoningEnabled,
          reasoningEffort: prepared.resolvedModel.reasoningEffort ?? null,
          baseURL: prepared.resolvedModel.baseURL,
          requestProtocol: prepared.resolvedModel.requestProtocol ?? null,
          structuredStrategy: prepared.resolvedModel.structuredStrategy ?? null,
          novelId: input.novelId,
          chapterId: input.chapterId,
          stage: "chapter_acceptance",
          triggerReason: "chapter_acceptance_assessment",
        },
      });
      return result.output;
    }

    // Direct assess() callers (tests / legacy) still prepare prompt inputs once and let the
    // runner resolve the model on the real send path.
    const prepared = await prepareAcceptancePromptInputs(input);
    const result = await runStructuredPrompt({
      asset: chapterAcceptanceAssessmentPrompt,
      promptInput: prepared.promptInput,
      contextBlocks: prepared.contextBlocks,
      options: {
        provider: input.provider,
        model: input.model,
        temperature: prepared.temperature,
        automaticMaxTokens: prepared.automaticMaxTokens,
        novelId: input.novelId,
        chapterId: input.chapterId,
        stage: "chapter_acceptance",
        triggerReason: "chapter_acceptance_assessment",
      },
    });
    return result.output;
  }

  private async persistAcceptanceReports(
    input: ChapterAcceptanceAssessmentInput,
    assessment: ChapterAcceptanceAssessmentOutput,
    score: QualityScore,
  ): Promise<AuditReport[]> {
    const grouped = new Map<AuditType, AcceptanceIssue[]>();
    for (const issue of assessment.blockingIssues) {
      const auditType = categoryToAuditType(issue.category);
      grouped.set(auditType, [...(grouped.get(auditType) ?? []), issue]);
    }
    if (grouped.size === 0) {
      grouped.set("mode_fit", []);
    }
    const auditTypes = Array.from(grouped.keys());
    const contentHash = hashChapterContent(input.content);
    const overallScore = assessment.riskTags.includes("acceptance_gate_unavailable") ? null : score.overall;
    const legacyScoreJson = JSON.stringify({
      ...(assessment.riskTags.includes("acceptance_gate_unavailable") ? {scoreAvailable: false} : {...score, scoreAvailable: true}),
      contentHash,
      acceptanceStatus: assessment.status,
      continuePolicy: assessment.continuePolicy,
      riskTags: assessment.riskTags,
      assetSyncRecommendation: assessment.assetSyncRecommendation,
      repairDirectives: assessment.repairDirectives,
    });
    const runPersistTx = () => prisma.$transaction(async (tx) => {
      await input.assertExecutionOwnership?.();
      const expectedHash = input.expectedContentHash;
      const currentChapter = await tx.chapter.findFirst({
        where: { id: input.chapterId, novelId: input.novelId },
        select: { content: true },
      });
      const currentChapterHash = currentChapter ? hashChapterContent(currentChapter.content) : null;
      if (!currentChapter || currentChapterHash !== contentHash
        || (expectedHash != null && currentChapterHash !== expectedHash)) {
        await input.assertExecutionOwnership?.();
        throw new ChapterContentVersionConflictError(
          input.chapterId,
          "章节正文版本已变化，已拒绝写入过期验收报告。",
        );
      }
      const existingReports = await tx.auditReport.findMany({
        where: {
          novelId: input.novelId,
          chapterId: input.chapterId,
          auditType: { in: auditTypes },
        },
        include: {
          issues: {
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
      });
      if (existingReports.length === auditTypes.length) {
        const existingByType = new Map(existingReports.map((report) => [report.auditType, report]));
        const allMatch = auditTypes.every((auditType) => {
          const existing = existingByType.get(auditType);
          if (!existing) return false;
          if (
            existing.overallScore !== overallScore
            || existing.summary !== assessment.summary
            || existing.legacyScoreJson !== legacyScoreJson
          ) {
            return false;
          }
          const expectedIssues = grouped.get(auditType) ?? [];
          if (existing.issues.length !== expectedIssues.length) {
            return false;
          }
          return expectedIssues.every((issue, index) => {
            const currentIssue = existing.issues[index];
            const expectedCode = issue.code || `acceptance_${index + 1}`;
            return Boolean(
              currentIssue
              && currentIssue.status === "open"
              && currentIssue.severity === issue.severity
              && currentIssue.code === expectedCode
              && currentIssue.description === issue.evidence
              && currentIssue.evidence === issue.evidence
              && currentIssue.fixSuggestion === issue.fixSuggestion,
            );
          });
        });
        if (allMatch) {
          return existingReports as unknown as AuditReport[];
        }
      }
      await input.assertExecutionOwnership?.();
      await tx.auditReport.deleteMany({
        where: {
          novelId: input.novelId,
          chapterId: input.chapterId,
          auditType: { in: auditTypes },
        },
      });
      const createdReports: AuditReport[] = [];
      for (const auditType of auditTypes) {
        const issues = grouped.get(auditType) ?? [];
        const created = await tx.auditReport.create({
          data: {
            novelId: input.novelId,
            chapterId: input.chapterId,
            auditType,
            overallScore,
            summary: assessment.summary,
            legacyScoreJson,
            issues: {
              create: issues.map((issue, index) => ({
                auditType,
                severity: issue.severity,
                code: issue.code || `acceptance_${index + 1}`,
                description: issue.evidence,
                evidence: issue.evidence,
                fixSuggestion: issue.fixSuggestion,
              })),
            },
          },
          include: {
            issues: {
              orderBy: { createdAt: "asc" },
            },
          },
        });
        createdReports.push(created as unknown as AuditReport);
      }
      return createdReports.reverse();
    });
    if (input.runSerializedWrite) {
      return input.runSerializedWrite(runPersistTx);
    }
    return runPersistTx();
  }

  private buildAcceptanceReports(
    input: ChapterAcceptanceAssessmentInput,
    assessment: ChapterAcceptanceAssessmentOutput,
    score: QualityScore,
  ): AuditReport[] {
    const grouped = new Map<AuditType, AcceptanceIssue[]>();
    for (const issue of assessment.blockingIssues) {
      const auditType = categoryToAuditType(issue.category);
      grouped.set(auditType, [...(grouped.get(auditType) ?? []), issue]);
    }
    if (grouped.size === 0) grouped.set("mode_fit", []);
    const now = new Date().toISOString();
    return Array.from(grouped.entries()).map(([auditType, issues]) => {
      const reportId = `acceptance:${input.chapterId}:${auditType}`;
      return {
        id: reportId,
        novelId: input.novelId,
        chapterId: input.chapterId,
        auditType,
        overallScore: assessment.riskTags.includes("acceptance_gate_unavailable") ? null : score.overall,
        summary: assessment.summary,
        legacyScoreJson: JSON.stringify({
          ...(assessment.riskTags.includes("acceptance_gate_unavailable") ? {scoreAvailable: false} : {...score, scoreAvailable: true}),
          acceptanceStatus: assessment.status,
          continuePolicy: assessment.continuePolicy,
          riskTags: assessment.riskTags,
          assetSyncRecommendation: assessment.assetSyncRecommendation,
          repairDirectives: assessment.repairDirectives,
        }),
        issues: issues.map((issue, index) => ({
          id: `${reportId}:${issue.code || "issue"}:${index + 1}`,
          reportId,
          auditType,
          severity: issue.severity,
          code: issue.code || `acceptance_${index + 1}`,
          description: issue.evidence,
          evidence: issue.evidence,
          fixSuggestion: issue.fixSuggestion,
          status: "open" as const,
          createdAt: now,
          updatedAt: now,
        })),
        createdAt: now,
        updatedAt: now,
      };
    });
  }
}
