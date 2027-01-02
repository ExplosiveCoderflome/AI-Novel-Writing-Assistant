import type { QueryClient } from "@tanstack/react-query";
import { HUMAN_STYLE_ISSUE_TAGS, type HumanStyleIssueTag } from "@ai-novel/shared/types/styleEngine";
import { createPersonalAuthorPreference } from "@/api/authorMemory";
import { queryKeys } from "@/api/queryKeys";
import { createAntiAiRuleFromFeedback } from "@/api/styleEngine";
import { toast } from "@/components/ui/toast";
import { feedbackFromResponse, i18n as uiI18n, presentErrorMessage, presentUiFeedback } from "@/i18n";

const MAX_ANTI_AI_PATTERN_LENGTH = 260;
const MAX_ANTI_AI_NOTE_LENGTH = 240;

function compactFeedbackText(raw: string, maxLength: number): string {
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1)}…`;
}

function resolveTagLabels(issueTags: ReadonlyArray<HumanStyleIssueTag>): string[] {
  const labelMap = new Map(HUMAN_STYLE_ISSUE_TAGS.map((item) => [item.key, item.label]));
  return Array.from(new Set(
    issueTags
      .map((tag) => labelMap.get(tag))
      .filter((label): label is string => Boolean(label)),
  ));
}

/**
 * Converts author-marked disliked prose feedback into a sanitized, excerpt-free personal memory
 * statement so private manuscript text is never copied across novels.
 */
export function buildSanitizedPersonalMemoryFromFeedback(input: {
  issueTags?: ReadonlyArray<HumanStyleIssueTag>;
  feedbackNote?: string | null;
  preferred?: string | null;
}): { title: string; ruleStatement: string } {
  const tagLabels = resolveTagLabels(input.issueTags ?? []);
  const note = input.feedbackNote?.trim() ?? "";
  const preferred = input.preferred?.trim() ?? "";
  const combinedNote = [...tagLabels, ...(note ? [note] : [])].join(" · ");

  let ruleStatement = "";
  if (preferred) {
    ruleStatement = combinedNote && !preferred.includes(combinedNote)
      ? `${combinedNote}：${preferred}`
      : preferred;
  } else if (note) {
    ruleStatement = tagLabels.length > 0
      ? `写作时避开${tagLabels.join("、")}：${note}`
      : note;
  } else if (tagLabels.length > 0) {
    ruleStatement = `写作与改稿时避开${tagLabels.join("、")}，优先用具体动作、自然对话与细节推进。`;
  } else {
    ruleStatement = "写作与改稿时避开模板化表达，优先用具体动作与自然口语。";
  }

  const titleSource = note || tagLabels.join("、") || ruleStatement;
  const title = titleSource.length <= 24 ? titleSource : `${titleSource.slice(0, 23).trim()}…`;
  return { title, ruleStatement };
}

export async function promoteMarkedProseFeedback(input: {
  queryClient: QueryClient;
  novelId: string;
  novelTitle?: string | null;
  excerpt: string;
  issueTags: ReadonlyArray<HumanStyleIssueTag>;
  feedbackNote?: string;
  preferred?: string;
  alsoAddAntiAiRule?: boolean;
  alsoSavePersonalMemory?: boolean;
}): Promise<void> {
  const tagLabels = resolveTagLabels(input.issueTags);
  const noteParts = [...tagLabels, ...(input.feedbackNote?.trim() ? [input.feedbackNote.trim()] : [])];
  const note = noteParts.join(" · ") || undefined;

  if (input.alsoAddAntiAiRule) {
    try {
      const response = await createAntiAiRuleFromFeedback({
        aiPattern: compactFeedbackText(input.excerpt, MAX_ANTI_AI_PATTERN_LENGTH),
        preferred: input.preferred,
        note: note ? compactFeedbackText(note, MAX_ANTI_AI_NOTE_LENGTH) : undefined,
        globalBaselineEnabled: true,
      });
      if (!response.success) {
        throw new Error(response.error || uiI18n.t("readerStudio.preferences.antiAiRuleFailed", { ns: "directorNext" }));
      }
      await Promise.all([
        input.queryClient.invalidateQueries({ queryKey: queryKeys.styleEngine.antiAiRules }),
        input.queryClient.invalidateQueries({ queryKey: ["style-engine", "anti-ai-rules", "effective"] }),
      ]);
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "directorNext:readerStudio.preferences.antiAiRuleAdded" })));
    } catch (error) {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("readerStudio.preferences.antiAiRuleFailed", { ns: "directorNext" }));
    }
  }

  if (input.alsoSavePersonalMemory) {
    try {
      const { title, ruleStatement } = buildSanitizedPersonalMemoryFromFeedback({
        issueTags: input.issueTags,
        feedbackNote: input.feedbackNote,
        preferred: input.preferred,
      });
      const response = await createPersonalAuthorPreference({
        dimension: "language",
        memoryKind: "craft",
        title,
        ruleStatement,
        source: "promoted_from_novel",
        sourceNovelId: input.novelId,
        sourceNovelTitle: input.novelTitle ?? null,
      });
      if (!response.success) {
        throw new Error(response.error || uiI18n.t("readerStudio.preferences.runError", { ns: "directorNext" }));
      }
      await Promise.all([
        input.queryClient.invalidateQueries({ queryKey: queryKeys.authorMemory }),
        input.queryClient.invalidateQueries({ queryKey: ["novel-v1-preferences", input.novelId] }),
      ]);
      toast.success(uiI18n.t("readerStudio.preferences.promotedToPersonalToast", { ns: "directorNext" }));
    } catch (error) {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("readerStudio.preferences.runError", { ns: "directorNext" }));
    }
  }
}
