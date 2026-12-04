import { formatNumber, getLocale } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { BookOpen, Clock3, Download, ImagePlus, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import type { ImageTaskStatus } from "@ai-novel/shared/types/image";
import defaultNovelCoverUrl from "@/assets/default-novel-cover.webp";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { resolveImageAssetUrl } from "@/api/images";
import { getNovelWorkspaceHref, getDirectorWorkspaceHref } from "@/lib/novelRoutes";
import type { NovelListItem } from "./novelListViewModel";

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return uiI18n.t("presentation.recentlyEdited", {ns: "novelList"});
  return new Intl.DateTimeFormat(getLocale(), { month: "numeric", day: "numeric" }).format(date);
}

function getFormLabel(novel: NovelListItem): string {
  if (novel.narrativeForm === "short_story") return uiI18n.t("presentation.shortStory", {ns: "novelList"});
  const form = novel.writingMode === "continuation" ? uiI18n.t("presentation.longFormContinuation", {ns: "novelList"}) : uiI18n.t("presentation.originalLongNovel", {ns: "novelList"});
  return novel.directorVersion ? uiI18n.t("presentation.formAndDirector", {ns:"novelList",form,version:novel.directorVersion.toUpperCase()}) : form;
}

function getProgress(novel: NovelListItem): number {
  const task = novel.narrativeForm === "short_story" ? novel.latestCreationStudioTask : novel.latestAutoDirectorTask;
  if (task) return Math.max(0, Math.min(100, Math.round(task.progress * 100)));
  if (novel.projectStatus === "completed" && novel.outlineStatus === "completed") return 100;
  return 0;
}

function getPrimaryAction(novel: NovelListItem): { label: string; href: string } {
  const directorHref = getDirectorWorkspaceHref(novel);
  if (directorHref) return {label: uiI18n.t("presentation.openDirectorWorkspace", {ns: "novelList"}), href: directorHref};
  if (novel.narrativeForm === "short_story") {
    const task = novel.latestCreationStudioTask;
    return {
      label: task?.status === "succeeded" ? uiI18n.t("presentation.readWork", {ns: "novelList"}) : uiI18n.t("presentation.continueWriting", {ns: "novelList"}),
      href: `/novels/${novel.id}/story`,
    };
  }
  const task = novel.latestAutoDirectorTask;
  const workspaceHref = getNovelWorkspaceHref(novel);
  if (task?.status === "failed" || task?.status === "cancelled") {
    return { label: uiI18n.t("presentation.resumeWriting", {ns: "novelList"}), href: workspaceHref };
  }
  if (task?.status === "waiting_approval") {
    return { label: uiI18n.t("presentation.continue", {ns: "novelList"}), href: workspaceHref };
  }
  return { label: task ? uiI18n.t("presentation.continueWriting", {ns: "novelList"}) : uiI18n.t("presentation.editWork", {ns: "novelList"}), href: workspaceHref };
}

function getPreviewHref(novel: NovelListItem): string {
  const directorHref = getDirectorWorkspaceHref(novel);
  if (directorHref) return directorHref;
  return novel.narrativeForm === "short_story"
    ? `/novels/${novel.id}/story`
    : `/novels/${novel.id}/preview`;
}

function coverStatusLabel(status?: ImageTaskStatus | null): string {
  if (status === "queued" || status === "running") return uiI18n.t("presentation.generatingCover", {ns: "novelList"});
  if (status === "failed" || status === "cancelled") return uiI18n.t("presentation.regenerateCover", {ns: "novelList"});
  return uiI18n.t("presentation.generateCover", {ns: "novelList"});
}

