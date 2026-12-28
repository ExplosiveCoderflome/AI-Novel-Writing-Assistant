import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  BookOpenCheck,
  Compass,
  Crosshair,
  Maximize2,
} from "lucide-react";
import type {
  SecondDraftPassType,
  SecondDraftProposalItem,
  SecondDraftProposalStatus,
} from "@ai-novel/shared/types/novel";
import { getNovelSecondDraftSession } from "@/api/novel";
import { Button } from "@/components/ui/button";
import { localizeMessage, useTranslation } from "@/i18n";
import type { DirectorEditorRevisionFocus, DirectorEditorRevisionQueueItem } from "./editing/DirectorChapterEditor";
import type { WorkspaceChapter } from "./model";

export interface ChapterSecondDraftCompanionTabProps {
  novelId: string;
  chapter: WorkspaceChapter;
  preview?: boolean;
  onSwitchChapter?: (chapterId: string, locateQuote?: string, occurrenceIndex?: number) => void;
  onLocateQuoteInChapter?: (quote: string, occurrenceIndex?: number) => void;
  onOpenChapterDeepEdit?: (
    chapterId: string,
    revisionFocus?: DirectorEditorRevisionFocus | null,
    queue?: DirectorEditorRevisionQueueItem[],
    queueIndex?: number,
  ) => void;
  onOpenStudioTab?: (tab: "reader" | "second_draft") => void;
  onSwitchToReader?: () => void;
  onPendingCountChange?: (count: number) => void;
}

/**
 * Lightweight read-only & handoff companion view for pending second-draft proposals beside prose.
 * Intentionally avoids duplicating plan generation, session persistence, batch apply, undo, or
 * whole-chapter rewrite so SecondDraftSection remains the single authoritative session owner and
 * single-chapter actions never silently overwrite an active multi-chapter revision plan.
 */
