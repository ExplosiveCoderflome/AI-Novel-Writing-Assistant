import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, X } from "lucide-react";
import type { ChapterContractPreview } from "@ai-novel/shared/types/director/chapterContract/preview";
import type { VolumeChapterPlan } from "@ai-novel/shared/types/novel";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { ChapterReferencePanelBody } from "./ChapterReferencePanel";
import { ChapterReaderCompanionTab, type CompanionCurvePayload } from "./ChapterReaderCompanionTab";
import { ChapterSecondDraftCompanionTab } from "./ChapterSecondDraftCompanionTab";
import type { DirectorEditorRevisionFocus, DirectorEditorRevisionQueueItem } from "./editing/DirectorChapterEditor";
import type { WorkspaceChapter } from "./model";

export type ChapterInspectorTab = "reference" | "reader" | "second_draft";

export interface ChapterInspectorRailProps {
  novelId: string;
  chapter: WorkspaceChapter;
  chapters?: readonly WorkspaceChapter[];
  preview?: boolean;
  activeTab: ChapterInspectorTab;
  onTabChange: (tab: ChapterInspectorTab) => void;
  returnToStudioTab?: "reader" | "second_draft" | null;
  onReturnToStudio?: (tab: "reader" | "second_draft") => void;
  onOpenStudioTab?: (tab: "reader" | "second_draft") => void;
  plan?: VolumeChapterPlan | null;
  contractPreview?: ChapterContractPreview | null;
  contractLoading?: boolean;
  contractError?: boolean;
  docked?: boolean;
  closeOnEscape?: boolean;
  onClose: () => void;
  curveBannerOpen?: boolean;
  onToggleCurveBanner?: () => void;
  onCurveDataChange?: (payload: CompanionCurvePayload | null) => void;
  onSwitchChapter?: (chapterId: string, locateQuote?: string, occurrenceIndex?: number) => void;
  onLocateQuoteInChapter?: (quote: string, occurrenceIndex?: number) => void;
  onOpenChapterDeepEdit?: (
    chapterId: string,
    revisionFocus?: DirectorEditorRevisionFocus | null,
    queue?: DirectorEditorRevisionQueueItem[],
    queueIndex?: number,
  ) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
}

interface InspectorBadges {
  chapterId: string;
  readerScore: number | null;
  pendingProposals: number;
}

function emptyInspectorBadges(chapterId: string): InspectorBadges {
  return { chapterId, readerScore: null, pendingProposals: 0 };
}

