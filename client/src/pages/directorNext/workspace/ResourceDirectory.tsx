import {beatChapterLabel} from "./presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {
  BookMarked, BookOpen, BookOpenCheck, BookText, CalendarDays, FileText, GitBranch, Globe2, Layers, ListChecks,
  Lock, Map, Network, Package, Route, ShieldCheck, SlidersHorizontal, Users, Wand2, Workflow, type LucideIcon,
} from "lucide-react";
import type { Selection, WorkspaceBook } from "./model";
import { buildStoryDirectory, beatSelection, chapterSelection, sameSelection, type PlannedChapter } from "./planning";
import { CharacterDirectoryItem } from "./characters/CharacterDirectoryItem";
import { DirectoryBranch } from "./directory/DirectoryBranch";
import { resolveWorkspaceChapterProvenance } from "./chapterProvenance";
import type { StudioTabKey } from "./studio/studioLocalCache";
import "./directory/directory.css";

const chapterLabels = {
  get waiting_planning() { return uiI18n.t("navigationPlanningPending", {ns:"directorNext"}); }, get waiting_writing() { return uiI18n.t("navigationWritingPending", {ns:"directorNext"}); }, get generating() { return uiI18n.t("navigationWriting", {ns:"directorNext"}); }, get reviewing() { return uiI18n.t("navigationChecking", {ns:"directorNext"}); },
  get quality_debt() { return uiI18n.t("navigationNeedsImprovement", {ns:"directorNext"}); }, get replan_required() { return uiI18n.t("navigationNeedsAdjustment", {ns:"directorNext"}); }, get completed() { return uiI18n.t("readable", {ns:"directorNext"}); }, get error() { return uiI18n.t("navigationNeedsAttention", {ns:"directorNext"}); },
};

const entryStyle = "group relative w-full min-w-0 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-muted/65 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=true]:bg-primary/10 aria-[current=true]:font-semibold aria-[current=true]:text-primary aria-[current=true]:before:absolute aria-[current=true]:before:bottom-1.5 aria-[current=true]:before:left-0 aria-[current=true]:before:top-1.5 aria-[current=true]:before:w-[3px] aria-[current=true]:before:rounded-full aria-[current=true]:before:bg-primary";
const childrenStyle = "mb-2 ml-3 border-l border-border/70 pl-2";

