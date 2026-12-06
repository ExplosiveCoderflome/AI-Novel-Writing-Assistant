import { i18n, useTranslation } from "@/i18n";
import type { ReactNode } from "react";
import { ArrowRight, BookOpenText, Check, Circle, Loader2, MessageSquareText, PlusCircle, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { resolveImageAssetUrl } from "@/api/images";
import defaultNovelCoverUrl from "@/assets/default-novel-cover.webp";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getWorkflowBadge } from "@/lib/novelWorkflowTaskUi";
import { getDirectorWorkspaceHref, getNovelEditHref } from "@/lib/novelRoutes";
import { cn } from "@/lib/utils";
import {
  DIRECTOR_CREATE_LINK,
  OPENING_CHAT_LINK,
  formatHomeDate,
  type HomeNextAction,
  MANUAL_CREATE_LINK,
  SHORT_STORY_CREATE_LINK,
  getHomeNovelTask,
  getHomeWrittenChapters,
  isHomeV2Novel,
  type HomeNovelItem,
} from "../homeViewModel";
import { buildHomeJourney } from "../homeJourney";
import HomeBookProgress from "./HomeBookProgress";

export type RenderNovelPrimaryAction = (
  novel: HomeNovelItem,
  options?: {
    size?: "default" | "sm" | "lg";
    stopPropagation?: boolean;
  },
) => ReactNode;

