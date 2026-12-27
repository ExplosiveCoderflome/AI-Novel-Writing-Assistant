import { useMemo, useState } from "react";
import { ArrowRight, BookOpen, GitBranch, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { readableChapter, type Selection, type WorkspaceBook } from "../model";

interface BeginnerAuthorFocusStripProps {
  book: WorkspaceBook;
  preview?: boolean;
  onSelect?: (selection: Selection) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
}

export function BeginnerAuthorFocusStrip({
  book,
  preview = false,
  onSelect,
  onHandoffToBookEdit,
}: BeginnerAuthorFocusStripProps) {
  const { t } = useTranslation("directorNext");
  const [nextIdea, setNextIdea] = useState("");

  const readableChapters = useMemo(
    () => book.chapters.filter(readableChapter).sort((a, b) => a.order - b.order),
    [book.chapters],
  );
  const writtenCount = readableChapters.length;
  const targetCount = book.novel.estimatedChapterCount ?? null;
  const latestChapter = readableChapters[readableChapters.length - 1] ?? null;

  const progressText = targetCount && targetCount > 0
    ? t("bookOverview.focusStrip.progressWithTarget", { written: writtenCount, target: targetCount })
    : t("bookOverview.focusStrip.progressWrittenOnly", { written: writtenCount });

  const latestExcerpt = useMemo(() => {
    if (!latestChapter?.content) return null;
    const compact = latestChapter.content.replace(/\s+/g, " ").trim();
    if (!compact) return null;
    return compact.length > 96 ? `${compact.slice(0, 96)}…` : compact;
  }, [latestChapter]);

  function submitNextIdea() {
    const trimmed = nextIdea.trim();
    if (!trimmed || !onHandoffToBookEdit) return;
    onHandoffToBookEdit(trimmed);
    setNextIdea("");
  }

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

      <div className="flex flex-wrap items-center gap-2.5">
        {onSelect ? (
          <>
            <Button
              type="button"
              size="sm"
              className="h-9 gap-1.5"
              onClick={() => onSelect({ kind: "production_flow" })}
            >
              <Play className="size-3.5" aria-hidden="true" />
              <span>{t("bookOverview.focusStrip.actionContinue")}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 gap-1.5"
              onClick={() => onSelect({ kind: "reader_studio" })}
            >
              <GitBranch className="size-3.5" aria-hidden="true" />
              <span>{t("bookOverview.focusStrip.actionExplore")}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 gap-1.5"
              disabled={!latestChapter}
              onClick={() => {
                if (latestChapter) onSelect({ kind: "chapter", id: latestChapter.id });
              }}
            >
              <BookOpen className="size-3.5" aria-hidden="true" />
              <span>{t("bookOverview.focusStrip.actionReadAndEdit")}</span>
            </Button>
          </>
        ) : null}
      </div>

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
