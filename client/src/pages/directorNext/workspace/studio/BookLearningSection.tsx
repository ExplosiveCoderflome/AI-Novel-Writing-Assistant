import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BookOpen, CheckCircle2, Loader2, ShieldCheck, XCircle } from "lucide-react";
import type {
  AuthorPreferenceDimension,
  BookLearningRetrospectiveRecord,
  BookLearningSessionView,
  ComparativeSourceType,
  ComparativeStudyDimension,
  ComparativeStudyResult,
  PostRevisionRecheckItem,
  PostRevisionRecheckResult,
  RetrospectiveOutcome,
  SuggestedLearningLesson,
} from "@ai-novel/shared/types/novel";
import {
  cancelNovelLearningSession,
  createNovelRetrospective,
  listNovelLearningSessions,
  listNovelLearningSources,
  listNovelRetrospectives,
  promoteNovelRetrospectiveLessons,
  runNovelComparativeStudy,
  runNovelPostRevisionRecheck,
} from "@/api/novel";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";

interface BookLearningSectionProps {
  novelId: string;
  maxReadableChapterOrder: number;
  preview?: boolean;
}

const DIM_LABEL_MAP = {
  opening_conflict: "readerStudio.bookLearning.dimensionOpening",
  character_entrance: "readerStudio.bookLearning.dimensionCharacter",
  information_density: "readerStudio.bookLearning.dimensionDensity",
  payoff_timing: "readerStudio.bookLearning.dimensionPayoff",
} as const satisfies Record<ComparativeStudyDimension, string>;

