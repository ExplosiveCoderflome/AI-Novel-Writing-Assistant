import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type {
  WorldSkeletonGenerationCounts,
  WorldSkeletonPreset,
} from "@ai-novel/shared/types/worldWizard";
import {
  WORLD_SKELETON_COUNT_LIMITS,
  WORLD_SKELETON_PRESET_COUNTS,
} from "@ai-novel/shared/types/worldWizard";
import { Button } from "@/components/ui/button";

const PRESET_CARDS: Array<{
  value: WorldSkeletonPreset;
  title: string;
  description: string;
}> = [
  {
    value: "light",
    get title(){return uiI18n.t("presentation.compactSetting", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.aClearManageableSettingForShortStoriesASingle", {ns: "worlds"});},
  },
  {
    value: "standard",
    get title(){return uiI18n.t("presentation.standardLongForm", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.suitableForMostLongFormWebFictionWithEnough", {ns: "worlds"});},
  },
  {
    value: "epic",
    get title(){return uiI18n.t("presentation.complexEnsemble", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.forMultipleOrganizationsLocationsAndConflictThreadsThatNeed", {ns: "worlds"});},
  },
];

const COUNT_LABELS: Record<keyof WorldSkeletonGenerationCounts, string> = {
  get rules(){return uiI18n.t("presentation.coreRules", {ns: "worlds"});},
  get factionGroups(){return uiI18n.t("presentation.factionDirections", {ns: "worlds"});},
  get forces(){return uiI18n.t("presentation.concreteOrganizations", {ns: "worlds"});},
  get locations(){return uiI18n.t("presentation.keyLocations", {ns: "worlds"});},
  get conflicts(){return uiI18n.t("presentation.relationshipsConflicts", {ns: "worlds"});},
  get storyEntrySuggestions(){return uiI18n.t("presentation.storyStartingPoints", {ns: "worlds"});},
};

interface WorldGeneratorStepTwoProps {
  preset: WorldSkeletonPreset;
  counts: WorldSkeletonGenerationCounts;
  generating: boolean;
  onPresetChange: (preset: WorldSkeletonPreset) => void;
  onCountChange: (key: keyof WorldSkeletonGenerationCounts, value: number) => void;
  onGenerateSkeleton: () => void;
}

export default function WorldGeneratorStepTwo(props: WorldGeneratorStepTwoProps) {
  useUiTranslation("worlds");
  const {
    preset,
    counts,
    generating,
    onPresetChange,
    onCountChange,
    onGenerateSkeleton,
  } = props;

  return (
    <div className="space-y-4">
      <div className="rounded-md border bg-background p-4">
        <div className="text-sm font-medium">{uiI18n.t("chooseWorldScale", {ns: "worlds"})}</div>
        <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("scaleControlsHowManyRulesFactionsOrganizationsLocationsAnd", {ns: "worlds"})}</div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        {PRESET_CARDS.map((item) => (
          <button
            key={item.value}
            type="button"
            className={`rounded-md border p-4 text-left transition ${
              preset === item.value ? "border-primary bg-primary/5" : "bg-background hover:border-primary/60"
            }`}
            onClick={() => onPresetChange(item.value)}
          >
            <div className="text-sm font-semibold">{item.title}</div>
            <div className="mt-2 text-xs leading-5 text-muted-foreground">{item.description}</div>
            <div className="mt-3 grid grid-cols-2 gap-1 text-xs text-muted-foreground">
              <span><UiText namespace="worlds" messageKey="organizations" values={{forces: (WORLD_SKELETON_PRESET_COUNTS[item.value].forces)}} /></span>
              <span><UiText namespace="worlds" messageKey="locations" values={{locations: (WORLD_SKELETON_PRESET_COUNTS[item.value].locations)}} /></span>
              <span><UiText namespace="worlds" messageKey="conflicts" values={{conflicts: (WORLD_SKELETON_PRESET_COUNTS[item.value].conflicts)}} /></span>
              <span><UiText namespace="worlds" messageKey="startingPoints" values={{storyEntrySuggestions: (WORLD_SKELETON_PRESET_COUNTS[item.value].storyEntrySuggestions)}} /></span>
            </div>
          </button>
        ))}
      </div>

      <div className="rounded-md border p-4">
        <div className="text-sm font-medium">{uiI18n.t("adjustQuantities", {ns: "worlds"})}</div>
        <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("keepTheDefaultsWhenStartingOutAdjustThemIf", {ns: "worlds"})}</div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {(Object.keys(COUNT_LABELS) as Array<keyof WorldSkeletonGenerationCounts>).map((key) => {
            const limit = WORLD_SKELETON_COUNT_LIMITS[key];
            return (
              <label key={key} className="rounded-md border p-3 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">{COUNT_LABELS[key]}</span>
                  <span className="text-xs text-muted-foreground">{counts[key]}</span>
                </div>
                <input
                  className="mt-3 w-full"
                  type="range"
                  min={limit.min}
                  max={limit.max}
                  step={1}
                  value={counts[key]}
                  onChange={(event) => onCountChange(key, Number(event.target.value))}
                />
              </label>
            );
          })}
        </div>
      </div>

      <Button onClick={onGenerateSkeleton} disabled={generating}>
        {generating ? uiI18n.t("generatingWorldStructure", {ns: "worlds"}) : uiI18n.t("generateWorldStructure", {ns: "worlds"})}
      </Button>
    </div>
  );
}
