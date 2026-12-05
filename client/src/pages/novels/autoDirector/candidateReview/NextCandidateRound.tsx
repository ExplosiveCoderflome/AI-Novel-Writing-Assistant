import {correctionPresetLabel} from "@/lib/directorPresentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useId, type Ref } from "react";
import { ArrowLeft, Feather } from "lucide-react";
import { DIRECTOR_CORRECTION_PRESETS, type DirectorCorrectionPreset } from "@ai-novel/shared/types/novelDirector";
import { Button } from "@/components/ui/button";

export interface NextCandidateRoundProps {
  selectedPresets: DirectorCorrectionPreset[];
  feedback: string;
  onTogglePreset: (preset: DirectorCorrectionPreset) => void;
  onFeedbackChange: (value: string) => void;
  onGenerate: () => void;
}

export function NextCandidateRound({ selectedPresets, feedback, onTogglePreset, onFeedbackChange, onGenerate,
  disabled, headingRef, onBack }: NextCandidateRoundProps & {
    disabled: boolean;
    headingRef: Ref<HTMLHeadingElement>;
    onBack?: () => void;
  }) {
  useUiTranslation("novelSetup");
  const feedbackId = useId();
  return <section className="flex min-h-0 flex-1 flex-col" aria-label={uiI18n.t("openingGenerateTheNextRound", {ns: "novelSetup"})}>
    <header className="agent-heading">
      <span className="agent-mark" aria-hidden="true"><Feather size={20} /></span>
      <div><h3>{uiI18n.t("openingNovelOpeningAssistant", {ns: "novelSetup"})}</h3></div>
      {onBack && <Button type="button" variant="ghost" size="sm" onClick={onBack}><ArrowLeft size={15} />{uiI18n.t("openingBackToCandidateDiscussion", {ns: "novelSetup"})}</Button>}
    </header>
    <form className="min-h-0 space-y-5 overflow-y-auto p-4" onSubmit={event => {
      event.preventDefault();
      if (!disabled) onGenerate();
    }}>
      <div>
        <h4 ref={headingRef} tabIndex={-1} className="font-semibold">{uiI18n.t("openingGenerateTheNextRound", {ns: "novelSetup"})}</h4>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("openingKeepEarlierCandidatesAndCompareThemWith", {ns: "novelSetup"})}</p>
      </div>
      <fieldset disabled={disabled}>
        <legend className="text-sm font-medium">{uiI18n.t("openingWhatWouldYouLikeToChangeIn", {ns: "novelSetup"})}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {DIRECTOR_CORRECTION_PRESETS.map(preset => (
            <Button key={preset.value} type="button" size="sm" className="rounded-full"
              aria-pressed={selectedPresets.includes(preset.value)} variant={selectedPresets.includes(preset.value) ? "default" : "secondary"}
              onClick={() => onTogglePreset(preset.value)}>{correctionPresetLabel(preset)}</Button>
          ))}
        </div>
      </fieldset>
      <div className="space-y-2">
        <label htmlFor={feedbackId} className="block text-sm font-medium">{uiI18n.t("openingRequestsForTheNextRoundOptional", {ns: "novelSetup"})}</label>
        <textarea id={feedbackId} rows={3} maxLength={500} value={feedback} disabled={disabled}
          onChange={event => onFeedbackChange(event.target.value)}
          placeholder={uiI18n.t("openingForExampleGiveTheProtagonistADifficult", {ns: "novelSetup"})}
          className="block w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm leading-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      </div>
      <Button type="submit" disabled={disabled}>{uiI18n.t("openingGenerateAnotherRound", {ns: "novelSetup"})}</Button>
    </form>
  </section>;
}
