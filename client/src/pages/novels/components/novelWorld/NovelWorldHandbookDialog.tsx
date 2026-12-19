import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Link } from "react-router-dom";
import { BookOpen, GitCompareArrows, GitFork, Library, Map, Network, Workflow } from "lucide-react";
import type {
  NovelWorldAssetSummary,
  NovelWorldHandbook,
  NovelWorldSummary,
  NovelWorldSyncDiff,
  NovelWorldSyncInput,
  NovelWorldSyncRecordSummary,
} from "@ai-novel/shared/types/novelWorld";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { DetailDisclosure } from "../workspaceShell";
import {
  NovelWorldUsageDetails,
  type NovelWorldUsageCardProps,
  type NovelWorldUsageDraftState,
} from "../NovelWorldUsageCard";
import NovelWorldSourcePanel, { type WorldOption } from "./NovelWorldSourcePanel";

export type NovelWorldDialogTab = "overview" | "rules" | "guidance" | "usage" | "sync";

interface NovelWorldHandbookDialogProps {
  open: boolean;
  activeTab: NovelWorldDialogTab;
  onOpenChange: (open: boolean) => void;
  onTabChange: (tab: NovelWorldDialogTab) => void;
  novelWorld: NovelWorldSummary | null;
  handbook: NovelWorldHandbook | null;
  worldAssets: NovelWorldAssetSummary[];
  syncHistory: NovelWorldSyncRecordSummary[];
  syncDiff: NovelWorldSyncDiff | null;
  activeWorldName: string;
  worldOptions: WorldOption[];
  selectedWorldId: string;
  isImporting: boolean;
  isGenerating: boolean;
  isCreatingManual: boolean;
  isSavingToLibrary: boolean;
  isLoadingSyncDiff: boolean;
  isSyncing: boolean;
  selectedSyncSections: NovelWorldSyncInput["sections"];
  onSelectedSyncSectionsChange: (sections: NovelWorldSyncInput["sections"]) => void;
  onImport: Parameters<typeof NovelWorldSourcePanel>[0]["onImport"];
  onCreateManual: Parameters<typeof NovelWorldSourcePanel>[0]["onCreateManual"];
  onGenerate: Parameters<typeof NovelWorldSourcePanel>[0]["onGenerate"];
  onSaveToLibrary: () => void;
  onSync: (payload: NovelWorldSyncInput) => void;
  usageProps: NovelWorldUsageCardProps;
  usageDraft: NovelWorldUsageDraftState;
}

const ASSET_ICON_BY_TYPE: Record<NovelWorldAssetSummary["assetType"], typeof BookOpen> = {
  map: Map,
  faction_diagram: Network,
  timeline: GitFork,
  character_network: GitCompareArrows,
  power_system_tree: Workflow,
};

function labelSourceType(sourceType: string | null | undefined): string {
  switch (sourceType) {
    case "imported":
      return uiI18n.t("presentation.fromTheWorldLibrary", {ns: "novelNovelWorld"});
    case "generated":
      return uiI18n.t("presentation.generatedFromThisNovel", {ns: "novelNovelWorld"});
    case "manual":
      return uiI18n.t("presentation.customWorld", {ns: "novelNovelWorld"});
    default:
      return uiI18n.t("presentation.notSet", {ns: "novelNovelWorld"});
  }
}

function labelSyncDirection(direction: string | null | undefined): string {
  switch (direction) {
    case "push":
      return uiI18n.t("presentation.pushToTheLibraryOnly", {ns: "novelNovelWorld"});
    case "pull":
      return uiI18n.t("presentation.pullFromTheLibraryOnly", {ns: "novelNovelWorld"});
    case "bidirectional":
      return uiI18n.t("presentation.twoWaySyncAvailable", {ns: "novelNovelWorld"});
    default:
      return uiI18n.t("presentation.noSync", {ns: "novelNovelWorld"});
  }
}

function sectionLabel(section: string): string {
  switch (section) {
    case "profile":
      return uiI18n.t("presentation.worldOverview", {ns: "novelNovelWorld"});
    case "rules":
      return uiI18n.t("presentation.coreRules", {ns: "novelNovelWorld"});
    case "factions":
      return uiI18n.t("presentation.factions", {ns: "novelNovelWorld"});
    case "forces":
      return uiI18n.t("presentation.organizations", {ns: "novelNovelWorld"});
    case "locations":
      return uiI18n.t("presentation.locations", {ns: "novelNovelWorld"});
    case "relations":
      return uiI18n.t("presentation.relationships", {ns: "novelNovelWorld"});
    default:
      return section;
  }
}