export function ChapterSecondDraftCompanionTab({
  novelId,
  chapter,
  preview = false,
  onSwitchChapter,
  onLocateQuoteInChapter,
  onOpenChapterDeepEdit,
  onOpenStudioTab,
  onSwitchToReader,
  onPendingCountChange,
}: ChapterSecondDraftCompanionTabProps) {
  const { t } = useTranslation("directorNext");
  const [scopeFilter, setScopeFilter] = useState<"current_chapter" | "all_chapters">("current_chapter");

  const sessionQuery = useQuery({
    queryKey: ["novel-v1-second-draft-session", novelId],
    queryFn: async () => {
      const response = await getNovelSecondDraftSession(novelId);
      return response.data ?? null;
    },
    enabled: !preview && Boolean(novelId),
    retry: false,
  });

  const pendingSession = sessionQuery.data?.pendingSession ?? null;
  const allProposals = pendingSession?.plan.proposals ?? [];
  const excludedSet = useMemo(
    () => new Set(pendingSession?.excludedProposalIds ?? []),
    [pendingSession?.excludedProposalIds],
  );

  const currentChapterProposals = useMemo(
    () => allProposals.filter((prop) => prop.chapterId === chapter.id || prop.chapterOrder === chapter.order),
    [allProposals, chapter.id, chapter.order],
  );

  const hasMultiChapterProposals = useMemo(() => {
    const uniqueChapters = new Set(allProposals.map((p) => p.chapterId));
    return uniqueChapters.size > 1;
  }, [allProposals]);

  useEffect(() => {
    if (currentChapterProposals.length === 0 && allProposals.length > 0) {
      setScopeFilter("all_chapters");
    }
  }, [currentChapterProposals.length, allProposals.length, chapter.id]);

  const proposalStatus = (prop: SecondDraftProposalItem): SecondDraftProposalStatus =>
    pendingSession?.proposalStatuses[prop.proposalId] ?? prop.status;

  const currentChapterPendingCount = useMemo(
    () =>
      currentChapterProposals.filter(
        (prop) => proposalStatus(prop) === "pending" && !excludedSet.has(prop.proposalId),
      ).length,
    [currentChapterProposals, excludedSet, pendingSession],
  );

  useEffect(() => {
    onPendingCountChange?.(currentChapterPendingCount);
  }, [currentChapterPendingCount, onPendingCountChange]);

  const visibleProposals = scopeFilter === "all_chapters" ? allProposals : currentChapterProposals;

  const locateProposalInProse = (prop: SecondDraftProposalItem) => {
    if (prop.chapterId !== chapter.id && onSwitchChapter) {
      onSwitchChapter(prop.chapterId, prop.targetQuote, 0);
      return;
    }
    onLocateQuoteInChapter?.(prop.targetQuote, 0);
  };

  const buildFocusForProposal = (prop: SecondDraftProposalItem): DirectorEditorRevisionFocus => ({
    key: `second-draft:${prop.proposalId}:${Date.now()}`,
    proposalId: prop.proposalId,
    source: prop.source ?? "second_draft_scan",
    title: `${t("readerStudio.inspector.tabSecondDraft")} · ${passLabel(prop.pass)}`,
    detail: prop.reason,
    instruction: prop.replacementText
      ? t("readerStudio.handoff.proposalInstructionWithSuggestion", {
          reason: prop.reason,
          replacement: prop.replacementText,
        })
      : prop.reason,
    quote: prop.targetQuote || null,
    readerFeedback: prop.handoff?.readerFeedback ?? null,
    keepFacts: prop.handoff?.keepFacts,
    affectedChapterOrders: prop.handoff?.affectedChapterOrders,
  });

  const openProposalInDeepEdit = (prop: SecondDraftProposalItem) => {
    // Align with SecondDraftSection: continuous queue excludes settled / excluded proposals.
    const queueCandidates = visibleProposals.filter((item) => {
      if (item.proposalId === prop.proposalId) return true;
      if (excludedSet.has(item.proposalId)) return false;
      const status = proposalStatus(item);
      return status === "pending" || status === "handed_off" || status === "modified_unverified";
    });
    const queue: DirectorEditorRevisionQueueItem[] = queueCandidates.map((item) => ({
      chapterId: item.chapterId,
      chapterOrder: item.chapterOrder,
      chapterTitle: item.chapterTitle,
      focus: buildFocusForProposal(item),
    }));
    const idx = queueCandidates.findIndex((item) => item.proposalId === prop.proposalId);
    if (idx < 0) {
      onOpenChapterDeepEdit?.(prop.chapterId, buildFocusForProposal(prop));
      return;
    }
    onOpenChapterDeepEdit?.(prop.chapterId, queue[idx].focus, queue, idx);
  };

  const passLabel = (pass: SecondDraftPassType): string => {
    switch (pass) {
      case "continuity":
        return t("readerStudio.secondDraft.passContinuity");
      case "structure":
        return t("readerStudio.secondDraft.passStructure");
      case "character":
        return t("readerStudio.secondDraft.passCharacter");
      case "language":
        return t("readerStudio.secondDraft.passLanguage");
      case "final_reading":
        return t("readerStudio.secondDraft.passFinalReading");
    }
  };

  const statusLabel = (status: SecondDraftProposalStatus): string => {
    switch (status) {
      case "accepted":
        return t("readerStudio.secondDraft.statusAccepted");
      case "handed_off":
        return t("readerStudio.secondDraft.statusHandedOff");
      case "modified_unverified":
        return t("readerStudio.secondDraft.statusModifiedUnverified");
      case "confirmed_keep":
        return t("readerStudio.secondDraft.statusConfirmedKeep");
      case "skipped":
        return t("readerStudio.secondDraft.statusSkipped");
      default:
        return t("readerStudio.secondDraft.statusPending");
    }
  };

  const hasSavedProse = Boolean(chapter.content?.trim() || chapter.wordCount > 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          {t("readerStudio.inspector.chapterProposalsTitle", { count: currentChapterProposals.length })}
        </span>
        {onOpenStudioTab ? (
          <button
            type="button"
            onClick={() => onOpenStudioTab("second_draft")}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            <span>{t("readerStudio.inspector.manageInFullSecondDraft")}</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {allProposals.length > 0 && (hasMultiChapterProposals || currentChapterProposals.length !== allProposals.length) ? (
        <div className="flex items-center gap-1 rounded-lg bg-muted/35 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setScopeFilter("current_chapter")}
            className={`flex-1 rounded-md px-2 py-1 font-medium transition-colors ${
              scopeFilter === "current_chapter"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t("readerStudio.inspector.scopeCurrentChapter", { count: currentChapterProposals.length })}
          </button>
          <button
            type="button"
            onClick={() => setScopeFilter("all_chapters")}
            className={`flex-1 rounded-md px-2 py-1 font-medium transition-colors ${
              scopeFilter === "all_chapters"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t("readerStudio.inspector.scopeAllScannedChapters", { count: allProposals.length })}
          </button>
        </div>
      ) : null}

      {sessionQuery.isPending ? (
        <p className="py-6 text-xs text-muted-foreground">{t("readerStudio.inspector.loadingSecondDraft")}</p>
      ) : !hasSavedProse ? (
        <p className="py-6 text-xs leading-6 text-muted-foreground">
          {t("readerStudio.inspector.noChapterProse")}
        </p>
      ) : visibleProposals.length === 0 ? (
        <div className="space-y-3 rounded-xl bg-muted/30 p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Compass className="size-4 text-primary" aria-hidden="true" />
            <span>{t("readerStudio.inspector.emptySecondDraftTitle")}</span>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {t("readerStudio.inspector.emptySecondDraftReadOnlyDesc")}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {onOpenStudioTab ? (
              <Button
                type="button"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => onOpenStudioTab("second_draft")}
              >
                <span>{t("readerStudio.inspector.goToFullSecondDraftPlan")}</span>
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </Button>
            ) : null}
            {!preview && onOpenChapterDeepEdit ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                onClick={() => onOpenChapterDeepEdit(chapter.id, null)}
              >
                <Maximize2 className="size-3.5" aria-hidden="true" />
                <span>{t("chapterAiReviewAction")}</span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          <p className="rounded-lg bg-muted/25 px-3 py-2 text-[11px] leading-5 text-muted-foreground">
            {t("readerStudio.inspector.secondDraftReadOnlyBanner")}
          </p>
          <div className="divide-y divide-border/60">
            {visibleProposals.map((proposal) => {
              const status = proposalStatus(proposal);
              const excluded = excludedSet.has(proposal.proposalId);
              const isOtherChapter = proposal.chapterId !== chapter.id;
              const hasLocatableQuote = Boolean(proposal.targetQuote?.trim());
              const hasReplacementPreview = Boolean(
                proposal.targetQuote?.trim() && proposal.replacementText?.trim(),
              );
              return (
                <article key={proposal.proposalId} className="space-y-2.5 py-3.5 first:pt-0">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
                      {scopeFilter === "all_chapters" ? (
                        <span className={`truncate font-medium ${isOtherChapter ? "text-primary" : "text-foreground"}`}>
                          {t("readerStudio.inspector.chapterShortLabel", { order: proposal.chapterOrder })}
                        </span>
                      ) : null}
                      {proposal.source === "independent_reader" ? (
                        <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                          {t("readerStudio.handoff.sourceReader")}
                        </span>
                      ) : proposal.source === "focused_review" ? (
                        <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                          {t("readerStudio.handoff.sourceFocusedReview")}
                        </span>
                      ) : null}
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground/80">
                        {passLabel(proposal.pass)}
                      </span>
                      <span className="shrink-0 rounded bg-muted/60 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        {excluded && status === "pending" ? statusLabel("skipped") : statusLabel(status)}
                      </span>
                    </div>
                    {hasLocatableQuote ? (
                      <button
                        type="button"
                        onClick={() => locateProposalInProse(proposal)}
                        className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                      >
                        <Crosshair className="size-3" aria-hidden="true" />
                        <span>
                          {isOtherChapter
                            ? t("readerStudio.inspector.jumpAndLocateInProse", { order: proposal.chapterOrder })
                            : t("readerStudio.inspector.locateInProse")}
                        </span>
                      </button>
                    ) : null}
                  </div>

                  <p className="text-xs leading-5 text-muted-foreground">{proposal.reason}</p>

                  {hasReplacementPreview ? (
                    <div className="space-y-1.5 text-xs">
                      <div className="rounded-lg bg-destructive/[0.04] px-2.5 py-2">
                        <div className="mb-0.5 text-[10px] font-medium text-destructive/80">
                          {t("readerStudio.secondDraft.beforeLabel")}
                        </div>
                        <p className="leading-5 text-foreground/85">{proposal.targetQuote}</p>
                      </div>
                      <div className="rounded-lg bg-emerald-500/[0.06] px-2.5 py-2">
                        <div className="mb-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                          {t("readerStudio.secondDraft.afterLabel")}
                        </div>
                        <p className="leading-5 text-foreground">{proposal.replacementText}</p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      {t("readerStudio.handoff.manualHandoffOnlyHint")}
                    </p>
                  )}

                  {proposal.impactWarning ? (
                    <p className="text-[11px] leading-4 text-amber-700 dark:text-amber-300">
                      {t("readerStudio.secondDraft.impactLabel")}
                      {t("readerStudio.punctuation.colon")}
                      {localizeMessage(proposal.impactWarningUiMessage ?? undefined, proposal.impactWarning)}
                    </p>
                  ) : null}

                  {!preview && onOpenChapterDeepEdit ? (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2.5 text-xs"
                        onClick={() => openProposalInDeepEdit(proposal)}
                      >
                        <Maximize2 className="size-3" aria-hidden="true" />
                        <span>{t("readerStudio.inspector.openProposalInDeepEdit")}</span>
                      </Button>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </>
      )}

      {onSwitchToReader ? (
        <div className="border-t border-border/50 pt-3">
          <button
            type="button"
            onClick={onSwitchToReader}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
          >
            <BookOpenCheck className="size-3.5" aria-hidden="true" />
            <span>{t("readerStudio.inspector.verifyInReaderInline")}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
