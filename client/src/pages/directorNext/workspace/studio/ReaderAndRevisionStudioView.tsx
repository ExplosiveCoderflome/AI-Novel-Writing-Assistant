import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { BookGoalChangeImpactPreview } from "@ai-novel/shared/types/novel";
import { getNovelConfirmedUnderstanding, previewNovelGoalChangeImpact } from "@/api/novel";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";
import { readableChapter, type WorkspaceBook } from "../model";
import { ReaderCurveSection, type ReaderQuoteLocateRequest } from "./ReaderCurveSection";
import { SecondDraftSection } from "./SecondDraftSection";
import { AuthorPreferenceSection } from "./AuthorPreferenceSection";
import { StoryBranchingSection } from "./StoryBranchingSection";
import { ManuscriptReviewPanel } from "./ManuscriptReviewPanel";
import { BookLearningSection } from "./BookLearningSection";

type StudioTab = "reader" | "second_draft" | "focused_review" | "learning" | "preferences" | "branching";

interface ReaderAndRevisionStudioViewProps {
  book: WorkspaceBook;
  preview?: boolean;
  onHandoffToBookEdit?: (prompt: string) => void;
  onLocateQuote?: (request: ReaderQuoteLocateRequest) => void;
  onChapterContentUpdated?: () => Promise<void> | void;
  initialStudioRequest?: {
    tab: StudioTab;
    branchingPrefill?: {
      forkAfterChapterOrder: number;
      authorQuestion: string;
      nonce: number;
    };
    nonce: number;
  } | null;
  onConsumeStudioRequest?: (nonce: number) => void;
}