function labelAssetStatus(status: string, hasRenderData: boolean): string {
  if (hasRenderData || status === "ready") {
    return uiI18n.t("presentation.availableToView", {ns: "novelNovelWorld"});
  }
  switch (status) {
    case "draft":
      return uiI18n.t("presentation.preparing", {ns: "novelNovelWorld"});
    case "archived":
      return uiI18n.t("presentation.archived", {ns: "novelNovelWorld"});
    default:
      return uiI18n.t("presentation.awaitingGeneration", {ns: "novelNovelWorld"});
  }
}

function assetReadinessHint(assetType: NovelWorldAssetSummary["assetType"]): string {
  switch (assetType) {
    case "map":
      return uiI18n.t("presentation.addStoryLocationsAndRisksToShowRegionsAnd", {ns: "novelNovelWorld"});
    case "faction_diagram":
      return uiI18n.t("presentation.addOrganizationsGoalsAndPressuresToShowFactionRelationships", {ns: "novelNovelWorld"});
    case "timeline":
      return uiI18n.t("presentation.addCoreConflictsAndSharedConsequencesToShowChanges", {ns: "novelNovelWorld"});
    case "character_network":
      return uiI18n.t("presentation.addOrganizationalTiesAndFactionPressuresToGroundCharacter", {ns: "novelNovelWorld"});
    case "power_system_tree":
      return uiI18n.t("presentation.addCoreRulesCostsAndBoundariesSoTheSystem", {ns: "novelNovelWorld"});
    default:
      return uiI18n.t("presentation.completeTheWorldHandbookBeforePreparingVisualAssets", {ns: "novelNovelWorld"});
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
  return date.toLocaleString(uiI18n.resolvedLanguage, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function InlineMeta(props: { items: Array<string | null | undefined> }) {
  useUiTranslation("novelNovelWorld");
  const items = props.items.filter((item): item is string => Boolean(item));
  if (!items.length) {
    return null;
  }
  return <div className="mt-3 text-xs leading-5 text-muted-foreground">{items.join(" · ")}</div>;
}

function SectionTitle(props: { title: string; description?: string }) {
  useUiTranslation("novelNovelWorld");
  return (
    <div>
      <div className="text-base font-semibold text-foreground">{props.title}</div>
      {props.description ? <div className="mt-1 text-sm leading-6 text-muted-foreground">{props.description}</div> : null}
    </div>
  );
}

function EmptyLine(props: { children: string }) {
  useUiTranslation("novelNovelWorld");
  return <div className="rounded-md border border-dashed border-border/70 px-3 py-2 text-sm text-muted-foreground">{props.children}</div>;
}

function WorldOverviewTab(props: {
  novelWorld: NovelWorldSummary | null;
  handbook: NovelWorldHandbook | null;
  activeWorldName: string;
}) {
  useUiTranslation("novelNovelWorld");
  const { novelWorld, handbook } = props;

  return (
    <div className="space-y-8">
      <section>
        <SectionTitle title={uiI18n.t("worldOverview", {ns: "novelNovelWorld"})} description={uiI18n.t("reviewTheWorldSMainFeaturesAndWhetherThey", {ns: "novelNovelWorld"})} />
        <div className="mt-4 rounded-2xl bg-muted/15 p-5">
          <div className="text-xs text-muted-foreground">
            {novelWorld ? labelSourceType(novelWorld.sourceType) : uiI18n.t("noSourceSelected", {ns: "novelNovelWorld"})} · {novelWorld?.hasStorySlice ? uiI18n.t("writingScopePrepared", {ns: "novelNovelWorld"}) : uiI18n.t("waitingToPrepareTheWritingScope", {ns: "novelNovelWorld"})}
          </div>
          <div className="mt-2 text-2xl font-semibold text-foreground">{props.activeWorldName}</div>
          <div className="mt-3 max-w-4xl text-base leading-8 text-muted-foreground">
            {handbook?.summary ?? novelWorld?.coverSummary ?? uiI18n.t("thisNovelSWorldIsBeingPrepared", {ns: "novelNovelWorld"})}
          </div>
          <InlineMeta items={[
            handbook?.identity ? uiI18n.t("presentation.identity", {ns: "novelNovelWorld", value: handbook.identity}) : null,
            handbook?.tone ? uiI18n.t("presentation.tone", {ns: "novelNovelWorld", value: handbook.tone}) : null,
            ...(handbook?.themes.slice(0, 4) ?? []),
          ]} />
        </div>
      </section>

      <section className="grid gap-5 lg:grid-cols-2">
        <div>
          <SectionTitle title={uiI18n.t("majorOrganizations", {ns: "novelNovelWorld"})} />
          <div className="mt-3 space-y-3">
            {(handbook?.forces.length ? handbook.forces : handbook?.factions ?? []).slice(0, 8).map((item) => (
              <div key={item.name} className="border-t border-border/50 pt-3 text-sm">
                <div className="font-medium text-foreground">{item.name}</div>
                <div className="mt-1 leading-6 text-muted-foreground">
                  {"pressure" in item && item.pressure ? item.pressure : null}
                  {"doctrine" in item && item.doctrine ? item.doctrine : null}
                  {"summary" in item && item.summary ? item.summary : null}
                  {"narrativeRole" in item && item.narrativeRole ? ` · ${item.narrativeRole}` : null}
                </div>
              </div>
            ))}
            {(!handbook || (handbook.forces.length === 0 && handbook.factions.length === 0)) ? <EmptyLine>{uiI18n.t("noOrganizationsDefinedYet", {ns: "novelNovelWorld"})}</EmptyLine> : null}
          </div>
        </div>
        <div>
          <SectionTitle title={uiI18n.t("storyLocations", {ns: "novelNovelWorld"})} />
          <div className="mt-3 space-y-3">
            {handbook?.locations.slice(0, 8).map((location) => (
              <div key={location.name} className="border-t border-border/50 pt-3 text-sm">
                <div className="font-medium text-foreground">{location.name}</div>
                <div className="mt-1 leading-6 text-muted-foreground">
                  {location.narrativeFunction || location.summary || uiI18n.t("noDescriptionYet", {ns: "novelNovelWorld"})}
                  {location.risk ? (" " + uiI18n.t("risk", {ns: "novelNovelWorld", risk: uiTextValue((location.risk), "template")})) : null}
                </div>
              </div>
            ))}
            {!handbook?.locations.length ? <EmptyLine>{uiI18n.t("noStoryLocationsDefinedYet", {ns: "novelNovelWorld"})}</EmptyLine> : null}
          </div>
        </div>
      </section>
    </div>
  );
}

function RulesTab(props: { handbook: NovelWorldHandbook | null }) {
  useUiTranslation("novelNovelWorld");
  const handbook = props.handbook;

  return (
    <div className="space-y-8">
      <section>
        <SectionTitle title={uiI18n.t("rulesAndCosts", {ns: "novelNovelWorld"})} description={uiI18n.t("chapterGenerationFollowsTheseCoreRulesToKeepThe", {ns: "novelNovelWorld"})} />
        <div className="mt-4 space-y-4">
          {handbook?.coreRules.length ? handbook.coreRules.map((rule) => (
            <div key={`${rule.name}-${rule.summary}`} className="border-t border-border/60 pt-4">
              <div className="text-sm font-medium text-foreground">{rule.name}</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">{rule.summary || uiI18n.t("noDescriptionYet", {ns: "novelNovelWorld"})}</div>
              <InlineMeta items={[
                    rule.cost ? uiI18n.t("presentation.cost", {ns: "novelNovelWorld", value: rule.cost}) : null,
                    rule.boundary ? uiI18n.t("presentation.boundary", {ns: "novelNovelWorld", value: rule.boundary}) : null,
              ]} />
            </div>
          )) : <EmptyLine>{uiI18n.t("noCoreRulesDefinedYet", {ns: "novelNovelWorld"})}</EmptyLine>}
        </div>
      </section>

      <section>
        <SectionTitle title={uiI18n.t("coreTensions", {ns: "novelNovelWorld"})} description={uiI18n.t("theseOngoingConflictsSustainPressureAcrossTheOutlineAnd", {ns: "novelNovelWorld"})} />
        <div className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
          {handbook?.tensions.length ? handbook.tensions.map((tension) => (
            <div key={tension} className="border-t border-border/50 pt-2">{tension}</div>
          )) : <EmptyLine>{uiI18n.t("noOngoingConflictsDefinedYet", {ns: "novelNovelWorld"})}</EmptyLine>}
        </div>
      </section>
    </div>
  );
}

function GuidanceTab(props: { handbook: NovelWorldHandbook | null }) {
  useUiTranslation("novelNovelWorld");
  const guidance = props.handbook?.generationGuidance ?? null;
  const groups = [
    { title: uiI18n.t("presentation.characterIdentityBoundaries", {ns: "novelNovelWorld"}), items: guidance?.characterUses ?? [] },
    { title: uiI18n.t("presentation.storyScopeClues", {ns: "novelNovelWorld"}), items: guidance?.outlineUses ?? [] },
    { title: uiI18n.t("presentation.sceneRulesAndConstraints", {ns: "novelNovelWorld"}), items: guidance?.chapterUses ?? [] },
    { title: uiI18n.t("presentation.boundariesToAvoidCrossing", {ns: "novelNovelWorld"}), items: guidance?.avoidUses ?? [] },
  ];

  return (
    <div className="space-y-6">
      <SectionTitle title={uiI18n.t("generationConstraints", {ns: "novelNovelWorld"})} description={uiI18n.t("seeHowThisWorldGuidesCharacterOutlineAndChapter", {ns: "novelNovelWorld"})} />
      <div className="grid gap-4 md:grid-cols-2">
        {groups.map((group) => (
          <section key={group.title} className="rounded-xl bg-muted/15 p-4">
            <div className="text-sm font-medium text-foreground">{group.title}</div>
            <div className="mt-3 space-y-2">
              {group.items.length > 0 ? group.items.slice(0, 6).map((item) => (
                <div key={item} className="text-sm leading-6 text-muted-foreground">{item}</div>
              )) : (
                <div className="text-sm leading-6 text-muted-foreground">{uiI18n.t("noGuidanceYet", {ns: "novelNovelWorld"})}</div>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function AssetsPanel(props: { worldAssets: NovelWorldAssetSummary[] }) {
  useUiTranslation("novelNovelWorld");
  return (
    <section>
      <SectionTitle title={uiI18n.t("worldAssets", {ns: "novelNovelWorld"})} description={uiI18n.t("mapsOrganizationGraphsTimelinesAndSystemTreesHelpYou", {ns: "novelNovelWorld"})} />
      {props.worldAssets.length > 0 ? (
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {props.worldAssets.map((asset) => {
            const Icon = ASSET_ICON_BY_TYPE[asset.assetType] ?? BookOpen;
            return (
              <div key={asset.assetType} className="rounded-xl bg-muted/15 p-3">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                  {asset.title}
                </div>
                <div className="mt-2 text-xs leading-5 text-muted-foreground">{asset.description}</div>
                <div className="mt-2 text-xs leading-5 text-muted-foreground">{assetReadinessHint(asset.assetType)}</div>
                <div className="mt-3 text-xs text-muted-foreground">{labelAssetStatus(asset.status, asset.hasRenderData)}</div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-3">
          <EmptyLine>{uiI18n.t("worldAssetLinksWillBePreparedWithThisNovel", {ns: "novelNovelWorld"})}</EmptyLine>
        </div>
      )}
    </section>
  );
}

function SyncPanel(props: Pick<NovelWorldHandbookDialogProps,
  "novelWorld" | "syncDiff" | "syncHistory" | "isLoadingSyncDiff" | "isSyncing" |
  "selectedSyncSections" | "onSelectedSyncSectionsChange" | "onSync"
>) {
  useUiTranslation("novelNovelWorld");
  const { novelWorld, syncDiff } = props;
  const hasSyncDiff = Boolean(syncDiff?.differences.length);
  const effectiveSyncSections = props.selectedSyncSections && props.selectedSyncSections.length > 0
    ? props.selectedSyncSections
    : syncDiff?.differences.map((item) => item.section);
  const selectedSectionCount = effectiveSyncSections?.length ?? 0;

  if (!novelWorld?.sourceWorldId) {
    return null;
  }

  return (
    <section id="novel-world-sync">
      <SectionTitle
        title={uiI18n.t("syncManagement", {ns: "novelNovelWorld"})}
        description={uiI18n.t("reviewDifferencesBetweenThisNovelSWorldAndThe", {ns: "novelNovelWorld"})}
      />
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <div className="rounded-xl bg-muted/15 p-3">
          <div className="text-xs text-muted-foreground">{uiI18n.t("differenceCheck", {ns: "novelNovelWorld"})}</div>
          <div className="mt-1 text-sm font-medium text-foreground">
            {props.isLoadingSyncDiff ? uiI18n.t("checking", {ns: "novelNovelWorld"}) : syncDiff ? uiI18n.t("checkComplete", {ns: "novelNovelWorld"}) : uiI18n.t("waitingForACheck", {ns: "novelNovelWorld"})}
          </div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">
            {syncDiff?.differenceCount ? uiI18n.t("sectionsWithDifferences", {ns: "novelNovelWorld", differenceCount: uiTextValue((syncDiff.differenceCount), "template")}) : syncDiff ? uiI18n.t("noSectionDifferencesNeedAttention", {ns: "novelNovelWorld"}) : uiI18n.t("aDifferenceSummaryLoadsWhenYouOpenThisNovel", {ns: "novelNovelWorld"})}
          </div>
        </div>
        <div className="rounded-xl bg-muted/15 p-3">
          <div className="text-xs text-muted-foreground">{uiI18n.t("chooseSections", {ns: "novelNovelWorld"})}</div>
          <div className="mt-1 text-sm font-medium text-foreground">{hasSyncDiff ? uiI18n.t("selectedSections", {ns: "novelNovelWorld", selectedSectionCount: uiTextValue((selectedSectionCount), "template")}) : uiI18n.t("noSelectionNeeded", {ns: "novelNovelWorld"})}</div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("syncOnlyTheOverviewRulesOrganizationsLocationsOrRelationships", {ns: "novelNovelWorld"})}</div>
        </div>
        <div className="rounded-xl bg-muted/15 p-3">
          <div className="text-xs text-muted-foreground">{uiI18n.t("manualSync", {ns: "novelNovelWorld"})}</div>
          <div className="mt-1 text-sm font-medium text-foreground">{novelWorld.syncEnabled ? labelSyncDirection(novelWorld.syncDirection) : uiI18n.t("independentCopy", {ns: "novelNovelWorld"})}</div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("pushingUpdatesTheLibrarySamplePullingUpdatesThisNovel", {ns: "novelNovelWorld"})}</div>
        </div>
      </div>

      {!syncDiff?.differences.length && novelWorld.syncPendingSummary ? (
        <div className="mt-3 rounded-md border border-dashed p-3 text-sm text-muted-foreground whitespace-pre-line">
          {novelWorld.syncPendingSummary}
        </div>
      ) : null}

      {!novelWorld.syncEnabled ? (
        <div className="mt-3 rounded-md border border-dashed p-3 text-sm text-muted-foreground">{uiI18n.t("thisNovelUsesAnIndependentWorldCopyPushIts", {ns: "novelNovelWorld"})}</div>
      ) : null}

      {syncDiff?.canSync === false ? (
        <div className="mt-3 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          {syncDiff.reason ?? uiI18n.t("syncIsUnavailable", {ns: "novelNovelWorld"})}
        </div>
      ) : syncDiff?.differences.length ? (
        <div className="mt-4 space-y-3">
          <div className="grid gap-2 md:grid-cols-2">
            {syncDiff.differences.map((item) => {
              const checked = !props.selectedSyncSections?.length || props.selectedSyncSections.includes(item.section);
              return (
                <label key={item.section} className="flex items-start gap-3 rounded-md bg-muted/20 p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={checked}
                    onChange={(event) => {
                      const current = props.selectedSyncSections && props.selectedSyncSections.length > 0
                        ? props.selectedSyncSections
                        : syncDiff.differences.map((diff) => diff.section);
                      props.onSelectedSyncSectionsChange(event.target.checked
                        ? Array.from(new Set([...current, item.section]))
                        : current.filter((section) => section !== item.section));
                    }}
                  />
                  <span>
                    <span className="font-medium text-foreground">{item.label}</span>
                    <span className="mt-1 block text-muted-foreground">{item.summary}</span>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={props.isSyncing || !effectiveSyncSections?.length} onClick={() => props.onSync({ direction: "pull", sections: effectiveSyncSections })}>
              {props.isSyncing ? uiI18n.t("syncing", {ns: "novelNovelWorld"}) : uiI18n.t("pullLibraryUpdates", {ns: "novelNovelWorld"})}
            </Button>
            <Button type="button" variant="secondary" disabled={props.isSyncing || !effectiveSyncSections?.length} onClick={() => props.onSync({ direction: "push", sections: effectiveSyncSections })}>
              {props.isSyncing ? uiI18n.t("syncing", {ns: "novelNovelWorld"}) : uiI18n.t("pushThisNovelSChanges", {ns: "novelNovelWorld"})}
            </Button>
            <Button type="button" variant="outline" disabled={props.isSyncing} onClick={() => props.onSync({ direction: "none" })}>{uiI18n.t("disableSync", {ns: "novelNovelWorld"})}</Button>
          </div>
        </div>
      ) : !novelWorld.syncEnabled ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={props.isSyncing} onClick={() => props.onSync({ direction: "pull" })}>
            {props.isSyncing ? uiI18n.t("syncing", {ns: "novelNovelWorld"}) : uiI18n.t("pullLibraryContent", {ns: "novelNovelWorld"})}
          </Button>
          <Button type="button" variant="secondary" disabled={props.isSyncing} onClick={() => props.onSync({ direction: "push" })}>
            {props.isSyncing ? uiI18n.t("syncing", {ns: "novelNovelWorld"}) : uiI18n.t("pushThisNovelSWorld", {ns: "novelNovelWorld"})}
          </Button>
        </div>
      ) : (
        <div className="mt-3 rounded-md border border-dashed p-3 text-sm text-muted-foreground">{uiI18n.t("thisNovelSWorldMatchesTheLibrarySample", {ns: "novelNovelWorld"})}</div>
      )}

      {props.syncHistory.length > 0 ? (
        <DetailDisclosure title={uiI18n.t("recentSyncs", {ns: "novelNovelWorld"})} description={uiI18n.t("reviewRecentManualSyncRecords", {ns: "novelNovelWorld"})} className="mt-4">
          <div className="space-y-2">
            {props.syncHistory.map((record) => (
              <div key={record.id} className="text-xs leading-5 text-muted-foreground">
                <span className="font-medium text-foreground">{record.direction === "pull" ? uiI18n.t("pull", {ns: "novelNovelWorld"}) : uiI18n.t("push", {ns: "novelNovelWorld"})}</span>
                <span> · {formatSyncTime(record.createdAt) ?? record.createdAt}</span>
                {record.syncedSections.length > 0 ? <span> · {record.syncedSections.map(sectionLabel).join("、")}</span> : null}
                {record.diffSummary ? <span className="block">{record.diffSummary}</span> : null}
              </div>
            ))}
          </div>
        </DetailDisclosure>
      ) : null}
    </section>
  );
}

function SourceAndLibraryPanel(props: Pick<NovelWorldHandbookDialogProps,
  "novelWorld" | "worldOptions" | "selectedWorldId" | "isImporting" | "isGenerating" |
  "isCreatingManual" | "isSavingToLibrary" | "onImport" | "onCreateManual" | "onGenerate" | "onSaveToLibrary"
>) {
  useUiTranslation("novelNovelWorld");
  return (
    <section>
      <SectionTitle title={uiI18n.t("sourceAndWorldLibrary", {ns: "novelNovelWorld"})} description={uiI18n.t("importFromTheWorldLibraryGenerateFromThisNovel", {ns: "novelNovelWorld"})} />
      {props.novelWorld && !props.novelWorld.sourceWorldId ? (
        <div className="mt-4 flex flex-col gap-3 rounded-xl bg-muted/15 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="text-sm font-medium text-foreground">{uiI18n.t("saveToWorldLibrary", {ns: "novelNovelWorld"})}</div>
            <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("saveThisWorldAsAReusableSampleYouCan", {ns: "novelNovelWorld"})}</div>
          </div>
          <Button type="button" variant="secondary" disabled={props.isSavingToLibrary} onClick={() => props.onSaveToLibrary()}>
            <Library className="size-4" />
            {props.isSavingToLibrary ? uiI18n.t("savingEllipsis", {ns: "novelNovelWorld"}) : uiI18n.t("saveToWorldLibrary", {ns: "novelNovelWorld"})}
          </Button>
        </div>
      ) : null}

      <DetailDisclosure
        title={uiI18n.t("chooseOrChangeThisNovelSWorldSource", {ns: "novelNovelWorld"})}
        description={uiI18n.t("importFromTheLibraryGenerateFromThisNovelOr", {ns: "novelNovelWorld"})}
        meta={props.novelWorld ? uiI18n.t("presentation.changeWhenNeeded", {ns: "novelNovelWorld"}) : uiI18n.t("presentation.awaitingSelection", {ns: "novelNovelWorld"})}
        defaultOpen={!props.novelWorld}
        className="mt-4"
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
    </section>
  );
}

export function NovelWorldHandbookDialog(props: NovelWorldHandbookDialogProps) {
  useUiTranslation("novelNovelWorld");
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <AppDialogContent
        title={props.activeWorldName}
        description={uiI18n.t("reviewThisNovelSWorldHandbookConstraintsAndScope", {ns: "novelNovelWorld"})}
        className="h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] xl:max-w-7xl"
        bodyClassName="overflow-hidden p-0"
      >
        <Tabs value={props.activeTab} onValueChange={(value) => props.onTabChange(value as NovelWorldDialogTab)} className="grid h-full min-h-0 lg:grid-cols-[220px_minmax(0,1fr)]">
          <TabsList className={cn(
            "m-0 h-auto justify-start gap-1 overflow-x-auto rounded-none border-b bg-transparent p-3",
            "lg:flex lg:flex-col lg:items-stretch lg:overflow-visible lg:border-b-0 lg:border-r",
          )}>
            {[
              ["overview", uiI18n.t("presentation.worldOverviewTab", {ns: "novelNovelWorld"})],
              ["rules", uiI18n.t("presentation.rulesAndTensions", {ns: "novelNovelWorld"})],
              ["guidance", uiI18n.t("presentation.generationConstraints", {ns: "novelNovelWorld"})],
              ["usage", uiI18n.t("presentation.usageScope", {ns: "novelNovelWorld"})],
              ["sync", uiI18n.t("presentation.syncAndAssets", {ns: "novelNovelWorld"})],
            ].map(([value, label]) => (
              <TabsTrigger key={value} value={value} className="justify-start data-[state=active]:bg-muted">
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="min-h-0 overflow-y-auto px-5 py-5">
            <TabsContent value="overview" className="mt-0">
              <WorldOverviewTab novelWorld={props.novelWorld} handbook={props.handbook} activeWorldName={props.activeWorldName} />
            </TabsContent>
            <TabsContent value="rules" className="mt-0">
              <RulesTab handbook={props.handbook} />
            </TabsContent>
            <TabsContent value="guidance" className="mt-0">
              <GuidanceTab handbook={props.handbook} />
            </TabsContent>
            <TabsContent value="usage" className="mt-0">
              <NovelWorldUsageDetails {...props.usageProps} draft={props.usageDraft} />
            </TabsContent>
            <TabsContent value="sync" className="mt-0 space-y-8">
              {props.novelWorld?.sourceWorldId ? (
                <Button asChild size="sm" variant="outline">
                  <Link to={`/worlds/${props.novelWorld.sourceWorldId}/workspace`}>{uiI18n.t("openTheSourceWorldHandbook", {ns: "novelNovelWorld"})}</Link>
                </Button>
              ) : null}
              <AssetsPanel worldAssets={props.worldAssets} />
              <SyncPanel
                novelWorld={props.novelWorld}
                syncDiff={props.syncDiff}
                syncHistory={props.syncHistory}
                isLoadingSyncDiff={props.isLoadingSyncDiff}
                isSyncing={props.isSyncing}
                selectedSyncSections={props.selectedSyncSections}
                onSelectedSyncSectionsChange={props.onSelectedSyncSectionsChange}
                onSync={props.onSync}
              />
              <SourceAndLibraryPanel
                novelWorld={props.novelWorld}
                worldOptions={props.worldOptions}
                selectedWorldId={props.selectedWorldId}
                isImporting={props.isImporting}
                isGenerating={props.isGenerating}
                isCreatingManual={props.isCreatingManual}
                isSavingToLibrary={props.isSavingToLibrary}
                onImport={props.onImport}
                onCreateManual={props.onCreateManual}
                onGenerate={props.onGenerate}
                onSaveToLibrary={props.onSaveToLibrary}
              />
            </TabsContent>
          </div>
        </Tabs>
      </AppDialogContent>
    </Dialog>
  );
}
