import { useEffect, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, Link2, MapPin } from "lucide-react";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import type { FinalFindingCategory } from "@ai-novel/shared/types/director/finalReview/contract";
import type { ReviewFindingResolutionStatus } from "../editing/reviewDraftStorage";
import {
  partitionFindingsForCollapse,
  type FinalFindingCategoryFilter,
  type FinalFindingDisposition,
  type FinalFindingScopeFilter,
  type FinalFindingStatusFilter,
  type FinalReviewFilterState,
  type FinalReviewFindingItem,
  type FinalReviewJumpTarget,
} from "./finalReviewAnnotations";

export function findingCategoryLabel(category: FinalFindingCategory | "uncategorized"): string {
  switch (category) {
    case "continuity":
      return uiI18n.t("finalReviewCategoryContinuity", { ns: "directorNext" });
    case "character":
      return uiI18n.t("finalReviewCategoryCharacter", { ns: "directorNext" });
    case "pacing":
      return uiI18n.t("finalReviewCategoryPacing", { ns: "directorNext" });
    case "repetition":
      return uiI18n.t("finalReviewCategoryRepetition", { ns: "directorNext" });
    case "payoff":
      return uiI18n.t("finalReviewCategoryPayoff", { ns: "directorNext" });
    case "style":
      return uiI18n.t("finalReviewCategoryStyle", { ns: "directorNext" });
    case "other":
      return uiI18n.t("finalReviewCategoryOther", { ns: "directorNext" });
    default:
      return uiI18n.t("finalReviewCategoryUncategorized", { ns: "directorNext" });
  }
}

export function findingDispositionLabel(disposition: FinalFindingDisposition): string {
  switch (disposition) {
    case "accepted":
      return uiI18n.t("finalReviewStatusAccepted", { ns: "directorNext" });
    case "kept":
      return uiI18n.t("finalReviewStatusKept", { ns: "directorNext" });
    case "deferred":
      return uiI18n.t("finalReviewStatusDeferred", { ns: "directorNext" });
    default:
      return uiI18n.t("finalReviewStatusOpen", { ns: "directorNext" });
  }
}

interface Props {
  selectedChapterId: string;
  focusedFindingIndex: number | "all";
  totalIssueCount: number;
  filteredItems: FinalReviewFindingItem[];
  availableCategories: Array<FinalFindingCategory | "uncategorized">;
  availableCharacters: string[];
  filters: FinalReviewFilterState;
  relatedCrossChapter: FinalReviewFindingItem[];
  previousJumpTarget: FinalReviewJumpTarget | null;
  disabled: boolean;
  onFiltersChange: (next: FinalReviewFilterState) => void;
  onSelectFinding: (item: FinalReviewFindingItem, options?: { recordHistory?: boolean }) => void;
  onJumpToParagraph: (paragraphKey: string) => void;
  onSetDisposition: (item: FinalReviewFindingItem, next: ReviewFindingResolutionStatus | "open") => void;
  onReturnPreviousJump: () => void;
}

