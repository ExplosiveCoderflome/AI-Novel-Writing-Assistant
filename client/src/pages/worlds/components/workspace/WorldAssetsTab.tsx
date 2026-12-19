import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState, type Dispatch, type SetStateAction } from "react";
import { GitCompareArrows, GitFork, Map, Network, Workflow } from "lucide-react";
import type { World, WorldSnapshot } from "@ai-novel/shared/types/world";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import KnowledgeBindingPanel from "@/components/knowledge/KnowledgeBindingPanel";
import SelectControl from "@/components/common/SelectControl";

interface WorldLibraryItem {
  id: string;
  name: string;
  description?: string | null;
  category: string;
  worldType?: string | null;
  usageCount: number;
  sourceWorldId?: string | null;
}

interface WorldAssetsTabProps {
  worldId: string;
  world?: World;
  selectedLayerPrimaryField: "background" | "magicSystem" | "politics" | "cultures" | "history" | "conflicts";
  libraryKeyword: string;
  setLibraryKeyword: Dispatch<SetStateAction<string>>;
  libraryCategory: string;
  setLibraryCategory: Dispatch<SetStateAction<string>>;
  publishName: string;
  setPublishName: Dispatch<SetStateAction<string>>;
  publishCategory: string;
  setPublishCategory: Dispatch<SetStateAction<string>>;
  publishDescription: string;
  setPublishDescription: Dispatch<SetStateAction<string>>;
  snapshotLabel: string;
  setSnapshotLabel: Dispatch<SetStateAction<string>>;
  diffFrom: string;
  setDiffFrom: Dispatch<SetStateAction<string>>;
  diffTo: string;
  setDiffTo: Dispatch<SetStateAction<string>>;
  importFormat: "json" | "markdown" | "text";
  setImportFormat: Dispatch<SetStateAction<"json" | "markdown" | "text">>;
  importContent: string;
  setImportContent: Dispatch<SetStateAction<string>>;
  libraryItems: WorldLibraryItem[];
  snapshots: WorldSnapshot[];
  diffChanges: Array<{ field: string; before: string | null; after: string | null }>;
  createSnapshotPending: boolean;
  publishPending: boolean;
  importPending: boolean;
  onRefreshLibrary: () => void;
  onInjectLibraryField: (libraryId: string) => void;
  onInjectLibraryStructure: (libraryId: string, targetCollection: "forces" | "locations") => void;
  onPublishLibrary: () => void;
  onCreateSnapshot: () => void;
  onRestoreSnapshot: (snapshotId: string) => void;
  onDiffSnapshots: () => void;
  onExport: (format: "markdown" | "json") => Promise<void>;
  onImport: () => void;
}

type AssetTool = "visualAssets" | "references" | "library" | "snapshots" | "export" | "import";

