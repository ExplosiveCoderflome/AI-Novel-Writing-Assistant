import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import {
  Activity,
  BarChart3,
  BookOpen,
  ChevronDown,
  CircleHelp,
  ClipboardCheck,
  History,
  PanelRightClose,
  PanelRightOpen,
  Sparkles,
  X,
} from "lucide-react";
import { ActionTooltip } from "./ActionTooltip";

interface DirectorHeaderToolsProps {
  novelId: string;
  preview: boolean;
  previewOnly: boolean;
  returnOrigin: { path: string; label?: string } | null;
  hasReviewParam: boolean;
  bookEditOpen: boolean;
  stageSummaryOpen: boolean;
  directorOpen: boolean;
  onToggleBookEdit: () => void;
  onToggleStageSummary: () => void;
  onOpenBookHistory: () => void;
  onToggleDirector: () => void;
}

export function DirectorHeaderTools(props: DirectorHeaderToolsProps) {
  useUiTranslation("directorNext");
  const {
    novelId,
    preview,
    previewOnly,
    returnOrigin,
    hasReviewParam,
    bookEditOpen,
    stageSummaryOpen,
    directorOpen,
    onToggleBookEdit,
    onToggleStageSummary,
    onOpenBookHistory,
    onToggleDirector,
  } = props;

  const [moreOpen, setMoreOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const guideRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreOpen && !guideOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (moreOpen && moreRef.current && target && !moreRef.current.contains(target)) {
        setMoreOpen(false);
      }
      if (guideOpen && guideRef.current && target && !guideRef.current.contains(target)) {
        setGuideOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMoreOpen(false);
        setGuideOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [guideOpen, moreOpen]);

  const hasMoreItems = !previewOnly || !preview;

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1">
      {hasReviewParam ? (
        <Button asChild variant="ghost" size="sm" className="h-8">
          <Link to={`/lab/director/${encodeURIComponent(novelId)}`}>
            {uiI18n.t("backToThisBook", { ns: "directorNext" })}
          </Link>
        </Button>
      ) : null}

      {!preview ? (
        <ActionTooltip
          title={uiI18n.t("bookEditAgentButton", { ns: "directorNext" })}
          description={uiI18n.t("headerGuide.bookEditDesc", { ns: "directorNext" })}
        >
          <Button
            data-ai-assistant-surface="toggle"
            variant={bookEditOpen ? "secondary" : "ghost"}
            size="sm"
            aria-expanded={bookEditOpen}
            onClick={onToggleBookEdit}
          >
            <Sparkles className="mr-1.5 size-3.5 text-primary" aria-hidden="true" />
            {uiI18n.t("bookEditAgentButton", { ns: "directorNext" })}
          </Button>
        </ActionTooltip>
      ) : null}

      {!preview ? (
        <ActionTooltip
          title={uiI18n.t("batchStageSummary.headerButton", { ns: "directorNext" })}
          description={uiI18n.t("headerGuide.stageSummaryDesc", { ns: "directorNext" })}
        >
          <Button
            variant={stageSummaryOpen ? "secondary" : "ghost"}
            size="sm"
            aria-expanded={stageSummaryOpen}
            onClick={onToggleStageSummary}
          >
            <ClipboardCheck className="mr-1.5 size-3.5" aria-hidden="true" />
            {uiI18n.t("batchStageSummary.headerButton", { ns: "directorNext" })}
          </Button>
        </ActionTooltip>
      ) : null}

      {!preview ? (
        <ActionTooltip
          title={uiI18n.t("historyAndCurve.bookHistoryButton", { ns: "directorNext" })}
          description={uiI18n.t("headerGuide.bookHistoryDesc", { ns: "directorNext" })}
        >
          <Button variant="ghost" size="sm" onClick={onOpenBookHistory}>
            <History className="mr-1.5 size-3.5" aria-hidden="true" />
            {uiI18n.t("historyAndCurve.bookHistoryButton", { ns: "directorNext" })}
          </Button>
        </ActionTooltip>
      ) : null}

      <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px bg-border/70 sm:inline-block" />

      <ActionTooltip
        title={directorOpen
          ? uiI18n.t("collapseDirectorWorkspace", { ns: "directorNext" })
          : uiI18n.t("showDirectorWorkspace", { ns: "directorNext" })}
        description={uiI18n.t("headerGuide.directorPanelDesc", { ns: "directorNext" })}
      >
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={directorOpen}
          onClick={onToggleDirector}
        >
          {directorOpen
            ? <PanelRightClose className="mr-1.5 size-3.5" aria-hidden="true" />
            : <PanelRightOpen className="mr-1.5 size-3.5" aria-hidden="true" />}
          {directorOpen
            ? uiI18n.t("collapseDirectorWorkspace", { ns: "directorNext" })
            : uiI18n.t("showDirectorWorkspace", { ns: "directorNext" })}
        </Button>
      </ActionTooltip>

      {hasMoreItems ? (
        <div ref={moreRef} className="relative">
          <ActionTooltip
            description={uiI18n.t("headerGuide.moreMenuDesc", { ns: "directorNext" })}
            disabled={moreOpen}
          >
            <Button
              type="button"
              variant={moreOpen ? "secondary" : "ghost"}
              size="sm"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => {
                setGuideOpen(false);
                setMoreOpen((open) => !open);
              }}
            >
              {uiI18n.t("headerGuide.moreButton", { ns: "directorNext" })}
              <ChevronDown className="ml-1 size-3.5 text-muted-foreground" aria-hidden="true" />
            </Button>
          </ActionTooltip>
          {moreOpen ? (
            <div
              role="menu"
              className="absolute right-0 top-full z-50 mt-1.5 w-72 rounded-xl border border-border/80 bg-popover p-1.5 text-popover-foreground shadow-lg"
            >
              {!previewOnly && returnOrigin && returnOrigin.path !== "/novels" ? (
                <Link
                  role="menuitem"
                  to={returnOrigin.path}
                  onClick={() => setMoreOpen(false)}
                  className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted/70"
                >
                  <BookOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-foreground">
                      {uiI18n.t("editorSession.returnToOrigin", {
                        ns: "directorNext",
                        label: returnOrigin.label || uiI18n.t("editorSession.originHome", { ns: "directorNext" }),
                      })}
                    </span>
                  </span>
                </Link>
              ) : null}
              {!previewOnly ? (
                <Link
                  role="menuitem"
                  to="/lab/director"
                  onClick={() => setMoreOpen(false)}
                  className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted/70"
                >
                  <Activity className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-foreground">
                      {uiI18n.t("runHistory", { ns: "directorNext" })}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                      {uiI18n.t("headerGuide.runHistoryDesc", { ns: "directorNext" })}
                    </span>
                  </span>
                </Link>
              ) : null}
              {!preview ? (
                <Link
                  role="menuitem"
                  to={`/novels/${encodeURIComponent(novelId)}/ai-usage`}
                  onClick={() => setMoreOpen(false)}
                  className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted/70"
                >
                  <BarChart3 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-foreground">
                      {uiI18n.t("aiUsage", { ns: "directorNext" })}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                      {uiI18n.t("headerGuide.aiUsageDesc", { ns: "directorNext" })}
                    </span>
                  </span>
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div ref={guideRef} className="relative">
        <ActionTooltip
          description={uiI18n.t("headerGuide.helpButtonHint", { ns: "directorNext" })}
          disabled={guideOpen}
        >
          <Button
            type="button"
            variant={guideOpen ? "secondary" : "ghost"}
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            aria-label={uiI18n.t("headerGuide.helpButtonLabel", { ns: "directorNext" })}
            aria-expanded={guideOpen}
            onClick={() => {
              setMoreOpen(false);
              setGuideOpen((open) => !open);
            }}
          >
            <CircleHelp className="size-4" aria-hidden="true" />
          </Button>
        </ActionTooltip>
        {guideOpen ? (
          <div
            role="dialog"
            aria-label={uiI18n.t("headerGuide.title", { ns: "directorNext" })}
            className="absolute right-0 top-full z-50 mt-1.5 w-80 max-w-[calc(100vw-24px)] rounded-xl border border-border/80 bg-popover p-4 text-popover-foreground shadow-lg"
          >
            <div className="flex items-start justify-between gap-2 pb-2.5">
              <div>
                <h3 className="text-xs font-semibold text-foreground">
                  {uiI18n.t("headerGuide.title", { ns: "directorNext" })}
                </h3>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {uiI18n.t("headerGuide.subtitle", { ns: "directorNext" })}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0 text-muted-foreground"
                aria-label={uiI18n.t("headerGuide.close", { ns: "directorNext" })}
                onClick={() => setGuideOpen(false)}
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
            <div className="space-y-3 border-t border-border/50 pt-3 text-xs">
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {uiI18n.t("headerGuide.groupWrite", { ns: "directorNext" })}
                </div>
                <GuideItem
                  label={uiI18n.t("bookEditAgentButton", { ns: "directorNext" })}
                  desc={uiI18n.t("headerGuide.bookEditDesc", { ns: "directorNext" })}
                />
                <GuideItem
                  label={uiI18n.t("chapterAiReviewAction", { ns: "directorNext" })}
                  desc={uiI18n.t("headerGuide.deepRevisionDesc", { ns: "directorNext" })}
                />
                <GuideItem
                  label={uiI18n.t("directorWorkspaceLabel", { ns: "directorNext" })}
                  desc={uiI18n.t("headerGuide.directorPanelDesc", { ns: "directorNext" })}
                />
              </div>
              <div className="space-y-1.5 border-t border-border/40 pt-2.5">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {uiI18n.t("headerGuide.groupReview", { ns: "directorNext" })}
                </div>
                <GuideItem
                  label={uiI18n.t("batchStageSummary.headerButton", { ns: "directorNext" })}
                  desc={uiI18n.t("headerGuide.stageSummaryDesc", { ns: "directorNext" })}
                />
                <GuideItem
                  label={uiI18n.t("historyAndCurve.bookHistoryButton", { ns: "directorNext" })}
                  desc={uiI18n.t("headerGuide.bookHistoryDesc", { ns: "directorNext" })}
                />
              </div>
              <div className="space-y-1.5 border-t border-border/40 pt-2.5">
                <div className="text-[11px] font-medium text-muted-foreground">
                  {uiI18n.t("headerGuide.groupRecords", { ns: "directorNext" })}
                </div>
                <GuideItem
                  label={uiI18n.t("runHistory", { ns: "directorNext" })}
                  desc={uiI18n.t("headerGuide.runHistoryDesc", { ns: "directorNext" })}
                />
                <GuideItem
                  label={uiI18n.t("aiUsage", { ns: "directorNext" })}
                  desc={uiI18n.t("headerGuide.aiUsageDesc", { ns: "directorNext" })}
                />
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function GuideItem({ label, desc }: { label: string; desc: string }) {
  return (
    <div className="leading-relaxed">
      <span className="font-medium text-foreground">{label}</span>
      <span className="mx-1 text-muted-foreground/60">·</span>
      <span className="text-muted-foreground">{desc}</span>
    </div>
  );
}
