import { formatNumber } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { featureFlags } from "@/config/featureFlags";
import { Link } from "react-router-dom";
import { BookCopy, BookOpenText, LayoutDashboard, Library, RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isDemoRouteAvailable, useDemoSession } from "@/components/layout/demo/DemoRuntime";
import {
  DIRECTOR_CREATE_LINK,
  MANUAL_CREATE_LINK,
  getPrimaryCreateLabel,
  getReferenceCreateLabel,
  REFERENCE_CREATE_LINK,
  SHORT_STORY_CREATE_LINK,
  type NovelListSummaryItem,
} from "./novelListViewModel";
import { toneTextClass } from "./novelListTone";

export function NovelListHeader(props: {
  page: number;
  totalPages: number;
  totalNovels: number;
  recoveryCandidateCount: number;
  summary: NovelListSummaryItem[];
  onOpenRecovery: () => void;
  view: "shelf" | "workbench";
  onViewChange: (view: "shelf" | "workbench") => void;
}) {
  useUiTranslation("novelList");
  const demo = useDemoSession();
  const supportsReference = !demo || isDemoRouteAvailable("/book-analysis");
  const supportsImport = featureFlags.manuscriptRevisionEnabled && (!demo || isDemoRouteAvailable("/novels/import-manuscript"));
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-3">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-semibold tracking-normal">{props.view === "shelf" ? uiI18n.t("myShelf", {ns: "novelList"}) : uiI18n.t("novelWorkspace", {ns: "novelList"})}</h1>
              <div className="inline-flex rounded-md bg-muted/50 p-1" role="tablist" aria-label={uiI18n.t("novelListView", {ns: "novelList"})}>
                <Button type="button" size="sm" variant={props.view === "shelf" ? "default" : "ghost"} onClick={() => props.onViewChange("shelf")} role="tab" aria-selected={props.view === "shelf"}>
                  <Library className="mr-1.5 h-4 w-4" aria-hidden="true" />{uiI18n.t("shelf", {ns: "novelList"})}</Button>
                <Button type="button" size="sm" variant={props.view === "workbench" ? "default" : "ghost"} onClick={() => props.onViewChange("workbench")} role="tab" aria-selected={props.view === "workbench"}>
                  <LayoutDashboard className="mr-1.5 h-4 w-4" aria-hidden="true" />{uiI18n.t("workspaceBreadcrumb", {ns: "novelList"})}</Button>
              </div>
            </div>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              {props.view === "shelf" ? uiI18n.t("browseYourWorksAndOpenACoverToKeep", {ns: "novelList"}) : uiI18n.t("manageActiveNovelProjectsAndSeeWhichAreReady", {ns: "novelList"})}
            </p>
          </div>
        </div>

        <div className="flex max-w-2xl flex-wrap justify-end gap-2">
          {supportsImport ? <Button asChild variant="outline"><Link to="/novels/import-manuscript">{uiI18n.t("importAManuscriptForRevision", {ns: "novelList"})}</Link></Button> : null}
          <Button asChild>
            <Link to={DIRECTOR_CREATE_LINK}>
              <Sparkles className="mr-2 h-4 w-4" aria-hidden="true" />
              {getPrimaryCreateLabel()}
            </Link>
          </Button>
          {supportsReference ? <>
          <Button asChild variant="secondary">
            <Link to={REFERENCE_CREATE_LINK}>
              <BookCopy className="mr-2 h-4 w-4" aria-hidden="true" />
              {getReferenceCreateLabel()}
            </Link>
          </Button>
          </> : null}
          {SHORT_STORY_CREATE_LINK ? (
            <Button asChild variant="outline">
              <Link to={SHORT_STORY_CREATE_LINK}>
                <BookOpenText className="mr-2 h-4 w-4" aria-hidden="true" />
                {uiI18n.t("createAShortStory", {ns: "novelList"})}</Link>
            </Button>
          ) : null}
          <Button asChild variant="outline">
            <Link to={MANUAL_CREATE_LINK}>{uiI18n.t("createANovelManually", {ns: "novelList"})}</Link>
          </Button>
        </div>
      </div>

      {props.view === "workbench" ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-border/60 py-3 text-sm">
          <HeaderMetric label={uiI18n.t("current", {ns: "novelList"})} value={uiI18n.t("presentation.pagePosition", {ns:"novelList", page:formatNumber(props.page), total:formatNumber(props.totalPages)})} />
          <HeaderMetric label={uiI18n.t("total", {ns: "novelList"})} value={uiI18n.t("presentation.bookCount", {ns:"novelList", count:props.totalNovels, quantity:formatNumber(props.totalNovels)})} />
          {props.summary.map((item) => (
            <HeaderMetric
              key={item.id}
              label={item.label}
              value={formatNumber(item.value)}
              valueClassName={toneTextClass(item.tone)}
            />
          ))}
          {props.recoveryCandidateCount > 0 ? (
            <Button type="button" size="sm" variant="ghost" className="h-8 px-2" onClick={props.onOpenRecovery}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {uiI18n.t("presentation.recoveryCount", {ns:"novelList", count:props.recoveryCandidateCount, quantity:formatNumber(props.recoveryCandidateCount)})}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function HeaderMetric(props: {
  label: string;
  value: string;
  valueClassName?: string;
}) {
  useUiTranslation("novelList");
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="text-muted-foreground">{props.label}</span>
      <span className={`font-medium text-foreground ${props.valueClassName ?? ""}`}>{props.value}</span>
    </span>
  );
}