export function BookLearningSection({
  novelId,
  maxReadableChapterOrder,
  preview = false,
}: BookLearningSectionProps) {
  const { t } = useTranslation("directorNext");
  const queryClient = useQueryClient();

  const [selectedSourceKey, setSelectedSourceKey] = useState("");
  const [fromChapterOrder, setFromChapterOrder] = useState(1);
  const [toChapterOrder, setToChapterOrder] = useState(Math.max(1, Math.min(3, maxReadableChapterOrder || 3)));
  const [focusQuestion, setFocusQuestion] = useState("");

  const [recheckQuestion, setRecheckQuestion] = useState("");
  const [recheckChapterOrder, setRecheckChapterOrder] = useState(1);
  const [beforeText, setBeforeText] = useState("");
  const [afterText, setAfterText] = useState("");

  const [keptWhat, setKeptWhat] = useState("");
  const [whyChanged, setWhyChanged] = useState("");
  const [outcome, setOutcome] = useState<RetrospectiveOutcome>("improved");
  const [outcomeSummary, setOutcomeSummary] = useState("");
  const [lessonTitle, setLessonTitle] = useState("");
  const [lessonRule, setLessonRule] = useState("");
  const [lessonDimension, setLessonDimension] = useState<AuthorPreferenceDimension>("structure");
  const [selectedLessonMap, setSelectedLessonMap] = useState<Record<string, string[]>>({});
  const [activeRecheckSession, setActiveRecheckSession] = useState<BookLearningSessionView | null>(null);
  const [learningMode, setLearningMode] = useState<"comparative" | "recheck" | "retrospective">("comparative");
  const watchedComparativeIdRef = useRef<string | null>(null);

  const sourcesQuery = useQuery({
    queryKey: ["novel-learning-sources", novelId],
    queryFn: async () => (await listNovelLearningSources(novelId)).data ?? [],
    enabled: Boolean(novelId) && !preview,
  });
  const sessionsQueryKey = ["novel-learning-sessions", novelId] as const;
  const sessionsQuery = useQuery({
    queryKey: sessionsQueryKey,
    queryFn: async () => (await listNovelLearningSessions(novelId)).data ?? [],
    enabled: Boolean(novelId) && !preview,
    refetchInterval: (query) => (
      query.state.data?.some((s) => s.sessionType === "comparative_study" && s.status === "running")
        ? 1500
        : false
    ),
  });
  const retrosQueryKey = ["novel-learning-retrospectives", novelId] as const;
  const retrosQuery = useQuery({
    queryKey: retrosQueryKey,
    queryFn: async () => (await listNovelRetrospectives(novelId)).data ?? [],
    enabled: Boolean(novelId) && !preview,
  });

  const sources = sourcesQuery.data ?? [];
  const sessions = sessionsQuery.data ?? [];
  const retrospectives = retrosQuery.data ?? [];

  const isCompletedRecheckSession = (
    session: BookLearningSessionView | null | undefined,
  ): session is BookLearningSessionView => Boolean(
    session
    && session.novelId === novelId
    && session.sessionType === "post_revision_recheck"
    && session.status === "completed",
  );

  const resolvedActiveRecheck = (() => {
    if (!isCompletedRecheckSession(activeRecheckSession)) return null;
    const persisted = sessions.find((s) => s.id === activeRecheckSession.id);
    if (persisted && !isCompletedRecheckSession(persisted)) return null;
    return persisted ?? activeRecheckSession;
  })();

  const studyMutation = useMutation({
    mutationFn: async () => {
      const [sourceType, ...rest] = selectedSourceKey.split("::");
      const sourceRefId = rest.join("::");
      const response = await runNovelComparativeStudy(novelId, {
        sourceType: sourceType as ComparativeSourceType,
        sourceRefId,
        fromChapterOrder,
        toChapterOrder,
        focusQuestion: focusQuestion.trim() || undefined,
        async: true,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.bookLearning.runError"));
      }
      return response.data;
    },
    onSuccess: async (created) => {
      if (created.status === "running") {
        watchedComparativeIdRef.current = created.id;
      }
      await queryClient.invalidateQueries({ queryKey: sessionsQueryKey });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.bookLearning.runError"));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: async (sessionId: string) => {
      const response = await cancelNovelLearningSession(novelId, sessionId);
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.bookLearning.runError"));
      }
      return response.data;
    },
    onSuccess: async (cancelled) => {
      setActiveRecheckSession((prev) => (prev?.id === cancelled.id ? null : prev));
      await queryClient.invalidateQueries({ queryKey: sessionsQueryKey });
      toast.success(t("readerStudio.bookLearning.cancelledToast"));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.bookLearning.runError"));
    },
  });

  const recheckMutation = useMutation({
    mutationFn: async () => {
      const response = await runNovelPostRevisionRecheck(novelId, {
        originalQuestion: recheckQuestion.trim(),
        fromChapterOrder: recheckChapterOrder,
        toChapterOrder: recheckChapterOrder,
        revisions: [{
          chapterOrder: recheckChapterOrder,
          beforeContent: beforeText.trim(),
          afterContent: afterText.trim() || undefined,
        }],
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.bookLearning.runError"));
      }
      return response.data;
    },
    onSuccess: async (created) => {
      setActiveRecheckSession(isCompletedRecheckSession(created) ? created : null);
      await queryClient.invalidateQueries({ queryKey: sessionsQueryKey });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.bookLearning.runError"));
    },
  });

  const saveRetroMutation = useMutation({
    mutationFn: async () => {
      const lessons = lessonTitle.trim() && lessonRule.trim()
        ? [{
          lessonId: `lesson-${Date.now()}`,
          dimension: lessonDimension,
          title: lessonTitle.trim(),
          ruleStatement: lessonRule.trim(),
          scope: "book" as const,
          selected: true,
        }]
        : [];
      const boundRecheck = resolvedActiveRecheck;
      const response = await createNovelRetrospective(novelId, {
        sessionId: boundRecheck?.id ?? null,
        chapterOrder: boundRecheck && boundRecheck.fromChapterOrder === boundRecheck.toChapterOrder
          ? boundRecheck.fromChapterOrder
          : null,
        keptWhat: keptWhat.trim(),
        whyChanged: whyChanged.trim(),
        outcome,
        outcomeSummary: outcomeSummary.trim(),
        lessons,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.bookLearning.runError"));
      }
      return response.data;
    },
    onSuccess: async (created) => {
      setKeptWhat("");
      setWhyChanged("");
      setOutcomeSummary("");
      setLessonTitle("");
      setLessonRule("");
      if (created.lessons.length > 0) {
        setSelectedLessonMap((prev) => ({
          ...prev,
          [created.id]: created.lessons.map((l) => l.lessonId),
        }));
      }
      await queryClient.invalidateQueries({ queryKey: retrosQueryKey });
      toast.success(t("readerStudio.bookLearning.savedRetroToast"));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.bookLearning.runError"));
    },
  });

  const promoteMutation = useMutation({
    mutationFn: async ({ retroId, lessonIds }: { retroId: string; lessonIds: string[] }) => {
      const response = await promoteNovelRetrospectiveLessons(novelId, retroId, {
        selectedLessonIds: lessonIds,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.bookLearning.runError"));
      }
      return response.data;
    },
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: retrosQueryKey });
      await queryClient.invalidateQueries({ queryKey: ["novel-v1-preferences", novelId] });
      toast.success(t("readerStudio.bookLearning.promotedToast", { count: data.promotedRules.length }));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.bookLearning.runError"));
    },
  });

  const toggleLesson = (retroId: string, lessonId: string) => {
    setSelectedLessonMap((prev) => {
      const current = new Set(prev[retroId] ?? []);
      if (current.has(lessonId)) current.delete(lessonId);
      else current.add(lessonId);
      return { ...prev, [retroId]: [...current] };
    });
  };

  const applySuggestedLessonDraft = (lesson: SuggestedLearningLesson) => {
    setLessonDimension(lesson.dimension);
    setLessonTitle(lesson.title);
    setLessonRule(lesson.ruleStatement);
    setLearningMode("retrospective");
  };

  const renderSuggestedLessons = (lessons: SuggestedLearningLesson[]) => {
    if (lessons.length === 0) return null;
    return (
      <div className="space-y-1.5 border-t border-border/50 pt-2.5">
        <p className="font-medium text-foreground">{t("readerStudio.bookLearning.suggestedLessonsHeading")}</p>
        <div className="space-y-1.5">
          {lessons.map((lesson) => (
            <div key={lesson.lessonId} className="flex flex-wrap items-start justify-between gap-2 rounded-md bg-background/85 px-2.5 py-2">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="font-medium text-foreground">{lesson.title}</p>
                <p className="text-foreground/90">{lesson.ruleStatement}</p>
                <p className="text-muted-foreground">{lesson.rationale}</p>
              </div>
              {!preview ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 shrink-0 px-2 text-xs"
                  onClick={() => applySuggestedLessonDraft(lesson)}
                >
                  {t("readerStudio.bookLearning.useLessonDraftAction")}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderQuoteLine = (
    label: string,
    quote: string | undefined,
    verified: boolean | undefined,
  ) => {
    if (!quote?.trim()) return null;
    return (
      <p className="mt-0.5 text-muted-foreground">
        <span>{label}{t("readerStudio.punctuation.colon")}</span>
        <q className="text-foreground/90">{quote}</q>
        {verified !== undefined ? (
          <span className={`ml-1.5 ${verified ? "text-primary" : "text-warning"}`}>
            [{verified ? t("readerStudio.bookLearning.quoteVerifiedTag") : t("readerStudio.bookLearning.quoteUnverifiedTag")}]
          </span>
        ) : null}
      </p>
    );
  };

  const renderRecheckItem = (item: PostRevisionRecheckItem, muted = false) => (
    <div key={item.itemId} className="mt-1.5 space-y-0.5">
      <p className={muted ? "text-muted-foreground" : "text-foreground/90"}>
        <span className="font-medium">{item.title}</span>{t("readerStudio.punctuation.colon")}{muted ? (item.uncertaintyReason || item.detail) : item.detail}
      </p>
      {renderQuoteLine(t("readerStudio.bookLearning.beforeQuoteLabel"), item.beforeQuote, item.beforeQuoteVerified)}
      {renderQuoteLine(t("readerStudio.bookLearning.afterQuoteLabel"), item.afterQuote, item.afterQuoteVerified)}
    </div>
  );

  const runningComparative = sessions.find((s) => s.sessionType === "comparative_study" && s.status === "running") ?? null;
  const latestComparative = sessions.find((s) => s.sessionType === "comparative_study");
  const resolveComparativeFailureMessage = (session: BookLearningSessionView): string => (
    localizeMessage(session.errorUiMessage ?? undefined, session.errorMessage ?? "")
    || t("readerStudio.bookLearning.comparativeFailedFallback")
  );
  useEffect(() => {
    if (runningComparative) {
      watchedComparativeIdRef.current = runningComparative.id;
      return;
    }
    const watchedId = watchedComparativeIdRef.current;
    if (!watchedId) return;
    const watched = sessions.find((s) => s.id === watchedId);
    if (!watched || watched.status === "running") return;
    watchedComparativeIdRef.current = null;
    if (watched.status === "failed") {
      toast.error(resolveComparativeFailureMessage(watched));
    }
  }, [runningComparative, sessions, t]);
  const latestRecheck = resolvedActiveRecheck
    ?? sessions.find((s) => isCompletedRecheckSession(s))
    ?? null;
  const comparativeResult = latestComparative?.result && "dimensions" in latestComparative.result
    ? (latestComparative.result as ComparativeStudyResult)
    : null;
  const recheckResult = latestRecheck?.result && "improvedItems" in latestRecheck.result
    ? (latestRecheck.result as PostRevisionRecheckResult)
    : null;

  return (
    <div className="space-y-5">
      {/* Focused 3-mode switcher — eliminates vertical stacking of 3 unrelated forms */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={t("readerStudio.tabs.learning")}
          className="inline-flex rounded-lg bg-muted/45 p-1"
        >
          {(
            [
              { key: "comparative", label: t("readerStudio.studioModes.learningComparative") },
              { key: "recheck", label: t("readerStudio.studioModes.learningRecheck") },
              { key: "retrospective", label: t("readerStudio.studioModes.learningRetro") },
            ] as const
          ).map((mode) => {
            const active = learningMode === mode.key;
            return (
              <button
                key={mode.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setLearningMode(mode.key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {mode.label}
              </button>
            );
          })}
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5 text-primary/80" aria-hidden="true" />
          <span>{t("readerStudio.bookLearning.isolationBanner", { from: fromChapterOrder, to: toChapterOrder })}</span>
        </span>
      </div>

      {/* Mode 1: Comparative Study */}
      <section
        hidden={learningMode !== "comparative"}
        className={`space-y-4 ${learningMode === "comparative" ? "" : "hidden"}`}
      >
        <div className="space-y-1">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <BookOpen className="size-4 text-primary" />
            {t("readerStudio.bookLearning.comparativeHeading")}
          </h3>
          <p className="text-xs leading-5 text-muted-foreground">
            {t("readerStudio.bookLearning.intro")}
          </p>
        </div>

        {!preview ? (
          <div className="space-y-3 rounded-xl border border-border/60 bg-background p-4">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_6rem_6rem]">
              <div className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.sourceLabel")}</span>
                <Select
                  size="md"
                  aria-label={t("readerStudio.bookLearning.sourceLabel")}
                  value={selectedSourceKey}
                  onValueChange={setSelectedSourceKey}
                  options={[
                    { value: "", label: t("readerStudio.bookLearning.sourcePlaceholder") },
                    ...sources.map((src) => ({
                      value: `${src.sourceType}::${src.sourceRefId}`,
                      label: src.chapterCount > 0
                        ? t("readerStudio.bookLearning.sourceOptionWithChapters", { title: src.title, count: src.chapterCount })
                        : src.title,
                    })),
                  ]}
                />
                {(() => {
                  const selected = sources.find((src) => `${src.sourceType}::${src.sourceRefId}` === selectedSourceKey);
                  if (!selected) return null;
                  return (
                    <span className="text-[11px] font-normal text-muted-foreground">
                      {localizeMessage(selected.subtitleUiMessage, selected.subtitle)}
                    </span>
                  );
                })()}
              </div>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.fromChapterLabel")}</span>
                <input
                  type="number"
                  min={1}
                  value={fromChapterOrder}
                  onChange={(e) => setFromChapterOrder(Math.max(1, Number(e.target.value) || 1))}
                  className="h-9 rounded-md border border-input bg-background px-2.5 text-sm text-foreground tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.toChapterLabel")}</span>
                <input
                  type="number"
                  min={fromChapterOrder}
                  value={toChapterOrder}
                  onChange={(e) => setToChapterOrder(Math.max(fromChapterOrder, Number(e.target.value) || fromChapterOrder))}
                  className="h-9 rounded-md border border-input bg-background px-2.5 text-sm text-foreground tabular-nums"
                />
              </label>
            </div>

            {sources.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("readerStudio.bookLearning.noSourcesHint")}</p>
            ) : null}

            <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.bookLearning.questionLabel")}</span>
              <input
                type="text"
                value={focusQuestion}
                onChange={(e) => setFocusQuestion(e.target.value)}
                placeholder={t("readerStudio.bookLearning.questionPlaceholder")}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              />
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {runningComparative ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 text-xs text-destructive hover:text-destructive"
                  disabled={cancelMutation.isPending}
                  onClick={() => cancelMutation.mutate(runningComparative.id)}
                >
                  <XCircle className="size-3.5" />
                  <span>{t("readerStudio.bookLearning.cancelSessionAction")}</span>
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                className="h-8 px-3 text-xs"
                disabled={!selectedSourceKey || studyMutation.isPending || Boolean(runningComparative)}
                onClick={() => studyMutation.mutate()}
              >
                {studyMutation.isPending || runningComparative ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                <span>
                  {studyMutation.isPending || runningComparative
                    ? t("readerStudio.bookLearning.runningComparative")
                    : t("readerStudio.bookLearning.runComparativeAction")}
                </span>
              </Button>
            </div>
          </div>
        ) : null}

        {latestComparative && latestComparative.status === "cancelled" && !runningComparative ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 text-xs">
            <span className="rounded bg-muted px-2 py-0.5 text-muted-foreground">
              {t("readerStudio.bookLearning.sessionCancelledBadge")}
            </span>
          </div>
        ) : null}

        {latestComparative && latestComparative.status === "failed" && !runningComparative ? (
          <div
            role="alert"
            className="space-y-1 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <p className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="size-3.5 shrink-0" />
              <span>{t("readerStudio.bookLearning.comparativeFailedHeading")}</span>
            </p>
            <p className="text-foreground/90">
              {resolveComparativeFailureMessage(latestComparative)}
            </p>
          </div>
        ) : null}

        {latestComparative && latestComparative.status !== "cancelled" && comparativeResult ? (
          <div className="space-y-3 border-t border-border/60 pt-3 text-xs leading-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-foreground">{comparativeResult.summary}</p>
              {!preview ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive"
                  disabled={cancelMutation.isPending}
                  onClick={() => cancelMutation.mutate(latestComparative.id)}
                >
                  <XCircle className="size-3.5" />
                  {t("readerStudio.bookLearning.cancelSessionAction")}
                </Button>
              ) : null}
            </div>

            {(comparativeResult.isolationAudit.copiedSpanWarnings.length > 0
              || comparativeResult.isolationAudit.referenceEntityOverlapWarnings.length > 0) ? (
                <div className="space-y-1 rounded-md bg-warning/15 p-2.5 text-foreground">
                  <p className="flex items-center gap-1 font-medium">
                    <AlertTriangle className="size-3.5 text-warning" />
                    {t("readerStudio.bookLearning.auditWarningHeading")}
                  </p>
                  {comparativeResult.isolationAudit.copiedSpanWarnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                  {comparativeResult.isolationAudit.referenceEntityOverlapWarnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </div>
              ) : null}

            <div className="grid gap-2.5 sm:grid-cols-2">
              {comparativeResult.dimensions.map((dim) => (
                <div key={dim.dimension} className="space-y-1 rounded-md bg-background/85 p-3">
                  <p className="font-semibold text-foreground">{t(DIM_LABEL_MAP[dim.dimension])}</p>
                  <p><span className="text-muted-foreground">{t("readerStudio.bookLearning.refApproachLabel")}{t("readerStudio.punctuation.colon")}</span>{dim.referenceApproach}</p>
                  <p><span className="text-muted-foreground">{t("readerStudio.bookLearning.targetApproachLabel")}{t("readerStudio.punctuation.colon")}</span>{dim.targetApproach}</p>
                  <p><span className="text-muted-foreground">{t("readerStudio.bookLearning.diffReasonLabel")}{t("readerStudio.punctuation.colon")}</span>{dim.reasonForDifference}</p>
                  {dim.applicableConditions.length > 0 ? (
                    <p><span className="text-muted-foreground">{t("readerStudio.bookLearning.conditionsLabel")}{t("readerStudio.punctuation.colon")}</span>{dim.applicableConditions.join(t("readerStudio.punctuation.semicolon"))}</p>
                  ) : null}
                  <p><span className="text-muted-foreground">{t("readerStudio.bookLearning.adjustmentLabel")}{t("readerStudio.punctuation.colon")}</span>{dim.suggestedAdjustment}</p>
                </div>
              ))}
            </div>

            {comparativeResult.doNotCopyGuardrails.length > 0 ? (
              <p className="text-muted-foreground">
                <span className="font-medium">{t("readerStudio.bookLearning.guardrailsHeading")}{t("readerStudio.punctuation.colon")}</span>
                {comparativeResult.doNotCopyGuardrails.join(t("readerStudio.punctuation.semicolon"))}
              </p>
            ) : null}

            {renderSuggestedLessons(comparativeResult.suggestedLessons)}
          </div>
        ) : null}
      </section>

      {/* Mode 2: Post-Revision Recheck */}
      <section
        hidden={learningMode !== "recheck"}
        className={`space-y-4 ${learningMode === "recheck" ? "" : "hidden"}`}
      >
        <h3 className="text-sm font-semibold text-foreground">{t("readerStudio.bookLearning.recheckHeading")}</h3>
        {!preview ? (
          <div className="space-y-3 rounded-xl border border-border/60 bg-background p-4">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.recheckQuestionLabel")}</span>
                <input
                  type="text"
                  value={recheckQuestion}
                  onChange={(e) => setRecheckQuestion(e.target.value)}
                  placeholder={t("readerStudio.bookLearning.recheckQuestionPlaceholder")}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.recheckChapterLabel")}</span>
                <input
                  type="number"
                  min={1}
                  value={recheckChapterOrder}
                  onChange={(e) => setRecheckChapterOrder(Math.max(1, Number(e.target.value) || 1))}
                  className="h-9 rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
                />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.beforeTextLabel")}</span>
                <textarea
                  rows={3}
                  value={beforeText}
                  onChange={(e) => setBeforeText(e.target.value)}
                  className="rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.afterTextLabel")}</span>
                <textarea
                  rows={3}
                  value={afterText}
                  onChange={(e) => setAfterText(e.target.value)}
                  className="rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground"
                />
              </label>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!recheckQuestion.trim() || !beforeText.trim() || recheckMutation.isPending}
              onClick={() => recheckMutation.mutate()}
            >
              {recheckMutation.isPending ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
              <span>{recheckMutation.isPending ? t("readerStudio.bookLearning.runningRecheck") : t("readerStudio.bookLearning.runRecheckAction")}</span>
            </Button>
          </div>
        ) : null}

        {recheckResult ? (
          <div className="space-y-2.5 border-t border-border/60 pt-3 text-xs leading-5">
            <p className="font-medium text-foreground">{recheckResult.overallVerdict}</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-md bg-background/85 p-2.5">
                <p className="font-semibold text-primary">{t("readerStudio.bookLearning.improvedHeading", { count: recheckResult.improvedItems.length })}</p>
                {recheckResult.improvedItems.map((it) => renderRecheckItem(it))}
              </div>
              <div className="rounded-md bg-background/85 p-2.5">
                <p className="font-semibold text-destructive">{t("readerStudio.bookLearning.unresolvedHeading", { count: recheckResult.unresolvedItems.length })}</p>
                {recheckResult.unresolvedItems.map((it) => renderRecheckItem(it))}
              </div>
              <div className="rounded-md bg-background/85 p-2.5">
                <p className="font-semibold text-muted-foreground">{t("readerStudio.bookLearning.indeterminateHeading", { count: recheckResult.indeterminateItems.length })}</p>
                {recheckResult.indeterminateItems.map((it) => renderRecheckItem(it, true))}
              </div>
            </div>
            {recheckResult.newRisks.length > 0 ? (
              <div className="space-y-1 rounded-md bg-warning/15 p-2.5 text-foreground">
                <p className="flex items-center gap-1 font-medium">
                  <AlertTriangle className="size-3.5 text-warning" />
                  {t("readerStudio.bookLearning.newRisksHeading")}
                </p>
                {recheckResult.newRisks.map((risk) => (
                  <p key={risk}>{risk}</p>
                ))}
              </div>
            ) : null}
            {renderSuggestedLessons(recheckResult.suggestedLessons)}
          </div>
        ) : null}
      </section>

      {/* Mode 3: Retrospective & Promote to B5 Preferences */}
      <section
        hidden={learningMode !== "retrospective"}
        className={`space-y-4 ${learningMode === "retrospective" ? "" : "hidden"}`}
      >
        <h3 className="text-sm font-semibold text-foreground">{t("readerStudio.bookLearning.retroHeading")}</h3>
        {!preview ? (
          <div className="space-y-3 rounded-xl border border-border/60 bg-background p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.keptWhatLabel")}</span>
                <input
                  type="text"
                  value={keptWhat}
                  onChange={(e) => setKeptWhat(e.target.value)}
                  placeholder={t("readerStudio.bookLearning.keptWhatPlaceholder")}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.whyChangedLabel")}</span>
                <input
                  type="text"
                  value={whyChanged}
                  onChange={(e) => setWhyChanged(e.target.value)}
                  placeholder={t("readerStudio.bookLearning.whyChangedPlaceholder")}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-[11rem_minmax(0,1fr)]">
              <div className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.outcomeLabel")}</span>
                <Select
                  size="md"
                  aria-label={t("readerStudio.bookLearning.outcomeLabel")}
                  value={outcome}
                  onValueChange={(next) => setOutcome(next as RetrospectiveOutcome)}
                  options={[
                    { value: "improved", label: t("readerStudio.bookLearning.outcomeImproved") },
                    { value: "mixed", label: t("readerStudio.bookLearning.outcomeMixed") },
                    { value: "unchanged", label: t("readerStudio.bookLearning.outcomeUnchanged") },
                    { value: "reverted", label: t("readerStudio.bookLearning.outcomeReverted") },
                  ]}
                />
              </div>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.outcomeSummaryLabel")}</span>
                <input
                  type="text"
                  value={outcomeSummary}
                  onChange={(e) => setOutcomeSummary(e.target.value)}
                  placeholder={t("readerStudio.bookLearning.outcomeSummaryPlaceholder")}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1.4fr)]">
              <div className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.preferences.dimensionLabel")}</span>
                <Select
                  size="md"
                  aria-label={t("readerStudio.preferences.dimensionLabel")}
                  value={lessonDimension}
                  onValueChange={(next) => setLessonDimension(next as AuthorPreferenceDimension)}
                  options={(["language", "emotion", "character", "plot", "structure", "dialogue", "conflict", "ending"] as const).map((dim) => ({
                    value: dim,
                    label: t(`readerStudio.preferences.dimensions.${dim}`),
                  }))}
                />
              </div>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.lessonDraftTitleLabel")}</span>
                <input
                  type="text"
                  value={lessonTitle}
                  onChange={(e) => setLessonTitle(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.bookLearning.lessonDraftRuleLabel")}</span>
                <input
                  type="text"
                  value={lessonRule}
                  onChange={(e) => setLessonRule(e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                />
              </label>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={!keptWhat.trim() || !whyChanged.trim() || !outcomeSummary.trim() || saveRetroMutation.isPending}
              onClick={() => saveRetroMutation.mutate()}
            >
              {saveRetroMutation.isPending ? t("readerStudio.bookLearning.savingRetro") : t("readerStudio.bookLearning.saveRetroAction")}
            </Button>
          </div>
        ) : null}

        {retrospectives.length > 0 ? (
          <div className="space-y-2.5 border-t border-border/60 pt-3 text-xs leading-5">
            {retrospectives.map((retro: BookLearningRetrospectiveRecord) => {
              const selectedIds = selectedLessonMap[retro.id] ?? [];
              const hasUnpromoted = retro.lessons.some((l) => !l.promotedRuleId);
              return (
                <div key={retro.id} className="space-y-2 rounded-md bg-background/85 p-3">
                  <p className="font-medium text-foreground">{retro.outcomeSummary}</p>
                  <p className="text-muted-foreground">
                    {t("readerStudio.bookLearning.keptWhatLabel")}{t("readerStudio.punctuation.colon")}{retro.keptWhat} · {t("readerStudio.bookLearning.whyChangedLabel")}{t("readerStudio.punctuation.colon")}{retro.whyChanged}
                  </p>
                  {retro.lessons.map((lesson) => {
                    const checked = Boolean(lesson.promotedRuleId) || selectedIds.includes(lesson.lessonId);
                    return (
                      <label key={lesson.lessonId} className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          disabled={Boolean(lesson.promotedRuleId) || preview}
                          checked={checked}
                          onChange={() => toggleLesson(retro.id, lesson.lessonId)}
                          className="mt-1"
                        />
                        <span className="flex-1">
                          <span className="font-medium text-foreground">{lesson.title}</span>{t("readerStudio.punctuation.colon")}{lesson.ruleStatement}
                          {lesson.promotedRuleId ? (
                            <span className="ml-2 inline-flex items-center gap-0.5 text-primary">
                              <CheckCircle2 className="size-3" />
                              {t("readerStudio.bookLearning.promotedBadge")}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                  {!preview && hasUnpromoted && retro.lessons.length > 0 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={selectedIds.length === 0 || promoteMutation.isPending}
                      onClick={() => promoteMutation.mutate({ retroId: retro.id, lessonIds: selectedIds })}
                    >
                      {promoteMutation.isPending ? t("readerStudio.bookLearning.promoting") : t("readerStudio.bookLearning.promoteAction")}
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </section>
    </div>
  );
}
