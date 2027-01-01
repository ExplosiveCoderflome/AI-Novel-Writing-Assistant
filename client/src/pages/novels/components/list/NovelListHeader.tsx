import { useEffect, useRef, useState } from "react";
import { formatNumber } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { featureFlags } from "@/config/featureFlags";
import { Link } from "react-router-dom";
import { BookCopy, BookOpenText, ChevronDown, ExternalLink, FileUp, PenLine, RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DESKTOP_RELEASES_URL, isDemoRouteAvailable, useDemoSession } from "@/components/layout/demo/DemoRuntime";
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
  totalNovels?: number;
  filtered?: boolean;
  recoveryCandidateCount: number;
  summary: NovelListSummaryItem[];
  onOpenRecovery: () => void;
  view: "shelf" | "workbench";
  onViewChange: (view: "shelf" | "workbench") => void;
}) {
  useUiTranslation("novelList");
  useUiTranslation("demo");
  const demo = useDemoSession();
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const supportsReference = !demo || isDemoRouteAvailable("/book-analysis");
  const supportsImport = featureFlags.manuscriptRevisionEnabled && (!demo || isDemoRouteAvailable("/novels/import-manuscript"));

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [moreMenuOpen]);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {props.view === "shelf" ? uiI18n.t("myShelf", { ns: "novelList" }) : uiI18n.t("novelWorkspace", { ns: "novelList" })}
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            {props.view === "shelf"
              ? uiI18n.t("browseYourWorksAndOpenACoverToKeep", { ns: "novelList" })
              : uiI18n.t("manageActiveNovelProjectsAndSeeWhichAreReady", { ns: "novelList" })}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {demo ? (
            <>
              <Button
                type="button"
                disabled
                title={uiI18n.t("showcaseAiButtonHint", { ns: "demo" })}
              >
                <Sparkles className="mr-2 h-4 w-4" aria-hidden="true" />
                {getPrimaryCreateLabel()}
              </Button>
              <Button asChild variant="outline">
                <a href={demo.downloadUrl || DESKTOP_RELEASES_URL} target="_blank" rel="noreferrer">
                  <span>{uiI18n.t("showcaseDownloadLocal", { ns: "demo" })}</span>
                  <ExternalLink className="ml-1.5 h-4 w-4" aria-hidden="true" />
                </a>
              </Button>
            </>
          ) : (
            <>
              <Button asChild>
                <Link to={DIRECTOR_CREATE_LINK}>
                  <Sparkles className="mr-2 h-4 w-4" aria-hidden="true" />
                  {getPrimaryCreateLabel()}
                </Link>
              </Button>

              <div className="relative" ref={moreMenuRef}>
                <Button
                  type="button"
                  variant="outline"
                  aria-expanded={moreMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setMoreMenuOpen((open) => !open)}
                >
                  {uiI18n.t("moreCreateWays", { ns: "novelList" })}
                  <ChevronDown className={`ml-1.5 h-4 w-4 transition-transform duration-150 ${moreMenuOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                </Button>
                {moreMenuOpen ? (
                  <div
                    role="menu"
                    className="absolute right-0 z-30 mt-2 w-56 rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg"
                  >
                    {supportsReference ? (
                      <Link
                        to={REFERENCE_CREATE_LINK}
                        role="menuitem"
                        onClick={() => setMoreMenuOpen(false)}
                        className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted"
                      >
                        <BookCopy className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        <span>{getReferenceCreateLabel()}</span>
                      </Link>
                    ) : null}
                    {SHORT_STORY_CREATE_LINK ? (
                      <Link
                        to={SHORT_STORY_CREATE_LINK}
                        role="menuitem"
                        onClick={() => setMoreMenuOpen(false)}
                        className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted"
                      >
                        <BookOpenText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        <span>{uiI18n.t("createAShortStory", { ns: "novelList" })}</span>
                      </Link>
                    ) : null}
                    <Link
                      to={MANUAL_CREATE_LINK}
                      role="menuitem"
                      onClick={() => setMoreMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted"
                    >
                      <PenLine className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <span>{uiI18n.t("createANovelManually", { ns: "novelList" })}</span>
                    </Link>
                    {supportsImport ? (
                      <>
                        <div className="my-1 border-t border-border/60" />
                        <Link
                          to="/novels/import-manuscript"
                          role="menuitem"
                          onClick={() => setMoreMenuOpen(false)}
                          className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted"
                        >
                          <FileUp className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                          <span>{uiI18n.t("importAManuscriptForRevision", { ns: "novelList" })}</span>
                        </Link>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>

      {props.view === "workbench" && (props.totalNovels !== undefined || props.recoveryCandidateCount > 0) ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-border/60 py-2.5 text-sm">
          {props.totalNovels !== undefined && <>
          <HeaderMetric label={uiI18n.t("current", { ns: "novelList" })} value={uiI18n.t("presentation.pagePosition", { ns: "novelList", page: formatNumber(props.page), total: formatNumber(props.totalPages) })} />
          <HeaderMetric label={uiI18n.t(props.filtered ? "matchingBooks" : "total", { ns: "novelList" })} value={uiI18n.t("presentation.bookCount", { ns: "novelList", count: props.totalNovels, quantity: formatNumber(props.totalNovels) })} />
          {!props.filtered && props.summary.map((item) => (
            <HeaderMetric
              key={item.id}
              label={item.label}
              value={formatNumber(item.value)}
              valueClassName={toneTextClass(item.tone)}
            />
          ))}
          </>}
          {props.recoveryCandidateCount > 0 ? (
            <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-amber-700 hover:text-amber-800 dark:text-amber-300" onClick={props.onOpenRecovery}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {uiI18n.t("presentation.recoveryCount", { ns: "novelList", count: props.recoveryCandidateCount, quantity: formatNumber(props.recoveryCandidateCount) })}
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