export function NovelShelfCard(props: {
  novel: NovelListItem;
  onManageCover?: (novelId: string) => void;
  onDownload: (input: { novelId: string; novelTitle: string }) => void;
  onDelete: (novelId: string, title: string) => void;
}) {
  useUiTranslation("novelList");
  const { novel } = props;
  const directorHref = getDirectorWorkspaceHref(novel);
  const action = getPrimaryAction(novel);
  const progress = getProgress(novel);
  const coverStatus = novel.coverGeneration?.status && novel.coverGeneration.status !== "succeeded"
    ? novel.coverGeneration.status
    : null;
  const hasGeneratedCover = Boolean(novel.primaryCover?.url);
  const coverUrl = novel.primaryCover?.url
    ? resolveImageAssetUrl(novel.primaryCover.url)
    : defaultNovelCoverUrl;

  return (
    <Card className="group overflow-hidden rounded-2xl border-transparent bg-muted/25 shadow-none transition-all duration-200 ease-out hover:-translate-y-1 hover:border-border/70 hover:bg-card hover:shadow-md hover:shadow-black/5">
      <CardContent className="flex h-full flex-col p-2.5">
        <Link to={getPreviewHref(novel)} className="block" aria-label={`${directorHref ? uiI18n.t("open", {ns: "novelList"}) : uiI18n.t("preview", {ns: "novelList"})}《${novel.title}》`}>
          <div className="relative aspect-[2/3] overflow-hidden rounded-xl bg-muted/50">
            <img
              src={coverUrl}
              alt={hasGeneratedCover ? uiI18n.t("coverOf", {ns: "novelList", title: uiTextValue((novel.title), "template")}) : ""}
              className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.035]"
              loading="lazy"
            />
            {!hasGeneratedCover ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/45 px-5 text-center text-white">
                <div className="text-xs tracking-[0.18em] text-white/75">MY NOVEL</div>
                <div className="mt-4 line-clamp-4 text-lg font-semibold leading-7 drop-shadow">{novel.title}</div>
                <div className="mt-5 text-xs text-white/75">{getFormLabel(novel)}</div>
              </div>
            ) : null}
            {coverStatus ? (
              <span className="absolute left-2 top-2 rounded bg-black/65 px-2 py-1 text-[11px] text-white">
                {coverStatusLabel(coverStatus)}
              </span>
            ) : null}
            {novel.id.startsWith("demo-sample-novel-") ? (
              <span className="absolute right-2 top-2 rounded-full bg-background/90 px-2 py-0.5 text-[11px] font-medium text-foreground shadow-sm backdrop-blur">
                {uiI18n.t("sampleNovelBadge", {ns: "novelList"})}
              </span>
            ) : null}
          </div>
        </Link>

        <div className="flex min-h-0 flex-1 flex-col px-1 pb-1 pt-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Link to={action.href} className="line-clamp-1 text-[15px] font-semibold leading-6 tracking-tight hover:text-primary">
                {novel.title}
              </Link>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
                <span>{getFormLabel(novel)}</span>
                {novel.writingPlatform ? <><span aria-hidden="true">·</span><span>{novel.writingPlatform}</span></> : null}
                <span aria-hidden="true">·</span>
                <span>{novel.status === "published" ? uiI18n.t("published", {ns: "novelList"}) : uiI18n.t("statusDraft", {ns: "novelList"})}</span>
              </div>
            </div>
          </div>

          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{directorHref ? uiI18n.t("viewProgressInTheDirectorWorkspace", {ns: "novelList"}) : progress > 0 ? uiI18n.t("writingProgress", {ns: "novelList", progress: uiTextValue((progress), "template")}) : uiI18n.t("noManuscriptYet", {ns: "novelList"})}</span>
              <span className="inline-flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" />{formatDate(novel.updatedAt)}</span>
            </div>
            {!directorHref ? <div className="h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out" style={{ width: `${progress}%` }} />
            </div> : null}
          </div>

          <div className="mt-auto flex items-center gap-1 pt-3">
            <Button asChild size="sm" variant="secondary" className="h-8 flex-1 px-2 text-xs">
              <Link to={action.href}><BookOpen className="mr-1.5 h-4 w-4" aria-hidden="true" />{action.label}</Link>
            </Button>
            {props.onManageCover && <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 w-8 p-0 text-muted-foreground"
              title={coverStatusLabel(coverStatus)}
              aria-label={coverStatusLabel(coverStatus)}
              onClick={() => props.onManageCover?.(novel.id)}
            >
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
            </Button>}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 w-8 p-0 text-muted-foreground"
              title={uiI18n.t("exportWork", {ns: "novelList"})}
              aria-label={uiI18n.t("exportWork", {ns: "novelList"})}
              onClick={() => props.onDownload({ novelId: novel.id, novelTitle: novel.title })}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
              title={uiI18n.t("deleteWork", {ns: "novelList"})}
              aria-label={uiI18n.t("deleteWork", {ns: "novelList"})}
              onClick={() => props.onDelete(novel.id, novel.title)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function NovelContinueCard(props: {
  novel: NovelListItem;
  onManageCover?: (novelId: string) => void;
  onDownload: (input: { novelId: string; novelTitle: string }) => void;
  onDelete: (novelId: string, title: string) => void;
}) {
  useUiTranslation("novelList");
  const { novel } = props;
  const directorHref = getDirectorWorkspaceHref(novel);
  const action = getPrimaryAction(novel);
  const progress = getProgress(novel);
  const hasGeneratedCover = Boolean(novel.primaryCover?.url);
  const coverUrl = novel.primaryCover?.url
    ? resolveImageAssetUrl(novel.primaryCover.url)
    : defaultNovelCoverUrl;

  return (
    <Card className="group rounded-2xl border-transparent bg-muted/25 shadow-none transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-border/70 hover:bg-card hover:shadow-md hover:shadow-black/5">
      <CardContent className="flex min-h-[140px] items-center gap-4 p-3">
        <Link to={getPreviewHref(novel)} className="relative h-[116px] w-[78px] shrink-0 overflow-hidden rounded-lg bg-muted" aria-label={`${directorHref ? uiI18n.t("open", {ns: "novelList"}) : uiI18n.t("preview", {ns: "novelList"})}《${novel.title}》`}>
          <img src={coverUrl} alt={hasGeneratedCover ? uiI18n.t("coverOf", {ns: "novelList", title: uiTextValue((novel.title), "template")}) : ""} className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.035]" loading="lazy" />
          {!hasGeneratedCover ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black/45 px-2 text-center text-[11px] font-medium leading-4 text-white">
              <span className="line-clamp-4 drop-shadow">{novel.title}</span>
            </div>
          ) : null}
        </Link>
        <div className="min-w-0 flex-1 py-1">
          <Link to={action.href} className="line-clamp-2 text-[15px] font-semibold leading-6 tracking-tight hover:text-primary">{novel.title}</Link>
          <div className="mt-1 text-[11px] text-muted-foreground">{getFormLabel(novel)} · {directorHref ? uiI18n.t("viewProgressInTheDirectorWorkspace", {ns: "novelList"}) : uiI18n.t("writingProgress", {ns: "novelList", progress: uiTextValue((progress), "template")})}</div>
          {!directorHref ? <div className="mt-3 h-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
          </div> : null}
          <div className="mt-4 flex items-center gap-1">
            <Button asChild size="sm" variant="secondary" className="h-8 flex-1 px-2 text-xs">
              <Link to={action.href}><BookOpen className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />{action.label}</Link>
            </Button>
            {props.onManageCover && <Button type="button" size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground" title={uiI18n.t("manageCover", {ns: "novelList"})} aria-label={uiI18n.t("manageCover", {ns: "novelList"})} onClick={() => props.onManageCover?.(novel.id)}>
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
            </Button>}
            <Button type="button" size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground" title={uiI18n.t("exportWork", {ns: "novelList"})} aria-label={uiI18n.t("exportWork", {ns: "novelList"})}
              onClick={() => props.onDownload({ novelId: novel.id, novelTitle: novel.title })}>
              <Download className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive" title={uiI18n.t("deleteWork", {ns: "novelList"})} aria-label={uiI18n.t("deleteWork", {ns: "novelList"})} onClick={() => props.onDelete(novel.id, novel.title)}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
