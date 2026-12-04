import {assetFieldLabel} from "../presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type {DirectorWorldMaterials} from "@ai-novel/shared/types/director/workspace";
import {AssetSection,NamedAsset,SavedFields,SavedList} from "./sections";

export function WorldDetail({world}: {world: DirectorWorldMaterials | null}) {
  useUiTranslation("directorNext");
  if (!world) return <p className="py-5 text-sm leading-7 text-muted-foreground">{uiI18n.t("noWorldSettings", {ns: "directorNext"})}</p>;
  const {structure,storySlice} = world;
  const forces = new Map(structure?.forces.map(item => [item.id,item.name]));
  const factions = new Map(structure?.factions.map(item => [item.id,item.name]));
  const locations = new Map(structure?.locations.map(item => [item.id,item.name]));
  const names = (ids: string[] | undefined, table: Map<string,string>) => ids?.map(id => table.get(id) ?? uiI18n.t("assetsAffiliationNeedsReview", {ns:"directorNext"})).join(uiI18n.t("profileListSeparator", {ns:"directorNext"}));
  const relationCount = (structure?.relations.forceRelations.length ?? 0) + (structure?.relations.locationControls.length ?? 0) + (structure?.relations.locationConnections?.length ?? 0);
  const layers = world.legacyLayers;
  const legacyFields: [string,string|null|undefined][] = layers ? [
    ["assetsWorldBackground",layers.background],["assetsGeography",layers.geography],["assetsPowerSystem",layers.magicSystem],["assetsPowerAndInstitutions",layers.politics],
    ["assetsCultureAndDailyLife",layers.cultures],["assetsSpecies",layers.races],["assetsBeliefs",layers.religions],["assetsTechnology",layers.technology],
    ["assetsHistory",layers.history],["assetsEconomy",layers.economy],["assetsFactionBackground",layers.factions],["assetsConflicts",layers.conflicts],["assetsRuleBackground",layers.axioms],
  ] : [];
  return <div className="divide-y divide-border/40">
    <section className="space-y-4 py-5">
      <p className="text-xs text-muted-foreground">{world.source === "novel" ? uiI18n.t("bookSpecificSettings", {ns: "directorNext"}) : world.source === "library" ? uiI18n.t("linkedWorldMaterials", {ns: "directorNext"}) : uiI18n.t("savedWorldMaterials", {ns: "directorNext"})}</p>
      {world.warnings?.map(warning => <p key={warning} role="alert" className="text-sm leading-7 text-destructive">{warning}</p>)}
      <SavedFields labelFor={assetFieldLabel} lead fields={[["assetsWorldOverview",world.summary],["assetsCoreConflict",structure?.profile.coreConflict],["assetsWorldIdentity",structure?.profile.identity],["assetsStoryAtmosphere",structure?.profile.tone]]}/>
      <SavedList label={uiI18n.t("theme", {ns: "directorNext"})} items={structure?.profile.themes}/>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground" aria-label={uiI18n.t("worldMaterialCount", {ns: "directorNext"})}>
        <span><UiText namespace="directorNext" messageKey="coreRulesCount" values={{value1: (structure?.rules.axioms.length ?? 0)}} /></span><span><UiText namespace="directorNext" messageKey="campsCount" values={{value1: (structure?.factions.length ?? 0)}} /></span>
        <span><UiText namespace="directorNext" messageKey="forcesCount" values={{value1: (structure?.forces.length ?? 0)}} /></span><span><UiText namespace="directorNext" messageKey="locationsCount" values={{value1: (structure?.locations.length ?? 0)}} /></span>
      </div>
    </section>
    <AssetSection title={uiI18n.t("worldRulesAndCosts", {ns: "directorNext"})} count={structure?.rules.axioms.length ?? 0}>
      {structure?.rules.summary ? <p className="whitespace-pre-wrap text-sm leading-7">{structure.rules.summary}</p> : null}
      {structure?.rules.axioms.map(rule => <NamedAsset key={rule.id} name={rule.name}><SavedFields labelFor={assetFieldLabel} fields={[
        ["assetsRuleDescription",rule.summary],["assetsCostOfUse",rule.cost],["assetsBoundariesThatCannotBeCrossed",rule.boundary],["assetsHowTheRuleIsEnforced",rule.enforcement],
      ]}/></NamedAsset>)}
      {!structure?.rules.axioms.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noCoreRules", {ns: "directorNext"})}</p> : null}
      <SavedList label={uiI18n.t("worldTaboos", {ns: "directorNext"})} items={structure?.rules.taboo}/><SavedList label={uiI18n.t("sharedConsequences", {ns: "directorNext"})} items={structure?.rules.sharedConsequences}/>
    </AssetSection>
    <AssetSection title={uiI18n.t("campsAndForces", {ns: "directorNext"})} count={(structure?.factions.length ?? 0)+(structure?.forces.length ?? 0)}>
      {structure?.factions.map(faction => <NamedAsset key={faction.id} name={faction.name}>
        <SavedFields labelFor={assetFieldLabel} fields={[["assetsFactionStance",faction.position],["assetsBeliefsAndDoctrine",faction.doctrine],["assetsRepresentativeForces",names(faction.representativeForceIds,forces)]]}/>
        <SavedList label={uiI18n.t("goal", {ns: "directorNext"})} items={faction.goals}/><SavedList label={uiI18n.t("operatingStyle", {ns: "directorNext"})} items={faction.methods}/>
      </NamedAsset>)}
      {structure?.forces.map(force => <NamedAsset key={force.id} name={force.name}>
        <SavedFields labelFor={assetFieldLabel} fields={[["assetsForceOverview",force.summary],["profileFaction",force.factionId ? factions.get(force.factionId) ?? uiI18n.t("assetsAffiliationNeedsReview", {ns:"directorNext"}) : null],
          ["assetsForceType",force.type],["assetsPowerBase",force.baseOfPower],["assetsCurrentObjective",force.currentObjective],["assetsPressureOnCharacters",force.pressure],
          ["discussionStoryFunction",force.narrativeRole],["assetsLeader",force.leader],["assetsControlledLocations",names(force.controlledLocationIds,locations)]]}/>
        <SavedList label={uiI18n.t("controlledResources", {ns: "directorNext"})} items={force.resources}/>
      </NamedAsset>)}
      {!structure?.factions.length && !structure?.forces.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noCampsOrForces", {ns: "directorNext"})}</p> : null}
    </AssetSection>
    <AssetSection title={uiI18n.t("locationsAndAccess", {ns: "directorNext"})} count={structure?.locations.length ?? 0}>
      {structure?.locations.map(location => <NamedAsset key={location.id} name={location.name}><SavedFields labelFor={assetFieldLabel} fields={[
        ["assetsLocationOverview",location.summary],["assetsRegion",location.region],["assetsTerrain",location.terrain],["assetsStoryUse",location.narrativeFunction],
        ["assetsRisksForCharacters",location.risk],["assetsEntryRequirements",location.entryConstraint],["assetsCostOfLeaving",location.exitCost],
        ["assetsControllingForces",names(location.controllingForceIds,forces)],
      ]}/></NamedAsset>)}
      {!structure?.locations.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noStoryLocations", {ns: "directorNext"})}</p> : null}
    </AssetSection>
    <AssetSection title={uiI18n.t("relationsAndConflicts", {ns: "directorNext"})} count={relationCount}>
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
    </AssetSection>
    <AssetSection title={uiI18n.t("bookUsageScope", {ns: "directorNext"})}>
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
    </AssetSection>
    {legacyFields.some(([,value]) => value?.trim()) ? <AssetSection title={uiI18n.t("otherSavedBackground", {ns: "directorNext"})}><SavedFields labelFor={assetFieldLabel} fields={legacyFields}/></AssetSection> : null}
  </div>;
}