export function ChapterInspectorRail({
  novelId,
  chapter,
  chapters,
  preview = false,
  activeTab,
  onTabChange,
  returnToStudioTab = null,
  onReturnToStudio,
  onOpenStudioTab,
  plan,
  contractPreview = null,
  contractLoading = false,
  contractError = false,
  docked = false,
  closeOnEscape = true,
  onClose,
  curveBannerOpen = false,
  onToggleCurveBanner,
  onCurveDataChange,
  onSwitchChapter,
  onLocateQuoteInChapter,
  onOpenChapterDeepEdit,
  onHandoffToBookEdit,
}: ChapterInspectorRailProps) {
  const { t } = useTranslation("directorNext");
  // Badges are tagged with their chapter, so a switch hides the previous chapter's values
  // without racing the active tab's own reporting effect.
  const [badges, setBadges] = useState<InspectorBadges>(() => emptyInspectorBadges(chapter.id));
  const chapterId = chapter.id;
  const currentBadges = badges.chapterId === chapterId ? badges : emptyInspectorBadges(chapterId);
  const readerScoreBadge = currentBadges.readerScore;
  const pendingProposalBadge = currentBadges.pendingProposals;
  const activeChapterIdRef = useRef(chapterId);
  useLayoutEffect(() => {
    activeChapterIdRef.current = chapterId;
  }, [chapterId]);
  const handleReaderScoreChange = useCallback((readerScore: number | null) => {
    if (activeChapterIdRef.current !== chapterId) return;
    setBadges((prev) => ({
      ...(prev.chapterId === chapterId ? prev : emptyInspectorBadges(chapterId)),
      readerScore,
    }));
  }, [chapterId]);
  const handlePendingCountChange = useCallback((pendingProposals: number) => {
    if (activeChapterIdRef.current !== chapterId) return;
    setBadges((prev) => ({
      ...(prev.chapterId === chapterId ? prev : emptyInspectorBadges(chapterId)),
      pendingProposals,
    }));
  }, [chapterId]);
  const resolvedChapters = useMemo(() => chapters ?? [chapter], [chapters, chapter]);

  useEffect(() => {
    if (!closeOnEscape) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeOnEscape, onClose]);

  const railTabs: Array<{ key: ChapterInspectorTab; label: string; badge?: string | number | null }> = [
    {
      key: "reference",
      label: t("readerStudio.inspector.tabReference"),
      badge: contractPreview?.needsSync ? "!" : null,
    },
    {
      key: "reader",
      label: t("readerStudio.inspector.tabReader"),
      badge: readerScoreBadge,
    },
    {
      key: "second_draft",
      label: t("readerStudio.inspector.tabSecondDraft"),
      badge: pendingProposalBadge > 0 ? pendingProposalBadge : null,
    },
  ];

  return (
    <aside
      aria-label={t("readerStudio.inspector.railLabel")}
      className={`app-page-enter flex h-full min-h-0 w-full flex-col ${
        docked
          ? "bg-muted/15"
          : "border-l border-border/60 bg-background/95 backdrop-blur-sm"
      }`}
    >
      {returnToStudioTab && onReturnToStudio ? (
        <div className="flex shrink-0 items-center justify-between border-b border-border/50 bg-muted/25 px-3.5 py-2">
          <button
            type="button"
            onClick={() => onReturnToStudio(returnToStudioTab)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:underline"
          >
            <ArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              {returnToStudioTab === "second_draft"
                ? t("readerStudio.inspector.backToSecondDraftOverview")
                : t("readerStudio.inspector.backToReaderOverview")}
            </span>
          </button>
        </div>
      ) : null}

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-2.5">
        <div
          role="tablist"
          aria-label={t("readerStudio.inspector.railLabel")}
          className="flex min-w-0 flex-1 items-center gap-0.5 rounded-lg bg-muted/50 p-0.5"
        >
          {railTabs.map((tab) => {
            const selected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onTabChange(tab.key)}
                className={`inline-flex min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${
                  selected
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span className="truncate">{tab.label}</span>
                {tab.badge !== null && tab.badge !== undefined ? (
                  <span
                    className={`shrink-0 rounded px-1 text-[10px] tabular-nums ${
                      tab.badge === "!"
                        ? "bg-warning/20 text-warning"
                        : selected
                          ? "bg-primary/10 text-primary"
                          : "bg-background/70 text-muted-foreground"
                    }`}
                  >
                    {tab.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={t("chapterReferenceClose")}
          onClick={onClose}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        {activeTab === "reference" ? (
          <ChapterReferencePanelBody
            plan={plan}
            preview={contractPreview}
            loading={contractLoading}
            error={contractError}
          />
        ) : null}

        {activeTab === "reader" ? (
          <ChapterReaderCompanionTab
            novelId={novelId}
            chapter={chapter}
            chapters={resolvedChapters}
            preview={preview}
            curveBannerOpen={curveBannerOpen}
            onToggleCurveBanner={onToggleCurveBanner ?? (() => {})}
            onCurveDataChange={onCurveDataChange}
            onSwitchChapter={onSwitchChapter}
            onLocateQuoteInChapter={onLocateQuoteInChapter}
            onOpenChapterDeepEdit={onOpenChapterDeepEdit}
            onHandoffToBookEdit={onHandoffToBookEdit}
            onSwitchToSecondDraft={() => onTabChange("second_draft")}
            onOpenStudioTab={onOpenStudioTab}
            onCurrentScoreChange={handleReaderScoreChange}
          />
        ) : null}

        {activeTab === "second_draft" ? (
          <ChapterSecondDraftCompanionTab
            novelId={novelId}
            chapter={chapter}
            preview={preview}
            onSwitchChapter={onSwitchChapter}
            onLocateQuoteInChapter={onLocateQuoteInChapter}
            onOpenChapterDeepEdit={onOpenChapterDeepEdit}
            onOpenStudioTab={onOpenStudioTab}
            onSwitchToReader={() => onTabChange("reader")}
            onPendingCountChange={handlePendingCountChange}
          />
        ) : null}
      </div>
    </aside>
  );
}
