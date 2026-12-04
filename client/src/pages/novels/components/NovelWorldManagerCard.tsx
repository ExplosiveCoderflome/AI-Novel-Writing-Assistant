import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatDateTime, formatNumber } from "@/i18n";
import { useMemo, useState } from "react";
import { ArrowRight, BookOpen, Map, Network, Workflow } from "lucide-react";
import type {
  NovelWorldSyncDiff,
  NovelWorldSyncInput,
  NovelWorldView,
} from "@ai-novel/shared/types/novelWorld";
import type { StoryWorldSliceOverrides, StoryWorldSliceView } from "@ai-novel/shared/types/storyWorldSlice";
import { Button } from "@/components/ui/button";
import NovelWorldSourcePanel, { type WorldOption } from "./novelWorld/NovelWorldSourcePanel";
import {
  NovelWorldHandbookDialog,
  type NovelWorldDialogTab,
} from "./novelWorld/NovelWorldHandbookDialog";
import {
  NovelWorldUsageSummary,
  useNovelWorldUsageDraft,
  type NovelWorldUsageCardProps,
} from "./NovelWorldUsageCard";
import { DetailDisclosure } from "./workspaceShell";

interface NovelWorldManagerCardProps {
  view?: NovelWorldView | null;
  syncDiff?: NovelWorldSyncDiff | null;
  worldOptions: WorldOption[];
  selectedWorldId: string;
  isLoading: boolean;
  isImporting: boolean;
  isGenerating: boolean;
  isCreatingManual: boolean;
  isSavingToLibrary: boolean;
  isLoadingSyncDiff: boolean;
  isSyncing: boolean;
  usageView?: StoryWorldSliceView | null;
  usageMessage: string;
  isRefreshingWorldSlice: boolean;
  isSavingWorldSliceOverrides: boolean;
  onImport: Parameters<typeof NovelWorldSourcePanel>[0]["onImport"];
  onCreateManual: Parameters<typeof NovelWorldSourcePanel>[0]["onCreateManual"];
  onGenerate: Parameters<typeof NovelWorldSourcePanel>[0]["onGenerate"];
  onSaveToLibrary: () => void;
  onSync: (payload: NovelWorldSyncInput) => void;
  onRefreshWorldSlice: () => void;
  onSaveWorldSliceOverrides: (patch: StoryWorldSliceOverrides) => void;
}

function labelSourceType(sourceType: string | null | undefined): string {
  switch (sourceType) {
    case "imported":
      return uiI18n.t("presentation.fromTheWorldLibrary", {ns: "novelWorldManagerCard"});
    case "generated":
      return uiI18n.t("presentation.generatedForThisBook", {ns: "novelWorldManagerCard"});
    case "manual":
      return uiI18n.t("presentation.customWorld", {ns: "novelWorldManagerCard"});
    default:
      return uiI18n.t("presentation.notSet", {ns: "novelWorldManagerCard"});
  }
}

function labelSyncDirection(direction: string | null | undefined): string {
  switch (direction) {
    case "push":
      return uiI18n.t("presentation.pushToTheWorldLibraryOnly", {ns: "novelWorldManagerCard"});
    case "pull":
      return uiI18n.t("presentation.pullFromTheWorldLibraryOnly", {ns: "novelWorldManagerCard"});
    case "bidirectional":
      return uiI18n.t("presentation.twoWaySync", {ns: "novelWorldManagerCard"});
    default:
      return uiI18n.t("presentation.syncDisabled", {ns: "novelWorldManagerCard"});
  }
}

function sectionLabel(section: string): string {
  switch (section) {
    case "profile":
      return uiI18n.t("presentation.worldOverview", {ns: "novelWorldManagerCard"});
    case "rules":
      return uiI18n.t("presentation.coreRules", {ns: "novelWorldManagerCard"});
    case "factions":
      return uiI18n.t("presentation.factions", {ns: "novelWorldManagerCard"});
    case "forces":
      return uiI18n.t("presentation.organizations", {ns: "novelWorldManagerCard"});
    case "locations":
      return uiI18n.t("presentation.locations", {ns: "novelWorldManagerCard"});
    case "relations":
      return uiI18n.t("presentation.relationships", {ns: "novelWorldManagerCard"});
    default:
      return section;
  }
}

