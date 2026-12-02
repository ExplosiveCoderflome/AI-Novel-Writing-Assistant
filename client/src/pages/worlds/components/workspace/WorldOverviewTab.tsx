import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {
  BookOpen,
  Castle,
  Clock3,
  GitBranch,
  Map,
  MapPinned,
  Network,
  Pencil,
  ShieldAlert,
  Sparkles,
  WandSparkles,
  Workflow,
} from "lucide-react";
import type { WorldStructuredData, WorldVisualizationPayload } from "@ai-novel/shared/types/world";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { featureFlags } from "@/config/featureFlags";
import WorldVisualizationBoard from "../WorldVisualizationBoard";

interface WorldOverviewTabProps {
  summary?: string;
  sections: Array<{ key: string; title: string; content: string }>;
  structure?: WorldStructuredData;
  visualization?: WorldVisualizationPayload;
  onOpenStructure?: () => void;
  onOpenLayers?: () => void;
}

function compactText(value: string | null | undefined, fallback: string, limit = 120) {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) {
    return fallback;
  }
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function listText(items: Array<string | null | undefined>, fallback: string, limit = 3) {
  const visible = items.map((item) => compactText(item, "", 96)).filter(Boolean).slice(0, limit);
  return visible.length > 0 ? visible : [fallback];
}

function HandbookBlock({
  icon: Icon,
  title,
  items,
  accent = "default",
}: {
  icon: typeof BookOpen;
  title: string;
  items: string[];
  accent?: "default" | "primary";
}) {
  useUiTranslation("worlds");
  return (
    <div className={accent === "primary" ? "rounded-2xl bg-primary/[0.055] p-4" : "rounded-2xl bg-muted/20 p-4"}>
      <div className="flex items-center gap-2 text-sm font-medium">
        <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
        {title}
      </div>
      <div className="mt-2 space-y-2 text-sm leading-6 text-muted-foreground">
        {items.map((item) => (
          <div key={item} className="line-clamp-3">
            {item}
          </div>
        ))}
      </div>
    </div>
  );
}

function EmptyHandbookBlock({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof BookOpen;
  title: string;
  description: string;
}) {
  useUiTranslation("worlds");
  return (
    <div className="rounded-2xl border border-dashed border-border/45 bg-background/70 p-4">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
        {title}
      </div>
      <div className="mt-2 text-sm leading-6 text-muted-foreground">{description}</div>
    </div>
  );
}

function WorldAssetPreviewBlock({
  icon: Icon,
  title,
  description,
  status,
}: {
  icon: typeof BookOpen;
  title: string;
  description: string;
  status: string;
}) {
  useUiTranslation("worlds");
  return (
    <div className="rounded-2xl border border-dashed border-border/45 bg-background/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
          {title}
        </div>
        <Badge variant="secondary" className="border-0 bg-muted/60 font-normal">{status}</Badge>
      </div>
      <div className="mt-2 text-xs leading-5 text-muted-foreground">{description}</div>
    </div>
  );
}