export function ReaderAndRevisionStudioView({
  book,
  preview = false,
  onHandoffToBookEdit,
  onLocateQuote,
  onChapterContentUpdated,
  initialStudioRequest = null,
  onConsumeStudioRequest,
}: ReaderAndRevisionStudioViewProps) {
  const { t } = useTranslation("directorNext");
  const [activeTab, setActiveTab] = useState<StudioTab>(() => initialStudioRequest?.tab ?? "reader");
  const [visitedTabs, setVisitedTabs] = useState<Set<StudioTab>>(() => new Set([initialStudioRequest?.tab ?? "reader"]));
  const [branchingPrefill, setBranchingPrefill] = useState<{
    forkAfterChapterOrder: number;
    authorQuestion: string;
    nonce: number;
  } | null>(() => initialStudioRequest?.branchingPrefill ?? null);
  const [readerRangePrefill, setReaderRangePrefill] = useState<{
    fromChapterOrder: number;
    toChapterOrder: number;
    nonce: number;
  } | null>(null);

  useEffect(() => {
    if (!initialStudioRequest) return;
    setActiveTab(initialStudioRequest.tab);
    setVisitedTabs((prev) => {
      if (prev.has(initialStudioRequest.tab)) return prev;
      const next = new Set(prev);
      next.add(initialStudioRequest.tab);
      return next;
    });
    setBranchingPrefill(initialStudioRequest.branchingPrefill ?? null);
    onConsumeStudioRequest?.(initialStudioRequest.nonce);
  }, [initialStudioRequest?.nonce]);

  const selectTab = (tab: StudioTab) => {
    setActiveTab(tab);
    setVisitedTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  };

  const readableChapters = useMemo(
    () => book.chapters.filter((chapter) => readableChapter(chapter)).sort((a, b) => a.order - b.order),
    [book.chapters],
  );
  const maxReadableChapterOrder = useMemo(() => {
    let maxOrder = 0;
    for (const ch of readableChapters) {
      if (ch.order > maxOrder) {
        maxOrder = ch.order;
      }
    }
    return maxOrder;
  }, [readableChapters]);
  const [asOfChapter, setAsOfChapter] = useState<number | "latest">("latest");
  const [goalEnding, setGoalEnding] = useState("");
  const [goalConflict, setGoalConflict] = useState("");
  const [goalStyle, setGoalStyle] = useState("");
  const [goalForbidden, setGoalForbidden] = useState("");
  const [goalTouched, setGoalTouched] = useState({
    ending: false,
    conflict: false,
    style: false,
    forbidden: false,
  });
  const [goalPreview, setGoalPreview] = useState<BookGoalChangeImpactPreview | null>(null);

  const understandingQuery = useQuery({
    queryKey: ["novel-v1-understanding", book.novel.id, asOfChapter],
    queryFn: async () => {
      const response = await getNovelConfirmedUnderstanding(
        book.novel.id,
        asOfChapter === "latest" ? undefined : { asOfChapter },
      );
      return response.data ?? null;
    },
    enabled: Boolean(book.novel.id) && !preview,
  });

  const understanding = understandingQuery.data;

  const goalPreviewMutation = useMutation({
    mutationFn: async () => {
      const nextForbiddenDirections = goalForbidden
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean);
      const payload = {
        ...(goalTouched.ending ? { nextEndingDirection: goalEnding.trim() } : {}),
        ...(goalTouched.conflict ? { nextCoreConflict: goalConflict.trim() } : {}),
        ...(goalTouched.style ? { nextStyleTone: goalStyle.trim() } : {}),
        ...(goalTouched.forbidden ? { nextForbiddenDirections } : {}),
      };
      if (Object.keys(payload).length === 0) {
        throw new Error(t("readerStudio.goalPreviewNeedInput"));
      }
      const response = await previewNovelGoalChangeImpact(book.novel.id, payload);
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.goalPreviewError"));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setGoalPreview(data);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.goalPreviewError"));
    },
  });

  const goalFieldLabel = (field: BookGoalChangeImpactPreview["changedFields"][number]["field"]) => {
    if (field === "endingDirection") return t("readerStudio.goalPreviewFieldEnding");
    if (field === "coreConflict") return t("readerStudio.goalPreviewFieldConflict");
    if (field === "forbiddenDirections") return t("readerStudio.goalPreviewFieldForbidden");
    return t("readerStudio.goalPreviewFieldStyle");
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <header className="space-y-1.5 border-b border-border/60 pb-4">
        <h2 className="text-xl font-semibold tracking-tight text-foreground">
          {t("readerStudio.title")}
        </h2>
        <p className="text-sm leading-6 text-muted-foreground">
          {t("readerStudio.subtitle")}
        </p>
        {preview ? (
          <p className="pt-1 text-xs text-amber-700 dark:text-amber-300">
            {t("readerStudio.previewDisabled")}
          </p>
        ) : null}
      </header>

      {!preview ? (
        <section aria-label={t("readerStudio.understandingHeading")} className="space-y-3 rounded-lg bg-muted/35 p-4 text-xs leading-5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("readerStudio.understandingHeading")}
          </h3>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            <span>{t("readerStudio.understandingAsOfLabel")}</span>
            <select
              value={asOfChapter === "latest" ? "latest" : String(asOfChapter)}
              onChange={(event) => {
                const next = event.target.value;
                setAsOfChapter(next === "latest" ? "latest" : Number(next));
              }}
              className="h-9 max-w-xs rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              <option value="latest">{t("readerStudio.understandingAsOfLatest")}</option>
              {readableChapters.map((chapter) => (
                <option key={chapter.id} value={chapter.order}>
                  {t("readerStudio.understandingAsOfChapter", { order: chapter.order })}
                </option>
              ))}
            </select>
          </label>
          {understanding ? (
            <>
          {understanding.whatAuthorWantsToExpress || understanding.desiredReaderExperience || understanding.absoluteForbiddenRedLines.length > 0 ? (
            <div className="space-y-1.5 text-foreground/90">
              {understanding.whatAuthorWantsToExpress ? (
                <p>
                  <span className="font-medium text-muted-foreground">{t("readerStudio.understandingExpress")}{t("readerStudio.punctuation.colon")}</span>
                  {understanding.whatAuthorWantsToExpress}
                </p>
              ) : null}
              {understanding.desiredReaderExperience ? (
                <p>
                  <span className="font-medium text-muted-foreground">{t("readerStudio.understandingExperience")}{t("readerStudio.punctuation.colon")}</span>
                  {understanding.desiredReaderExperience}
                </p>
              ) : null}
              {understanding.absoluteForbiddenRedLines.length > 0 ? (
                <p>
                  <span className="font-medium text-muted-foreground">{t("readerStudio.understandingRedLines")}{t("readerStudio.punctuation.colon")}</span>
                  {understanding.absoluteForbiddenRedLines.join(t("readerStudio.punctuation.semicolon"))}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-muted-foreground">{t("readerStudio.understandingEmpty")}</p>
          )}
          <p className="text-muted-foreground">
            {t("readerStudio.understandingPositionLine", {
              latest: understanding.currentStoryPosition.latestWrittenChapterOrder,
              conflicts: understanding.currentStoryPosition.openConflictCount,
              payoffs: understanding.currentStoryPosition.pendingPayoffCount,
            })}
          </p>
          {understanding.adoptedDomains && understanding.adoptedDomains.length > 0 ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
              <span className="font-medium">{t("readerStudio.understandingAdoptedSources")}{t("readerStudio.punctuation.colon")}</span>
              {understanding.adoptedDomains.map((domain) => {
                const domainLabel = domain.domain === "creative_intent"
                  ? t("readerStudio.understandingDomainCreativeIntent")
                  : domain.domain === "world_facts"
                    ? t("readerStudio.understandingDomainWorldFacts")
                    : t("readerStudio.understandingDomainNarrativeState");
                const statusLabel = domain.completeness === "complete"
                  ? t("readerStudio.understandingStatusComplete")
                  : domain.completeness === "partial"
                    ? t("readerStudio.understandingStatusPartial")
                    : t("readerStudio.understandingStatusMissing");
                return (
                  <span key={domain.domain} data-domain={domain.domain} data-completeness={domain.completeness}>
                    {domainLabel} ({statusLabel})
                  </span>
                );
              })}
            </div>
          ) : null}
          {(() => {
            const items = understanding.missingReasonUiMessages?.length
              ? understanding.missingReasonUiMessages.map((msg) => localizeMessage(msg))
              : understanding.missingReasons;
            if (!items || items.length === 0) return null;
            return (
              <p className="text-amber-700 dark:text-amber-300">
                <span className="font-medium">{t("readerStudio.understandingMissingHeading")}{t("readerStudio.punctuation.colon")}</span>
                {items.join(t("readerStudio.punctuation.semicolon"))}
              </p>
            );
          })()}
            </>
          ) : null}
          <div className="space-y-2 border-t border-border/50 pt-3">
            <h4 className="text-xs font-semibold text-foreground">{t("readerStudio.goalPreviewHeading")}</h4>
            <p className="text-muted-foreground">{t("readerStudio.goalPreviewIntro")}</p>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.goalPreviewEndingLabel")}</span>
              <input
                value={goalEnding}
                onChange={(event) => {
                  setGoalEnding(event.target.value);
                  setGoalTouched((prev) => ({ ...prev, ending: true }));
                }}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.goalPreviewConflictLabel")}</span>
              <input
                value={goalConflict}
                onChange={(event) => {
                  setGoalConflict(event.target.value);
                  setGoalTouched((prev) => ({ ...prev, conflict: true }));
                }}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.goalPreviewStyleLabel")}</span>
              <input
                value={goalStyle}
                onChange={(event) => {
                  setGoalStyle(event.target.value);
                  setGoalTouched((prev) => ({ ...prev, style: true }));
                }}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.goalPreviewForbiddenLabel")}</span>
              <textarea
                value={goalForbidden}
                onChange={(event) => {
                  setGoalForbidden(event.target.value);
                  setGoalTouched((prev) => ({ ...prev, forbidden: true }));
                }}
                rows={3}
                className="rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </label>
            <Button
              type="button"
              size="sm"
              disabled={goalPreviewMutation.isPending}
              onClick={() => goalPreviewMutation.mutate()}
            >
              {goalPreviewMutation.isPending ? t("readerStudio.goalPreviewRunning") : t("readerStudio.goalPreviewAction")}
            </Button>
            {goalPreview ? (
              <div className="space-y-2 text-foreground/90">
                <p>{localizeMessage(goalPreview.impactSummaryUiMessage)}</p>
                {goalPreview.changedFields.length > 0 ? (
                  <div className="space-y-1">
                    <p className="font-medium text-muted-foreground">{t("readerStudio.goalPreviewChangedHeading")}</p>
                    {goalPreview.changedFields.map((field) => (
                      <p key={field.field}>
                        {goalFieldLabel(field.field)}{t("readerStudio.punctuation.colon")}
                        {field.before || t("readerStudio.goalPreviewEmptyValue")}
                        {" → "}
                        {field.after || t("readerStudio.goalPreviewEmptyValue")}
                      </p>
                    ))}
                  </div>
                ) : null}
                {goalPreview.affectedWrittenChapters.length > 0 ? (
                  <div className="space-y-1">
                    <p className="font-medium text-muted-foreground">{t("readerStudio.goalPreviewAffectedHeading")}</p>
                    {goalPreview.affectedWrittenChapters.map((chapter) => (
                      <p key={chapter.chapterId}>
                        {t("readerStudio.goalPreviewChapterLine", { order: chapter.chapterOrder, title: chapter.chapterTitle })}
                        {t("readerStudio.punctuation.colon")}
                        {localizeMessage(chapter.reasonUiMessage)}
                      </p>
                    ))}
                  </div>
                ) : null}
                {goalPreview.affectedPayoffs.length > 0 ? (
                  <div className="space-y-1">
                    <p className="font-medium text-muted-foreground">{t("readerStudio.goalPreviewPayoffHeading")}</p>
                    {goalPreview.affectedPayoffs.map((payoff) => (
                      <p key={payoff.id}>{localizeMessage(payoff.reasonUiMessage)}</p>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <div role="tablist" aria-label={t("readerStudio.title")} className="flex flex-wrap gap-2 border-b border-border/60 pb-2">
        {(
          [
            { key: "reader", label: t("readerStudio.tabs.reader") },
            { key: "second_draft", label: t("readerStudio.tabs.secondDraft") },
            { key: "focused_review", label: t("readerStudio.tabs.focusedReview") },
            { key: "learning", label: t("readerStudio.tabs.learning") },
            { key: "preferences", label: t("readerStudio.tabs.preferences") },
            { key: "branching", label: t("readerStudio.tabs.branching") },
          ] as const
        ).map((tab) => {
          const selected = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => selectTab(tab.key)}
              className={`rounded-md px-3.5 py-2 text-sm font-medium transition-colors ${
                selected
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div>
        {visitedTabs.has("reader") ? (
          <div role="tabpanel" hidden={activeTab !== "reader"} className={activeTab === "reader" ? undefined : "hidden"}>
            <ReaderCurveSection
              novelId={book.novel.id}
              maxReadableChapterOrder={maxReadableChapterOrder}
              preview={preview}
              onHandoffToBookEdit={onHandoffToBookEdit}
              rangePrefill={readerRangePrefill}
              onLocateQuote={onLocateQuote}
            />
          </div>
        ) : null}
        {visitedTabs.has("second_draft") ? (
          <div role="tabpanel" hidden={activeTab !== "second_draft"} className={activeTab === "second_draft" ? undefined : "hidden"}>
            <SecondDraftSection
              novelId={book.novel.id}
              chapters={book.chapters}
              maxReadableChapterOrder={maxReadableChapterOrder}
              preview={preview}
              onApplied={onChapterContentUpdated}
              onJumpToReader={(range) => {
                const nonce = Date.now();
                setReaderRangePrefill({ ...range, nonce });
                selectTab("reader");
              }}
            />
          </div>
        ) : null}
        {visitedTabs.has("focused_review") ? (
          <div role="tabpanel" hidden={activeTab !== "focused_review"} className={activeTab === "focused_review" ? undefined : "hidden"}>
            <ManuscriptReviewPanel
              novelId={book.novel.id}
              sourcePage="studio"
              preview={preview}
              onHandoffToBookEdit={onHandoffToBookEdit}
            />
          </div>
        ) : null}
        {visitedTabs.has("learning") ? (
          <div role="tabpanel" hidden={activeTab !== "learning"} className={activeTab === "learning" ? undefined : "hidden"}>
            <BookLearningSection
              novelId={book.novel.id}
              maxReadableChapterOrder={maxReadableChapterOrder}
              preview={preview}
            />
          </div>
        ) : null}
        {visitedTabs.has("branching") ? (
          <div role="tabpanel" hidden={activeTab !== "branching"} className={activeTab === "branching" ? undefined : "hidden"}>
            <StoryBranchingSection
              novelId={book.novel.id}
              chapters={book.chapters}
              preview={preview}
              initialPrefill={branchingPrefill}
            />
          </div>
        ) : null}
        {visitedTabs.has("preferences") ? (
          <div role="tabpanel" hidden={activeTab !== "preferences"} className={activeTab === "preferences" ? undefined : "hidden"}>
            <AuthorPreferenceSection novelId={book.novel.id} preview={preview} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
