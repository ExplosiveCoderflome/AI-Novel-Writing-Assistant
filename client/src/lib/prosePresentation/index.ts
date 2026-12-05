import {i18n} from "@/i18n";
import type {ChapterAuthorProvenance} from "@ai-novel/shared/types/novel";
const issueLabels={
  "ai_taste": "proseFormulaicAiStyle",
  "padded_filler": "proseTooMuchFiller",
  "off_voice": "proseCharacterVoiceMismatch",
  "pacing_flat": "proseVagueDetails"
} as const;
const issueHints={
  "ai_taste": "proseClichSExplainedEmotionsStiffTranslatedProseOr",
  "padded_filler": "prosePaddedTransitionsRepeatedEmotionalExplanationsOrActionsThat",
  "off_voice": "proseDialogueOrReactionsDoNotFitTheCharacter",
  "pacing_flat": "proseAbstractConclusionsWithoutConcreteActionsObjectsOrSensory"
} as const;
const provenanceLabels={
  "human_locked": "proseManuallyLocked",
  "human_edited": "proseManuallyEdited",
  "ai_generated": "proseAiGenerated"
} as const;
const provenanceHints={
  "human_locked": "proseThisChapterIsFinalizedAndLockedAutomaticWritinga49830",
  "human_edited": "proseThisChapterContainsManualEditsAutomaticWritingWill",
  "ai_generated": "proseThisVersionWasGeneratedByAiEditIt"
} as const;
type Issue={key:string;label:string;hint:string};
/** UI copy only; the shared tag catalog continues to supply AI request text. */
export function humanStyleIssueLabel(issue: Issue): string {
 return Object.hasOwn(issueLabels,issue.key)?i18n.t(issueLabels[issue.key as keyof typeof issueLabels],{ns:"directorNext"}):issue.label;
}
export function humanStyleIssueHint(issue: Issue): string {
 return Object.hasOwn(issueHints,issue.key)?i18n.t(issueHints[issue.key as keyof typeof issueHints],{ns:"directorNext"}):issue.hint;
}
export function provenanceLabel(value: ChapterAuthorProvenance|null): string|null {
 return value && Object.hasOwn(provenanceLabels,value)?i18n.t(provenanceLabels[value],{ns:"directorNext"}):null;
}
export function provenanceHint(value: ChapterAuthorProvenance|null): string|null {
 return value && Object.hasOwn(provenanceHints,value)?i18n.t(provenanceHints[value],{ns:"directorNext"}):null;
}