export function HomeNextActionPanel(props: {
  action: HomeNextAction;
  primaryNovel: HomeNovelItem | null;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  renderNovelPrimaryAction: RenderNovelPrimaryAction;
}) {
  useTranslation("home");
  if (props.loading) {
    return (
      <Card className="home-next-action-panel overflow-hidden rounded-3xl bg-[linear-gradient(135deg,hsl(var(--muted)/0.45),hsl(var(--muted)/0.25))]">
        <CardContent className="p-7 sm:p-9">
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {i18n.t("loading", {ns: "home"})}</div>
          <div className="mt-7 space-y-3">
            <div className="app-shimmer h-9 w-2/3 rounded-lg" />
            <div className="app-shimmer h-5 w-full rounded" />
            <div className="app-shimmer h-5 w-3/4 rounded" />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (props.error) {
    return (
      <Card className="home-next-action-panel rounded-3xl border-destructive/25 bg-destructive/[0.04]">
        <CardContent className="space-y-4 p-7 sm:p-9">
          <Badge variant="destructive">{i18n.t("loadFailed", {ns: "home"})}</Badge>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{i18n.t("loadFailedTitle", {ns: "home"})}</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{i18n.t("loadFailedHint", {ns: "home"})}</p>
          </div>
          <Button onClick={props.onRetry}>{i18n.t("reload", {ns: "home"})}</Button>
        </CardContent>
      </Card>
    );
  }

  if (props.action.kind === "starter" || !props.primaryNovel) {
    return <StarterPanel action={props.action} />;
  }

  const novel = props.primaryNovel;
  const task = getHomeNovelTask(novel);
  const directorRoute = getDirectorWorkspaceHref(novel);
  const workflowBadge = isHomeV2Novel(novel) ? null : getWorkflowBadge(task);
  const journey = buildHomeJourney(task);
  const hasGeneratedCover = Boolean(novel.primaryCover?.url);
  const coverUrl = novel.primaryCover?.url
    ? resolveImageAssetUrl(novel.primaryCover.url)
    : defaultNovelCoverUrl;

  return (
    <Card className="home-next-action-panel relative overflow-hidden rounded-3xl bg-[linear-gradient(135deg,hsl(var(--muted)/0.42)_0%,hsl(var(--muted)/0.22)_62%,hsl(var(--info)/0.08)_100%)]">
      <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-info/10 blur-3xl" aria-hidden="true" />
      <div className="pointer-events-none absolute -bottom-28 left-1/3 h-56 w-56 rounded-full bg-primary/[0.055] blur-3xl" aria-hidden="true" />

      <CardContent className="relative p-6 sm:p-8 xl:p-9">
        <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_18rem] xl:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-medium text-info">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                {i18n.t("continueStory", {ns: "home"})}</span>
              {workflowBadge ? <Badge variant="outline" className="border-info/20 bg-background/80 text-foreground">{workflowBadge.label}</Badge> : null}
            </div>

            <div className="mt-5 max-w-4xl">
              <p className="text-sm text-muted-foreground">{i18n.t("writing", {ns: "home"})}</p>
              <h1 className="mt-1 break-words text-3xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-4xl">《{novel.title}》</h1>
              <div className="mt-5 flex items-start gap-3 rounded-2xl bg-background/80 px-4 py-3.5 backdrop-blur-sm transition-colors duration-150">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-muted-foreground">{props.action.eyebrow}</div>
                  <h2 className="mt-0.5 text-lg font-semibold tracking-tight text-foreground">{props.action.title}</h2>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{props.action.reason}</p>
                </div>
              </div>
            </div>

            {isHomeV2Novel(novel) && novel.bookProgress ? <HomeBookProgress progress={novel.bookProgress} /> :
            isHomeV2Novel(novel) ? <p className="mt-7 text-sm text-muted-foreground">{i18n.t("directorProgress", {ns: "home"})}</p> : <div className="mt-7" aria-label={i18n.t("journey", {ns: "home"})}>
              <div className="mb-3 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-foreground">{i18n.t("journey", {ns: "home"})}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{i18n.t("journeyHint", {ns: "home"})}</div>
                </div>
                <div className="text-right">
                  <div className="text-lg font-semibold tabular-nums text-foreground">{journey.progressPercent}%</div>
                  <div className="text-[11px] text-muted-foreground">{i18n.t("currentProgress", {ns: "home"})}</div>
                </div>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-border/70">
                <div className="h-full rounded-full bg-[linear-gradient(90deg,hsl(var(--info)),hsl(var(--primary)))] transition-[width] duration-500 ease-out" style={{ width: `${journey.progressPercent}%` }} />
              </div>
              <ol className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
                {journey.stages.map((stage) => (
                  <li key={stage.id} className={cn(
                    "flex items-center gap-2 text-xs transition-colors",
                    stage.status === "current" ? "font-semibold text-foreground" : "text-muted-foreground",
                  )}>
                    <span className={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all duration-200",
                      stage.status === "completed" && "border-primary bg-primary text-primary-foreground",
                      stage.status === "current" && "border-info bg-info/10 text-info ring-4 ring-info/10",
                      stage.status === "upcoming" && "border-border bg-background text-muted-foreground",
                    )}>
                      {stage.status === "completed" ? <Check className="h-3 w-3" aria-hidden="true" /> : <Circle className="h-2 w-2 fill-current" aria-hidden="true" />}
                    </span>
                    <span>{stage.label}</span>
                  </li>
                ))}
              </ol>
            </div>}
          </div>

          <aside className="flex h-full flex-col rounded-2xl bg-background/85 p-4 backdrop-blur-sm">
            <div className="flex gap-4">
              <div className="group/cover relative aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-xl bg-[linear-gradient(155deg,hsl(var(--primary)),hsl(var(--info)))] xl:w-28">
                <img src={coverUrl} alt={hasGeneratedCover ? i18n.t("cover", {ns: "home", title: novel.title}) : ""} className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover/cover:scale-[1.04]" />
                {!hasGeneratedCover ? (
                  <div className="absolute inset-0 flex flex-col justify-between bg-black/45 p-4 text-white">
                    <BookOpenText className="h-5 w-5 opacity-80" aria-hidden="true" />
                    <div className="line-clamp-4 text-base font-semibold leading-6 drop-shadow">{novel.title}</div>
                  </div>
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-3 text-sm leading-6 text-muted-foreground">{props.action.description}</p>
              </div>
            </div>
            <div className="mt-5 grid gap-2">
              <div className="[&>button]:w-full">
                {props.renderNovelPrimaryAction(novel, { size: "lg" })}
              </div>
              {!isHomeV2Novel(novel) || directorRoute ? <Button asChild variant="ghost" className="text-muted-foreground">
                <Link to={novel.narrativeForm === "short_story"
                  ? `/novels/${novel.id}/story`
                  : directorRoute ?? getNovelEditHref(novel.id, { taskPanel: Boolean(task) })}>
                  {novel.narrativeForm === "short_story" ? i18n.t("readFullStory", {ns: "home"}) : task ? i18n.t("viewCreationHistory", {ns: "home"}) : i18n.t("openWorkspace", {ns: "home"})}
                </Link>
              </Button> : null}
            </div>
          </aside>
        </div>

        <div className="mt-7 grid gap-3 border-t border-border/65 pt-5 sm:grid-cols-2 lg:grid-cols-4">
          <HeroFact label={i18n.t("writtenProse", {ns: "home"})} value={i18n.t("chapterCount", {ns: "home", count: getHomeWrittenChapters(novel)})} />
          <HeroFact label={i18n.t("mainCharacters", {ns: "home"})} value={i18n.t("characterCount", {ns: "home", characters: novel._count.characters, count: novel._count.characters})} />
          <HeroFact label={i18n.t("storyWorld", {ns: "home"})} value={novel.world?.name ?? i18n.t("waitingPreparation", {ns: "home"})} />
          <HeroFact label={i18n.t("recentWriting", {ns: "home"})} value={formatHomeDate(novel.updatedAt)} />
        </div>
      </CardContent>
    </Card>
  );
}

function StarterPanel(props: { action: HomeNextAction }) {
  useTranslation("home");
  return (
    <Card className="home-next-action-panel relative overflow-hidden rounded-3xl bg-[linear-gradient(135deg,hsl(var(--muted)/0.42),hsl(var(--info)/0.08))]">
      <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-info/10 blur-3xl" aria-hidden="true" />
      <CardContent className="relative grid gap-8 p-7 sm:p-9 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-end">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium text-info">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            {props.action.eyebrow}
          </div>
          <div className="mt-5">
            <h1 className="max-w-3xl text-3xl font-semibold leading-tight tracking-[-0.025em] sm:text-4xl">{i18n.t("starterTitle", {ns: "home"})}</h1>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-muted-foreground">{props.action.description}</p>
          </div>
          <div className="mt-6 inline-flex items-start gap-3 rounded-2xl bg-background/85 px-4 py-3 text-sm leading-6 text-muted-foreground">
            <Sparkles className="mt-1 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
            {props.action.reason}
          </div>
        </div>
        <div className="grid gap-2">
          <Button asChild size="lg">
            <Link to={OPENING_CHAT_LINK}><MessageSquareText className="mr-2 h-4 w-4" aria-hidden="true" />{i18n.t("createByChat", {ns: "home"})}</Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link to={DIRECTOR_CREATE_LINK}><PlusCircle className="mr-2 h-4 w-4" aria-hidden="true" />{i18n.t("createLongNovel", {ns: "home"})}</Link>
          </Button>
          {SHORT_STORY_CREATE_LINK ? (
            <Button asChild size="lg" variant="secondary">
              <Link to={SHORT_STORY_CREATE_LINK}><BookOpenText className="mr-2 h-4 w-4" aria-hidden="true" />{i18n.t("createShortStory", {ns: "home"})}</Link>
            </Button>
          ) : null}
          <Button asChild size="lg" variant="ghost" className="text-muted-foreground">
            <Link to={MANUAL_CREATE_LINK}>{i18n.t("createManually", {ns: "home"})}</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function HeroFact(props: { label: string; value: string }) {
  useTranslation("home");
  return (
    <div className="min-w-0 rounded-xl bg-background/55 px-3 py-2.5">
      <div className="text-[11px] text-muted-foreground">{props.label}</div>
      <div className="mt-1 truncate text-sm font-semibold text-foreground">{props.value}</div>
    </div>
  );
}
