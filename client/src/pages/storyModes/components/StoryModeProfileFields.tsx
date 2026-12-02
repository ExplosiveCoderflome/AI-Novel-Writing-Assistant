import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { StoryModeProfile } from "@ai-novel/shared/types/storyMode";
import SelectControl from "@/components/common/SelectControl";

function linesToList(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function listToLines(value: string[]): string {
  return value.join("\n");
}

interface StoryModeProfileFieldsProps {
  value: StoryModeProfile;
  onChange: (value: StoryModeProfile) => void;
}

export default function StoryModeProfileFields({
  value,
  onChange,
}: StoryModeProfileFieldsProps) {
  useUiTranslation("storyModes");
  const updateList = (field: keyof Pick<
    StoryModeProfile,
    "progressionUnits" | "allowedConflictForms" | "forbiddenConflictForms" | "mandatorySignals" | "antiSignals"
  >, text: string) => {
    onChange({
      ...value,
      [field]: linesToList(text),
    });
  };

  const textareaClassName = "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

  return (
    <div className="space-y-7">
      <section className="border-t border-border pt-6">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{uiI18n.t("coreExperience", {ns: "storyModes"})}</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("coreExperienceHint", {ns: "storyModes"})}</p>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("coreDrive", {ns: "storyModes"})}</span>
            <textarea
              rows={3}
              className={textareaClassName}
              value={value.coreDrive}
              placeholder={uiI18n.t("coreExperiencePlaceholder", {ns: "storyModes"})}
              onChange={(event) => onChange({ ...value, coreDrive: event.target.value })}
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("readerPayoff", {ns: "storyModes"})}</span>
            <textarea
              rows={3}
              className={textareaClassName}
              value={value.readerReward}
              placeholder={uiI18n.t("readerRewardPlaceholder", {ns: "storyModes"})}
              onChange={(event) => onChange({ ...value, readerReward: event.target.value })}
            />
          </label>
        </div>
      </section>

      <section className="border-t border-border pt-6">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{uiI18n.t("progressionRhythm", {ns: "storyModes"})}</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("progressionRhythmHint", {ns: "storyModes"})}</p>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("chapterAdvanceUnit", {ns: "storyModes"})}</span>
            <textarea
              rows={4}
              className={textareaClassName}
              value={listToLines(value.progressionUnits)}
              placeholder={uiI18n.t("progressionUnitsPlaceholder", {ns: "storyModes"})}
              onChange={(event) => updateList("progressionUnits", event.target.value)}
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("chapterGranularity", {ns: "storyModes"})}</span>
            <textarea
              rows={4}
              className={textareaClassName}
              value={value.chapterUnit}
              placeholder={uiI18n.t("chapterGranularityPlaceholder", {ns: "storyModes"})}
              onChange={(event) => onChange({ ...value, chapterUnit: event.target.value })}
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("commonResolutionMethods", {ns: "storyModes"})}</span>
            <textarea
              rows={3}
              className={textareaClassName}
              value={value.resolutionStyle}
              placeholder={uiI18n.t("resolutionMethodsPlaceholder", {ns: "storyModes"})}
              onChange={(event) => onChange({ ...value, resolutionStyle: event.target.value })}
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("stageVolumeEndReward", {ns: "storyModes"})}</span>
            <textarea
              rows={3}
              className={textareaClassName}
              value={value.volumeReward}
              placeholder={uiI18n.t("stageRewardPlaceholder", {ns: "storyModes"})}
              onChange={(event) => onChange({ ...value, volumeReward: event.target.value })}
            />
          </label>
        </div>
      </section>

      <section className="border-t border-border pt-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-foreground">{uiI18n.t("boundariesAndDriftPrevention", {ns: "storyModes"})}</h3>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("boundariesHint", {ns: "storyModes"})}</p>
          </div>
          <label className="flex shrink-0 items-center gap-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("conflictIntensity", {ns: "storyModes"})}</span>
            <SelectControl
              className="w-28"
              value={value.conflictCeiling}
              onChange={(event) => onChange({ ...value, conflictCeiling: event.target.value as StoryModeProfile["conflictCeiling"] })}
            >
              <option value="low">{uiI18n.t("low", {ns: "storyModes"})}</option>
              <option value="medium">{uiI18n.t("medium", {ns: "storyModes"})}</option>
              <option value="high">{uiI18n.t("high", {ns: "storyModes"})}</option>
            </SelectControl>
          </label>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("suitableConflicts", {ns: "storyModes"})}</span>
            <textarea
              rows={4}
              className={textareaClassName}
              value={listToLines(value.allowedConflictForms)}
              placeholder={uiI18n.t("suitableConflictsPlaceholder", {ns: "storyModes"})}
              onChange={(event) => updateList("allowedConflictForms", event.target.value)}
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("unsuitableConflicts_ff549c", {ns: "storyModes"})}</span>
            <textarea
              rows={4}
              className={textareaClassName}
              value={listToLines(value.forbiddenConflictForms)}
              placeholder={uiI18n.t("unsuitableConflictsPlaceholder", {ns: "storyModes"})}
              onChange={(event) => updateList("forbiddenConflictForms", event.target.value)}
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("requiredSignals", {ns: "storyModes"})}</span>
            <textarea
              rows={4}
              className={textareaClassName}
              value={listToLines(value.mandatorySignals)}
              placeholder={uiI18n.t("effectiveSignalsPlaceholder", {ns: "storyModes"})}
              onChange={(event) => updateList("mandatorySignals", event.target.value)}
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("driftSignalsToAvoid", {ns: "storyModes"})}</span>
            <textarea
              rows={4}
              className={textareaClassName}
              value={listToLines(value.antiSignals)}
              placeholder={uiI18n.t("driftSignalsPlaceholder", {ns: "storyModes"})}
              onChange={(event) => updateList("antiSignals", event.target.value)}
            />
          </label>
        </div>
      </section>
    </div>
  );
}
