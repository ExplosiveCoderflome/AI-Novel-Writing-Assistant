import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import type { Chapter, ChapterStatus } from "@ai-novel/shared/types/novel";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, BookOpen, Check, Copy, Download, Edit3, List, Settings2, Sparkles, X } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { downloadNovelExport, getNovelChapters, getNovelDetail } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { saveNovelExport } from "@/lib/novelExport";
import { cn } from "@/lib/utils";
import {getNovelWorkspaceHref, getDirectorWorkspaceHref} from "@/lib/novelRoutes";
import { ManuscriptReviewDialog } from "@/pages/directorNext/workspace/studio/ManuscriptReviewDialog";

function countWords(content: string | null | undefined): number {
  const text = content?.trim() ?? "";
  if (!text) return 0;
  const cjk = text.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  const words = text.replace(/[\u3400-\u9fff]/g, " ").match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g)?.length ?? 0;
  return cjk + words;
}

function formatCount(value: number): string {
  return formatNumber(value);
}

function formatChapterStatus(status?: ChapterStatus | null): string {
  switch (status) {
    case "completed": return uiI18n.t("statusCompleted", {ns: "novelReader"});
    case "pending_review": return uiI18n.t("statusPendingReview", {ns: "novelReader"});
    case "needs_repair": return uiI18n.t("statusNeedsRepair", {ns: "novelReader"});
    case "generating": return uiI18n.t("statusGenerating", {ns: "novelReader"});
    case "pending_generation": return uiI18n.t("statusPendingGeneration", {ns: "novelReader"});
    case "unplanned": return uiI18n.t("statusUnplanned", {ns: "novelReader"});
    default: return uiI18n.t("statusUnmarked", {ns: "novelReader"});
  }
}

function chapterText(content: string | null | undefined): string {
  return content?.trim() ?? "";
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "true");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    document.body.removeChild(area);
  }
}

function safeFileNamePart(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, "-").trim() || "小说";
}