export default function WorldOverviewTab(props: WorldOverviewTabProps) {
  useUiTranslation("worlds");
  const { summary, sections, structure, visualization, onOpenStructure, onOpenLayers } = props;
  const profile = structure?.profile;
  const hasHandbook = Boolean(structure);
  const worldPromise = compactText(
    profile?.identity || profile?.summary,
    summary ?? uiI18n.t("presentation.completeTheHandbookToCreateAReusableWorldSample", {ns: "worlds"}),
    120,
  );
  const coreRules = listText(
    structure?.rules?.axioms.map((rule) => [rule.name, rule.summary].filter(Boolean).join("：")) ?? [],
    uiI18n.t("presentation.openHandbookEditingToAddTheRulesThisWorld", {ns: "worlds"}),
  );
  const majorForces = listText(
    [
      ...(structure?.forces ?? []).map((force) => [force.name, force.summary || force.currentObjective].filter(Boolean).join("：")),
      ...(structure?.factions ?? []).map((faction) => [faction.name, faction.position || faction.doctrine].filter(Boolean).join("：")),
    ],
    uiI18n.t("presentation.openHandbookEditingToAddOrganizationsAndFactionsThat", {ns: "worlds"}),
  );
  const storyLocations = listText(
    structure?.locations.map((location) =>
      [location.name, location.narrativeFunction || location.risk || location.summary].filter(Boolean).join("："),
    ) ?? [],
    uiI18n.t("presentation.openHandbookEditingToAddLocationsForOpeningsProgression", {ns: "worlds"}),
  );
  const tensions = listText(
    [
      profile?.coreConflict,
      ...(structure?.relations.forceRelations ?? []).map((relation) =>
        [relation.relation, relation.tension || relation.detail].filter(Boolean).join("："),
      ),
      ...(structure?.rules.sharedConsequences ?? []),
    ],
    uiI18n.t("presentation.openHandbookEditingToAddRecurringWorldConflictsThat", {ns: "worlds"}),
  );

  return (
    <section className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">{featureFlags.worldVisEnabled ? uiI18n.t("readWorldAndGraphs", {ns: "worlds"}) : uiI18n.t("readWorldHandbook", {ns: "worlds"})}</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("understandTheWorldSPromiseRuleBoundariesMajorOrganizations", {ns: "worlds"})}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" className="rounded-full" onClick={onOpenStructure}>
              <Pencil className="mr-2 h-4 w-4" aria-hidden="true" />
              {uiI18n.t("editHandbook", {ns: "worlds"})}</Button>
            <Button type="button" size="sm" variant="ghost" className="rounded-full" onClick={onOpenLayers}>
              <WandSparkles className="mr-2 h-4 w-4" aria-hidden="true" />
              {uiI18n.t("buildWithAi", {ns: "worlds"})}</Button>
          </div>
        </div>
        {hasHandbook ? (
          <>
            <div className="grid gap-4 lg:grid-cols-[1.4fr_0.8fr]">
              <div className="rounded-3xl bg-muted/20 p-5 sm:p-6">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="border-0 bg-primary/[0.07] font-normal text-primary">{uiI18n.t("worldSample", {ns: "worlds"})}</Badge>
                  {profile?.tone ? <Badge variant="secondary" className="border-0 bg-muted/60 font-normal">{profile.tone}</Badge> : null}
                  {profile?.themes?.slice(0, 4).map((theme) => (
                    <Badge key={theme} variant="secondary" className="border-0 bg-muted/60 font-normal">
                      {theme}
                    </Badge>
                  ))}
                </div>
                <div className="mt-3 text-lg font-semibold leading-7">
                  {worldPromise}
                </div>
                <div className="mt-2 text-sm leading-6 text-muted-foreground">
                  {compactText(profile?.summary, summary ?? uiI18n.t("presentation.addAShortWorldOverviewTheAuthorCanUnderstand", {ns: "worlds"}), 180)}
                </div>
                <div className="mt-3 text-sm leading-6">
                  {compactText(profile?.coreConflict, uiI18n.t("presentation.addACentralConflictToTurnTheWorldInto", {ns: "worlds"}), 160)}
                </div>
              </div>

              <div className="rounded-3xl border border-border/35 bg-card/70 p-5">
                <div className="text-sm font-medium">{uiI18n.t("thisWorldSampleProvides", {ns: "worlds"})}</div>
                <div className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
                  <div>{uiI18n.t("characterIdentityBoundariesOrganizationAffiliationsAndForbiddenCombinations", {ns: "worlds"})}</div>
                  <div>{uiI18n.t("openingLocationsProgressionPathsAndSourcesOfConflict", {ns: "worlds"})}</div>
                  <div>{uiI18n.t("rulesToRespectThroughoutTheStory", {ns: "worlds"})}</div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-x-7 gap-y-2 px-1 text-sm text-muted-foreground">
              <span><UiText namespace="worlds" messageKey="presentation.coreRuleCount" count={structure?.rules.axioms.length ?? 0} values={{quantity:<strong className="font-semibold tabular-nums text-foreground">{structure?.rules.axioms.length ?? 0}</strong>}} /></span>
              <span><UiText namespace="worlds" messageKey="presentation.organizationCount" count={(structure?.forces.length ?? 0)+(structure?.factions.length ?? 0)} values={{quantity:<strong className="font-semibold tabular-nums text-foreground">{(structure?.forces.length ?? 0)+(structure?.factions.length ?? 0)}</strong>}} /></span>
              <span><UiText namespace="worlds" messageKey="presentation.storyLocationCount" count={structure?.locations.length ?? 0} values={{quantity:<strong className="font-semibold tabular-nums text-foreground">{structure?.locations.length ?? 0}</strong>}} /></span>
              <span><UiText namespace="worlds" messageKey="presentation.relationshipCount" count={(structure?.relations.forceRelations.length ?? 0)+(structure?.relations.locationControls.length ?? 0)} values={{quantity:<strong className="font-semibold tabular-nums text-foreground">{(structure?.relations.forceRelations.length ?? 0)+(structure?.relations.locationControls.length ?? 0)}</strong>}} /></span>
            </div>

            <div className="grid gap-3 lg:grid-cols-2">
              <HandbookBlock icon={Sparkles} title={uiI18n.t("powerAndRules", {ns: "worlds"})} items={coreRules} accent="primary" />
              <HandbookBlock icon={Castle} title={uiI18n.t("majorOrganizations", {ns: "worlds"})} items={majorForces} />
              <HandbookBlock icon={MapPinned} title={uiI18n.t("storyLocations", {ns: "worlds"})} items={storyLocations} />
              <HandbookBlock icon={GitBranch} title={uiI18n.t("coreTensions", {ns: "worlds"})} items={tensions} />
            </div>

            <HandbookBlock
              icon={ShieldAlert}
              title={uiI18n.t("prioritiesWhenUsingThisWorldInABook", {ns: "worlds"})}
              items={[
                compactText(structure?.rules.summary, uiI18n.t("presentation.coreRulesConstrainCharacterIdentitiesSourcesOfConflictAnd", {ns: "worlds"}), 150),
                ...listText(structure?.rules.taboo ?? [], uiI18n.t("presentation.noForbiddenCombinationsAreRecordedAddThemInHandbook", {ns: "worlds"}), 2),
              ]}
            />
          </>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-4 lg:grid-cols-[1.35fr_0.85fr]">
              <div className="rounded-3xl bg-muted/20 p-5">
                <Badge variant="secondary" className="border-0 bg-primary/[0.07] font-normal text-primary">{uiI18n.t("worldHandbookNeedsDevelopment", {ns: "worlds"})}</Badge>
                <div className="mt-3 text-lg font-semibold leading-7">
                  {compactText(summary, uiI18n.t("presentation.organizeTheWorldStructureWithAiOrHandbookEditing", {ns: "worlds"}), 160)}
                </div>
                <div className="mt-2 text-sm leading-6 text-muted-foreground">{uiI18n.t("theHandbookOrganizesScatteredSettingsIntoRulesOrganizationsLocations", {ns: "worlds"})}</div>
              </div>

              <div className="rounded-3xl border border-border/35 bg-card/70 p-5">
                <div className="text-sm font-medium">{uiI18n.t("suggestedNextStep", {ns: "worlds"})}</div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={onOpenLayers}>
                    <WandSparkles className="mr-2 h-4 w-4" aria-hidden="true" />
                    {uiI18n.t("buildTheWorldWithAi", {ns: "worlds"})}</Button>
                  <Button type="button" size="sm" variant="outline" onClick={onOpenStructure}>
                    <Pencil className="mr-2 h-4 w-4" aria-hidden="true" />
                    {uiI18n.t("editHandbook", {ns: "worlds"})}</Button>
                </div>
              </div>
            </div>

            <div className="grid gap-3 lg:grid-cols-2">
              <EmptyHandbookBlock icon={Sparkles} title={uiI18n.t("powerAndRules", {ns: "worlds"})} description={uiI18n.t("recordFoundationalRulesCostsAndForbiddenCombinationsTheWorld", {ns: "worlds"})} />
              <EmptyHandbookBlock icon={Castle} title={uiI18n.t("majorOrganizations", {ns: "worlds"})} description={uiI18n.t("organizeTheGroupsFactionsInterestsAndPressuresThatDrive", {ns: "worlds"})} />
              <EmptyHandbookBlock icon={MapPinned} title={uiI18n.t("storyLocations", {ns: "worlds"})} description={uiI18n.t("identifyLocationsForOpeningsProgressionConflictAndTurningPoints", {ns: "worlds"})} />
              <EmptyHandbookBlock icon={GitBranch} title={uiI18n.t("coreTensions", {ns: "worlds"})} description={uiI18n.t("captureResourceTensionsFactionConflictsAndRuleCostsThat", {ns: "worlds"})} />
            </div>

            {sections.length > 0 ? (
              <div className="rounded-3xl border border-border/35 p-4">
                <div className="mb-2 text-sm font-medium">{uiI18n.t("existingSettingExcerpts", {ns: "worlds"})}</div>
                <div className="grid gap-3 lg:grid-cols-2">
                  {sections.map((section) => (
                    <div key={section.key} className="rounded-2xl bg-muted/20 p-4 text-sm">
                      <div className="mb-1 font-medium">{section.title}</div>
                      <div className="line-clamp-4 whitespace-pre-wrap text-muted-foreground">{section.content}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
        {featureFlags.worldVisEnabled ? (
          <WorldVisualizationBoard payload={visualization} />
        ) : (
          <div className="rounded-3xl border border-border/35 p-5">
            <div className="flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Map className="h-4 w-4 text-primary" aria-hidden="true" />
                  {uiI18n.t("worldAssets", {ns: "worlds"})}</div>
                <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("mapsAndGraphsVisualizeTheHandbookTheyAreNot", {ns: "worlds"})}</div>
              </div>
              <Badge variant="secondary" className="border-0 bg-muted/60 font-normal">{uiI18n.t("plannedEntryPoint", {ns: "worlds"})}</Badge>
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <WorldAssetPreviewBlock
                icon={MapPinned}
                title={uiI18n.t("worldMap", {ns: "worlds"})}
                description={uiI18n.t("showRegionsConnectedLocationsStorySettingsAndConflictIntensity", {ns: "worlds"})}
                status={(structure?.locations.length ?? 0) > 0 ? uiI18n.t("presentation.readyToOrganize", {ns: "worlds"}) : uiI18n.t("presentation.locationsNeeded", {ns: "worlds"})}
              />
              <WorldAssetPreviewBlock
                icon={Network}
                title={uiI18n.t("organizationGraph", {ns: "worlds"})}
                description={uiI18n.t("showOrganizationsAlliancesRivalriesControlRelationshipsAndRelativePower", {ns: "worlds"})}
                status={(structure?.forces.length ?? 0) + (structure?.factions.length ?? 0) > 0 ? uiI18n.t("presentation.readyToOrganize", {ns: "worlds"}) : uiI18n.t("presentation.organizationsNeeded", {ns: "worlds"})}
              />
              <WorldAssetPreviewBlock
                icon={Clock3}
                title={uiI18n.t("worldTimeline", {ns: "worlds"})}
                description={uiI18n.t("showHistoricalEventsChangingConditionsAndWorldDevelopmentsDuring", {ns: "worlds"})}
                status={profile?.coreConflict ? uiI18n.t("presentation.readyToOrganize", {ns: "worlds"}) : uiI18n.t("presentation.tensionsNeeded", {ns: "worlds"})}
              />
              <WorldAssetPreviewBlock
                icon={Workflow}
                title={uiI18n.t("powerSystemTree", {ns: "worlds"})}
                description={uiI18n.t("showLevelsResourcesCostsTaboosAndAdvancementLimits", {ns: "worlds"})}
                status={(structure?.rules.axioms.length ?? 0) > 0 ? uiI18n.t("presentation.readyToOrganize", {ns: "worlds"}) : uiI18n.t("presentation.rulesNeeded", {ns: "worlds"})}
              />
            </div>
          </div>
        )}
    </section>
  );
}