const WORLD_ASSET_PRESETS = [
  {
    icon: Map,
    get title(){return uiI18n.t("presentation.worldMap", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.useRegionsRoadsBordersAndStoryLocationsToShow", {ns: "worlds"});},
    get readiness(){return uiI18n.t("presentation.addStoryLocationsLocationRisksAndControlledTerritoriesFirst", {ns: "worlds"});},
  },
  {
    icon: Network,
    get title(){return uiI18n.t("presentation.organizationGraph", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.visualizeOrganizationsFactionsAlliesRivalsAndSubordinateRelationships", {ns: "worlds"});},
    get readiness(){return uiI18n.t("presentation.addMajorOrganizationsCurrentGoalsAndMutualPressuresFirst", {ns: "worlds"});},
  },
  {
    icon: GitFork,
    get title(){return uiI18n.t("presentation.worldTimeline", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.traceTheWorldSDevelopmentThroughMajorEventsDisasters", {ns: "worlds"});},
    get readiness(){return uiI18n.t("presentation.addCentralConflictsSharedConsequencesAndKeyHistoricalEvents", {ns: "worlds"});},
  },
  {
    icon: GitCompareArrows,
    get title(){return uiI18n.t("presentation.characterRelationshipNetwork", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.connectCharactersToOrganizationsLocationsResourcesAndTaboosTo", {ns: "worlds"});},
    get readiness(){return uiI18n.t("presentation.addCharacterAffiliationsFactionPressureAndKeyLocationsFirst", {ns: "worlds"});},
  },
  {
    icon: Workflow,
    get title(){return uiI18n.t("presentation.powerSystemTree", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.organizePowerSourcesAdvancementPathsCostsAndTabooBoundaries", {ns: "worlds"});},
    get readiness(){return uiI18n.t("presentation.addCoreRulesCostsAndInviolableBoundariesFirst", {ns: "worlds"});},
  },
];

function AssetToolButton({
  label,
  description,
  selected,
  onClick,
}: {
  label: string;
  description: string;
  selected: boolean;
  onClick: () => void;
}) {
  useUiTranslation("worlds");
  return (
    <button
      type="button"
      className={[
        "shrink-0 rounded-full px-4 py-2 text-sm transition-colors",
        selected ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
      ].join(" ")}
      onClick={onClick}
      title={description}
    >
      {label}
    </button>
  );
}

export default function WorldAssetsTab(props: WorldAssetsTabProps) {
  useUiTranslation("worlds");
  const [activeTool, setActiveTool] = useState<AssetTool>("visualAssets");
  const {
    selectedLayerPrimaryField,
    libraryKeyword,
    setLibraryKeyword,
    libraryCategory,
    setLibraryCategory,
    publishName,
    setPublishName,
    publishCategory,
    setPublishCategory,
    publishDescription,
    setPublishDescription,
    snapshotLabel,
    setSnapshotLabel,
    diffFrom,
    setDiffFrom,
    diffTo,
    setDiffTo,
    importFormat,
    setImportFormat,
    importContent,
    setImportContent,
    libraryItems,
    snapshots,
    diffChanges,
    createSnapshotPending,
    publishPending,
    importPending,
    onRefreshLibrary,
    onInjectLibraryField,
    onInjectLibraryStructure,
    onPublishLibrary,
    onCreateSnapshot,
    onRestoreSnapshot,
    onDiffSnapshots,
    onExport,
    onImport,
  } = props;

  return (
    <section className="space-y-6">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{uiI18n.t("worldMaterialAndVersions", {ns: "worlds"})}</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("manageReferencesReusableMaterialVersionBackupsAndImportOr", {ns: "worlds"})}</p>
        </div>

        <div className="flex gap-1 overflow-x-auto rounded-full bg-muted/30 p-1">
          <AssetToolButton
            label={uiI18n.t("mapsAndGraphs", {ns: "worlds"})}
            description={uiI18n.t("worldAssetEntryPoint", {ns: "worlds"})}
            selected={activeTool === "visualAssets"}
            onClick={() => setActiveTool("visualAssets")}
          />
          <AssetToolButton
            label={uiI18n.t("referenceMaterial", {ns: "worlds"})}
            description={uiI18n.t("linkReferenceMaterialThatSupportsTheWorldSetting", {ns: "worlds"})}
            selected={activeTool === "references"}
            onClick={() => setActiveTool("references")}
          />
          <AssetToolButton
            label={uiI18n.t("worldMaterial", {ns: "worlds"})}
            description={uiI18n.t("reuseLocationsOrganizationsResourcesAndOtherSavedMaterial", {ns: "worlds"})}
            selected={activeTool === "library"}
            onClick={() => setActiveTool("library")}
          />
          <AssetToolButton
            label={uiI18n.t("versionSnapshots", {ns: "worlds"})}
            description={uiI18n.t("saveVersionsAndCompareChangesBetweenSettings", {ns: "worlds"})}
            selected={activeTool === "snapshots"}
            onClick={() => setActiveTool("snapshots")}
          />
          <AssetToolButton
            label={uiI18n.t("exportBackup", {ns: "worlds"})}
            description={uiI18n.t("copyMarkdownOrJson", {ns: "worlds"})}
            selected={activeTool === "export"}
            onClick={() => setActiveTool("export")}
          />
          <AssetToolButton
            label={uiI18n.t("importTextLabel", {ns: "worlds"})}
            description={uiI18n.t("createAWorldFromTextMarkdownOrJson", {ns: "worlds"})}
            selected={activeTool === "import"}
            onClick={() => setActiveTool("import")}
          />
        </div>

        {activeTool === "visualAssets" ? (
          <div className="rounded-3xl border border-border/35 bg-card/70 p-5">
            <div className="flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <div className="font-medium">{uiI18n.t("worldAssetPlanning", {ns: "worlds"})}</div>
                <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("mapsOrganizationGraphsTimelinesAndSystemTreesBuildOn", {ns: "worlds"})}</div>
              </div>
              <Badge variant="secondary" className="border-0 bg-muted/60 font-normal">{uiI18n.t("plannedCapability", {ns: "worlds"})}</Badge>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {WORLD_ASSET_PRESETS.map((asset) => {
                const Icon = asset.icon;
                return (
                  <div key={asset.title} className="rounded-2xl bg-muted/20 p-4">
                    <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                      <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                      {asset.title}
                    </div>
                    <div className="mt-2 text-xs leading-5 text-muted-foreground">{asset.description}</div>
                    <div className="mt-3 rounded-xl bg-background/70 p-3 text-xs leading-5 text-muted-foreground">
                      {asset.readiness}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {activeTool === "references" ? (
          <div className="rounded-3xl border border-border/35 bg-card/70 p-5">
            <div className="mb-3 font-medium">{uiI18n.t("referenceMaterial", {ns: "worlds"})}</div>
            <KnowledgeBindingPanel targetType="world" targetId={props.worldId} title={uiI18n.t("referenceMaterial", {ns: "worlds"})} />
          </div>
        ) : null}

        {activeTool === "library" ? (
          <div className="space-y-4 rounded-3xl border border-border/35 bg-card/70 p-5">
            <div className="font-medium">{uiI18n.t("worldMaterial", {ns: "worlds"})}</div>
            <div className="grid gap-2 md:grid-cols-3">
              <Input
                placeholder={uiI18n.t("keywordSource", {ns: "worlds"})}
                value={libraryKeyword}
                onChange={(event) => setLibraryKeyword(event.target.value)}
              />
              <SelectControl
                className="w-full rounded-md border bg-background p-2 text-sm"
                value={libraryCategory}
                onChange={(event) => setLibraryCategory(event.target.value)}
              >
                <option value="all">{uiI18n.t("allCategories", {ns: "worlds"})}</option>
                <option value="terrain">{uiI18n.t("geographyAndTerrain", {ns: "worlds"})}</option>
                <option value="race">{uiI18n.t("species", {ns: "worlds"})}</option>
                <option value="power_system">{uiI18n.t("powerSystem", {ns: "worlds"})}</option>
                <option value="organization">{uiI18n.t("organizations2", {ns: "worlds"})}</option>
                <option value="resource">{uiI18n.t("resources", {ns: "worlds"})}</option>
                <option value="event">{uiI18n.t("events", {ns: "worlds"})}</option>
                <option value="artifact">{uiI18n.t("itemsAndArtifacts", {ns: "worlds"})}</option>
                <option value="custom">{uiI18n.t("customOption", {ns: "worlds"})}</option>
              </SelectControl>
              <Button variant="outline" onClick={onRefreshLibrary}>{uiI18n.t("refreshAction", {ns: "worlds"})}</Button>
            </div>
            <div className="space-y-3 rounded-2xl bg-muted/20 p-4">
              <div className="text-xs font-semibold text-muted-foreground">{uiI18n.t("saveCurrentSettingsAsWorldMaterial", {ns: "worlds"})}</div>
              <div className="grid gap-2 md:grid-cols-3">
                <Input
                  placeholder={uiI18n.t("materialName", {ns: "worlds"})}
                  value={publishName}
                  onChange={(event) => setPublishName(event.target.value)}
                />
                <SelectControl
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={publishCategory}
                  onChange={(event) => setPublishCategory(event.target.value)}
                >
                  <option value="custom">{uiI18n.t("customOption", {ns: "worlds"})}</option>
                  <option value="terrain">{uiI18n.t("geographyAndTerrain", {ns: "worlds"})}</option>
                  <option value="race">{uiI18n.t("species", {ns: "worlds"})}</option>
                  <option value="power_system">{uiI18n.t("powerSystem", {ns: "worlds"})}</option>
                  <option value="organization">{uiI18n.t("organizations2", {ns: "worlds"})}</option>
                  <option value="resource">{uiI18n.t("resources", {ns: "worlds"})}</option>
                  <option value="event">{uiI18n.t("events", {ns: "worlds"})}</option>
                  <option value="artifact">{uiI18n.t("itemsAndArtifacts", {ns: "worlds"})}</option>
                </SelectControl>
                <Button onClick={onPublishLibrary} disabled={publishPending}>
                  {publishPending ? uiI18n.t("savingEllipsis", {ns: "worlds"}) : uiI18n.t("saveMaterial", {ns: "worlds"})}
                </Button>
              </div>
              <textarea
                className="min-h-[80px] w-full rounded-md border bg-background p-2 text-sm"
                value={publishDescription}
                onChange={(event) => setPublishDescription(event.target.value)}
                placeholder={uiI18n.t("optionalDescriptionLeaveBlankToUseTheCurrentLayer", {ns: "worlds"})}
              />
            </div>
            {libraryItems.map((item) => (
              <div key={item.id} className="space-y-3 rounded-2xl border border-border/35 p-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div>{item.name}</div>
                    <div className="text-xs text-muted-foreground"><UiText namespace="worlds" messageKey="timesUsed2" values={{category: (item.category), usageCount: (item.usageCount)}} /></div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => onInjectLibraryField(item.id)}><UiText namespace="worlds" messageKey="addToCurrentLayer" values={{selectedLayerPrimaryField: (selectedLayerPrimaryField)}} /></Button>
                  <Button size="sm" variant="outline" onClick={() => onInjectLibraryStructure(item.id, "forces")}>{uiI18n.t("addToOrganizationHandbook", {ns: "worlds"})}</Button>
                  <Button size="sm" variant="outline" onClick={() => onInjectLibraryStructure(item.id, "locations")}>{uiI18n.t("addToLocationHandbook", {ns: "worlds"})}</Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {activeTool === "snapshots" ? (
          <div className="space-y-4 rounded-3xl border border-border/35 bg-card/70 p-5">
          <div className="font-medium">{uiI18n.t("versionSnapshots", {ns: "worlds"})}</div>
          <div className="flex gap-2">
            <Input
              placeholder={uiI18n.t("snapshotLabelOptional", {ns: "worlds"})}
              value={snapshotLabel}
              onChange={(event) => setSnapshotLabel(event.target.value)}
            />
            <Button onClick={onCreateSnapshot} disabled={createSnapshotPending}>{uiI18n.t("createSnapshot", {ns: "worlds"})}</Button>
          </div>
          {snapshots.map((snapshot) => (
            <div key={snapshot.id} className="flex items-center justify-between rounded-2xl bg-muted/20 p-3 text-sm">
              <div>
                {snapshot.label ?? snapshot.id.slice(0, 8)} / {new Date(snapshot.createdAt).toLocaleString(uiI18n.resolvedLanguage)}
              </div>
              <Button size="sm" variant="outline" onClick={() => onRestoreSnapshot(snapshot.id)}>{uiI18n.t("recover", {ns: "worlds"})}</Button>
            </div>
          ))}
          <div className="grid gap-2 md:grid-cols-3">
            <SelectControl
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={diffFrom}
              onChange={(event) => setDiffFrom(event.target.value)}
            >
              <option value="">{uiI18n.t("startingSnapshot", {ns: "worlds"})}</option>
              {snapshots.map((snapshot) => (
                <option key={`from-${snapshot.id}`} value={snapshot.id}>
                  {snapshot.label ?? snapshot.id.slice(0, 8)}
                </option>
              ))}
            </SelectControl>
            <SelectControl
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={diffTo}
              onChange={(event) => setDiffTo(event.target.value)}
            >
              <option value="">{uiI18n.t("targetSnapshot", {ns: "worlds"})}</option>
              {snapshots.map((snapshot) => (
                <option key={`to-${snapshot.id}`} value={snapshot.id}>
                  {snapshot.label ?? snapshot.id.slice(0, 8)}
                </option>
              ))}
            </SelectControl>
            <Button onClick={onDiffSnapshots} disabled={!diffFrom || !diffTo}>{uiI18n.t("compareChanges", {ns: "worlds"})}</Button>
          </div>
          {diffChanges.map((change) => (
            <div key={change.field} className="rounded-2xl bg-muted/20 p-3 text-xs">
              {change.field}: {change.before ?? uiI18n.t("empty", {ns: "worlds"})} {"->"} {change.after ?? uiI18n.t("empty", {ns: "worlds"})}
            </div>
          ))}
          </div>
        ) : null}

        {activeTool === "export" ? (
          <div className="space-y-3 rounded-3xl border border-border/35 bg-card/70 p-5">
          <div className="font-medium">{uiI18n.t("exportBackup", {ns: "worlds"})}</div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => void onExport("markdown")}>{uiI18n.t("exportMarkdownCopyToClipboard", {ns: "worlds"})}</Button>
            <Button variant="secondary" onClick={() => void onExport("json")}>{uiI18n.t("exportJsonCopyToClipboard", {ns: "worlds"})}</Button>
          </div>
          </div>
        ) : null}

        {activeTool === "import" ? (
          <div className="space-y-3 rounded-3xl border border-border/35 bg-card/70 p-5">
          <div className="font-medium">{uiI18n.t("importTextLabel", {ns: "worlds"})}</div>
          <SelectControl
            className="w-full rounded-md border bg-background p-2 text-sm"
            value={importFormat}
            onChange={(event) => setImportFormat(event.target.value as "json" | "markdown" | "text")}
          >
            <option value="text">{uiI18n.t("plainText", {ns: "worlds"})}</option>
            <option value="markdown">Markdown</option>
            <option value="json">JSON</option>
          </SelectControl>
          <textarea
            className="min-h-[160px] w-full rounded-md border bg-background p-2 text-sm"
            value={importContent}
            onChange={(event) => setImportContent(event.target.value)}
            placeholder={uiI18n.t("pasteContentToImport", {ns: "worlds"})}
          />
          <Button onClick={onImport} disabled={importPending || !importContent.trim()}>
            {importPending ? uiI18n.t("importingStatus", {ns: "worlds"}) : uiI18n.t("importAsANewWorld", {ns: "worlds"})}
          </Button>
          </div>
        ) : null}
    </section>
  );
}
