import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { StyleIntentSummary } from "@ai-novel/shared/types/styleEngine";
import { Button } from "@/components/ui/button";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";
import type { NovelBasicFormState } from "../novelBasicInfo.shared";
import { BASIC_INFO_FIELD_HINTS } from "../novelBasicInfo.shared";
import { FieldLabel } from "../components/basicInfoForm/BasicInfoFormPrimitives";
import SelectControl from "@/components/common/SelectControl";

interface StageWorldStyleProps {
  basicForm: NovelBasicFormState;
  worldOptions: Array<{ id: string; name: string }>;
  styleProfileOptions: Array<{ id: string; name: string }>;
  selectedStyleProfileId: string;
  selectedStyleSummary: StyleIntentSummary | null;
  onStyleProfileChange: (value: string) => void;
  onBasicFormChange: (patch: Partial<NovelBasicFormState>) => void;
  onBack: () => void;
  onConfirm: () => void;
}

export default function StageWorldStyle({
  basicForm,
  worldOptions,
  styleProfileOptions,
  selectedStyleProfileId,
  selectedStyleSummary,
  onStyleProfileChange,
  onBasicFormChange,
  onBack,
  onConfirm,
}: StageWorldStyleProps) {
  useUiTranslation("novelSetup");
  const selectedWorld = worldOptions.find((world) => world.id === basicForm.worldId) ?? null;
  const controlClassName = "w-full rounded-lg border-0 bg-muted/40 px-3 py-2.5 text-sm outline-none ring-1 ring-transparent transition hover:bg-muted/55 focus:bg-background focus:ring-2 focus:ring-primary/25";

  return (
    <section className="mx-auto w-full max-w-5xl space-y-7 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="text-2xl font-semibold tracking-normal text-foreground">{uiI18n.t("giveYourStoryAWorld", {ns: "novelSetup"})}</div>
          <div className={`mt-2 max-w-2xl text-sm leading-6 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("chooseAWorldSampleAsAReferenceOrLet", {ns: "novelSetup"})}</div>
        </div>
        <div className="rounded-full bg-muted/55 px-3 py-1 text-xs text-muted-foreground">{uiI18n.t("youCanKeepTheDefaults", {ns: "novelSetup"})}</div>
      </div>

      <div className="space-y-5">
        <div className="space-y-2">
          <FieldLabel htmlFor="director-basic-world" hint={BASIC_INFO_FIELD_HINTS.worldId}>{uiI18n.t("worldSampleForPlanning", {ns: "novelSetup"})}</FieldLabel>
          <SelectControl
            id="director-basic-world"
            className={controlClassName}
            value={basicForm.worldId}
            onChange={(event) => onBasicFormChange({ worldId: event.target.value })}
            disabled={worldOptions.length === 0}
          >
            <option value="">{uiI18n.t("noWorldReference", {ns: "novelSetup"})}</option>
            {worldOptions.map((world) => (
              <option key={world.id} value={world.id}>{world.name}</option>
            ))}
          </SelectControl>
          <div className={`text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
            {worldOptions.length > 0
              ? uiI18n.t("provideAQuickReferenceForTheAutoDirectorHere", {ns: "novelSetup"})
              : uiI18n.t("youCanStartFromYourIdeaWithoutAWorld", {ns: "novelSetup"})}
          </div>
        </div>

        <div className="space-y-3 pt-2">
          <div className="text-sm font-medium text-foreground">{uiI18n.t("howThisNovelSWorldIsPrepared", {ns: "novelSetup"})}</div>
          {selectedWorld ? (
            <div className={`text-sm leading-6 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}><UiText namespace="novelSetup" messageKey="theAutoDirectorWillUseAsAReferenceAnd" values={{name: (selectedWorld.name)}} /></div>
          ) : (
            <div className="rounded-lg bg-muted/45 px-4 py-3 text-sm leading-6 text-foreground">{uiI18n.t("aiWillBuildThisNovelSWorldFromThe", {ns: "novelSetup"})}</div>
          )}
        </div>

        <div className="space-y-2">
          <FieldLabel htmlFor="director-basic-style-profile" hint={uiI18n.t("presentation.optionalEarlyPlanningUsesAConciseStyleSummaryDrafting", {ns: "novelSetup"})}>{uiI18n.t("defaultWritingStyleForThisNovel", {ns: "novelSetup"})}</FieldLabel>
          <SelectControl
            id="director-basic-style-profile"
            className={controlClassName}
            value={selectedStyleProfileId}
            onChange={(event) => onStyleProfileChange(event.target.value)}
          >
            <option value="">{uiI18n.t("useStyleKeywordsOnly", {ns: "novelSetup"})}</option>
            {styleProfileOptions.map((option) => (
              <option key={option.id} value={option.id}>{option.name}</option>
            ))}
          </SelectControl>
          <div className={`text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
            {selectedStyleSummary?.stageSummaryLines[0] ?? uiI18n.t("chooseAnExistingWritingStyleToMakeTheDirector", {ns: "novelSetup"})}
          </div>
          {selectedStyleSummary?.stageSummaryLines.length ? (
            <div className={`pt-1 text-xs leading-6 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}><UiText namespace="novelSetup" messageKey="thisStyleGuidesTheToneAndPacingOfFuture" values={{value1: (selectedStyleSummary.stageSummaryLines.join("；"))}} /></div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-between">
        <Button type="button" variant="ghost" onClick={onBack}>{uiI18n.t("backToStartingPreferences", {ns: "novelSetup"})}</Button>
        <Button type="button" onClick={onConfirm}>{uiI18n.t("confirmWorldAndStyle", {ns: "novelSetup"})}</Button>
      </div>
    </section>
  );
}
