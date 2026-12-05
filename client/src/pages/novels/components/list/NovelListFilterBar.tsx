import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Search, SlidersHorizontal } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { StatusFilter, WritingModeFilter } from "./novelListViewModel";

export function NovelListFilterBar(props: {
  status: StatusFilter;
  writingMode: WritingModeFilter;
  onStatusChange: (status: StatusFilter) => void;
  onWritingModeChange: (mode: WritingModeFilter) => void;
  view?: "shelf" | "workbench";
  search?: string;
  onSearchChange?: (value: string) => void;
  narrativeForm?: "all" | "short_story" | "long_novel";
  onNarrativeFormChange?: (value: "all" | "short_story" | "long_novel") => void;
  sort?: "updated" | "created" | "progress";
  onSortChange?: (value: "updated" | "created" | "progress") => void;
}) {
  useUiTranslation("novelList");
  const isShelf = props.view === "shelf";
  if (isShelf) {
    return (
      <section className="flex flex-wrap items-center gap-3 border-b border-border/60 pb-4">
        {props.onSearchChange ? (
          <label className="relative min-w-[220px] flex-1 sm:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={props.search ?? ""} onChange={(event) => props.onSearchChange?.(event.target.value)} placeholder={uiI18n.t("searchTitlesOrDescriptions", {ns: "novelList"})} className="h-10 pl-9" />
          </label>
        ) : null}
        {props.onNarrativeFormChange ? (
          <Select value={props.narrativeForm ?? "all"} onValueChange={(value) => props.onNarrativeFormChange?.(value as "all" | "short_story" | "long_novel")}>
            <SelectTrigger className="h-10 w-[120px] rounded-lg shadow-none"><SelectValue placeholder={uiI18n.t("storyForm", {ns: "novelList"})} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{uiI18n.t("allForms", {ns: "novelList"})}</SelectItem>
              <SelectItem value="long_novel">{uiI18n.t("longForm", {ns: "novelList"})}</SelectItem>
              <SelectItem value="short_story">{uiI18n.t("shortStory", {ns: "novelList"})}</SelectItem>
            </SelectContent>
          </Select>
        ) : null}
        {props.onSortChange ? (
          <Select value={props.sort ?? "updated"} onValueChange={(value) => props.onSortChange?.(value as "updated" | "created" | "progress")}>
            <SelectTrigger className="h-10 w-[132px] rounded-lg shadow-none"><SelectValue placeholder={uiI18n.t("sort", {ns: "novelList"})} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="updated">{uiI18n.t("recentlyEdited", {ns: "novelList"})}</SelectItem>
              <SelectItem value="created">{uiI18n.t("recentlyCreated", {ns: "novelList"})}</SelectItem>
              <SelectItem value="progress">{uiI18n.t("completion", {ns: "novelList"})}</SelectItem>
            </SelectContent>
          </Select>
        ) : null}
      </section>
    );
  }
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4">
      {isShelf && props.onSearchChange ? (
        <label className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={props.search ?? ""} onChange={(event) => props.onSearchChange?.(event.target.value)} placeholder={uiI18n.t("searchTitlesOrDescriptions", {ns: "novelList"})} className="pl-9" />
        </label>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
      <FilterGroup label={uiI18n.t("statusLabel", {ns: "novelList"})}>
        <SegmentButton active={props.status === "all"} onClick={() => props.onStatusChange("all")}>{uiI18n.t("allFilterOption", {ns: "novelList"})}</SegmentButton>
        <SegmentButton active={props.status === "draft"} onClick={() => props.onStatusChange("draft")}>{uiI18n.t("statusDraft", {ns: "novelList"})}</SegmentButton>
        <SegmentButton active={props.status === "published"} onClick={() => props.onStatusChange("published")}>{uiI18n.t("published", {ns: "novelList"})}</SegmentButton>
      </FilterGroup>
      <FilterGroup label={uiI18n.t("typeFilterLabel", {ns: "novelList"})}>
        <SegmentButton active={props.writingMode === "all"} onClick={() => props.onWritingModeChange("all")}>{uiI18n.t("allFilterOption", {ns: "novelList"})}</SegmentButton>
        <SegmentButton active={props.writingMode === "original"} onClick={() => props.onWritingModeChange("original")}>{uiI18n.t("original", {ns: "novelList"})}</SegmentButton>
        <SegmentButton active={props.writingMode === "continuation"} onClick={() => props.onWritingModeChange("continuation")}>{uiI18n.t("continuation", {ns: "novelList"})}</SegmentButton>
      </FilterGroup>
      {isShelf && props.onNarrativeFormChange ? (
        <FilterGroup label={uiI18n.t("form", {ns: "novelList"})}>
          <SegmentButton active={props.narrativeForm === "all"} onClick={() => props.onNarrativeFormChange?.("all")}>{uiI18n.t("allFilterOption", {ns: "novelList"})}</SegmentButton>
          <SegmentButton active={props.narrativeForm === "long_novel"} onClick={() => props.onNarrativeFormChange?.("long_novel")}>{uiI18n.t("longForm", {ns: "novelList"})}</SegmentButton>
          <SegmentButton active={props.narrativeForm === "short_story"} onClick={() => props.onNarrativeFormChange?.("short_story")}>{uiI18n.t("shortStory", {ns: "novelList"})}</SegmentButton>
        </FilterGroup>
      ) : null}
      {isShelf && props.onSortChange ? (
        <FilterGroup label={uiI18n.t("sort", {ns: "novelList"})}>
          <SegmentButton active={props.sort === "updated"} onClick={() => props.onSortChange?.("updated")}><SlidersHorizontal className="mr-1 h-3.5 w-3.5" aria-hidden="true" />{uiI18n.t("recentlyEdited", {ns: "novelList"})}</SegmentButton>
          <SegmentButton active={props.sort === "created"} onClick={() => props.onSortChange?.("created")}>{uiI18n.t("recentlyCreated", {ns: "novelList"})}</SegmentButton>
          <SegmentButton active={props.sort === "progress"} onClick={() => props.onSortChange?.("progress")}>{uiI18n.t("completion", {ns: "novelList"})}</SegmentButton>
        </FilterGroup>
      ) : null}
      </div>
    </section>
  );
}

function FilterGroup(props: {
  label: string;
  children: React.ReactNode;
}) {
  useUiTranslation("novelList");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground">{props.label}</span>
      <div className="inline-flex rounded-lg bg-muted/35 p-1">{props.children}</div>
    </div>
  );
}

function SegmentButton(props: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  useUiTranslation("novelList");
  return (
    <Button
      type="button"
      size="sm"
      variant={props.active ? "default" : "ghost"}
      className="h-8 rounded-md px-3"
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  );
}