export function ResourceDirectory({
  book,
  selected,
  onSelect,
  activeStudioTab = "reader",
  onSelectStudioTab,
}: {
  book: WorkspaceBook;
  selected: Selection;
  onSelect: (item: Selection) => void;
  activeStudioTab?: StudioTabKey;
  onSelectStudioTab?: (tab: StudioTabKey) => void;
}) {
  useUiTranslation("directorNext");
  const tree = buildStoryDirectory(book, book.planning);
  const plansToReview = new Set(book.characterForwardPlanNotices?.map(notice => notice.planId));
  const selectionKey = "id" in selected ? `${selected.kind}:${selected.id}` : selected.kind;
  const characters = book.materials.characters;
  const inCast = ["characters", "character", "character_graph", "character_timeline"].includes(selected.kind);
  const inLedgers = ["foreshadowing", "resources", "character_resources"].includes(selected.kind);
  const inWorld = ["story", "world", "world_map"].includes(selected.kind);

  const sectionLabelStyle = "px-2.5 pb-1 pt-2 text-[11px] font-medium tracking-wide text-muted-foreground/80";

  function row(item: Selection, label: string, Icon: LucideIcon) {
    const active = sameSelection(selected, item) || (item.kind === "resources" && selected.kind === "character_resources");
    return <button type="button" key={"id" in item ? item.id : item.kind} aria-current={active || undefined}
      className={`${entryStyle} flex items-center gap-2.5 text-sm`} onClick={() => onSelect(item)}>
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-colors group-aria-[current=true]:text-primary" />
      <span className="min-w-0 break-words">{label}</span>
    </button>;
  }
  function studioTabRow(tab: StudioTabKey, label: string, Icon: LucideIcon) {
    const active = selected.kind === "reader_studio" && activeStudioTab === tab;
    return <button
      type="button"
      key={`studio:${tab}`}
      aria-current={active || undefined}
      className={`${entryStyle} flex items-center gap-2.5 text-sm`}
      onClick={() => {
        if (onSelectStudioTab) {
          onSelectStudioTab(tab);
        } else {
          onSelect({ kind: "reader_studio" });
        }
      }}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-colors group-aria-[current=true]:text-primary" />
      <span className="min-w-0 break-words">{label}</span>
    </button>;
  }
  function chapterRow(item: PlannedChapter) {
    const target = chapterSelection(item);
    const order = item.chapter?.order ?? item.plan?.chapterOrder;
    const title = item.chapter?.title ?? item.plan?.title;
    const status = item.plan && plansToReview.has(item.plan.id) ? uiI18n.t("navigationReviewNeeded33df16", {ns:"directorNext"}) : item.chapter ? chapterLabels[item.chapter.status] : uiI18n.t("manuscriptPending", {ns:"directorNext"});
    const provenance = item.chapter ? resolveWorkspaceChapterProvenance(item.chapter) : null;
    const stateText = provenance === "human_locked"
      ? (item.chapter?.status === "completed" ? uiI18n.t("navigationLocked", {ns:"directorNext"}) : uiI18n.t("navigationLocked45f73e", {ns:"directorNext", status}))
      : provenance === "human_edited"
        ? (item.chapter?.status === "completed" ? uiI18n.t("proseManuallyEdited", {ns:"directorNext"}) : uiI18n.t("navigationManuallyEdited", {ns:"directorNext", status}))
        : status;
    return <button type="button" key={item.plan?.id ?? item.chapter?.id} aria-current={sameSelection(selected, target) || undefined}
      aria-label={uiI18n.t("navigationChapterd107db", {ns: "directorNext", order: uiTextValue((order), "template"), title: uiTextValue((title), "template"), stateText: uiTextValue((stateText), "template")})} onClick={() => onSelect(target)}
      className={`${entryStyle} chapter-entry gap-x-2 gap-y-0.5 text-sm`}>
      <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground"><UiText namespace="directorNext" messageKey="chapterOrderLabel" values={{order: (order)}} /></span>
      <span className="min-w-0 break-words">{title}</span>
      <span className={`chapter-state inline-flex items-center gap-1 text-xs font-normal ${provenance === "human_locked" ? "text-primary/90" : "text-muted-foreground"}`}>
        {provenance === "human_locked" ? <Lock aria-hidden="true" className="size-3 shrink-0" /> : null}
        {stateText}
      </span>
    </button>;
  }
  function contains(rows: PlannedChapter[]) {
    return rows.some(item => sameSelection(chapterSelection(item), selected));
  }
  function groupHeading(label: string, Icon: LucideIcon, count?: string) {
    return <><Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-sm font-semibold">{label}</span>
      {count && <span className="text-xs tabular-nums text-muted-foreground">{count}</span>}
    </>;
  }

  return <nav aria-label={uiI18n.t("novelResourceDirectory", {ns: "directorNext"})} className="director-directory max-h-[70dvh] min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-4 md:max-h-none">
    <section aria-label={uiI18n.t("readerStudio.directoryGroups.overview", {ns: "directorNext"})}>
      <div className={sectionLabelStyle}>{uiI18n.t("readerStudio.directoryGroups.overview", {ns: "directorNext"})}</div>
      <div className="mb-1 space-y-0.5">
        {row({kind: "book_overview"}, uiI18n.t("bookOverview.directoryLabel", {ns:"directorNext"}), BookText)}
        {row({kind: "production_flow"}, uiI18n.t("productionFlowTitle", {ns:"directorNext"}), Workflow)}
        {studioTabRow("preferences", uiI18n.t("readerStudio.tabs.preferences", {ns:"directorNext"}), SlidersHorizontal)}
      </div>
    </section>

    <section aria-label={uiI18n.t("storyDirectory", {ns: "directorNext"})} className="mt-3 border-t border-border/60 pt-2">
      <div className={sectionLabelStyle}>{uiI18n.t("readerStudio.directoryGroups.manuscript", {ns: "directorNext"})}</div>
      <div className="mb-1 space-y-0.5">
        {row({kind: "volumes"}, uiI18n.t("volumeChapterPlan", {ns:"directorNext"}), Layers)}
      </div>
      <div className="mt-1.5 space-y-1">
        {tree.volumes.map(({ volume, beats, chapters, unassigned }) => {
          const active = contains(chapters) || sameSelection(selected, {kind: "volume", id: volume.id})
            || (selected.kind === "beat" && selected.volumeId === volume.id);
          return <DirectoryBranch key={volume.id} reveal={active ? selectionKey : undefined} heading={<>
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground"><UiText namespace="directorNext" messageKey="navigationVolume" values={{sortOrder: (volume.sortOrder)}} /></span>
            <span className="min-w-0 flex-1 break-words text-base font-semibold leading-snug">{volume.title}</span>
          </>}>
            <div className={childrenStyle}>
              {row({kind: "volume", id: volume.id}, uiI18n.t("navigationViewVolumeOutline", {ns:"directorNext"}), BookMarked)}
              {unassigned.map(chapterRow)}
              {beats.map(({ beat, chapters: beatChapters }) => {
                const target = beatSelection(volume.id, beat);
                const activeBeat = contains(beatChapters) || sameSelection(selected, target);
                const chapterRange = beatChapterLabel(beatChapters);
                return <DirectoryBranch key={beat.key} reveal={activeBeat ? selectionKey : undefined} heading={
                  <span className="beat-label grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-0.5">
                    <span className="min-w-0 break-words text-sm font-medium">{beat.title || beat.label}</span>
                    <span className="max-w-24 truncate text-xs tabular-nums text-muted-foreground" title={chapterRange}>{chapterRange}</span>
                  </span>
                }>
                  <div className={childrenStyle}>
                    {row(target, uiI18n.t("navigationViewBeatGoals", {ns:"directorNext"}), Route)}
                    {beatChapters.map(chapterRow)}
                    {!beatChapters.length && <p className="px-2 py-2 text-xs text-muted-foreground">{uiI18n.t("noChapterPlans", {ns: "directorNext"})}</p>}
                  </div>
                </DirectoryBranch>;
              })}
              {!beats.length && <p className="px-2 py-2 text-xs text-muted-foreground">{uiI18n.t("beatsPendingPlanning", {ns: "directorNext"})}</p>}
            </div>
          </DirectoryBranch>;
        })}
        {tree.unassigned.length > 0 && <DirectoryBranch heading={groupHeading(book.planning ? uiI18n.t("navigationChaptersWithoutAVolume", {ns:"directorNext"}) : uiI18n.t("chapterColumnHeader", {ns:"directorNext"}), FileText, uiI18n.t("navigationChapters8f2af5", {ns:"directorNext", count:tree.unassigned.length}))}
          reveal={contains(tree.unassigned) ? selectionKey : undefined}>
          <div className={childrenStyle}>{tree.unassigned.map(chapterRow)}</div>
        </DirectoryBranch>}
        {!book.planning && <DirectoryBranch heading={groupHeading(uiI18n.t("navigationVolumeOutlines", {ns:"directorNext"}), Layers)} reveal={selected.kind === "volume" ? selectionKey : undefined}>
          <div className={childrenStyle}>
            {book.materials.volumes.map(volume => row({kind: "volume", id: volume.id}, volume.title, BookMarked))}
            {!book.materials.volumes.length && <p className="px-2 py-2 text-xs text-muted-foreground">{uiI18n.t("navigationNoVolumeOutlinesYet", {ns: "directorNext"})}</p>}
          </div>
        </DirectoryBranch>}
      </div>
    </section>

    <section aria-label={uiI18n.t("readerStudio.directoryGroups.readerRevision", {ns: "directorNext"})} className="mt-4 space-y-0.5 border-t border-border/60 pt-2">
      <div className={sectionLabelStyle}>{uiI18n.t("readerStudio.directoryGroups.readerRevision", {ns: "directorNext"})}</div>
      {studioTabRow("reader", uiI18n.t("readerStudio.tabs.reader", {ns:"directorNext"}), BookOpenCheck)}
      {studioTabRow("second_draft", uiI18n.t("readerStudio.tabs.secondDraft", {ns:"directorNext"}), Wand2)}
      {studioTabRow("focused_review", uiI18n.t("readerStudio.tabs.focusedReview", {ns:"directorNext"}), ShieldCheck)}
    </section>

    <section aria-label={uiI18n.t("bookMaterials", {ns: "directorNext"})} className="mt-4 space-y-1 border-t border-border/60 pt-2">
      <div className={sectionLabelStyle}>{uiI18n.t("readerStudio.directoryGroups.storyMaterials", {ns: "directorNext"})}</div>
      <DirectoryBranch heading={groupHeading(uiI18n.t("navigationStoryAndWorld", {ns:"directorNext"}), Globe2)} reveal={inWorld ? selectionKey : undefined}>
        <div className={childrenStyle}>
          {row({kind: "story"}, uiI18n.t("storyPlan", {ns:"directorNext"}), BookOpen)}
          {row({kind: "world"}, uiI18n.t("storyWorldSetting", {ns:"directorNext"}), Globe2)}
          {row({kind: "world_map"}, uiI18n.t("worldMap", {ns:"directorNext"}), Map)}
        </div>
      </DirectoryBranch>
      <DirectoryBranch heading={groupHeading(uiI18n.t("navigationSetupsAndInventory", {ns:"directorNext"}), Package)} reveal={inLedgers ? selectionKey : undefined}>
        <div className={childrenStyle}>
          {row({kind: "foreshadowing"}, uiI18n.t("foreshadowingLabel", {ns:"directorNext"}), ListChecks)}
          {row({kind: "resources"}, uiI18n.t("inventoryResourcesTitle", {ns:"directorNext"}), Package)}
        </div>
      </DirectoryBranch>
      <DirectoryBranch heading={groupHeading(uiI18n.t("profileCharacterDetails", {ns:"directorNext"}), Users, uiI18n.t("navigationCharacters", {ns:"directorNext", count:characters.length}))} reveal={inCast ? selectionKey : undefined}>
        <div className={childrenStyle}>
          {row({kind: "characters"}, uiI18n.t("characterCast", {ns:"directorNext"}), Users)}
          {row({kind: "character_graph"}, uiI18n.t("characterGraph", {ns:"directorNext"}), Network)}
          {row({kind: "character_timeline"}, uiI18n.t("characterTimelineHeading", {ns:"directorNext"}), CalendarDays)}
          {characters.length ? <div className="mt-2 border-t border-border/60 pt-2">
            {characters.map(character => <CharacterDirectoryItem key={character.id} character={character}
              active={selected.kind === "character" && selected.id === character.id}
              onSelect={() => onSelect({kind: "character", id: character.id})} />)}
          </div> : <p className="px-2 py-2 text-xs text-muted-foreground">{uiI18n.t("navigationNoCharactersYet", {ns: "directorNext"})}</p>}
        </div>
      </DirectoryBranch>
    </section>

    <section aria-label={uiI18n.t("readerStudio.directoryGroups.creativeTools", {ns: "directorNext"})} className="mt-4 space-y-0.5 border-t border-border/60 pt-2">
      <div className={sectionLabelStyle}>{uiI18n.t("readerStudio.directoryGroups.creativeTools", {ns: "directorNext"})}</div>
      {studioTabRow("branching", uiI18n.t("readerStudio.tabs.branching", {ns:"directorNext"}), GitBranch)}
      {studioTabRow("learning", uiI18n.t("readerStudio.tabs.learning", {ns:"directorNext"}), BookMarked)}
    </section>
  </nav>;
}