export function FinalReviewAnnotationsPanel({
  selectedChapterId,
  focusedFindingIndex,
  totalIssueCount,
  filteredItems,
  availableCategories,
  availableCharacters,
  filters,
  relatedCrossChapter,
  previousJumpTarget,
  disabled,
  onFiltersChange,
  onSelectFinding,
  onJumpToParagraph,
  onSetDisposition,
  onReturnPreviousJump,
}: Props) {
  useUiTranslation("directorNext");
  const [showResolved, setShowResolved] = useState(false);

  const { activeItems, resolvedItems } = partitionFindingsForCollapse(filteredItems);
  useEffect(() => {
    if (resolvedItems.length === 0 && showResolved) {
      setShowResolved(false);
    }
  }, [resolvedItems.length, showResolved]);
  const resolvedVisible = filters.status === "resolved" || showResolved;
  const hasActiveFilter =
    filters.category !== "all"
    || filters.characterName !== "all"
    || filters.status !== "all";

  const renderItem = (item: FinalReviewFindingItem) => {
    const isFocused = item.chapterId === selectedChapterId && focusedFindingIndex === item.findingIndex;
    return (
      <div
        key={item.key}
        data-finding-key={item.key}
        data-finding-status={item.disposition}
        className={`space-y-2 border-b border-border/40 px-2.5 py-2.5 transition-colors ${
          isFocused ? "rounded-md bg-primary/[0.07]" : ""
        }`}
      >
        <div className="flex items-start gap-2">
          <input
            type="radio"
            className="mt-1 shrink-0"
            name="final-review-finding"
            checked={isFocused}
            disabled={disabled}
            onChange={() => onSelectFinding(item)}
            aria-label={uiI18n.t("finalReviewParagraphIssue", {
              ns: "directorNext",
              paragraph: item.finding.paragraph,
              problem: item.finding.problem,
            })}
          />
          <div className="min-w-0 flex-1 space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {filters.scope === "all_chapters" ? (
                <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                  {uiI18n.t("finalReviewJumpCrossChapter", {
                    ns: "directorNext",
                    order: item.chapterOrder,
                    paragraph: item.finding.paragraph,
                  })}
                </span>
              ) : null}
              <span className="rounded bg-muted/70 px-1.5 py-0.5 text-foreground/85">
                {findingCategoryLabel(item.category)}
              </span>
              {item.characterNames.map((name) => (
                <span key={name} className="rounded bg-accent/60 px-1.5 py-0.5 text-accent-foreground">
                  {name}
                </span>
              ))}
              {item.crossChapterTag ? (
                <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-primary">
                  <Link2 className="size-3" aria-hidden="true" />
                  {item.crossChapterTag}
                </span>
              ) : null}
              {item.disposition !== "open" ? (
                <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                  {findingDispositionLabel(item.disposition)}
                </span>
              ) : null}
              {item.evidenceStale ? (
                <span className="rounded bg-warning/15 px-1.5 py-0.5 text-warning">
                  {uiI18n.t("finalReviewEvidenceStale", { ns: "directorNext" })}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectFinding(item)}
              className="block w-full text-left font-medium text-foreground hover:text-primary"
            >
              {uiI18n.t("finalReviewParagraphIssue", {
                ns: "directorNext",
                paragraph: item.finding.paragraph,
                problem: item.finding.problem,
              })}
            </button>
            <q className="block text-xs leading-5 text-muted-foreground">{item.finding.quote}</q>
            <p className="text-xs leading-5 text-foreground/85">{item.finding.advice}</p>

            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {item.chapterId === selectedChapterId ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  disabled={disabled}
                  onClick={() => {
                    onSelectFinding(item);
                    onJumpToParagraph(item.paragraphKey);
                  }}
                >
                  <MapPin className="mr-1 size-3" aria-hidden="true" />
                  {uiI18n.t("finalReviewActionJumpParagraph", {
                    ns: "directorNext",
                    paragraph: item.finding.paragraph,
                  })}
                </Button>
              ) : null}
              {item.isResolved ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  disabled={disabled}
                  onClick={() => onSetDisposition(item, "open")}
                >
                  {uiI18n.t("finalReviewActionReopen", { ns: "directorNext" })}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs"
                    disabled={disabled}
                    onClick={() => onSetDisposition(item, "kept")}
                  >
                    {uiI18n.t("finalReviewActionKeepOriginal", { ns: "directorNext" })}
                  </Button>
                  {item.disposition === "deferred" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-xs"
                      disabled={disabled}
                      onClick={() => onSetDisposition(item, "open")}
                    >
                      {uiI18n.t("finalReviewActionReopen", { ns: "directorNext" })}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-xs"
                      disabled={disabled}
                      onClick={() => onSetDisposition(item, "deferred")}
                    >
                      {uiI18n.t("finalReviewActionDefer", { ns: "directorNext" })}
                    </Button>
                  )}
                </>
              )}
            </div>

            {isFocused && relatedCrossChapter.length > 0 ? (
              <div className="mt-1.5 space-y-1 rounded-md bg-muted/40 px-2.5 py-2 text-xs">
                <div className="flex items-center gap-1 font-medium text-foreground/90">
                  <Link2 className="size-3.5 text-primary" aria-hidden="true" />
                  <span>
                    {uiI18n.t("finalReviewRelatedCrossChapter", {
                      ns: "directorNext",
                      length: relatedCrossChapter.length,
                    })}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {relatedCrossChapter.map((related) => (
                    <Button
                      key={related.key}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-xs"
                      disabled={disabled}
                      onClick={() => onSelectFinding(related, { recordHistory: true })}
                    >
                      {uiI18n.t("finalReviewJumpCrossChapter", {
                        ns: "directorNext",
                        order: related.chapterOrder,
                        paragraph: related.finding.paragraph,
                      })}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {previousJumpTarget ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-primary"
          disabled={disabled}
          onClick={onReturnPreviousJump}
        >
          <ArrowLeft className="mr-1 size-3.5" aria-hidden="true" />
          {uiI18n.t("finalReviewReturnPreviousIssue", {
            ns: "directorNext",
            order: previousJumpTarget.chapterOrder,
          })}
        </Button>
      ) : null}

      {totalIssueCount > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/35 px-2.5 py-2 text-xs">
          <div className="inline-flex rounded-md bg-background/80 p-0.5">
            {(["chapter", "all_chapters"] as FinalFindingScopeFilter[]).map((scope) => (
              <button
                key={scope}
                type="button"
                disabled={disabled}
                onClick={() => onFiltersChange({ ...filters, scope })}
                className={`rounded px-2 py-1 text-xs font-medium transition-colors ${
                  filters.scope === scope
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {scope === "chapter"
                  ? uiI18n.t("finalReviewScopeChapter", { ns: "directorNext" })
                  : uiI18n.t("finalReviewScopeAllChapters", {
                    ns: "directorNext",
                    length: totalIssueCount,
                  })}
              </button>
            ))}
          </div>

          {availableCategories.length > 1 || filters.category !== "all" ? (
            <select
              aria-label={uiI18n.t("finalReviewFilterCategoryAll", { ns: "directorNext" })}
              disabled={disabled}
              className="h-7 rounded-md border border-input bg-background px-2 text-xs"
              value={filters.category}
              onChange={(event) => onFiltersChange({
                ...filters,
                category: event.target.value as FinalFindingCategoryFilter,
              })}
            >
              <option value="all">{uiI18n.t("finalReviewFilterCategoryAll", { ns: "directorNext" })}</option>
              {availableCategories.map((category) => (
                <option key={category} value={category}>
                  {findingCategoryLabel(category)}
                </option>
              ))}
            </select>
          ) : null}

          {availableCharacters.length > 0 || filters.characterName !== "all" ? (
            <select
              aria-label={uiI18n.t("finalReviewFilterCharacterAll", { ns: "directorNext" })}
              disabled={disabled}
              className="h-7 rounded-md border border-input bg-background px-2 text-xs"
              value={filters.characterName}
              onChange={(event) => onFiltersChange({
                ...filters,
                characterName: event.target.value,
              })}
            >
              <option value="all">{uiI18n.t("finalReviewFilterCharacterAll", { ns: "directorNext" })}</option>
              {availableCharacters.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : null}

          <select
            aria-label={uiI18n.t("finalReviewFilterStatusAll", { ns: "directorNext" })}
            disabled={disabled}
            className="h-7 rounded-md border border-input bg-background px-2 text-xs"
            value={filters.status}
            onChange={(event) => onFiltersChange({
              ...filters,
              status: event.target.value as FinalFindingStatusFilter,
            })}
          >
            <option value="all">{uiI18n.t("finalReviewFilterStatusAll", { ns: "directorNext" })}</option>
            <option value="open">{uiI18n.t("finalReviewFilterStatusOpen", { ns: "directorNext" })}</option>
            <option value="deferred">{uiI18n.t("finalReviewFilterStatusDeferred", { ns: "directorNext" })}</option>
            <option value="resolved">{uiI18n.t("finalReviewFilterStatusResolved", { ns: "directorNext" })}</option>
          </select>

          {hasActiveFilter ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              disabled={disabled}
              onClick={() => onFiltersChange({
                ...filters,
                category: "all",
                characterName: "all",
                status: "all",
              })}
            >
              {uiI18n.t("finalReviewResetFilters", { ns: "directorNext" })}
            </Button>
          ) : null}
        </div>
      ) : null}

      {filteredItems.length === 0 ? (
        hasActiveFilter ? (
          <p className="text-xs text-muted-foreground">
            {uiI18n.t("finalReviewNoFilteredIssues", { ns: "directorNext" })}
          </p>
        ) : (
          <p className="text-sm">{uiI18n.t("finalReviewNoIssues", { ns: "directorNext" })}</p>
        )
      ) : (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-sm font-medium">
            {uiI18n.t("finalReviewChooseIssue", { ns: "directorNext" })}
          </legend>
          {activeItems.map(renderItem)}

          {resolvedItems.length > 0 ? (
            <div className="pt-2">
              {filters.status !== "resolved" ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setShowResolved((open) => !open)}
                  aria-expanded={resolvedVisible}
                  className="inline-flex items-center gap-1.5 rounded-md bg-muted/45 px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {resolvedVisible ? (
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="size-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {uiI18n.t("finalReviewCollapsedResolvedToggle", {
                      ns: "directorNext",
                      length: resolvedItems.length,
                    })}
                  </span>
                  <span className="text-foreground/70">
                    · {resolvedVisible
                      ? uiI18n.t("finalReviewCollapsedHide", { ns: "directorNext" })
                      : uiI18n.t("finalReviewCollapsedShow", { ns: "directorNext" })}
                  </span>
                </button>
              ) : null}
              {resolvedVisible ? (
                <div className="mt-1.5 space-y-1 opacity-85">
                  {resolvedItems.map(renderItem)}
                </div>
              ) : null}
            </div>
          ) : null}
        </fieldset>
      )}
    </div>
  );
}