export default function NovelPreview() {
  useUiTranslation("novelReader");
  const { id = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showChapters, setShowChapters] = useState(true);
  const [copied, setCopied] = useState(false);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const selectedChapterId = searchParams.get("chapterId") ?? "";

  const novelQuery = useQuery({
    queryKey: queryKeys.novels.detail(id),
    queryFn: () => getNovelDetail(id),
    enabled: Boolean(id),
  });
  const chaptersQuery = useQuery({
    queryKey: queryKeys.novels.chapters(id),
    queryFn: () => getNovelChapters(id),
    enabled: Boolean(id),
  });

  const novel = novelQuery.data?.data ?? null;
  const directorHref = novel ? getDirectorWorkspaceHref(novel) : null;
  const workspaceHref = novel ? getNovelWorkspaceHref(novel) : `/novels/${encodeURIComponent(id)}/edit`;
  const chapters = useMemo(
    () => [...(chaptersQuery.data?.data ?? [])].sort((a, b) => a.order - b.order),
    [chaptersQuery.data?.data],
  );
  const generatedChapters = useMemo(() => chapters.filter((chapter) => chapterText(chapter.content)), [chapters]);
  const activeChapter = useMemo(
    () => chapters.find((chapter) => chapter.id === selectedChapterId) ?? generatedChapters[0] ?? chapters[0] ?? null,
    [chapters, generatedChapters, selectedChapterId],
  );
  const activeContent = chapterText(activeChapter?.content);
  const totalWordCount = useMemo(() => chapters.reduce((sum, chapter) => sum + countWords(chapter.content), 0), [chapters]);
  const downloadFullMutation = useMutation({
    mutationFn: () => downloadNovelExport(id, "txt", "full", novel?.title).then(saveNovelExport),
    onSuccess: (result) => {
      if (result === "cancelled") return;
      toast.success(uiI18n.t(result === "started" ? "bookDownloadStarted" : "exportSaved", {ns: "novelReader"}));
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("bookDownloadFailed", {ns: "novelReader"})),
  });

  useEffect(() => {
    if (!activeChapter || selectedChapterId === activeChapter.id) return;
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("chapterId", activeChapter.id);
      return next;
    }, { replace: true });
  }, [activeChapter, selectedChapterId, setSearchParams]);

  const selectChapter = (chapter: Chapter) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("chapterId", chapter.id);
      return next;
    });
    if (!window.matchMedia("(min-width: 1024px)").matches) {
      setShowChapters(false);
    }
  };

  const handleCopy = async () => {
    if (!activeContent) return toast.error(uiI18n.t("copyNoText", {ns: "novelReader"}));
    try {
      await copyText(activeContent);
      setCopied(true);
      toast.success(uiI18n.t("copySucceeded", {ns: "novelReader"}));
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error(uiI18n.t("copyFailed", {ns: "novelReader"}));
    }
  };

  const chapterDownload = useMutation({
    mutationFn: saveNovelExport,
    onSuccess: (result) => {
      if (result === "cancelled") return;
      toast.success(uiI18n.t(result === "started" ? "chapterDownloadStarted" : "exportSaved", {ns: "novelReader"}));
    },
    onError: (error) => toast.error(error.message || uiI18n.t("chapterDownloadFailed", {ns: "novelReader"})),
  });
  const handleDownloadChapter = () => {
    if (!activeChapter || !activeContent) return toast.error(uiI18n.t("copyNoText", {ns: "novelReader"}));
    const title = safeFileNamePart(novel?.title ?? "小说");
    const chapterTitle = activeChapter.title?.trim() ? safeFileNamePart(activeChapter.title) : "";
    chapterDownload.mutate({
      blob: new Blob(["\uFEFF", `第 ${activeChapter.order} 章${chapterTitle ? ` ${chapterTitle}` : ""}\n\n${activeContent}`], { type: "text/plain;charset=utf-8" }),
      fileName: `${title}-第${activeChapter.order}章${chapterTitle ? `-${chapterTitle}` : ""}.txt`,
    });
  };

  if (!id) {
    return <div className="flex min-h-full items-center justify-center"><Button asChild><Link to="/novels">{uiI18n.t("backToNovels", {ns: "novelReader"})}</Link></Button></div>;
  }

  const isLoading = novelQuery.isPending || chaptersQuery.isPending;
  const isError = novelQuery.isError || chaptersQuery.isError;

  const backToShelf = (
    <Button asChild variant="ghost">
      <Link to="/novels"><ArrowLeft className="h-4 w-4" />{uiI18n.t("backToShelf", {ns: "novelReader"})}</Link>
    </Button>
  );
  if (isLoading) {
    return <div className="flex min-h-full flex-col items-center justify-center gap-4 text-center text-sm text-muted-foreground">{uiI18n.t("openingBook", {ns: "novelReader"})}{backToShelf}</div>;
  }
  if (isError) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-4 text-center">
        <p className="text-sm text-muted-foreground">{uiI18n.t("bookUnavailable", {ns: "novelReader"})}</p>
        {backToShelf}
        <Button onClick={() => { void novelQuery.refetch(); void chaptersQuery.refetch(); }}>{uiI18n.t("reloadBook", {ns: "novelReader"})}</Button>
      </div>
    );
  }
  if (chapters.length === 0) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-4 text-center">
        <BookOpen className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm text-muted-foreground">{uiI18n.t("noReadableChapters", {ns: "novelReader"})}</p>
        {backToShelf}
        <Button asChild><Link to={workspaceHref}>{directorHref ? uiI18n.t("openDirector", {ns: "novelReader"}) : uiI18n.t("enterWorkspace", {ns: "novelReader"})}</Link></Button>
      </div>
    );
  }

  return (
    <div className="relative h-full overflow-y-auto bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border/70 bg-background/90 backdrop-blur">
        <div className={cn("mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-5 transition-[padding]", showChapters && "lg:pl-[22.5rem]")}>
          <div className="flex items-center gap-1">
            {!showChapters ? (
              <Button type="button" variant="ghost" size="sm" className="-ml-2 text-muted-foreground hover:text-foreground" onClick={() => setShowChapters(true)} title={uiI18n.t("openContents", {ns: "novelReader"})} aria-label={uiI18n.t("openContents", {ns: "novelReader"})}>
                <List className="h-4 w-4" />
              </Button>
            ) : null}
            <Button asChild variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground">
              <Link to="/novels" aria-label={uiI18n.t("backToShelf", {ns: "novelReader"})}><ArrowLeft className="h-4 w-4" /></Link>
            </Button>
          </div>
          <div className="min-w-0 flex-1 text-center">
            <div className="truncate text-sm font-medium">{novel?.title ?? uiI18n.t("previewTitle", {ns: "novelReader"})}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">{activeChapter ? uiI18n.t("chapterNumber", {ns: "novelReader", order: uiTextValue((activeChapter.order), "template")}) : uiI18n.t("reading", {ns: "novelReader"})}</div>
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => setReviewDialogOpen(true)}
              disabled={generatedChapters.length === 0}
              title={uiI18n.t("readerStudio.manuscriptReview.openTrigger", { ns: "directorNext" })}
              aria-label={uiI18n.t("readerStudio.manuscriptReview.openTrigger", { ns: "directorNext" })}
            >
              <Sparkles className="h-4 w-4" /><span className="ml-1.5 hidden xl:inline">{uiI18n.t("readerStudio.manuscriptReview.openTrigger", { ns: "directorNext" })}</span>
            </Button>
            <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground" onClick={handleDownloadChapter} disabled={!activeContent || chapterDownload.isPending} title={uiI18n.t("downloadChapter", {ns: "novelReader"})} aria-label={uiI18n.t("downloadChapter", {ns: "novelReader"})}>
              <Download className="h-4 w-4" /><span className="ml-1.5 hidden xl:inline">{uiI18n.t("thisChapter", {ns: "novelReader"})}</span>
            </Button>
            <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground" onClick={() => downloadFullMutation.mutate()} disabled={downloadFullMutation.isPending || generatedChapters.length === 0} title={uiI18n.t("downloadBook", {ns: "novelReader"})} aria-label={uiI18n.t("downloadBook", {ns: "novelReader"})}>
              <BookOpen className="h-4 w-4" /><span className="ml-1.5 hidden xl:inline">{uiI18n.t("fullBook", {ns: "novelReader"})}</span>
            </Button>
            <Button asChild variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground" title={uiI18n.t("openWorkspace", {ns: "novelReader"})} aria-label={uiI18n.t("openWorkspace", {ns: "novelReader"})}>
              <Link to={`/novels/${id}/edit`}><Settings2 className="h-4 w-4" /></Link>
            </Button>
          </div>
        </div>
      </header>

      <main className={cn("px-6 pb-24 pt-16 transition-[padding] sm:px-10 sm:pt-20", showChapters && "lg:pl-[22.5rem]")}>
        <div className="mx-auto max-w-3xl">
          <div className="mb-12 text-center">
          <div className="text-xs tracking-[0.22em] text-muted-foreground">{novel?.status === "published" ? uiI18n.t("publishedBadge", {ns: "novelReader"}) : uiI18n.t("draftBadge", {ns: "novelReader"})}</div>
          <h1 className="mt-4 text-3xl font-semibold tracking-normal text-foreground sm:text-4xl">{novel?.title ?? uiI18n.t("previewTitle", {ns: "novelReader"})}</h1>
          <p className="mt-3 text-sm text-muted-foreground"><UiText namespace="novelReader" messageKey="bookStatistics" values={{value1: (formatCount(totalWordCount)), length: (generatedChapters.length), length3: (chapters.length)}} /></p>
          </div>

          <article className="whitespace-pre-wrap text-[17px] leading-[2.15] text-foreground sm:text-[18px]">
            {activeContent || uiI18n.t("noChapterText", {ns: "novelReader"})}
          </article>

          <footer className="mt-20 flex items-center justify-center gap-2 border-t border-border/70 pt-6">
            <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void handleCopy()} disabled={!activeContent}>
              {copied ? <Check className="mr-1.5 h-4 w-4" /> : <Copy className="mr-1.5 h-4 w-4" />}
              {copied ? uiI18n.t("copied", {ns: "novelReader"}) : uiI18n.t("copyChapter", {ns: "novelReader"})}
            </Button>
            {activeChapter ? (
                <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
                <Link to={`/novels/${id}/chapters/${activeChapter.id}`}><Edit3 className="mr-1.5 h-4 w-4" />{uiI18n.t("editChapter", {ns: "novelReader"})}</Link>
              </Button>
            ) : null}
          </footer>
        </div>
      </main>

      {showChapters ? (
        <>
          <button type="button" aria-label={uiI18n.t("closeContents", {ns: "novelReader"})} className="fixed inset-0 z-30 bg-foreground/20 lg:hidden" onClick={() => setShowChapters(false)} />
          <aside className="fixed inset-y-0 left-0 z-40 flex w-[min(360px,88vw)] flex-col border-r border-border bg-background shadow-xl lg:shadow-none">
            <div className="flex items-center justify-between border-b border-border/70 px-5 py-4">
              <div><div className="font-medium">{uiI18n.t("contents", {ns: "novelReader"})}</div><div className="mt-1 text-xs text-muted-foreground"><UiText namespace="novelReader" messageKey="contentsStatistics" values={{length: (generatedChapters.length), length2: (chapters.length), value3: (formatCount(totalWordCount))}} /></div></div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowChapters(false)} title={uiI18n.t("closeContents", {ns: "novelReader"})} aria-label={uiI18n.t("closeContents", {ns: "novelReader"})}><X className="h-4 w-4" /></Button>
            </div>
            <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
              {chapters.map((chapter) => {
                const hasContent = Boolean(chapterText(chapter.content));
                return (
                  <button key={chapter.id} type="button" className={cn("w-full rounded-md px-3 py-3 text-left transition hover:bg-muted/70", activeChapter?.id === chapter.id && "bg-muted")} onClick={() => selectChapter(chapter)}>
                    <div className="flex items-center justify-between gap-3"><span className="text-sm font-medium"><UiText namespace="novelReader" messageKey="chapterNumber" values={{order: (chapter.order)}} /></span><span className="text-xs text-muted-foreground"><UiText namespace="novelReader" messageKey="wordCount" values={{value1: (formatCount(countWords(chapter.content)))}} /></span></div>
                    <div className="mt-1 truncate text-sm text-muted-foreground">{chapter.title || uiI18n.t("untitledChapter", {ns: "novelReader"})}</div>
                    <div className="mt-1 text-xs text-muted-foreground">{hasContent ? formatChapterStatus(chapter.chapterStatus) : uiI18n.t("noManuscript", {ns: "novelReader"})}</div>
                  </button>
                );
              })}
            </nav>
          </aside>
        </>
      ) : null}
      <ManuscriptReviewDialog
        open={reviewDialogOpen}
        novelId={id}
        currentChapterOrder={activeChapter?.order ?? null}
        onClose={() => setReviewDialogOpen(false)}
        onDiscussChapter={(order) => {
          const target = chapters.find((ch) => ch.order === order);
          if (target) selectChapter(target);
        }}
      />
    </div>
  );
}
