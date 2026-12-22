import type { AuditReport, AuditType, QualityScore, ReviewIssue } from "@ai-novel/shared/types/novel";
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
import { buildAcceptanceCacheIdentity, isAcceptanceStyleReviewEnabled, applyAcceptanceStyleContext, buildAcceptanceStyleReport,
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

function directiveMatchesIssueCategory(
  directive: AcceptanceRepairDirective,
  issue: AcceptanceIssue,
): boolean {
  if (directive.target === "continuity") return issue.category === "continuity";
  if (directive.target === "character") return issue.category === "character";
  if (directive.target === "voice") return issue.category === "voice";
  return issue.category === "plot" || issue.category === "mode_fit";
}

function isMandatoryLengthIssue(issue: AcceptanceIssue): boolean {
  return isLengthIssue(issue) && (issue.severity === "high" || issue.severity === "critical");
}

function buildCharBigrams(text: string): Set<string> {
  const normalized = text.replace(/\s+/g, "").toLowerCase();
  const grams = new Set<string>();
  for (let i = 0; i < normalized.length - 1; i += 1) {
    grams.add(normalized.slice(i, i + 2));
  }
  return grams;
}

function computeBigramOverlap(left: string, right: string): number {
  const leftGrams = buildCharBigrams(left);
  const rightGrams = buildCharBigrams(right);
  if (leftGrams.size === 0 || rightGrams.size === 0) {
    return 0;
  }
  let shared = 0;
  for (const gram of leftGrams) {
    if (rightGrams.has(gram)) {
      shared += 1;
    }
  }
  return shared / Math.min(leftGrams.size, rightGrams.size);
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
  const MAX_DIRECTIVES = 4;
  if (directives.length <= MAX_DIRECTIVES) {
    return directives;
  }

  const issuePool = issues.map((issue, index) => ({
    issue,
    index,
    severityRank: ISSUE_SEVERITY_RANK[issue.severity] ?? 3,
    isLength: isLengthIssue(issue),
    mandatoryLength: isMandatoryLengthIssue(issue),
  }));
  const matchedIssueIndices = new Set<number>();
  const directiveMatchedIssue = new Map<number, typeof issuePool[number]>();

  // Pass 1: exact structured issueCode match (1-to-1).
  directives.forEach((directive, dirIndex) => {
    const normalizedCode = normalizeIssueCode(directive.issueCode);
    if (!normalizedCode) {
      return;
    }
    const match = issuePool.find(
      (entry) => !matchedIssueIndices.has(entry.index) && normalizeIssueCode(entry.issue.code) === normalizedCode,
    );
    if (match) {
      matchedIssueIndices.add(match.index);
      directiveMatchedIssue.set(dirIndex, match);
    }
  });

  // Pass 2: match remaining length directives to remaining length issues.
  directives.forEach((directive, dirIndex) => {
    if (directiveMatchedIssue.has(dirIndex) || !isLengthDirective(directive)) {
      return;
    }
    const match = issuePool.find((entry) => !matchedIssueIndices.has(entry.index) && entry.isLength);
    if (match) {
      matchedIssueIndices.add(match.index);
      directiveMatchedIssue.set(dirIndex, match);
    }
  });

  // Pass 3: pair remaining non-length directives to same-category issues 1-to-1
  // using text overlap between directive.instruction and issue evidence/fixSuggestion,
  // falling back to positional order within the same category so medium directives
  // never inherit a sibling critical issue's priority.
  const unmatchedByCategory = new Map<string, number[]>();
  directives.forEach((directive, dirIndex) => {
    if (directiveMatchedIssue.has(dirIndex) || isLengthDirective(directive)) {
      return;
    }
    const bucket = directive.target;
    const list = unmatchedByCategory.get(bucket) ?? [];
    list.push(dirIndex);
    unmatchedByCategory.set(bucket, list);
  });

  for (const dirIndices of unmatchedByCategory.values()) {
    const sampleDirective = directives[dirIndices[0]!]!;
    const candidates = issuePool.filter(
      (entry) => !matchedIssueIndices.has(entry.index)
        && !entry.isLength
        && directiveMatchesIssueCategory(sampleDirective, entry.issue),
    );
    // Greedy best overlap first (threshold >= 0.15) to align directive <-> its own issue.
    const scoredPairs: Array<{ dirIndex: number; entry: typeof issuePool[number]; overlap: number }> = [];
    for (const dirIndex of dirIndices) {
      const instruction = directives[dirIndex]!.instruction;
      for (const entry of candidates) {
        const overlap = Math.max(
          computeBigramOverlap(instruction, entry.issue.fixSuggestion),
          computeBigramOverlap(instruction, entry.issue.evidence),
        );
        if (overlap >= 0.15) {
          scoredPairs.push({ dirIndex, entry, overlap });
        }
      }
    }
    scoredPairs.sort((left, right) => right.overlap - left.overlap || left.dirIndex - right.dirIndex);
    for (const pair of scoredPairs) {
      if (directiveMatchedIssue.has(pair.dirIndex) || matchedIssueIndices.has(pair.entry.index)) {
        continue;
      }
      matchedIssueIndices.add(pair.entry.index);
      directiveMatchedIssue.set(pair.dirIndex, pair.entry);
    }

    // Positional 1-to-1 fallback for still-unmatched directives in this category.
    const remainingDirs = dirIndices.filter((dirIndex) => !directiveMatchedIssue.has(dirIndex));
    const remainingCandidates = candidates.filter((entry) => !matchedIssueIndices.has(entry.index));
    for (let i = 0; i < Math.min(remainingDirs.length, remainingCandidates.length); i += 1) {
      const dirIndex = remainingDirs[i]!;
      const entry = remainingCandidates[i]!;
      matchedIssueIndices.add(entry.index);
      directiveMatchedIssue.set(dirIndex, entry);
    }
  }

  const hasMandatoryLengthIssue = issuePool.some((entry) => entry.mandatoryLength);
  const scored = directives.map((directive, index) => {
    const lengthDir = isLengthDirective(directive);
    const matched = directiveMatchedIssue.get(index);
    const severityRank = matched
      ? matched.severityRank
      : (lengthDir && hasMandatoryLengthIssue ? 1 : 2);
    const mandatoryLength = lengthDir && (matched?.mandatoryLength || hasMandatoryLengthIssue);
    return {
      directive,
      index,
      severityRank,
      lengthRank: lengthDir ? 1 : 0,
      mandatoryLength,
    };
  }).sort((left, right) => (
    left.severityRank - right.severityRank
    || left.lengthRank - right.lengthRank
    || left.index - right.index
  ));

  let selected = scored.slice(0, MAX_DIRECTIVES);
  const mandatoryLengthDir = scored.find((entry) => entry.mandatoryLength);
  if (
    mandatoryLengthDir
    && !selected.includes(mandatoryLengthDir)
    && selected.filter((entry) => entry.severityRank === 0).length < MAX_DIRECTIVES
  ) {
    selected = [...selected.slice(0, MAX_DIRECTIVES - 1), mandatoryLengthDir];
  }
  return selected.map((entry) => entry.directive);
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

const STALE_UNTAGGED_LENGTH_DROP_TERMS = [
  "目标字数",
  "目标长度",
  "字数不足",
  "字数偏短",
  "字数超",
  "word count",
  "target length",
];

function shouldDropStaleLengthDirective(directive: AcceptanceRepairDirective): boolean {
  if (isLengthDirective(directive)) {
    return true;
  }
  if (directive.issueCode || directive.target !== "plot") {
    return false;
  }
  const normalized = directive.instruction.toLowerCase();
  return STALE_UNTAGGED_LENGTH_DROP_TERMS.some((term) => normalized.includes(term));
}

function shouldDropLengthIssue(input: {
  issue: AcceptanceIssue;
  actualWordCount: number;
  minWordCount: number | null;
  maxWordCount: number | null;
}): boolean {
  if (input.minWordCount != null && input.actualWordCount >= input.minWordCount && isUnderLengthIssue(input.issue)) {
    return true;
  }
  if (input.maxWordCount != null && input.actualWordCount <= input.maxWordCount && isOverLengthIssue(input.issue)) {
    return true;
  }
  return false;
}

function reconcileLengthAssessment(
  output: ChapterAcceptanceAssessmentOutput,
  content: string,
  targetWordCount?: number | null,
): ChapterAcceptanceAssessmentOutput {
  const budget = resolveLengthBudgetContract(targetWordCount);
  const range = resolveTargetWordRange(targetWordCount);
  if (range.minWordCount == null && range.maxWordCount == null) {
    return output;
  }
  const actualWordCount = countChapterCharacters(content);
  const filteredBlockingIssues = output.blockingIssues.filter((issue) => !shouldDropLengthIssue({
    issue,
    actualWordCount,
    minWordCount: range.minWordCount,
    maxWordCount: range.maxWordCount,
  }));
  const droppedStaleLength = filteredBlockingIssues.length !== output.blockingIssues.length;
  let blockingIssues = filteredBlockingIssues;
  let repairDirectives = droppedStaleLength
    ? output.repairDirectives.filter((directive) => !shouldDropStaleLengthDirective(directive))
    : [...output.repairDirectives];
  let riskTags = droppedStaleLength
    ? output.riskTags.filter((tag) => !isLengthRiskTag(tag))
    : [...output.riskTags];
  let repairability = output.repairability;
  let changed = droppedStaleLength;

  if (budget && !output.riskTags.includes("acceptance_gate_unavailable")) {
    if (actualWordCount > budget.hardMaxWordCount) {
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
      // Only upgrade/deduplicate directives explicitly tagged with an over-length issueCode;
      // never rewrite untagged plot directives that merely mention words like "篇幅".
      const existingOverDirectives = repairDirectives.filter((directive) => isOverLengthDirective(directive));
      const nonOverDirectives = repairDirectives.filter((directive) => !isOverLengthDirective(directive));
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
      repairDirectives = [canonicalHardDirective, ...nonOverDirectives];
      riskTags = riskTags.filter((tag) => normalizeIssueCode(tag) !== "length_over_soft_max");
      if (!riskTags.includes("length_over_hard_max")) {
        riskTags = [...riskTags, "length_over_hard_max"];
      }
      if (repairability === "none") {
        repairability = "patchable_obligation_gap";
      }
    } else if (actualWordCount > budget.softMaxWordCount) {
      changed = true;
      const existingOverIssues = blockingIssues.filter((issue) => isOverLengthIssue(issue));
      const nonOverIssues = blockingIssues.filter((issue) => !isOverLengthIssue(issue));
      const hadOnlyOverLengthIssues = existingOverIssues.length > 0 && nonOverIssues.length === 0;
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
      repairDirectives = hadOnlyOverLengthIssues && (output.missingObligations ?? []).length === 0
        ? []
        : repairDirectives.filter((directive) => !isOverLengthDirective(directive));
      if (
        (repairability === "patchable_obligation_gap" || repairability === "rewrite_needed")
        && !blockingIssues.some((issue) => issue.severity !== "low")
        && repairDirectives.length === 0
        && (output.missingObligations ?? []).length === 0
      ) {
        repairability = "none";
      }
      riskTags = riskTags.filter((tag) => normalizeIssueCode(tag) !== "length_over_hard_max");
      if (!riskTags.includes("length_over_soft_max")) {
        riskTags = [...riskTags, "length_over_soft_max"];
      }
    } else if (actualWordCount < budget.softMinWordCount) {
      changed = true;
      const severelyShort = actualWordCount < Math.floor(budget.targetWordCount * 0.7);
      const existingUnderIssues = blockingIssues.filter((issue) => isUnderLengthIssue(issue));
      const nonUnderIssues = blockingIssues.filter((issue) => !isUnderLengthIssue(issue));
      const hadOnlyUnderLengthIssues = existingUnderIssues.length > 0 && nonUnderIssues.length === 0;
      const underEvidence = `正文实际约 ${actualWordCount} 字，低于可接受字数下限 ${budget.softMinWordCount} 字（目标 ${budget.targetWordCount} 字）。`;
      const underFixSuggestion = `围绕本章已有场景与冲突展开必要动作、感官与对手戏细节，将篇幅补足至 ${budget.softMinWordCount}-${budget.softMaxWordCount} 字。`;
      if (existingUnderIssues.length > 0) {
        const primaryUnder = existingUnderIssues[0]!;
        const hasCriticalUnder = existingUnderIssues.some((issue) => issue.severity === "critical");
        blockingIssues = [
          {
            ...primaryUnder,
            severity: severelyShort ? (hasCriticalUnder ? "critical" : "high") : "low",
            code: primaryUnder.code || "length_under_soft_min",
          },
          ...nonUnderIssues,
        ];
      } else {
        blockingIssues = [
          {
            severity: severelyShort ? "high" : "low",
            category: "plot",
            code: "length_under_soft_min",
            evidence: underEvidence,
            fixSuggestion: underFixSuggestion,
          },
          ...nonUnderIssues,
        ];
      }
      if (severelyShort) {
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
      } else {
        repairDirectives = hadOnlyUnderLengthIssues && (output.missingObligations ?? []).length === 0
          ? []
          : repairDirectives.filter((directive) => !isUnderLengthDirective(directive));
        if (
          (repairability === "patchable_obligation_gap" || repairability === "rewrite_needed")
          && !blockingIssues.some((issue) => issue.severity !== "low")
          && repairDirectives.length === 0
          && (output.missingObligations ?? []).length === 0
        ) {
          repairability = "none";
        }
      }
      if (!riskTags.includes("length_under_soft_min")) {
        riskTags = [...riskTags, "length_under_soft_min"];
      }
    }
  }

  if (!changed) {
    return output;
  }
  return {
    ...output,
    blockingIssues,
    repairDirectives,
    riskTags,
    repairability,
  };
}

export function normalizeAssessment(
  output: ChapterAcceptanceAssessmentOutput,
  content: string,
  targetWordCount?: number | null,
): ChapterAcceptanceAssessmentOutput {
  const reconciled = reconcileLengthAssessment(output, content, targetWordCount);
  const score = normalizeScore(reconciled.score);
  const missingObligations = reconciled.missingObligations ?? [];
  const hasHighRisk = reconciled.blockingIssues.some((issue) => issue.severity === "high" || issue.severity === "critical");
  const hasMandatoryLength = reconciled.blockingIssues.some((issue) => isMandatoryLengthIssue(issue));
  const hasActionableBlockingIssue = reconciled.blockingIssues.some((issue) => issue.severity !== "low");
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
  if (status === "needs_manual_review" && reconciled !== output && !hasHighRisk && hasActionableRepairWork) {
    status = "repairable";
  }
  if (status === "repairable" && !hasActionableRepairWork) {
    status = "continue_with_risk";
  }
  if (reconciled.repairability === "plan_misalignment") {
    status = "needs_manual_review";
  }
  const continuePolicy = status === "needs_manual_review"
    ? "pause"
    : status === "repairable"
      ? "repair_once"
      : status === "continue_with_risk" && (reconciled.continuePolicy === "pause" || !hasActionableRepairWork)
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
  async getCacheIdentity(input: ChapterAcceptanceAssessmentInput): Promise<string> {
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
    const proseQuality = detectProseQuality(input.content);
    const proseIssues = proseQuality.findings.slice(0, 5).map((finding) => ({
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
    }, input.content, input.targetWordCount);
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
      }).catch(() => null);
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
    }).catch(() => null);
    return { ...result, auditReports };
  }

  private async invokeAssessment(input: ChapterAcceptanceAssessmentInput): Promise<ChapterAcceptanceAssessmentOutput> {
    const fallbackBlocks = input.contextPackage.chapterReviewContext
      ? buildChapterReviewContextBlocks(input.contextPackage.chapterReviewContext)
      : [];
    const resolvedContext = await resolvePromptContextBlocksForAsset({
      asset: chapterAcceptanceAssessmentPrompt,
      executionContext: {
        entrypoint: "chapter_pipeline",
        novelId: input.novelId,
        chapterId: input.chapterId,
        metadata: {
          chapterReviewContext: input.contextPackage.chapterReviewContext,
        },
      },
      fallbackBlocks: applyAcceptanceStyleContext(input.contextPackage, fallbackBlocks),
    });
    const result = await runStructuredPrompt({
      asset: chapterAcceptanceAssessmentPrompt,
      promptInput: {
        novelTitle: input.novelTitle,
        chapterOrder: input.chapterOrder,
        chapterTitle: input.chapterTitle,
        targetWordCount: input.targetWordCount ?? null,
        content: input.content,
        previousChapterContent: input.contextPackage.previousChapterContent,
        styleReviewEnabled: isAcceptanceStyleReviewEnabled(input.contextPackage),
        styleRuleIds: getAcceptanceStyleRuleIds(input.contextPackage),
        expectedNarrativePov: getAcceptanceNarrativePov(input.contextPackage),
        repairReviewBaseline: input.repairReviewBaseline,
        styleRewriteBaseline: input.styleRewriteBaseline,
        styleSignals: buildAcceptanceStyleSignals(input.contextPackage, input.content),
      },
      contextBlocks: applyAcceptanceStyleContext(input.contextPackage, resolvedContext.blocks),
      options: {
        provider: input.provider,
        model: input.model,
        temperature: Math.min(input.temperature ?? 0.2, 0.35),
        maxTokens: resolveChapterAcceptanceOutputTokens(input),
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
    await prisma.$transaction(async (tx) => {
      await tx.auditReport.deleteMany({
        where: {
          novelId: input.novelId,
          chapterId: input.chapterId,
          auditType: { in: auditTypes },
        },
      });
      for (const auditType of auditTypes) {
        const issues = grouped.get(auditType) ?? [];
        await tx.auditReport.create({
          data: {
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
        });
      }
    });
    return prisma.auditReport.findMany({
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
    }) as unknown as Promise<AuditReport[]>;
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
