import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookMarked,
  BookOpen,
  BookOpenCheck,
  ChevronDown,
  ChevronUp,
  GitBranch,
  Play,
  ShieldCheck,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { readableChapter, type Selection, type WorkspaceBook } from "../model";
import type { StudioTabKey } from "../studio/studioLocalCache";

interface BeginnerAuthorFocusStripProps {
  book: WorkspaceBook;
  preview?: boolean;
  onSelect?: (selection: Selection) => void;
  onSelectStudioTab?: (tab: StudioTabKey) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
}

export function BeginnerAuthorFocusStrip({
  book,
  preview = false,
  onSelect,
  onSelectStudioTab,
  onHandoffToBookEdit,
}: BeginnerAuthorFocusStripProps) {
  const { t } = useTranslation("directorNext");
  const [nextIdea, setNextIdea] = useState("");
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);

  const readableChapters = useMemo(
    () => book.chapters.filter(readableChapter).sort((a, b) => a.order - b.order),
    [book.chapters],
  );
  const writtenCount = readableChapters.length;
  const targetCount = book.novel.estimatedChapterCount ?? null;
  const latestChapter = readableChapters[readableChapters.length - 1] ?? null;

  // Safety & recovery warnings are computed strictly from structured chapter statuses
  // and remain permanently visible even while optional pro tools are collapsed.
  const recoveryChapters = useMemo(
    () => book.chapters
      .filter((ch) => ch.status === "error" || ch.status === "replan_required")
      .sort((a, b) => a.order - b.order),
    [book.chapters],
  );
  const qualityReminderChapters = useMemo(
    () => book.chapters
      .filter((ch) => ch.status === "quality_debt")
      .sort((a, b) => a.order - b.order),
    [book.chapters],
  );

  const progressText = targetCount && targetCount > 0
    ? t("bookOverview.focusStrip.progressWithTarget", { written: writtenCount, target: targetCount })
    : t("bookOverview.focusStrip.progressWrittenOnly", { written: writtenCount });

  const latestExcerpt = useMemo(() => {
    if (!latestChapter?.content) return null;
    const compact = latestChapter.content.replace(/\s+/g, " ").trim();
    if (!compact) return null;
    return compact.length > 96 ? `${compact.slice(0, 96)}…` : compact;
  }, [latestChapter]);

  function openOptionalTool(tab: StudioTabKey) {
    if (onSelectStudioTab) {
      onSelectStudioTab(tab);
    } else if (onSelect) {
      onSelect({ kind: "reader_studio" });
    }
  }

  function submitNextIdea() {
    const trimmed = nextIdea.trim();
    if (!trimmed || !onHandoffToBookEdit) return;
    onHandoffToBookEdit(trimmed);
    setNextIdea("");
  }

  const optionalTools: Array<{ tab: StudioTabKey; label: string; Icon: typeof BookOpenCheck }> = [
    { tab: "reader", label: t("bookOverview.focusStrip.toolReader"), Icon: BookOpenCheck },
    { tab: "second_draft", label: t("bookOverview.focusStrip.toolSecondDraft"), Icon: Wand2 },
    { tab: "focused_review", label: t("bookOverview.focusStrip.toolFocusedReview"), Icon: ShieldCheck },
    { tab: "branching", label: t("bookOverview.focusStrip.toolBranching"), Icon: GitBranch },
    { tab: "learning", label: t("bookOverview.focusStrip.toolLearning"), Icon: BookMarked },
  ];

  return (
    <section
      aria-label={t("bookOverview.focusStrip.heading")}
      className="space-y-4 rounded-xl bg-muted/30 p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-foreground">
          {t("bookOverview.focusStrip.heading")}
        </h3>
        <span className="text-xs font-medium tabular-nums text-primary">
          {progressText}
        </span>
      </div>

      {/* Safety & recovery alert — NEVER folded into optional tools */}
      {recoveryChapters.length > 0 ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/5 px-3.5 py-2.5 text-sm"
        >
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span className="font-medium">
              {t("bookOverview.focusStrip.safetyAlertHeading", { count: recoveryChapters.length })}
            </span>
          </div>
          {onSelect ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 border-destructive/40 text-destructive hover:bg-destructive/10"
              onClick={() => onSelect({ kind: "chapter", id: recoveryChapters[0].id })}
            >
              {t("bookOverview.focusStrip.safetyAlertAction")}
            </Button>
          ) : null}
        </div>
      ) : qualityReminderChapters.length > 0 ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/35 bg-warning/5 px-3.5 py-2 text-xs text-foreground"
        >
          <span>
            {t("bookOverview.focusStrip.qualityReminderHeading", { count: qualityReminderChapters.length })}
          </span>
          {onSelect ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => onSelect({ kind: "chapter", id: qualityReminderChapters[0].id })}
            >
              {t("bookOverview.focusStrip.qualityReminderAction")}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-1 text-sm leading-6 text-foreground/90">
        {latestChapter ? (
          <>
            <p className="font-medium text-foreground">
              {t("bookOverview.focusStrip.latestChapterLine", {
                order: latestChapter.order,
                title: latestChapter.title,
              })}
            </p>
            {latestExcerpt ? (
              <p className="text-xs leading-5 text-muted-foreground">{latestExcerpt}</p>
            ) : null}
          </>
        ) : (
          <p className="text-xs leading-5 text-muted-foreground">
            {t("bookOverview.focusStrip.noChaptersYet")}
          </p>
        )}
      </div>

      {/* Single clear recommended next step + direct Auto Director access */}
      {onSelect ? (
        <div className="flex flex-wrap items-center gap-2.5">
          {latestChapter ? (
            <>
              <Button
                type="button"
                size="sm"
                className="h-9 gap-1.5"
                onClick={() => onSelect({ kind: "chapter", id: latestChapter.id })}
              >
                <BookOpen className="size-3.5" aria-hidden="true" />
                <span>{t("bookOverview.focusStrip.actionReadLatest", { order: latestChapter.order })}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 gap-1.5"
                onClick={() => onSelect({ kind: "production_flow" })}
              >
                <Play className="size-3.5" aria-hidden="true" />
                <span>{t("bookOverview.focusStrip.actionContinueDirector")}</span>
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              className="h-9 gap-1.5"
              onClick={() => onSelect({ kind: "production_flow" })}
            >
              <Play className="size-3.5" aria-hidden="true" />
              <span>{t("bookOverview.focusStrip.actionStartFirstChapter")}</span>
            </Button>
          )}

          <button
            type="button"
            aria-expanded={moreToolsOpen}
            onClick={() => setMoreToolsOpen((prev) => !prev)}
            className="ml-auto inline-flex h-9 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <span>{t("bookOverview.focusStrip.moreToolsToggle")}</span>
            {moreToolsOpen
              ? <ChevronUp className="size-3.5" aria-hidden="true" />
              : <ChevronDown className="size-3.5" aria-hidden="true" />}
          </button>
        </div>
      ) : null}

      {/* On-demand optional tools (collapsed by default; full access preserved for experienced authors) */}
      {onSelect && moreToolsOpen ? (
        <div className="space-y-2 border-t border-border/50 pt-3">
          <p className="text-xs text-muted-foreground">
            {t("bookOverview.focusStrip.moreToolsHint")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {optionalTools.map(({ tab, label, Icon }) => (
              <Button
                key={tab}
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                onClick={() => openOptionalTool(tab)}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span>{label}</span>
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      {!preview && onHandoffToBookEdit ? (
        <div className="space-y-1.5 border-t border-border/50 pt-3.5">
          <label
            htmlFor={`next-story-idea-${book.novel.id}`}
            className="block text-xs font-medium text-muted-foreground"
          >
            {t("bookOverview.focusStrip.promptLabel")}
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id={`next-story-idea-${book.novel.id}`}
              type="text"
              value={nextIdea}
              onChange={(event) => setNextIdea(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  submitNextIdea();
                }
              }}
              placeholder={t("bookOverview.focusStrip.promptPlaceholder")}
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 shrink-0 gap-1.5"
              disabled={!nextIdea.trim()}
              onClick={submitNextIdea}
            >
              <span>{t("bookOverview.focusStrip.promptSubmit")}</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