function formatSyncTime(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return formatDateTime(date, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function firstText(items: Array<string | null | undefined>, fallback: string): string {
  return items.find((item) => Boolean(item)) ?? fallback;
}

function inlineText(items: Array<string | null | undefined>): string | null {
  const compact = items.filter((item): item is string => Boolean(item));
  return compact.length ? compact.join(" · ") : null;
}

function WorldSignal(props: {
  icon: typeof BookOpen;
  label: string;
  count: number;
  sample: string;
}) {
  useUiTranslation("novelWorldManagerCard");
  const Icon = props.icon;

  return (
    <div className="rounded-xl bg-background/75 p-3 shadow-sm ring-1 ring-border/30">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
        {props.label}
      </div>
      <div className="mt-2 text-xl font-semibold text-foreground">{formatNumber(props.count)}</div>
      <div className="mt-1 line-clamp-1 text-xs text-muted-foreground">{props.sample}</div>
    </div>
  );
}

function GenerationChain() {
  useUiTranslation("novelWorldManagerCard");
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {[uiI18n.t("presentation.bookWorld", {ns: "novelWorldManagerCard"}), uiI18n.t("presentation.characters", {ns: "novelWorldManagerCard"}), uiI18n.t("presentation.outline", {ns: "novelWorldManagerCard"}), uiI18n.t("presentation.chapters", {ns: "novelWorldManagerCard"})].map((item, index, array) => (
        <span key={item} className="flex items-center gap-2">
          <span className="rounded-full bg-background/80 px-2 py-1 shadow-sm ring-1 ring-border/25">{item}</span>
          {index < array.length - 1 ? <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /> : null}
        </span>
      ))}
    </div>
  );
}

export default function NovelWorldManagerCard(props: NovelWorldManagerCardProps) {
  const {i18n:worldUiI18n} = useUiTranslation("novelWorldManagerCard");
  const [selectedSyncSections, setSelectedSyncSections] = useState<NovelWorldSyncInput["sections"]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogTab, setDialogTab] = useState<NovelWorldDialogTab>("overview");
  const novelWorld = props.view?.novelWorld ?? null;
  const handbook = props.view?.handbook ?? null;
  const worldAssets = props.view?.assets ?? [];
  const syncHistory = props.view?.syncHistory ?? [];
  const syncDiff = props.syncDiff ?? null;
  const usageProps = useMemo<NovelWorldUsageCardProps>(() => ({
    view: props.usageView,
    message: props.usageMessage,
    isRefreshing: props.isRefreshingWorldSlice,
    isSaving: props.isSavingWorldSliceOverrides,
    onRefresh: props.onRefreshWorldSlice,
    onSave: props.onSaveWorldSliceOverrides,
  }), [
    props.usageView,
    props.usageMessage,
    props.isRefreshingWorldSlice,
    props.isSavingWorldSliceOverrides,
    props.onRefreshWorldSlice,
    props.onSaveWorldSliceOverrides,
  ]);
  const usageDraft = useNovelWorldUsageDraft(usageProps);

  const activeWorldName = useMemo(() => {
    const id = novelWorld?.sourceWorldId ?? props.selectedWorldId;
    return props.worldOptions.find((item) => item.id === id)?.name ?? novelWorld?.title ?? uiI18n.t("presentation.noWorldSelected", {ns: "novelWorldManagerCard"});
  }, [novelWorld?.sourceWorldId, novelWorld?.title, props.selectedWorldId, props.worldOptions, worldUiI18n.resolvedLanguage]);
  const writingStatus = novelWorld
    ? novelWorld.hasStorySlice
      ? uiI18n.t("presentation.writingScopeReady", {ns: "novelWorldManagerCard"})
      : uiI18n.t("presentation.organizeThisBookSWorldScope", {ns: "novelWorldManagerCard"})
    : uiI18n.t("presentation.createABookWorld", {ns: "novelWorldManagerCard"});
  const syncStatus = novelWorld?.syncEnabled
    ? labelSyncDirection(novelWorld.syncDirection)
    : novelWorld?.sourceWorldId
      ? uiI18n.t("presentation.keepAsThisBookSCopy", {ns: "novelWorldManagerCard"})
      : uiI18n.t("presentation.usedWithinThisBook", {ns: "novelWorldManagerCard"});
  const lastSyncedAtText = formatSyncTime(novelWorld?.lastSyncedAt);
  const pendingSections = syncDiff?.differences.length
    ? syncDiff.differences.map((item) => item.section)
    : novelWorld?.syncPendingSections ?? [];
  const pendingSectionText = pendingSections.length > 0 ? pendingSections.map(sectionLabel).join("、") : null;
  const hasSyncDiff = Boolean(syncDiff?.differences.length);
  const forces = handbook?.forces.length ? handbook.forces : handbook?.factions ?? [];
  const summaryText = handbook?.summary
    ?? novelWorld?.coverSummary
    ?? (novelWorld ? uiI18n.t("presentation.thisBookSWorldIsBeingOrganized", {ns: "novelWorldManagerCard"}) : uiI18n.t("presentation.createAWorldForThisBookCharactersOutlinesAnd", {ns: "novelWorldManagerCard"}));
  const themeLine = inlineText([
    handbook?.identity ? uiI18n.t("presentation.identity",{ns:"novelWorldManagerCard",identity:handbook.identity}) : null,
    handbook?.tone ? uiI18n.t("presentation.tone",{ns:"novelWorldManagerCard",tone:handbook.tone}) : null,
    ...(handbook?.themes.slice(0, 4) ?? []),
  ]);

  const openDialog = (tab: NovelWorldDialogTab) => {
    setDialogTab(tab);
    setDialogOpen(true);
  };

  return (
    <section className="space-y-5">
      <section className="overflow-hidden rounded-2xl bg-muted/10 shadow-sm ring-1 ring-border/35">
        <div className="grid gap-5 p-5 xl:grid-cols-[minmax(0,1.25fr)_420px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {props.isLoading ? <span>{uiI18n.t("loading", {ns: "novelWorldManagerCard"})}</span> : null}
              <span>{novelWorld ? labelSourceType(novelWorld.sourceType) : uiI18n.t("noSourceSelected", {ns: "novelWorldManagerCard"})}</span>
              <span>{writingStatus}</span>
              <span>{syncStatus}</span>
              {lastSyncedAtText ? <span><UiText namespace="novelWorldManagerCard" messageKey="synced" values={{lastSyncedAtText: (lastSyncedAtText)}} /></span> : null}
              {pendingSectionText ? <span><UiText namespace="novelWorldManagerCard" messageKey="pending" values={{pendingSectionText: (pendingSectionText)}} /></span> : null}
            </div>
            <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <div className="text-sm text-muted-foreground">{uiI18n.t("thisBookWorld", {ns: "novelWorldManagerCard"})}</div>
                <h2 className="mt-1 truncate text-3xl font-semibold tracking-normal text-foreground">{activeWorldName}</h2>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {novelWorld ? (
                  <>
                    <Button type="button" onClick={() => openDialog("overview")}>{uiI18n.t("openTheWorldHandbook", {ns: "novelWorldManagerCard"})}</Button>
                    <Button type="button" variant="outline" onClick={() => openDialog("usage")}>{uiI18n.t("organizeTheScope", {ns: "novelWorldManagerCard"})}</Button>
                  </>
                ) : (
                  <Button asChild>
                    <a href="#novel-world-source">{uiI18n.t("chooseOrGenerateABookWorld", {ns: "novelWorldManagerCard"})}</a>
                  </Button>
                )}
                {hasSyncDiff ? (
                  <Button type="button" variant="outline" onClick={() => openDialog("sync")}>{uiI18n.t("reviewSyncDifferences", {ns: "novelWorldManagerCard"})}</Button>
                ) : null}
              </div>
            </div>

            <div className="mt-5 max-w-4xl text-lg leading-8 text-foreground/85">
              {summaryText}
            </div>
            {themeLine ? <div className="mt-3 text-sm leading-6 text-muted-foreground">{themeLine}</div> : null}

            <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <WorldSignal
                icon={BookOpen}
                label={uiI18n.t("coreRules", {ns: "novelWorldManagerCard"})}
                count={handbook?.coreRules.length ?? 0}
                sample={handbook?.coreRules[0]?.name ?? uiI18n.t("presentation.addWorldRules", {ns: "novelWorldManagerCard"})}
              />
              <WorldSignal
                icon={Network}
                label={uiI18n.t("majorOrganizations", {ns: "novelWorldManagerCard"})}
                count={forces.length}
                sample={forces[0]?.name ?? uiI18n.t("presentation.addOrganizations", {ns: "novelWorldManagerCard"})}
              />
              <WorldSignal
                icon={Map}
                label={uiI18n.t("storyLocations", {ns: "novelWorldManagerCard"})}
                count={handbook?.locations.length ?? 0}
                sample={handbook?.locations[0]?.name ?? uiI18n.t("presentation.addLocations", {ns: "novelWorldManagerCard"})}
              />
              <WorldSignal
                icon={Workflow}
                label={uiI18n.t("coreTensions", {ns: "novelWorldManagerCard"})}
                count={handbook?.tensions.length ?? 0}
                sample={handbook?.tensions[0] ?? uiI18n.t("presentation.addStoryTensions", {ns: "novelWorldManagerCard"})}
              />
            </div>

            <div className="mt-6 flex flex-col gap-3 rounded-xl bg-background/70 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="text-sm font-medium text-foreground">{uiI18n.t("writingUsesThisWorld", {ns: "novelWorldManagerCard"})}</div>
                <div className="mt-1 text-xs leading-5 text-muted-foreground">
                  {novelWorld?.hasStorySlice
                    ? uiI18n.t("charactersOutlinesAndChaptersPrioritizeTheRulesOrganizationsAnd", {ns: "novelWorldManagerCard"})
                    : uiI18n.t("organizeThisBookSScopeToGiveGenerationMore", {ns: "novelWorldManagerCard"})}
                </div>
              </div>
              <GenerationChain />
            </div>
          </div>

          <aside className="space-y-4 rounded-2xl bg-background/65 p-4 shadow-sm ring-1 ring-border/30">
            <div>
              <div className="text-sm font-medium text-foreground">{uiI18n.t("worldConstraints", {ns: "novelWorldManagerCard"})}</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">
                {firstText([
                  props.usageView?.slice?.coreWorldFrame,
                  handbook?.generationGuidance?.chapterUses[0],
                  novelWorld?.hasStorySlice ? uiI18n.t("presentation.chapterGenerationUsesThisBookSWorldScope", {ns: "novelWorldManagerCard"}) : null,
                ], uiI18n.t("presentation.createABookWorldToSeeTheConstraintsChapter", {ns: "novelWorldManagerCard"}))}
              </div>
            </div>
            <div className="grid gap-3 text-sm">
              {[
                { label: uiI18n.t("presentation.rules", {ns: "novelWorldManagerCard"}), value: props.usageView?.slice?.appliedRules.length ?? handbook?.coreRules.length ?? 0 },
                { label: uiI18n.t("presentation.organizations", {ns: "novelWorldManagerCard"}), value: props.usageView?.slice?.activeForces.length ?? forces.length },
                { label: uiI18n.t("presentation.locations", {ns: "novelWorldManagerCard"}), value: props.usageView?.slice?.activeLocations.length ?? handbook?.locations.length ?? 0 },
                { label: uiI18n.t("presentation.pressure", {ns: "novelWorldManagerCard"}), value: props.usageView?.slice?.pressureSources.length ?? handbook?.tensions.length ?? 0 },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between border-t border-border/45 pt-2">
                  <span className="text-muted-foreground">{item.label}</span>
                  <span className="font-semibold text-foreground">{item.value}</span>
                </div>
              ))}
            </div>
          </aside>
        </div>
      </section>

      {novelWorld ? (
        <NovelWorldUsageSummary
          {...usageProps}
          draft={usageDraft}
          onOpenDetails={() => openDialog("usage")}
        />
      ) : (
        <DetailDisclosure
          title={uiI18n.t("chooseOrGenerateABookWorld", {ns: "novelWorldManagerCard"})}
          description={uiI18n.t("importFromTheWorldLibraryGenerateFromThisBook", {ns: "novelWorldManagerCard"})}
          meta={uiI18n.t("presentation.chooseAWorld", {ns: "novelWorldManagerCard"})}
          defaultOpen
        >
          <div id="novel-world-source">
            <NovelWorldSourcePanel
              worldOptions={props.worldOptions}
              selectedWorldId={props.selectedWorldId}
              isImporting={props.isImporting}
              isGenerating={props.isGenerating}
              isCreatingManual={props.isCreatingManual}
              onImport={props.onImport}
              onCreateManual={props.onCreateManual}
              onGenerate={props.onGenerate}
            />
          </div>
        </DetailDisclosure>
      )}

      <NovelWorldHandbookDialog
        open={dialogOpen}
        activeTab={dialogTab}
        onOpenChange={setDialogOpen}
        onTabChange={setDialogTab}
        novelWorld={novelWorld}
        handbook={handbook}
        worldAssets={worldAssets}
        syncHistory={syncHistory}
        syncDiff={syncDiff}
        activeWorldName={activeWorldName}
        worldOptions={props.worldOptions}
        selectedWorldId={props.selectedWorldId}
        isImporting={props.isImporting}
        isGenerating={props.isGenerating}
        isCreatingManual={props.isCreatingManual}
        isSavingToLibrary={props.isSavingToLibrary}
        isLoadingSyncDiff={props.isLoadingSyncDiff}
        isSyncing={props.isSyncing}
        selectedSyncSections={selectedSyncSections}
        onSelectedSyncSectionsChange={setSelectedSyncSections}
        onImport={props.onImport}
        onCreateManual={props.onCreateManual}
        onGenerate={props.onGenerate}
        onSaveToLibrary={props.onSaveToLibrary}
        onSync={props.onSync}
        usageProps={usageProps}
        usageDraft={usageDraft}
      />
    </section>
  );
}
