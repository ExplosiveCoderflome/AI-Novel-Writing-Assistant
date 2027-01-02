import { useTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import type { ReviewIssue } from "@ai-novel/shared/types/novel";
import type { Disposition, NotebookSnapshot } from "./reviewNotebook";

export const categoryLabels = {
  coherence: "focusedReviewCategoryCoherence",
  repetition: "focusedReviewCategoryRepetition",
  pacing: "focusedReviewCategoryPacing",
  voice: "focusedReviewCategoryVoice",
  engagement: "focusedReviewCategoryEngagement",
  logic: "focusedReviewCategoryLogic",
} as const;
const states = {
  pending: "focusedReviewPending",
  deferred: "focusedReviewDeferred",
  kept: "focusedReviewKept",
  accepted: "focusedReviewAccepted",
} as const;

export function ReviewStorageNotice({ notebook }: { notebook: NotebookSnapshot }) {
  const { t } = useTranslation("chapterEditor");
  const { record, warning, saved } = notebook;
  if (!warning) {
    return <p className="text-xs leading-5 text-muted-foreground">
      {saved ? t("focusedReviewSavedHere") : t("focusedReviewLocalOnly")}
    </p>;
  }
  const copy = [record.instruction, record.report?.request, ...(record.report?.issues ?? []).map((issue, index) => [
    t(states[record.progress[index].status]), issue.evidence, issue.evidenceQuote,
    issue.fixSuggestion, record.progress[index].note,
  ].filter(Boolean).join("\n"))].filter(Boolean).join("\n\n");
  return <div className="space-y-2 rounded-md bg-muted px-3 py-2 text-xs leading-5">
    <p role="alert">{warning === "changed" ? t("focusedReviewConflict") : t("focusedReviewStorageFailed")}</p>
    {copy ? <details>
      <summary className="cursor-pointer text-primary">{t("focusedReviewCopy")}</summary>
      <textarea readOnly rows={5} onFocus={(event) => event.target.select()} value={copy}
        aria-label={t("focusedReviewCopy")} className="mt-1 w-full resize-y rounded-md border border-input bg-background px-2 py-1.5" />
    </details> : null}
  </div>;
}

export function ReviewFilters(props: {
  issues: ReviewIssue[];
  status: string; category: string;
  onStatus: (value: string) => void;
  onCategory: (value: string) => void;
}) {
  const { t } = useTranslation("chapterEditor");
  const categories = Array.from(new Set(props.issues.map((issue) => issue.category)));
  return <div className="flex flex-wrap gap-2">
    <Select size="sm" className="min-w-28 flex-1" aria-label={t("focusedReviewFilterStatus")}
      value={props.status} onValueChange={props.onStatus} options={[
        { value: "open", label: t("focusedReviewOpenItems") },
        { value: "all", label: t("focusedReviewAll") },
        ...Object.entries(states).map(([value, key]) => ({ value, label: t(key) })),
      ]} />
    {categories.length > 1 ? <Select size="sm" className="min-w-28 flex-1" aria-label={t("focusedReviewFilterCategory")}
      value={props.category} onValueChange={props.onCategory} options={[
        { value: "all", label: t("focusedReviewAllCategories") },
        ...categories.map((value) => ({ value, label: t(categoryLabels[value]) })),
      ]} /> : null}
  </div>;
}

export function ReviewDisposition(props: {
  status: Disposition;
  disabled?: boolean;
  stale?: boolean;
  onMark: (status: Disposition) => void;
}) {
  const { t } = useTranslation("chapterEditor");
  const closed = props.status === "kept" || props.status === "accepted";
  return <div className="flex flex-wrap items-center gap-1">
    <span className="mr-auto text-muted-foreground">{t(states[props.status])}</span>
    {!props.stale && !closed ? <Button size="sm" variant="ghost" disabled={props.disabled}
      onClick={() => props.onMark("kept")}>{t("focusedReviewKeep")}</Button> : null}
    {!props.stale ? <Button size="sm" variant="ghost" disabled={props.disabled}
      onClick={() => props.onMark(props.status === "pending" ? "deferred" : "pending")}>
      {props.status === "pending" ? t("focusedReviewDefer") : t("focusedReviewReopen")}
    </Button> : null}
  </div>;
}
