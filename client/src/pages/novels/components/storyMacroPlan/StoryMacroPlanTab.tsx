import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { StoryConflictLayers } from "@ai-novel/shared/types/storyMacro";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { StoryMacroTabProps } from "../NovelEditView.types";
import {
  ENGINE_TEXT_FIELDS,
  FieldActions,
  listToText,
} from "./fields";
import DirectorTakeoverEntryPanel from "../DirectorTakeoverEntryPanel";
import { DetailDisclosure } from "../workspaceShell";
import StoryEngineStudio from "./StoryEngineStudio";
import StoryMacroEditableField from "./StoryMacroEditableField";

const EMPTY_CONFLICT_LAYERS: StoryConflictLayers = {
  external: "",
  internal: "",
  relational: "",
};

export default function StoryMacroPlanTab(props: StoryMacroTabProps) {
  useUiTranslation("novelStoryMacroPlanTab");
  const expansion = props.expansion ?? {
    expanded_premise: "",
    protagonist_core: "",
    conflict_engine: "",
    conflict_layers: EMPTY_CONFLICT_LAYERS,
    mystery_box: "",
    emotional_line: "",
    setpiece_seeds: [],
    tone_reference: "",
  };

  return (
    <div className="space-y-4">
      <DirectorTakeoverEntryPanel
        title={uiI18n.t("continueFromStoryPlanning", {ns: "novelStoryMacroPlanTab"})}
        description={uiI18n.t("aiChecksTheStoryPlanAndBookPromisesThen", {ns: "novelStoryMacroPlanTab"})}
        entry={props.directorTakeoverEntry}
      />
      <StoryEngineStudio tab={props} />

      <DetailDisclosure
        title={uiI18n.t("storyEngineAndDetailedConstraints", {ns: "novelStoryMacroPlanTab"})}
        description={uiI18n.t("expandToEditDetailedStoryRulesAndInspectPlanning", {ns: "novelStoryMacroPlanTab"})}
      >
        <div className="space-y-4">
          {props.expansion ? (
            <Card>
              <CardHeader>
                <CardTitle>{uiI18n.t("storyEngineFoundation", {ns: "novelStoryMacroPlanTab"})}</CardTitle>
                <CardDescription>{uiI18n.t("defineWhatSustainsTheStoryTheProtagonistSPredicament", {ns: "novelStoryMacroPlanTab"})}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 xl:grid-cols-2">
                  {ENGINE_TEXT_FIELDS.map((item) => {
                    const value = expansion[item.field as keyof typeof expansion];
                    return (
                      <StoryMacroEditableField
                        key={item.field}
                        label={item.label}
                        value={typeof value === "string" ? value : ""}
                        onChange={(value) => props.onFieldChange(item.field, value)}
                        placeholder={item.placeholder}
                        className="bg-muted/10 p-4"
                        actions={
                          <FieldActions
                            field={item.field}
                            lockedFields={props.lockedFields}
                            regeneratingField={props.regeneratingField}
                            storyInput={props.storyInput}
                            onToggleLock={props.onToggleLock}
                            onRegenerateField={props.onRegenerateField}
                          />
                        }
                      />
                    );
                  })}
                </div>

                <div className="space-y-2 bg-muted/10 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-medium text-foreground">{uiI18n.t("conflictLayers", {ns: "novelStoryMacroPlanTab"})}</div>
                    <FieldActions
                      field="conflict_layers"
                      lockedFields={props.lockedFields}
                      regeneratingField={props.regeneratingField}
                      storyInput={props.storyInput}
                      onToggleLock={props.onToggleLock}
                      onRegenerateField={props.onRegenerateField}
                    />
                  </div>
                  <div className="grid gap-4 xl:grid-cols-3">
                    <StoryMacroEditableField
                      label={uiI18n.t("externalPressure", {ns: "novelStoryMacroPlanTab"})}
                      value={expansion.conflict_layers.external}
                      onChange={(value) => props.onFieldChange("conflict_layers", {
                        ...expansion.conflict_layers,
                        external: value,
                      })}
                      placeholder={uiI18n.t("howSystemsThreatsOrSurroundingsKeepPressureOnThe", {ns: "novelStoryMacroPlanTab"})}
                    />
                    <StoryMacroEditableField
                      label={uiI18n.t("innerStruggle", {ns: "novelStoryMacroPlanTab"})}
                      value={expansion.conflict_layers.internal}
                      onChange={(value) => props.onFieldChange("conflict_layers", {
                        ...expansion.conflict_layers,
                        internal: value,
                      })}
                      placeholder={uiI18n.t("howTheProtagonistSFearsDesiresOrMistakesCreate", {ns: "novelStoryMacroPlanTab"})}
                    />
                    <StoryMacroEditableField
                      label={uiI18n.t("relationshipPressure", {ns: "novelStoryMacroPlanTab"})}
                      value={expansion.conflict_layers.relational}
                      onChange={(value) => props.onFieldChange("conflict_layers", {
                        ...expansion.conflict_layers,
                        relational: value,
                      })}
                      placeholder={uiI18n.t("howKeyRelationshipsMakeChoicesCostlyAndBuildEmotional", {ns: "novelStoryMacroPlanTab"})}
                    />
                  </div>
                </div>

                <StoryMacroEditableField
                  label={uiI18n.t("highTensionSceneIdeas", {ns: "novelStoryMacroPlanTab"})}
                  value={listToText(expansion.setpiece_seeds)}
                  onChange={(value) => props.onFieldChange(
                    "setpiece_seeds",
                    value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
                  )}
                  placeholder={uiI18n.t("oneHighTensionScenePerLine", {ns: "novelStoryMacroPlanTab"})}
                  list
                  className="bg-muted/10 p-4"
                  actions={
                    <FieldActions
                      field="setpiece_seeds"
                      lockedFields={props.lockedFields}
                      regeneratingField={props.regeneratingField}
                      storyInput={props.storyInput}
                      onToggleLock={props.onToggleLock}
                      onRegenerateField={props.onRegenerateField}
                    />
                  }
                />
              </CardContent>
            </Card>
          ) : null}

          {props.issues.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>{uiI18n.t("conflictsAndMissingInformation", {ns: "novelStoryMacroPlanTab"})}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {props.issues.map((issue, index) => (
                  <div key={`${issue.type}-${issue.field}-${index}`} className="rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    <div className="font-medium">{issue.type === "conflict" ? uiI18n.t("conflictingInput", {ns: "novelStoryMacroPlanTab"}) : uiI18n.t("missingInformation", {ns: "novelStoryMacroPlanTab"})}</div>
                    <div className="mt-1">{issue.message}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>{uiI18n.t("requiredStoryRules", {ns: "novelStoryMacroPlanTab"})}</CardTitle>
              <CardDescription>{uiI18n.t("theseRulesKeepLaterPlanningAndWritingConsistentWith", {ns: "novelStoryMacroPlanTab"})}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <StoryMacroEditableField
                label={uiI18n.t("narrativeRules", {ns: "novelStoryMacroPlanTab"})}
                value={listToText(props.constraints)}
                onChange={(value) => props.onFieldChange(
                  "constraints",
                  value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
                )}
                placeholder={uiI18n.t("oneRequiredNarrativeRulePerLine", {ns: "novelStoryMacroPlanTab"})}
                list
                actions={
                  <FieldActions
                    field="constraints"
                    lockedFields={props.lockedFields}
                    regeneratingField={props.regeneratingField}
                    storyInput={props.storyInput}
                    onToggleLock={props.onToggleLock}
                    onRegenerateField={props.onRegenerateField}
                  />
                }
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{uiI18n.t("storyConstraints", {ns: "novelStoryMacroPlanTab"})}</CardTitle>
              <CardDescription>{uiI18n.t("theseRulesGuideCharacterMainStoryAndChapterPlanning", {ns: "novelStoryMacroPlanTab"})}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {props.constraintEngine ? (
                <>
                  <div className="space-y-2 rounded-xl border border-border/70 p-4">
                    <div className="text-sm font-medium text-foreground">{uiI18n.t("corePremise", {ns: "novelStoryMacroPlanTab"})}</div>
                    <div className="text-sm leading-7 text-muted-foreground">{props.constraintEngine.premise}</div>
                  </div>
                  <div className="grid gap-4 xl:grid-cols-2">
                    <div className="space-y-2 rounded-xl border border-border/70 p-4">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("centralMystery", {ns: "novelStoryMacroPlanTab"})}</div>
                      <div className="text-sm text-muted-foreground">{props.constraintEngine.mystery_box}</div>
                    </div>
                    <div className="space-y-2 rounded-xl border border-border/70 p-4">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("conflictAxis", {ns: "novelStoryMacroPlanTab"})}</div>
                      <div className="text-sm text-muted-foreground">{props.constraintEngine.conflict_axis}</div>
                    </div>
                    <div className="space-y-2 rounded-xl border border-border/70 p-4">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("rolesThatCreatePressure", {ns: "novelStoryMacroPlanTab"})}</div>
                      <div className="space-y-2 text-sm text-muted-foreground">
                        {props.constraintEngine.pressure_roles.map((item) => (
                          <div key={item}>{item}</div>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2 rounded-xl border border-border/70 p-4">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("growthMilestones", {ns: "novelStoryMacroPlanTab"})}</div>
                      <div className="space-y-2 text-sm text-muted-foreground">
                        {props.constraintEngine.growth_path.map((item) => (
                          <div key={item}>{item}</div>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2 rounded-xl border border-border/70 p-4">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("storyPhases", {ns: "novelStoryMacroPlanTab"})}</div>
                      <div className="space-y-2 text-sm text-muted-foreground">
                        {props.constraintEngine.phase_model.map((phase) => (
                          <div key={phase.name}>
                            <span className="font-medium text-foreground">{phase.name}</span>
                            {" · "}
                            {phase.goal}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2 rounded-xl border border-border/70 p-4">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("requiredRules", {ns: "novelStoryMacroPlanTab"})}</div>
                      <div className="space-y-2 text-sm text-muted-foreground">
                        {props.constraintEngine.hard_constraints.map((item) => (
                          <div key={item}>{item}</div>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2 rounded-xl border border-border/70 p-4 xl:col-span-2">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("payoffMilestones", {ns: "novelStoryMacroPlanTab"})}</div>
                      <div className="space-y-2 text-sm text-muted-foreground">
                        {props.constraintEngine.turning_points.map((item) => (
                          <div key={`${item.phase}-${item.title}`}>
                            <span className="font-medium text-foreground">{item.phase}</span>
                            {" · "}
                            {item.summary}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2 rounded-xl border border-border/70 p-4">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("requiredInTheEnding", {ns: "novelStoryMacroPlanTab"})}</div>
                      <div className="space-y-2 text-sm text-muted-foreground">
                        {props.constraintEngine.ending_constraints.must_have.map((item) => (
                          <div key={item}>{item}</div>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2 rounded-xl border border-border/70 p-4">
                      <div className="text-sm font-medium text-foreground">{uiI18n.t("avoidInTheEnding", {ns: "novelStoryMacroPlanTab"})}</div>
                      <div className="space-y-2 text-sm text-muted-foreground">
                        {props.constraintEngine.ending_constraints.must_not_have.map((item) => (
                          <div key={item}>{item}</div>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-dashed border-border/70 px-4 py-6 text-sm text-muted-foreground">{uiI18n.t("noStoryConstraintsYetGenerateTheStoryEngineThen", {ns: "novelStoryMacroPlanTab"})}</div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{uiI18n.t("storyState", {ns: "novelStoryMacroPlanTab"})}</CardTitle>
              <CardDescription>{uiI18n.t("saveTheCurrentPhaseAndProtagonistSSituationTo", {ns: "novelStoryMacroPlanTab"})}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 xl:grid-cols-[160px_160px_minmax(0,1fr)_auto]">
              <div className="space-y-2">
                <div className="text-sm font-medium text-foreground">{uiI18n.t("currentStage", {ns: "novelStoryMacroPlanTab"})}</div>
                <Input
                  type="number"
                  value={props.state.currentPhase}
                  onChange={(event) => props.onStateChange("currentPhase", Number(event.target.value))}
                  min={0}
                />
              </div>
              <div className="space-y-2">
                <div className="text-sm font-medium text-foreground">{uiI18n.t("progress", {ns: "novelStoryMacroPlanTab"})}</div>
                <Input
                  type="number"
                  value={props.state.progress}
                  onChange={(event) => props.onStateChange("progress", Number(event.target.value))}
                  min={0}
                  max={100}
                />
              </div>
              <StoryMacroEditableField
                label={uiI18n.t("protagonistSCurrentSituation", {ns: "novelStoryMacroPlanTab"})}
                value={props.state.protagonistState}
                onChange={(value) => props.onStateChange("protagonistState", value)}
                placeholder={uiI18n.t("forExampleStillDenyingTheTruthButUnableTo", {ns: "novelStoryMacroPlanTab"})}
              />
              <div className="flex items-end">
                <Button variant="outline" onClick={props.onSaveState} disabled={props.isSavingState}>
                  {props.isSavingState ? uiI18n.t("savingEllipsis", {ns: "novelStoryMacroPlanTab"}) : uiI18n.t("saveStoryState", {ns: "novelStoryMacroPlanTab"})}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </DetailDisclosure>
    </div>
  );
}
