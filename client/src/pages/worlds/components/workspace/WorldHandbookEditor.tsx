import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState, type Dispatch, type SetStateAction } from "react";
import { AlertTriangle, BookOpen, Castle, GitBranch, MapPinned, Pencil, Save, ScrollText, WandSparkles } from "lucide-react";
import type {
  WorldBindingSupport,
  WorldStructuredData,
  WorldStructureSectionKey,
} from "@ai-novel/shared/types/world";
import type { WorldStructurePayload } from "@/api/world";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  HandbookField,
  HandbookPreviewCard,
  HandbookPreviewLine,
  HandbookTextarea,
} from "./handbook/HandbookPrimitives";
import WorldHandbookForceSection from "./handbook/WorldHandbookForceSection";
import WorldHandbookLocationSection from "./handbook/WorldHandbookLocationSection";
import WorldHandbookRuleSection from "./handbook/WorldHandbookRuleSection";
import WorldHandbookTensionSection from "./handbook/WorldHandbookTensionSection";

type EditableHandbookSection = "profile" | "rules" | "forces" | "locations" | "relations";

function compactText(value: string | null | undefined, fallback: string, limit = 120): string {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) {
    return fallback;
  }
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function joinPreview(items: Array<string | null | undefined>, fallback: string): string {
  const text = items
    .map((item) => item?.replace(/\s+/g, " ").trim())
    .filter((item): item is string => Boolean(item))
    .slice(0, 3)
    .join(" / ");
  return text || fallback;
}

