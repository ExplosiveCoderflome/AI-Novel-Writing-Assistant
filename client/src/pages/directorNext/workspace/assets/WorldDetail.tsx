import {assetFieldLabel} from "../presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useState } from "react";
import type {DirectorWorldMaterials} from "@ai-novel/shared/types/director/workspace";
import { ArrowRight, Map as MapIcon } from "lucide-react";
import type { Selection } from "../model";
import {AssetSection,NamedAsset,SavedFields,SavedList} from "./sections";

type WorldSectionTab = "all" | "rules" | "forces" | "locations" | "relations" | "scope" | "legacy";

export function WorldDetail({world, onSelect}: {world: DirectorWorldMaterials | null; onSelect?: (selection: Selection) => void}) {
  useUiTranslation("directorNext");
  const [activeTab, setActiveTab] = useState<WorldSectionTab>("all");
  if (!world) return <p className="py-5 text-sm leading-7 text-muted-foreground">{uiI18n.t("noWorldSettings", {ns: "directorNext"})}</p>;
  const {structure,storySlice} = world;
  const forces = new Map(structure?.forces.map(item => [item.id,item.name]));
  const factions = new Map(structure?.factions.map(item => [item.id,item.name]));
  const locations = new Map(structure?.locations.map(item => [item.id,item.name]));
  const names = (ids: string[] | undefined, table: Map<string,string>) => ids?.map(id => table.get(id) ?? uiI18n.t("assetsAffiliationNeedsReview", {ns:"directorNext"})).join(uiI18n.t("profileListSeparator", {ns:"directorNext"}));
  const rulesCount = structure?.rules.axioms.length ?? 0;
  const campsCount = structure?.factions.length ?? 0;
  const forcesCount = structure?.forces.length ?? 0;
  const locationsCount = structure?.locations.length ?? 0;
  const relationCount = (structure?.relations.forceRelations.length ?? 0) + (structure?.relations.locationControls.length ?? 0) + (structure?.relations.locationConnections?.length ?? 0);
  const layers = world.legacyLayers;
  const legacyFields: [string,string|null|undefined][] = layers ? [
    ["assetsWorldBackground",layers.background],["assetsGeography",layers.geography],["assetsPowerSystem",layers.magicSystem],["assetsPowerAndInstitutions",layers.politics],
    ["assetsCultureAndDailyLife",layers.cultures],["assetsSpecies",layers.races],["assetsBeliefs",layers.religions],["assetsTechnology",layers.technology],
    ["assetsHistory",layers.history],["assetsEconomy",layers.economy],["assetsFactionBackground",layers.factions],["assetsConflicts",layers.conflicts],["assetsRuleBackground",layers.axioms],
  ] : [];
  const hasLegacy = legacyFields.some(([,value]) => value?.trim());

  const tabs: { id: WorldSectionTab; label: string; count?: number }[] = [
    { id: "all", label: uiI18n.t("worldAllSectionsTab", {ns: "directorNext"}) },
    { id: "rules", label: uiI18n.t("worldRulesAndCosts", {ns: "directorNext"}), count: rulesCount },
    { id: "forces", label: uiI18n.t("campsAndForces", {ns: "directorNext"}), count: campsCount + forcesCount },
    { id: "locations", label: uiI18n.t("locationsAndAccess", {ns: "directorNext"}), count: locationsCount },
    { id: "relations", label: uiI18n.t("relationsAndConflicts", {ns: "directorNext"}), count: relationCount },
    { id: "scope", label: uiI18n.t("bookUsageScope", {ns: "directorNext"}) },
    ...(hasLegacy ? [{ id: "legacy" as const, label: uiI18n.t("otherSavedBackground", {ns: "directorNext"}) }] : []),
  ];

  const metrics: { label: string; count: number; target: WorldSectionTab }[] = [
    { label: uiI18n.t("worldMetricRules", {ns: "directorNext"}), count: rulesCount, target: "rules" },
    { label: uiI18n.t("worldMetricCamps", {ns: "directorNext"}), count: campsCount, target: "forces" },
    { label: uiI18n.t("worldMetricForces", {ns: "directorNext"}), count: forcesCount, target: "forces" },
    { label: uiI18n.t("worldMetricLocations", {ns: "directorNext"}), count: locationsCount, target: "locations" },
  ];

  const showSection = (id: Exclude<WorldSectionTab, "all">) => activeTab === "all" || activeTab === id;

  return <div className="space-y-5 pt-1">
    <section className="space-y-4 rounded-xl bg-muted/25 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center rounded-full bg-background/80 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
          {world.source === "novel" ? uiI18n.t("bookSpecificSettings", {ns: "directorNext"}) : world.source === "library" ? uiI18n.t("linkedWorldMaterials", {ns: "directorNext"}) : uiI18n.t("savedWorldMaterials", {ns: "directorNext"})}
        </span>
        {onSelect ? (
          <button
            type="button"
            onClick={() => onSelect({ kind: "world_map" })}
            className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <MapIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <span>{uiI18n.t("worldOpenMapAction", {ns: "directorNext"})}</span>
            <ArrowRight aria-hidden="true" className="size-3 shrink-0" />
          </button>
        ) : null}
      </div>
      {world.warnings?.map(warning => <p key={warning} role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm leading-6 text-destructive">{warning}</p>)}
      <SavedFields labelFor={assetFieldLabel} lead fields={[["assetsWorldOverview",world.summary],["assetsCoreConflict",structure?.profile.coreConflict],["assetsWorldIdentity",structure?.profile.identity],["assetsStoryAtmosphere",structure?.profile.tone]]}/>
      <SavedList label={uiI18n.t("theme", {ns: "directorNext"})} items={structure?.profile.themes} variant="chips"/>
      <div className="grid grid-cols-2 gap-2.5 pt-1 [@container_(min-width:32rem)]:grid-cols-4" aria-label={uiI18n.t("worldMaterialCount", {ns: "directorNext"})}>
        {metrics.map(metric => (
          <button
            key={metric.label}
            type="button"
            onClick={() => setActiveTab(current => current === metric.target ? "all" : metric.target)}
            className={`flex flex-col items-start rounded-lg px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${activeTab === metric.target ? "bg-primary/10 text-primary" : "bg-background/70 hover:bg-background"}`}
          >
            <span className="text-xs text-muted-foreground">{metric.label}</span>
            <span className="mt-0.5 text-lg font-semibold tabular-nums">{metric.count}</span>
          </button>
        ))}
      </div>
    </section>

    <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={uiI18n.t("worldSectionFilterAria", {ns: "directorNext"})}>
      {tabs.map(tab => {
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-primary text-primary-foreground" : "bg-muted/45 text-foreground/80 hover:bg-muted"}`}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined ? <span className={`tabular-nums ${active ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{tab.count}</span> : null}
          </button>
        );
      })}
    </div>

    <div className="divide-y divide-border/40">
      {showSection("rules") ? <AssetSection title={uiI18n.t("worldRulesAndCosts", {ns: "directorNext"})} count={rulesCount} open={activeTab === "rules" || rulesCount > 0}>
        {structure?.rules.summary ? <p className="whitespace-pre-wrap text-sm leading-7 text-foreground/85">{structure.rules.summary}</p> : null}
        {structure?.rules.axioms.map(rule => <NamedAsset key={rule.id} name={rule.name}><SavedFields labelFor={assetFieldLabel} fields={[
          ["assetsRuleDescription",rule.summary],["assetsCostOfUse",rule.cost],["assetsBoundariesThatCannotBeCrossed",rule.boundary],["assetsHowTheRuleIsEnforced",rule.enforcement],
        ]}/></NamedAsset>)}
        {!structure?.rules.axioms.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noCoreRules", {ns: "directorNext"})}</p> : null}
        <SavedList label={uiI18n.t("worldTaboos", {ns: "directorNext"})} items={structure?.rules.taboo}/><SavedList label={uiI18n.t("sharedConsequences", {ns: "directorNext"})} items={structure?.rules.sharedConsequences}/>
      </AssetSection> : null}

      {showSection("forces") ? <AssetSection title={uiI18n.t("campsAndForces", {ns: "directorNext"})} count={campsCount + forcesCount} open={activeTab === "forces"}>
        {structure?.factions.map(faction => <NamedAsset key={faction.id} name={faction.name} badge={uiI18n.t("worldMetricCamps", {ns: "directorNext"})}>
          <SavedFields labelFor={assetFieldLabel} fields={[["assetsFactionStance",faction.position],["assetsBeliefsAndDoctrine",faction.doctrine],["assetsRepresentativeForces",names(faction.representativeForceIds,forces)]]}/>
          <SavedList label={uiI18n.t("goal", {ns: "directorNext"})} items={faction.goals}/><SavedList label={uiI18n.t("operatingStyle", {ns: "directorNext"})} items={faction.methods}/>
        </NamedAsset>)}
        {structure?.forces.map(force => <NamedAsset key={force.id} name={force.name} badge={force.type || uiI18n.t("worldMetricForces", {ns: "directorNext"})}>
          <SavedFields labelFor={assetFieldLabel} fields={[["assetsForceOverview",force.summary],["profileFaction",force.factionId ? factions.get(force.factionId) ?? uiI18n.t("assetsAffiliationNeedsReview", {ns:"directorNext"}) : null],
            ["assetsForceType",force.type],["assetsPowerBase",force.baseOfPower],["assetsCurrentObjective",force.currentObjective],["assetsPressureOnCharacters",force.pressure],
            ["discussionStoryFunction",force.narrativeRole],["assetsLeader",force.leader],["assetsControlledLocations",names(force.controlledLocationIds,locations)]]}/>
          <SavedList label={uiI18n.t("controlledResources", {ns: "directorNext"})} items={force.resources}/>
        </NamedAsset>)}
        {!structure?.factions.length && !structure?.forces.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noCampsOrForces", {ns: "directorNext"})}</p> : null}
      </AssetSection> : null}

      {showSection("locations") ? <AssetSection title={uiI18n.t("locationsAndAccess", {ns: "directorNext"})} count={locationsCount} open={activeTab === "locations"}>
        {structure?.locations.map(location => <NamedAsset key={location.id} name={location.name} badge={location.region || undefined}><SavedFields labelFor={assetFieldLabel} fields={[
          ["assetsLocationOverview",location.summary],["assetsRegion",location.region],["assetsTerrain",location.terrain],["assetsStoryUse",location.narrativeFunction],
          ["assetsRisksForCharacters",location.risk],["assetsEntryRequirements",location.entryConstraint],["assetsCostOfLeaving",location.exitCost],
          ["assetsControllingForces",names(location.controllingForceIds,forces)],
        ]}/></NamedAsset>)}
        {!structure?.locations.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noStoryLocations", {ns: "directorNext"})}</p> : null}
      </AssetSection> : null}

      {showSection("relations") ? <AssetSection title={uiI18n.t("relationsAndConflicts", {ns: "directorNext"})} count={relationCount} open={activeTab === "relations"}>
        {structure?.relations.forceRelations.map(relation => <NamedAsset key={relation.id} name={`${forces.get(relation.sourceForceId) ?? uiI18n.t("assetsForceNeedsReview", {ns:"directorNext"})} → ${forces.get(relation.targetForceId) ?? uiI18n.t("assetsForceNeedsReview", {ns:"directorNext"})}`}>
          <SavedFields labelFor={assetFieldLabel} fields={[["assetsRelationship",relation.relation],["assetsConflictAndTension",relation.tension],["assetsRelationshipDetails",relation.detail]]}/>
        </NamedAsset>)}
        {structure?.relations.locationControls.map(relation => <NamedAsset key={relation.id} name={`${forces.get(relation.forceId) ?? uiI18n.t("assetsForceNeedsReview", {ns:"directorNext"})} · ${locations.get(relation.locationId) ?? uiI18n.t("assetsLocationNeedsReview", {ns:"directorNext"})}`}>
          <SavedFields labelFor={assetFieldLabel} fields={[["assetsControlRelationship",relation.relation],["assetsRelationshipDetails",relation.detail]]}/>
        </NamedAsset>)}
        {structure?.relations.locationConnections?.map(relation => <NamedAsset key={relation.id} name={`${locations.get(relation.sourceLocationId) ?? uiI18n.t("assetsLocationNeedsReview", {ns:"directorNext"})} → ${locations.get(relation.targetLocationId) ?? uiI18n.t("assetsLocationNeedsReview", {ns:"directorNext"})}`}>
          <SavedFields labelFor={assetFieldLabel} fields={[["assetsTravelMethod",relation.connectionType],["assetsDistance",relation.distanceHint],["assetsStoryUse",relation.narrativeUse]]}/>
        </NamedAsset>)}
        {!relationCount ? <p className="text-sm text-muted-foreground">{uiI18n.t("noRelations", {ns: "directorNext"})}</p> : null}
      </AssetSection> : null}

      {showSection("scope") ? <AssetSection title={uiI18n.t("bookUsageScope", {ns: "directorNext"})} open={activeTab === "scope"}>
        {storySlice ? <>
          <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("savedWritingScopeDescription", {ns: "directorNext"})}</p>
          <SavedFields labelFor={assetFieldLabel} fields={[["assetsSettingForThisBook",storySlice.coreWorldFrame],["assetsScopeForThisStory",storySlice.storyScopeBoundary]]}/>
          {storySlice.appliedRules.map(rule => <NamedAsset key={rule.id} name={rule.name}><SavedFields labelFor={assetFieldLabel} fields={[["assetsRule",rule.summary],["assetsImpactOnThisBook",rule.whyItMatters]]}/></NamedAsset>)}
          {storySlice.activeForces.map(force => <NamedAsset key={force.id} name={force.name}><SavedFields labelFor={assetFieldLabel} fields={[["assetsRoleInThisBook",force.roleInStory],["assetsHowPressureIsApplied",force.pressure],["assetsForceOverview",force.summary]]}/></NamedAsset>)}
          {storySlice.activeLocations.map(location => <NamedAsset key={location.id} name={location.name}><SavedFields labelFor={assetFieldLabel} fields={[["assetsPlotUse",location.storyUse],["assetsRisk",location.risk],["assetsLocationOverview",location.summary]]}/></NamedAsset>)}
          {storySlice.activeElements.map(element => <NamedAsset key={element.id} name={element.label}><SavedFields labelFor={assetFieldLabel} fields={[["assetsUseAndDescription",element.summary]]}/></NamedAsset>)}
          <SavedList label={uiI18n.t("expandableConflicts", {ns: "directorNext"})} items={storySlice.conflictCandidates}/><SavedList label={uiI18n.t("pressureSources", {ns: "directorNext"})} items={storySlice.pressureSources}/>
          <SavedList label={uiI18n.t("suspenseSources", {ns: "directorNext"})} items={storySlice.mysterySources}/><SavedList label={uiI18n.t("storyDirection_2d3cec", {ns: "directorNext"})} items={storySlice.suggestedStoryAxes}/>
          <SavedList label={uiI18n.t("suitableEntryEvents", {ns: "directorNext"})} items={storySlice.recommendedEntryPoints}/><SavedList label={uiI18n.t("forbiddenCombinations", {ns: "directorNext"})} items={storySlice.forbiddenCombinations}/>
        </> : <p className="text-sm leading-7 text-muted-foreground">{uiI18n.t("noSavedScopeYet", {ns: "directorNext"})}</p>}
      </AssetSection> : null}

      {hasLegacy && showSection("legacy") ? <AssetSection title={uiI18n.t("otherSavedBackground", {ns: "directorNext"})} open={activeTab === "legacy"}><SavedFields labelFor={assetFieldLabel} fields={legacyFields}/></AssetSection> : null}
    </div>
  </div>;
}
