import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { LayoutDashboard, Library, RotateCcw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SEARCH_LIMIT } from "./novelListFilters";
import type { StatusFilter, WritingModeFilter } from "./novelListViewModel";

export function NovelListFilterBar(props: {
  status: StatusFilter;
  writingMode: WritingModeFilter;
  onStatusChange: (status: StatusFilter) => void;
  onWritingModeChange: (mode: WritingModeFilter) => void;
  view?: "shelf" | "workbench";
  onViewChange?: (view: "shelf" | "workbench") => void;
  totalNovels?: number;
  recoveryCandidateCount?: number;
  onOpenRecovery?: () => void;
  search?: string;
  onSearchChange?: (value: string) => void;
  narrativeForm?: "all" | "short_story" | "long_novel";
  onNarrativeFormChange?: (value: "all" | "short_story" | "long_novel") => void;
  sort?: "updated" | "created" | "progress";
  onSortChange?: (value: "updated" | "created" | "progress") => void;
}) {
  useUiTranslation("novelList");
  const isShelf = props.view === "shelf";

  const viewSwitcher = props.onViewChange ? (
    <div className="inline-flex rounded-lg bg-muted/50 p-0.5" role="tablist" aria-label={uiI18n.t("novelListView", { ns: "novelList" })}>
      <Button
        type="button"
        size="sm"
        variant={isShelf ? "default" : "ghost"}
        className="h-8 rounded-md px-2.5 text-xs"
        onClick={() => props.onViewChange?.("shelf")}
        role="tab"
        aria-selected={isShelf}
      >
        <Library className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
        {uiI18n.t("shelf", { ns: "novelList" })}
      </Button>
      <Button
        type="button"
        size="sm"
        variant={!isShelf ? "default" : "ghost"}
        className="h-8 rounded-md px-2.5 text-xs"
        onClick={() => props.onViewChange?.("workbench")}
        role="tab"
        aria-selected={!isShelf}
      >
        <LayoutDashboard className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
        {uiI18n.t("workspaceBreadcrumb", { ns: "novelList" })}
      </Button>
    </div>
  ) : null;

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
        {props.onSearchChange ? (
          <label className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              maxLength={SEARCH_LIMIT}
              aria-label={uiI18n.t("searchTitlesOrDescriptions", { ns: "novelList" })}
              value={props.search ?? ""}
              onChange={(event) => props.onSearchChange?.(event.target.value)}
              placeholder={uiI18n.t("searchTitlesOrDescriptions", { ns: "novelList" })}
              className="h-9 pl-9 text-sm"
            />
            {(props.search?.length ?? 0) >= SEARCH_LIMIT && (
              <span role="status" className="mt-1 block text-xs text-muted-foreground">{uiI18n.t("searchLimit", {ns: "novelList"})}</span>
            )}
          </label>
        ) : null}
        {props.onNarrativeFormChange ? (
          <Select value={props.narrativeForm ?? "all"} onValueChange={(value) => props.onNarrativeFormChange?.(value as "all" | "short_story" | "long_novel")}>
            <SelectTrigger aria-label={uiI18n.t("storyForm", { ns: "novelList" })} className="h-9 w-[112px] rounded-lg text-xs shadow-none">
              <SelectValue placeholder={uiI18n.t("storyForm", { ns: "novelList" })} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{uiI18n.t("allForms", { ns: "novelList" })}</SelectItem>
              <SelectItem value="long_novel">{uiI18n.t("longForm", { ns: "novelList" })}</SelectItem>
              <SelectItem value="short_story">{uiI18n.t("shortStory", { ns: "novelList" })}</SelectItem>
            </SelectContent>
          </Select>
        ) : null}
        <Select value={props.status} onValueChange={(value) => props.onStatusChange(value as StatusFilter)}>
          <SelectTrigger aria-label={uiI18n.t("statusLabel", { ns: "novelList" })} className="h-9 w-[108px] rounded-lg text-xs shadow-none">
            <SelectValue placeholder={uiI18n.t("statusLabel", { ns: "novelList" })} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{uiI18n.t("allStatuses", { ns: "novelList" })}</SelectItem>
            <SelectItem value="draft">{uiI18n.t("statusDraft", { ns: "novelList" })}</SelectItem>
            <SelectItem value="published">{uiI18n.t("published", { ns: "novelList" })}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={props.writingMode} onValueChange={value => props.onWritingModeChange(value as WritingModeFilter)}>
          <SelectTrigger aria-label={uiI18n.t("typeFilterLabel", {ns: "novelList"})} className="h-9 w-[116px] rounded-lg text-xs shadow-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{uiI18n.t("allModes", {ns: "novelList"})}</SelectItem>
            <SelectItem value="original">{uiI18n.t("original", {ns: "novelList"})}</SelectItem>
            <SelectItem value="continuation">{uiI18n.t("continuation", {ns: "novelList"})}</SelectItem>
          </SelectContent>
        </Select>
        {props.onSortChange ? (
          <Select value={props.sort ?? "updated"} onValueChange={(value) => props.onSortChange?.(value as "updated" | "created" | "progress")}>
            <SelectTrigger aria-label={uiI18n.t("sort", { ns: "novelList" })} className="h-9 w-[120px] rounded-lg text-xs shadow-none">
              <SelectValue placeholder={uiI18n.t("sort", { ns: "novelList" })} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="updated">{uiI18n.t("recentlyEdited", { ns: "novelList" })}</SelectItem>
              <SelectItem value="created">{uiI18n.t("recentlyCreated", { ns: "novelList" })}</SelectItem>
              <SelectItem value="progress">{uiI18n.t("completion", { ns: "novelList" })}</SelectItem>
            </SelectContent>
          </Select>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {isShelf && typeof props.totalNovels === "number" ? (
          <span className="text-xs text-muted-foreground">
            {uiI18n.t("presentation.bookCount", { ns: "novelList", count: props.totalNovels, quantity: formatNumber(props.totalNovels) })}
          </span>
        ) : null}
        {isShelf && props.recoveryCandidateCount && props.recoveryCandidateCount > 0 && props.onOpenRecovery ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 border-amber-500/40 bg-amber-500/10 px-2.5 text-xs text-amber-700 hover:bg-amber-500/15 hover:text-amber-800 dark:text-amber-300"
            onClick={props.onOpenRecovery}
          >
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            {uiI18n.t("presentation.recoveryCount", { ns: "novelList", count: props.recoveryCandidateCount, quantity: formatNumber(props.recoveryCandidateCount) })}
          </Button>
        ) : null}
        {viewSwitcher}
      </div>
    </section>
  );
}