export default function WorldHandbookEditor(props: {
  initialPayload?: WorldStructurePayload;
  draft: Pick<WorldStructurePayload, "structure" | "bindingSupport"> | null;
  setDraft: Dispatch<SetStateAction<Pick<WorldStructurePayload, "structure" | "bindingSupport"> | null>>;
  savePending: boolean;
  backfillPending: boolean;
  generatePending: boolean;
  onSave: (structure: WorldStructuredData, bindingSupport: WorldBindingSupport) => Promise<void>;
  onBackfill: () => Promise<{ structure: WorldStructuredData; bindingSupport: WorldBindingSupport } | undefined>;
  onGenerate: (
    section: WorldStructureSectionKey,
    structure: WorldStructuredData,
    bindingSupport: WorldBindingSupport,
  ) => Promise<{ structure: WorldStructuredData; bindingSupport: WorldBindingSupport } | undefined>;
  onOpenDeepening: () => void;
  onOpenLayers: () => void;
  onOpenOverview: () => void;
  onOpenAdvanced: () => void;
}) {
  const { t } = useUiTranslation("worlds");
  const {
    initialPayload, draft, setDraft,
    savePending,
    backfillPending,
    generatePending,
    onSave,
    onBackfill,
    onGenerate,
    onOpenDeepening,
    onOpenLayers,
    onOpenOverview,
    onOpenAdvanced,
  } = props;
  const draftStructure = draft?.structure ?? initialPayload?.structure;
  const draftBindingSupport = draft?.bindingSupport ?? initialPayload?.bindingSupport;
  const setDraftStructure: Dispatch<SetStateAction<WorldStructuredData | null>> = update => {
    setDraft(current => {
      const base = current ?? initialPayload;
      if (!base) return current;
      const structure = typeof update === "function" ? update(base.structure) : update;
      return structure ? { structure, bindingSupport: base.bindingSupport } : current;
    });
  };
  const [actionError, setActionError] = useState<"backfillFailed" | "saveFailed" | "generationFailed" | null>(null);
  const [activeAiSection, setActiveAiSection] = useState<WorldStructureSectionKey>("profile");
  const [editingSection, setEditingSection] = useState<EditableHandbookSection | null>(null);

  if (!draftStructure || !draftBindingSupport) {
    return (
      <section className="flex min-h-56 flex-col items-center justify-center rounded-3xl bg-muted/20 px-6 text-center">
          {actionError ? <p role="alert" className="text-sm text-destructive">{t(`completion.handbook.${actionError}`)}</p> : null}
          <BookOpen className="h-6 w-6 text-muted-foreground/60" aria-hidden="true" />
          <div className="mt-3 font-medium">{uiI18n.t("loadingWorldHandbook", {ns: "worlds"})}</div>
          <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("askAiToOrganizeYourExistingSettingsIntoA", {ns: "worlds"})}</div>
          <Button
            className="mt-4 rounded-full"
            variant="outline"
            onClick={async () => {
              setActionError(null);
              try {
                const result = await onBackfill();
                if (result) setDraft(result);
              } catch {
                setActionError("backfillFailed");
              }
            }}
            disabled={backfillPending}
          >
            {backfillPending ? uiI18n.t("organizing", {ns: "worlds"}) : uiI18n.t("organizeWorldHandbookWithAi", {ns: "worlds"})}
          </Button>
      </section>
    );
  }

  const saveDraft = async () => {
    setActionError(null);
    try {
      await onSave(draftStructure, draftBindingSupport);
    } catch {
      setActionError("saveFailed");
    }
  };

  const generateSection = async () => {
    setActionError(null);
    try {
      const result = await onGenerate(activeAiSection, draftStructure, draftBindingSupport);
      if (result) setDraft(result);
    } catch {
      setActionError("generationFailed");
    }
  };

  return (
    <fieldset disabled={savePending || generatePending} className="min-w-0 space-y-6">
        {actionError ? <p role="alert" className="text-sm text-destructive">{t(`completion.handbook.${actionError}`)}</p> : null}
        {draft ? <p role="status" className="text-sm text-muted-foreground">{t("completion.handbook.unsaved")}</p> : null}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">{uiI18n.t("organizeWorldHandbook", {ns: "worlds"})}</h2>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{uiI18n.t("startWithTheWorldSImpressionAndCentralConflict", {ns: "worlds"})}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="ghost" className="rounded-full" onClick={onOpenOverview}>
              <BookOpen className="mr-2 h-4 w-4" aria-hidden="true" />
              {uiI18n.t("viewHandbook", {ns: "worlds"})}</Button>
            <Button type="button" size="sm" className="rounded-full" onClick={saveDraft} disabled={savePending}>
              <Save className="mr-2 h-4 w-4" aria-hidden="true" />
              {savePending ? uiI18n.t("savingEllipsis", {ns: "worlds"}) : uiI18n.t("saveHandbook", {ns: "worlds"})}
            </Button>
          </div>
        </div>
        <div className="rounded-3xl bg-muted/20 p-5 sm:p-6">
          <div className="flex flex-wrap gap-2">
            <Badge variant="secondary" className="border-0 bg-primary/[0.07] font-normal text-primary">{uiI18n.t("worldImpression", {ns: "worlds"})}</Badge>
            {draftStructure.profile.tone ? <Badge variant="secondary" className="border-0 bg-muted/60 font-normal">{draftStructure.profile.tone}</Badge> : null}
            {draftStructure.profile.themes.slice(0, 4).map((theme) => (
              <Badge key={theme} variant="secondary" className="border-0 bg-muted/60 font-normal">
                {theme}
              </Badge>
            ))}
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-[0.75fr_1.25fr]">
            <HandbookPreviewLine
              label={uiI18n.t("worldImpressionInOneSentence", {ns: "worlds"})}
              value={draftStructure.profile.identity}
              fallback={uiI18n.t("presentation.addAOneSentenceImpressionShowingTheWorldS", {ns: "worlds"})}
            />
            <HandbookPreviewLine
              label={uiI18n.t("firstImpression", {ns: "worlds"})}
              value={draftStructure.profile.summary}
              fallback={uiI18n.t("presentation.describeTheFirstViewOfTheWorldItsOrder", {ns: "worlds"})}
            />
            <HandbookPreviewLine
              label={uiI18n.t("readingAtmosphere", {ns: "worlds"})}
              value={draftStructure.profile.tone || draftStructure.profile.themes.join("、")}
              fallback={uiI18n.t("presentation.describeTheReadingAtmosphereSuchAsHeroicProgressionDark", {ns: "worlds"})}
            />
            <HandbookPreviewLine
              label={uiI18n.t("recurringStoryConflict", {ns: "worlds"})}
              value={draftStructure.profile.coreConflict}
              fallback={uiI18n.t("presentation.addARecurringProblemThatDrivesCharacterChoicesOrganization", {ns: "worlds"})}
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="ghost" className="rounded-full" onClick={() => setEditingSection("profile")}>
              <Pencil className="mr-2 h-4 w-4" aria-hidden="true" />
              {uiI18n.t("organizeWorldOverview", {ns: "worlds"})}</Button>
          </div>
          {editingSection === "profile" ? (
            <div className="mt-4 grid gap-3 lg:grid-cols-[0.8fr_1.4fr]">
            <div className="space-y-3">
              <HandbookField title={uiI18n.t("worldImpressionInOneSentence", {ns: "worlds"})} hint={uiI18n.t("showTheAuthorAndAiTheWorldSGenre", {ns: "worlds"})}>
                <Input
                  value={draftStructure.profile.identity}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, profile: { ...prev.profile, identity: event.target.value } } : prev,
                    )
                  }
                  placeholder={uiI18n.t("eGACultivationDynastyWithDepletedStarCores", {ns: "worlds"})}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("readingAtmosphere", {ns: "worlds"})} hint={uiI18n.t("setAnAtmosphereOfDarknessPassionLightComedyIntrigue", {ns: "worlds"})}>
                <Input
                  value={draftStructure.profile.tone}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, profile: { ...prev.profile, tone: event.target.value } } : prev,
                    )
                  }
                  placeholder={uiI18n.t("darkEpicLightheartedAdventurePoliticalStruggle", {ns: "worlds"})}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("themeKeywords", {ns: "worlds"})} hint={uiI18n.t("separateKeywordsWithCommasToKeepCharactersLocationsAnd", {ns: "worlds"})}>
                <Input
                  value={draftStructure.profile.themes.join("、")}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev
                        ? {
                          ...prev,
                          profile: {
                            ...prev.profile,
                            themes: event.target.value.split(/[、,，]/).map((item) => item.trim()).filter(Boolean),
                          },
                        }
                        : prev,
                    )
                  }
                  placeholder={uiI18n.t("revengeDynasticChangeAwakeningPowers", {ns: "worlds"})}
                />
              </HandbookField>
            </div>
            <div className="space-y-3">
              <HandbookField title={uiI18n.t("theReaderSFirstViewOfTheWorld", {ns: "worlds"})} hint={uiI18n.t("writeAShortParagraphTheAuthorCanRetellDirectly", {ns: "worlds"})}>
                <HandbookTextarea
                  value={draftStructure.profile.summary}
                  onChange={(value) =>
                    setDraftStructure((prev) => (prev ? { ...prev, profile: { ...prev.profile, summary: value } } : prev))
                  }
                  placeholder={uiI18n.t("describeWhatThisWorldLooksLikeAndWhereThe", {ns: "worlds"})}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("conflictThatSustainsTheStory", {ns: "worlds"})} hint={uiI18n.t("defineTheRecurringProblemBehindCharacterChoicesOrganizationConflicts", {ns: "worlds"})}>
                <HandbookTextarea
                  value={draftStructure.profile.coreConflict}
                  onChange={(value) =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, profile: { ...prev.profile, coreConflict: value } } : prev,
                    )
                  }
                  placeholder={uiI18n.t("eGDepletedStarCoresMakeCultivatorsCompeteFor", {ns: "worlds"})}
                  minRows={3}
                />
              </HandbookField>
            </div>
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl border border-border/35 bg-card/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium">{uiI18n.t("organizeWithAi", {ns: "worlds"})}</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("askAiToCompleteAHandbookSectionFromExisting", {ns: "worlds"})}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              {[
                { key: "profile", label: uiI18n.t("presentation.worldOverview", {ns: "worlds"}) },
                { key: "rules", label: uiI18n.t("presentation.rules", {ns: "worlds"}) },
                { key: "factions", label: uiI18n.t("presentation.organizations", {ns: "worlds"}) },
                { key: "locations", label: uiI18n.t("presentation.locations", {ns: "worlds"}) },
                { key: "relations", label: uiI18n.t("presentation.tension", {ns: "worlds"}) },
              ].map((item) => (
                <Button
                  key={item.key}
                  type="button"
                  size="sm"
                  variant={activeAiSection === item.key ? "default" : "ghost"}
                  className="rounded-full"
                  onClick={() => setActiveAiSection(item.key as WorldStructureSectionKey)}
                >
                  {item.label}
                </Button>
              ))}
              <Button type="button" size="sm" variant="secondary" className="rounded-full" onClick={generateSection} disabled={generatePending}>
                <WandSparkles className="mr-2 h-4 w-4" aria-hidden="true" />
                {generatePending ? uiI18n.t("completing", {ns: "worlds"}) : uiI18n.t("completeSelectedSection", {ns: "worlds"})}
              </Button>
            </div>
          </div>
        </div>

        <div className="grid gap-4 xl:grid-cols-2">
          <HandbookPreviewCard
            icon={ScrollText}
            title={uiI18n.t("coreRules", {ns: "worlds"})}
            description={uiI18n.t("rulesGoverningPowerResourcesTaboosAndCosts", {ns: "worlds", length: uiTextValue((draftStructure.rules.axioms.length), "template")})}
            action={
              <Button type="button" size="sm" variant="outline" onClick={() => setEditingSection("rules")}>{uiI18n.t("organizeRules", {ns: "worlds"})}</Button>
            }
          >
            <div className="space-y-3">
              <HandbookPreviewLine
                label={uiI18n.t("ruleOverview", {ns: "worlds"})}
                value={draftStructure.rules.summary}
                fallback={uiI18n.t("presentation.addFirmWorldRulesToKeepCharacterAbilitiesAnd", {ns: "worlds"})}
              />
              <HandbookPreviewLine
                label={uiI18n.t("representativeRules", {ns: "worlds"})}
                value={joinPreview(
                  draftStructure.rules.axioms.map((rule) => [rule.name, rule.summary].filter(Boolean).join("：")),
                  uiI18n.t("presentation.addTwoOrThreeCoreRulesThatMustBe", {ns: "worlds"}),
                )}
                fallback={uiI18n.t("presentation.addTwoOrThreeCoreRulesThatMustBe", {ns: "worlds"})}
              />
            </div>
          </HandbookPreviewCard>

          <HandbookPreviewCard
            icon={Castle}
            title={uiI18n.t("majorOrganizations", {ns: "worlds"})}
            description={uiI18n.t("organizationsShapingCharacterAffiliationsFactionPressureAndResourceCompetition", {ns: "worlds", length: uiTextValue((draftStructure.forces.length), "template")})}
            action={
              <Button type="button" size="sm" variant="outline" onClick={() => setEditingSection("forces")}>{uiI18n.t("organizeOrganizations", {ns: "worlds"})}</Button>
            }
          >
            <div className="space-y-3">
              <HandbookPreviewLine
                label={uiI18n.t("activeOrganizations", {ns: "worlds"})}
                value={joinPreview(
                  draftStructure.forces.map((force) => [force.name, force.currentObjective].filter(Boolean).join("：")),
                  uiI18n.t("presentation.addMajorOrganizationsToClarifyCharacterIdentitiesAndFaction", {ns: "worlds"}),
                )}
                fallback={uiI18n.t("presentation.addMajorOrganizationsToClarifyCharacterIdentitiesAndFaction", {ns: "worlds"})}
              />
              <HandbookPreviewLine
                label={uiI18n.t("storyPressure", {ns: "worlds"})}
                value={joinPreview(
                  draftStructure.forces.map((force) => force.pressure),
                  uiI18n.t("presentation.describeHowOrganizationsPressureTheProtagonistAndTheWorld", {ns: "worlds"}),
                )}
                fallback={uiI18n.t("presentation.describeHowOrganizationsPressureTheProtagonistAndTheWorld", {ns: "worlds"})}
              />
            </div>
          </HandbookPreviewCard>

          <HandbookPreviewCard
            icon={MapPinned}
            title={uiI18n.t("storyLocations", {ns: "worlds"})}
            description={uiI18n.t("locationsForOpeningsProgressionTurningPointsFinalBattlesAnd", {ns: "worlds", length: uiTextValue((draftStructure.locations.length), "template")})}
            action={
              <Button type="button" size="sm" variant="outline" onClick={() => setEditingSection("locations")}>{uiI18n.t("organizeLocations", {ns: "worlds"})}</Button>
            }
          >
            <div className="space-y-3">
              <HandbookPreviewLine
                label={uiI18n.t("availableLocations", {ns: "worlds"})}
                value={joinPreview(
                  draftStructure.locations.map((location) =>
                    [location.name, location.narrativeFunction || location.terrain].filter(Boolean).join("："),
                  ),
                  uiI18n.t("presentation.addLocationsForOpeningsTrialsConflictsOrRevelations", {ns: "worlds"}),
                )}
                fallback={uiI18n.t("presentation.addLocationsForOpeningsTrialsConflictsOrRevelations", {ns: "worlds"})}
              />
              <HandbookPreviewLine
                label={uiI18n.t("entryRisks", {ns: "worlds"})}
                value={joinPreview(
                  draftStructure.locations.map((location) => location.risk),
                  uiI18n.t("presentation.describeObstaclesCostsOrIdentityRisksWhenEnteringA", {ns: "worlds"}),
                )}
                fallback={uiI18n.t("presentation.describeObstaclesCostsOrIdentityRisksWhenEnteringA", {ns: "worlds"})}
              />
            </div>
          </HandbookPreviewCard>

          <HandbookPreviewCard
            icon={GitBranch}
            title={uiI18n.t("conflictAndTension", {ns: "worlds"})}
            description={uiI18n.t("recordOrganizationRelationshipsLocationControlSharedConsequencesAndForbidden", {ns: "worlds"})}
            action={
              <Button type="button" size="sm" variant="outline" onClick={() => setEditingSection("relations")}>{uiI18n.t("organizeTensions", {ns: "worlds"})}</Button>
            }
          >
            <div className="space-y-3">
              <HandbookPreviewLine
                label={uiI18n.t("organizationRelationships", {ns: "worlds"})}
                value={joinPreview(
                  draftStructure.relations.forceRelations.map((relation) =>
                    [relation.relation, relation.tension || relation.detail].filter(Boolean).join("："),
                  ),
                  uiI18n.t("presentation.describeAlliancesRivalriesCompetitionAndMutualExploitation", {ns: "worlds"}),
                )}
                fallback={uiI18n.t("presentation.describeAlliancesRivalriesCompetitionAndMutualExploitation", {ns: "worlds"})}
              />
              <HandbookPreviewLine
                label={uiI18n.t("sharedConsequences", {ns: "worlds"})}
                value={joinPreview(
                  draftStructure.rules.sharedConsequences,
                  uiI18n.t("presentation.describeWorldWideConsequencesOfBreakingRulesOrEscalating", {ns: "worlds"}),
                )}
                fallback={uiI18n.t("presentation.describeWorldWideConsequencesOfBreakingRulesOrEscalating", {ns: "worlds"})}
              />
            </div>
          </HandbookPreviewCard>
        </div>

        {editingSection ? (
          <div className="rounded-2xl bg-primary/[0.055] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <AlertTriangle className="h-4 w-4 text-primary" aria-hidden="true" />
                {uiI18n.t("organizingTheSelectedSectionSavingUpdatesTheHandbookOverview", {ns: "worlds"})}</div>
              <Button type="button" size="sm" variant="ghost" className="rounded-full" onClick={() => setEditingSection(null)}>{uiI18n.t("collapseEditor", {ns: "worlds"})}</Button>
            </div>
          </div>
        ) : null}

        {editingSection === "rules" ? (
          <WorldHandbookRuleSection draftStructure={draftStructure} setDraftStructure={setDraftStructure} />
        ) : null}
        {editingSection === "forces" ? (
          <WorldHandbookForceSection draftStructure={draftStructure} setDraftStructure={setDraftStructure} />
        ) : null}
        {editingSection === "locations" ? (
          <WorldHandbookLocationSection draftStructure={draftStructure} setDraftStructure={setDraftStructure} />
        ) : null}
        {editingSection === "relations" ? (
          <WorldHandbookTensionSection
            draftStructure={draftStructure}
            setDraftStructure={setDraftStructure}
            onOpenDeepening={onOpenDeepening}
            onOpenLayers={onOpenLayers}
            onOpenAdvanced={onOpenAdvanced}
          />
        ) : null}
    </fieldset>
  );
}
