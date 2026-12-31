import { useEffect, useRef, useState } from "react";
import { formatNumber, getLocale, i18n as uiI18n, toUiText as uiTextValue, useTranslation as useUiTranslation } from "@/i18n";
import { BookOpen, Clock3, Copy, Download, Eye, ImagePlus, MoreHorizontal, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import type { ImageTaskStatus } from "@ai-novel/shared/types/image";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { resolveImageAssetUrl } from "@/api/images";
import { getNovelWorkflowAttention } from "@/api/novel/shared";
import { getDirectorWorkspaceHref, getNovelWorkspaceHref } from "@/lib/novelRoutes";
import { normalizeCoverLocalPath } from "../cover/coverPathClipboard";
import { getNovelWorkflowTask, isShortStoryCompleted, type NovelListItem } from "./novelListViewModel";

interface CoverTheme {
  bg: string;
  spine: string;
  accent: string;
  eyebrow: string;
  title: string;
  meta: string;
}

const DEFAULT_COVER_THEMES: CoverTheme[] = [
  {
    bg: "from-[#1e293b] via-[#172130] to-[#0f172a]",
    spine: "from-white/15 to-transparent",
    accent: "bg-amber-300/60",
    eyebrow: "text-amber-200/80",
    title: "text-slate-50",
    meta: "text-slate-300/75",
  },
  {
    bg: "from-[#1b332c] via-[#152923] to-[#0e1c18]",
    spine: "from-emerald-100/15 to-transparent",
    accent: "bg-emerald-300/60",
    eyebrow: "text-emerald-200/80",
    title: "text-stone-50",
    meta: "text-emerald-100/70",
  },
  {
    bg: "from-[#3f2226] via-[#31181c] to-[#1f0f12]",
    spine: "from-rose-100/15 to-transparent",
    accent: "bg-rose-300/60",
    eyebrow: "text-rose-200/80",
    title: "text-stone-50",
    meta: "text-rose-100/70",
  },
  {
    bg: "from-[#252849] via-[#1c1f3a] to-[#131529]",
    spine: "from-indigo-100/15 to-transparent",
    accent: "bg-indigo-300/60",
    eyebrow: "text-indigo-200/80",
    title: "text-slate-50",
    meta: "text-indigo-100/70",
  },
  {
    bg: "from-[#3b2c1d] via-[#2d2115] to-[#1d150d]",
    spine: "from-amber-100/15 to-transparent",
    accent: "bg-amber-300/65",
    eyebrow: "text-amber-200/80",
    title: "text-amber-50",
    meta: "text-amber-100/70",
  },
  {
    bg: "from-[#2f2338] via-[#241a2b] to-[#17101c]",
    spine: "from-purple-100/15 to-transparent",
    accent: "bg-purple-300/60",
    eyebrow: "text-purple-200/80",
    title: "text-stone-50",
    meta: "text-purple-100/70",
  },
];

function pickCoverTheme(seed: string): CoverTheme {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  return DEFAULT_COVER_THEMES[Math.abs(hash) % DEFAULT_COVER_THEMES.length];
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return uiI18n.t("presentation.recentlyEdited", { ns: "novelList" });
  return new Intl.DateTimeFormat(getLocale(), { month: "numeric", day: "numeric" }).format(date);
}

function getFormLabel(novel: NovelListItem): string {
  if (novel.narrativeForm === "short_story") return uiI18n.t("presentation.shortStory", { ns: "novelList" });
  return novel.writingMode === "continuation"
    ? uiI18n.t("presentation.longFormContinuation", { ns: "novelList" })
    : uiI18n.t("presentation.originalLongNovel", { ns: "novelList" });
}

function getProgress(novel: NovelListItem): number {
  if (novel.completionRatio != null) return Math.floor(novel.completionRatio * 100);
  if (isShortStoryCompleted(novel)) return 100;
  const task = novel.narrativeForm === "short_story" ? novel.latestCreationStudioTask : novel.latestAutoDirectorTask;
  if (task) return Math.max(0, Math.min(100, Math.round(task.progress * 100)));
  if (novel.projectStatus === "completed" && novel.outlineStatus === "completed") return 100;
  return 0;
}

function getChapterCountLabel(novel: NovelListItem): string | null {
  if (novel.narrativeForm === "short_story") {
    const words = novel.bookProgress?.writtenWords ?? 0;
    if (words <= 0) return null;
    const key = novel.writingLanguage === "en" ? "presentation.writtenEnglishWords" : "presentation.writtenWords";
    return uiI18n.t(key, { ns: "novelList", count: words, quantity: formatNumber(words) });
  }
  const chapters = novel.bookProgress?.writtenChapters ?? 0;
  if (chapters <= 0) return null;
  return uiI18n.t("presentation.writtenChapters", {
    ns: "novelList",
    count: chapters,
    quantity: formatNumber(chapters),
  });
}

function getPrimaryAction(novel: NovelListItem): { label: string; href: string } {
  const directorHref = getDirectorWorkspaceHref(novel);
  if (directorHref) return { label: uiI18n.t("presentation.openDirectorWorkspace", { ns: "novelList" }), href: directorHref };
  if (novel.narrativeForm === "short_story") {
    const task = novel.latestCreationStudioTask;
    return {
      label: isShortStoryCompleted(novel) || task?.status === "succeeded" ? uiI18n.t("presentation.readWork", { ns: "novelList" }) : uiI18n.t("presentation.continueWriting", { ns: "novelList" }),
      href: `/novels/${novel.id}/story`,
    };
  }
  const task = novel.latestAutoDirectorTask;
  const workspaceHref = getNovelWorkspaceHref(novel);
  const attention = getNovelWorkflowAttention(task);
  if (task?.status === "failed" || task?.status === "cancelled" || attention === "recovery") {
    return { label: uiI18n.t("presentation.resumeWriting", { ns: "novelList" }), href: workspaceHref };
  }
  if (attention === "confirmation") {
    return { label: uiI18n.t("presentation.continue", { ns: "novelList" }), href: workspaceHref };
  }
  return { label: task ? uiI18n.t("presentation.continueWriting", { ns: "novelList" }) : uiI18n.t("presentation.editWork", { ns: "novelList" }), href: workspaceHref };
}

function getPreviewHref(novel: NovelListItem): string | null {
  if (novel.narrativeForm === "short_story") return `/novels/${novel.id}/story`;
  return `/novels/${novel.id}/preview`;
}

function getContinueStatusBadge(novel: NovelListItem): { label: string; className: string } | null {
  if (isShortStoryCompleted(novel)) return null;
  const task = getNovelWorkflowTask(novel);
  if (!task) return null;
  const attention = getNovelWorkflowAttention(task);
  if (task.status === "failed" || task.status === "cancelled" || attention === "recovery") {
    return {
      label: uiI18n.t("recoveryNeeded", { ns: "novelList" }),
      className: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    };
  }
  if (attention === "confirmation") {
    return {
      label: uiI18n.t("presentation.awaitingConfirmation", { ns: "novelList" }),
      className: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    };
  }
  if (task.status === "running" || task.status === "queued") {
    return {
      label: uiI18n.t("presentation.inProgress2", { ns: "novelList" }),
      className: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
    };
  }
  return null;
}

function coverStatusLabel(status?: ImageTaskStatus | null): string {
  if (status === "queued" || status === "running") return uiI18n.t("presentation.generatingCover", { ns: "novelList" });
  if (status === "failed" || status === "cancelled") return uiI18n.t("presentation.regenerateCover", { ns: "novelList" });
  return uiI18n.t("presentation.generateCover", { ns: "novelList" });
}

function EditorialDefaultCover(props: {
  novel: NovelListItem;
  compact?: boolean;
}) {
  const { novel, compact } = props;
  const theme = pickCoverTheme(novel.id);
  const categoryLabel = novel.genre?.name?.trim() || getFormLabel(novel);
  const penName = novel.penName?.trim();

  if (compact) {
    return (
      <div className={`relative flex h-full w-full flex-col justify-between overflow-hidden bg-gradient-to-br ${theme.bg} p-2.5 text-left`}>
        <div className={`pointer-events-none absolute inset-y-0 left-0 w-2 bg-gradient-to-r ${theme.spine}`} aria-hidden="true" />
        <div className={`h-0.5 w-4 rounded-full ${theme.accent}`} />
        <div className={`line-clamp-3 text-[11px] font-semibold leading-4 tracking-tight ${theme.title}`}>
          {novel.title}
        </div>
        <div className="h-1" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className={`relative flex h-full w-full flex-col justify-between overflow-hidden bg-gradient-to-br ${theme.bg} p-5 text-left transition-transform duration-300 ease-out group-hover:scale-[1.02]`}>
      <div className={`pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r ${theme.spine}`} aria-hidden="true" />
      <div className="pointer-events-none absolute inset-y-0 left-3 w-px bg-black/25" aria-hidden="true" />

      <div className="relative pl-1.5">
        <div className={`truncate text-[11px] font-medium tracking-wider ${theme.eyebrow}`}>
          {categoryLabel}
        </div>
        <div className={`mt-2 h-0.5 w-7 rounded-full ${theme.accent}`} />
      </div>

      <div className={`relative pl-1.5 text-lg font-semibold leading-7 tracking-tight line-clamp-4 ${theme.title}`}>
        {novel.title}
      </div>

      {penName ? (
        <div className={`relative truncate border-t border-white/10 pl-1.5 pt-2.5 text-[11px] ${theme.meta}`}>
          {penName}
        </div>
      ) : (
        <div className="h-2" aria-hidden="true" />
      )}
    </div>
  );
}

function ShelfOverflowMenu(props: {
  previewHref: string | null;
  coverLabel?: string;
  onManageCover?: () => void;
  onCopyCoverPath?: () => void;
  onDownload?: () => void;
  onDelete: () => void;
  deleteTitle: string;
}) {
  useUiTranslation("novelList");
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div className="relative" ref={menuRef}>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
        title={uiI18n.t("moreActions", { ns: "novelList" })}
        aria-label={uiI18n.t("moreActions", { ns: "novelList" })}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((current) => !current)}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </Button>
      {open ? (
        <div
          role="menu"
          className="absolute bottom-full right-0 z-30 mb-1.5 w-40 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {props.previewHref ? (
            <Link
              to={props.previewHref}
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors hover:bg-muted"
            >
              <Eye className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>{uiI18n.t("readingPreview", { ns: "novelList" })}</span>
            </Link>
          ) : null}
          {props.onManageCover ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                props.onManageCover?.();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted"
            >
              <ImagePlus className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>{props.coverLabel ?? uiI18n.t("manageCover", { ns: "novelList" })}</span>
            </button>
          ) : null}
          {props.onCopyCoverPath ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                props.onCopyCoverPath?.();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted"
            >
              <Copy className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>{uiI18n.t("copyCoverPath", { ns: "novelList" })}</span>
            </button>
          ) : null}
          {props.onDownload ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                props.onDownload?.();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted"
            >
              <Download className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>{uiI18n.t("exportWork", { ns: "novelList" })}</span>
            </button>
          ) : null}
          <div className="my-1 border-t border-border/60" />
          <button
            type="button"
            role="menuitem"
            title={props.deleteTitle}
            aria-label={props.deleteTitle}
            onClick={() => {
              setOpen(false);
              props.onDelete();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-destructive transition-colors hover:bg-destructive/10"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{props.deleteTitle}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function NovelShelfCard(props: {
  novel: NovelListItem;
  onManageCover?: (novelId: string) => void;
  onCopyCoverPath?: (localPath: string) => void;
  onDownload?: (input: { novelId: string; novelTitle: string }) => void;
  onDelete: (novelId: string, title: string) => void;
}) {
  useUiTranslation("novelList");
  const { novel } = props;
  const directorHref = getDirectorWorkspaceHref(novel);
  const action = getPrimaryAction(novel);
  const progress = directorHref ? 0 : getProgress(novel);
  const chapterLabel = getChapterCountLabel(novel);
  const coverStatus = novel.coverGeneration?.status && novel.coverGeneration.status !== "succeeded"
    ? novel.coverGeneration.status
    : null;
  const hasGeneratedCover = Boolean(novel.primaryCover?.url);
  const coverUrl = novel.primaryCover?.url
    ? resolveImageAssetUrl(novel.primaryCover.url)
    : null;
  const primaryCoverLocalPath = normalizeCoverLocalPath(novel.primaryCover?.localPath);
  const statusLabel = novel.status === "published"
    ? uiI18n.t("published", { ns: "novelList" })
    : uiI18n.t("statusDraft", { ns: "novelList" });
  const primaryMeta = hasGeneratedCover
    ? [novel.genre?.name?.trim() || getFormLabel(novel), chapterLabel, statusLabel].filter(Boolean).join(" · ")
    : [
        chapterLabel
          ?? (progress > 0
            ? uiI18n.t("writingProgress", { ns: "novelList", progress: uiTextValue(progress, "template") })
            : directorHref
              ? statusLabel
              : uiI18n.t("noManuscriptYet", { ns: "novelList" })),
        chapterLabel || progress > 0 ? statusLabel : null,
      ].filter(Boolean).join(" · ");

  return (
    <Card className="group rounded-2xl border-transparent bg-transparent shadow-none transition-colors duration-200 hover:bg-muted/35">
      <CardContent className="flex h-full flex-col p-2">
        <div className="relative">
          <Link
            to={action.href}
            className="block"
            aria-label={`${action.label}《${novel.title}》`}
          >
            <div className="relative aspect-[3/4] overflow-hidden rounded-xl bg-muted/50 transition-transform duration-200 ease-out group-hover:-translate-y-0.5">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={uiI18n.t("coverOf", { ns: "novelList", title: uiTextValue(novel.title, "template") })}
                  className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                  loading="lazy"
                />
              ) : (
                <EditorialDefaultCover novel={novel} />
              )}
              {coverStatus ? (
                <span className="absolute left-2 top-2 rounded-md bg-black/65 px-2 py-0.5 text-[11px] text-white backdrop-blur-sm">
                  {coverStatusLabel(coverStatus)}
                </span>
              ) : null}
              {novel.id.startsWith("demo-sample-novel-") ? (
                <span className="absolute right-2 top-2 rounded-full bg-background/90 px-2 py-0.5 text-[11px] font-medium text-foreground shadow-sm backdrop-blur">
                  {uiI18n.t("sampleNovelBadge", { ns: "novelList" })}
                </span>
              ) : null}
            </div>
          </Link>
          {!hasGeneratedCover && props.onManageCover ? (
            <button
              type="button"
              onClick={() => props.onManageCover?.(novel.id)}
              className="absolute right-2 top-2 rounded-md bg-black/55 px-2 py-1 text-[11px] font-medium text-white opacity-0 backdrop-blur-sm transition-opacity duration-150 hover:bg-black/75 group-hover:opacity-100 focus-visible:opacity-100"
            >
              {coverStatusLabel(coverStatus)}
            </button>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1 flex-col px-1 pb-0.5 pt-2.5">
          <Link
            to={action.href}
            title={novel.title}
            className="line-clamp-1 text-sm font-semibold leading-5 tracking-tight hover:text-primary"
          >
            {novel.title}
          </Link>

          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="truncate">{primaryMeta}</span>
            <span className="inline-flex shrink-0 items-center gap-1">
              <Clock3 className="h-3 w-3" aria-hidden="true" />
              {formatDate(novel.updatedAt)}
            </span>
          </div>

          {!directorHref && progress > 0 ? (
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary/80 transition-[width] duration-500 ease-out" style={{ width: `${progress}%` }} />
            </div>
          ) : null}

          <div className="mt-auto flex items-center gap-1 pt-2.5">
            <Button asChild size="sm" variant="secondary" className="h-8 flex-1 px-2.5 text-xs">
              <Link to={action.href}>
                <BookOpen className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {action.label}
              </Link>
            </Button>
            <ShelfOverflowMenu
              previewHref={getPreviewHref(novel)}
              coverLabel={coverStatusLabel(coverStatus)}
              onManageCover={props.onManageCover ? () => props.onManageCover?.(novel.id) : undefined}
              onCopyCoverPath={props.onCopyCoverPath && primaryCoverLocalPath ? () => props.onCopyCoverPath?.(primaryCoverLocalPath) : undefined}
              onDownload={props.onDownload ? () => props.onDownload?.({ novelId: novel.id, novelTitle: novel.title }) : undefined}
              onDelete={() => props.onDelete(novel.id, novel.title)}
              deleteTitle={uiI18n.t("deleteWork", { ns: "novelList" })}
            />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function NovelContinueCard(props: {
  novel: NovelListItem;
  onManageCover?: (novelId: string) => void;
  onCopyCoverPath?: (localPath: string) => void;
  onDownload?: (input: { novelId: string; novelTitle: string }) => void;
  onDelete: (novelId: string, title: string) => void;
}) {
  useUiTranslation("novelList");
  const { novel } = props;
  const directorHref = getDirectorWorkspaceHref(novel);
  const action = getPrimaryAction(novel);
  const progress = getProgress(novel);
  const chapterLabel = getChapterCountLabel(novel);
  const statusBadge = getContinueStatusBadge(novel);
  const task = getNovelWorkflowTask(novel);
  const isAttention = !isShortStoryCompleted(novel)
    && (task?.status === "failed" || Boolean(getNovelWorkflowAttention(task)));
  const coverUrl = novel.primaryCover?.url
    ? resolveImageAssetUrl(novel.primaryCover.url)
    : null;
  const primaryCoverLocalPath = normalizeCoverLocalPath(novel.primaryCover?.localPath);
  const progressText = [
    getFormLabel(novel),
    chapterLabel,
    !directorHref ? uiI18n.t("writingProgress", { ns: "novelList", progress: uiTextValue(progress, "template") }) : null,
  ].filter(Boolean).join(" · ");

  return (
    <Card className={`group rounded-2xl shadow-none transition-colors duration-200 ${isAttention ? "border-amber-500/35 bg-amber-500/[0.04] hover:bg-amber-500/[0.07]" : "border-transparent bg-muted/30 hover:bg-muted/45"}`}>
      <CardContent className="flex items-center gap-4 p-3.5">
        <Link
          to={action.href}
          className="relative h-[108px] w-[78px] shrink-0 overflow-hidden rounded-lg bg-muted"
          aria-label={`${action.label}《${novel.title}》`}
        >
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={uiI18n.t("coverOf", { ns: "novelList", title: uiTextValue(novel.title, "template") })}
              className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
              loading="lazy"
            />
          ) : (
            <EditorialDefaultCover novel={novel} compact />
          )}
        </Link>

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <Link
              to={action.href}
              title={novel.title}
              className="line-clamp-1 text-[15px] font-semibold leading-6 tracking-tight hover:text-primary"
            >
              {novel.title}
            </Link>
            {statusBadge ? (
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${statusBadge.className}`}>
                {statusBadge.label}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="truncate">{progressText}</span>
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px]">
              <Clock3 className="h-3 w-3" aria-hidden="true" />
              {formatDate(novel.updatedAt)}
            </span>
          </div>

          {!directorHref ? (
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full rounded-full transition-[width] duration-500 ease-out ${isAttention ? "bg-amber-500" : "bg-primary/80"}`}
                style={{ width: `${Math.max(progress, progress > 0 ? 4 : 0)}%` }}
              />
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <Button asChild size="sm" variant={isAttention ? "default" : "secondary"} className="h-8 px-3.5 text-xs">
              <Link to={action.href}>
                <BookOpen className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {action.label}
              </Link>
            </Button>
            <ShelfOverflowMenu
              previewHref={getPreviewHref(novel)}
              coverLabel={uiI18n.t("manageCover", { ns: "novelList" })}
              onManageCover={props.onManageCover ? () => props.onManageCover?.(novel.id) : undefined}
              onCopyCoverPath={props.onCopyCoverPath && primaryCoverLocalPath ? () => props.onCopyCoverPath?.(primaryCoverLocalPath) : undefined}
              onDownload={props.onDownload ? () => props.onDownload?.({ novelId: novel.id, novelTitle: novel.title }) : undefined}
              onDelete={() => props.onDelete(novel.id, novel.title)}
              deleteTitle={uiI18n.t("deleteWork", { ns: "novelList" })}
            />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
