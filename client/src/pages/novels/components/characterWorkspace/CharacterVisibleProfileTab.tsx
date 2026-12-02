import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import type {
  Character,
  CharacterVisibleProfileBatchResult,
  CharacterVisibleProfileSuggestion,
} from "@ai-novel/shared/types/novel";
import AiButton from "@/components/common/AiButton";
import { Button } from "@/components/ui/button";
import { VISIBLE_PROFILE_FIELDS } from "./presentation/profileFields.ts";

interface CharacterVisibleProfileTabProps {
  characters: Character[];
  selectedCharacter: Character;
  selectedCharacterId: string;
  onGenerateVisibleProfile: (userGuidance?: string) => void;
  isGeneratingVisibleProfile: boolean;
  visibleProfileSuggestion?: CharacterVisibleProfileSuggestion | null;
  onApplyVisibleProfile: () => void;
  isApplyingVisibleProfile: boolean;
  onGenerateBatchVisibleProfiles: (userGuidance?: string) => void;
  isGeneratingBatchVisibleProfiles: boolean;
  batchVisibleProfileResult?: CharacterVisibleProfileBatchResult | null;
  onApplyBatchVisibleProfiles: () => void;
  isApplyingBatchVisibleProfiles: boolean;
}

export default function CharacterVisibleProfileTab(props: CharacterVisibleProfileTabProps) {
  useUiTranslation("novelCharacterWorkspace");
  const {
    characters,
    selectedCharacter,
    selectedCharacterId,
    onGenerateVisibleProfile,
    isGeneratingVisibleProfile,
    visibleProfileSuggestion,
    onApplyVisibleProfile,
    isApplyingVisibleProfile,
    onGenerateBatchVisibleProfiles,
    isGeneratingBatchVisibleProfiles,
    batchVisibleProfileResult,
    onApplyBatchVisibleProfiles,
    isApplyingBatchVisibleProfiles,
  } = props;
  const [visibleProfileGuidance, setVisibleProfileGuidance] = useState("");
  const hasVisibleProfileSuggestionForSelected = Boolean(
    visibleProfileSuggestion
    && visibleProfileSuggestion.characterId === selectedCharacter.id,
  );
  const applicableVisibleProfileCount = Object.keys(visibleProfileSuggestion?.fields ?? {}).length;
  const batchApplicableCount = batchVisibleProfileResult?.results.filter((item) => item.hasApplicableChanges).length ?? 0;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border/70 bg-muted/10 p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="text-sm font-medium">{uiI18n.t("generateAppearanceAndVoice", {ns: "novelCharacterWorkspace"})}</div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("developAppearancePhysiqueVoiceAndMemorableEntrancesSoReaders", {ns: "novelCharacterWorkspace"})}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <AiButton
              size="sm"
              variant="outline"
              onClick={() => onGenerateVisibleProfile(visibleProfileGuidance)}
              disabled={isGeneratingVisibleProfile || !selectedCharacterId}
            >
              {isGeneratingVisibleProfile ? uiI18n.t("generatingStatus_51d362", {ns: "novelCharacterWorkspace"}) : uiI18n.t("completeAppearanceAndVoiceWithAi", {ns: "novelCharacterWorkspace"})}
            </AiButton>
            <AiButton
              size="sm"
              variant="outline"
              onClick={() => onGenerateBatchVisibleProfiles(visibleProfileGuidance)}
              disabled={isGeneratingBatchVisibleProfiles || characters.length === 0}
            >
              {isGeneratingBatchVisibleProfiles ? uiI18n.t("generatingStatus_51d362", {ns: "novelCharacterWorkspace"}) : uiI18n.t("completeAppearanceAndVoiceForAllCharacters", {ns: "novelCharacterWorkspace"})}
            </AiButton>
          </div>
        </div>
        <textarea
          className="mt-3 min-h-[72px] w-full rounded-md border bg-background p-2 text-sm"
          placeholder={uiI18n.t("optionalGuidanceEGMoreImposingSlightlyFrailA", {ns: "novelCharacterWorkspace"})}
          value={visibleProfileGuidance}
          onChange={(event) => setVisibleProfileGuidance(event.target.value)}
        />
      </section>

      {isGeneratingVisibleProfile ? (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm text-muted-foreground"><UiText namespace="novelCharacterWorkspace" messageKey="preparingAppearancePhysiqueVoiceAndMemorableEntrancesForName" values={{name: (selectedCharacter.name)}} /></div>
      ) : null}

      {hasVisibleProfileSuggestionForSelected && visibleProfileSuggestion ? (
        <section className="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-sm font-medium">
                {applicableVisibleProfileCount > 0
                  ? uiI18n.t("suggestedProfileUpdatesForCharacternameApplicablevisibleprofilecountNumber", {ns: "novelCharacterWorkspace", characterName: uiTextValue((visibleProfileSuggestion.characterName), "template"), applicableVisibleProfileCount: uiTextValue((applicableVisibleProfileCount), "template")})
                  : uiI18n.t("noAppearanceOrVoiceUpdatesToSaveForCharactername", {ns: "novelCharacterWorkspace", characterName: uiTextValue((visibleProfileSuggestion.characterName), "template")})}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("reviewTheDifferencesBelowThenSaveTheChangesTo", {ns: "novelCharacterWorkspace"})}</div>
            </div>
            <Button
              size="sm"
              onClick={onApplyVisibleProfile}
              disabled={isApplyingVisibleProfile || applicableVisibleProfileCount === 0}
            >
              {isApplyingVisibleProfile ? uiI18n.t("savingEllipsis", {ns: "novelCharacterWorkspace"}) : uiI18n.t("saveToCharacterProfile", {ns: "novelCharacterWorkspace"})}
            </Button>
          </div>
          {visibleProfileSuggestion.warnings.length > 0 ? (
            <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs leading-5 text-amber-900">
              {visibleProfileSuggestion.warnings.map((warning) => (
                <div key={warning}><UiText namespace="novelCharacterWorkspace" messageKey="noteWarning" values={{warning: (warning)}} /></div>
              ))}
            </div>
          ) : null}
          <div className="mt-2 grid gap-2 lg:grid-cols-2">
            {VISIBLE_PROFILE_FIELDS.map((field) => {
              const nextValue = visibleProfileSuggestion.fields[field.key];
              const skippedReason = visibleProfileSuggestion.skippedFields[field.key];
              return (
                <div key={field.key} className="rounded-md border bg-background/80 p-2 text-xs leading-5">
                  <div className="font-medium">{field.label}</div>
                  <div className="text-muted-foreground"><UiText namespace="novelCharacterWorkspace" messageKey="currentValue1" values={{value1: (selectedCharacter[field.key] || uiI18n.t("toBeCompleted", {ns: "novelCharacterWorkspace"}))}} /></div>
                  <div><UiText namespace="novelCharacterWorkspace" messageKey="suggestedValue1" values={{value1: (nextValue || skippedReason || uiI18n.t("keepUnchanged", {ns: "novelCharacterWorkspace"}))}} /></div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {!isGeneratingVisibleProfile && !hasVisibleProfileSuggestionForSelected ? (
        <div className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">{uiI18n.t("generateAppearanceAndVoiceSuggestionsToPreviewTheDifferences", {ns: "novelCharacterWorkspace"})}</div>
      ) : null}

      {batchVisibleProfileResult ? (
        <section className="rounded-lg border border-border/70 p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm font-medium"><UiText namespace="novelCharacterWorkspace" messageKey="charactersWithProfileUpdatesToSaveBatchapplicablecountNumber" values={{batchApplicableCount: (batchApplicableCount)}} /></div>
            <Button
              size="sm"
              onClick={onApplyBatchVisibleProfiles}
              disabled={isApplyingBatchVisibleProfiles || batchApplicableCount === 0}
            >
              {isApplyingBatchVisibleProfiles ? uiI18n.t("saving", {ns: "novelCharacterWorkspace"}) : uiI18n.t("saveAllSuggestedUpdates", {ns: "novelCharacterWorkspace"})}
            </Button>
          </div>
          <div className="mt-2 max-h-64 space-y-2 overflow-auto pr-1">
            {batchVisibleProfileResult.results.map((result) => (
              <div key={result.characterId} className="rounded-md border bg-muted/10 p-2 text-xs leading-5">
                <div className="font-medium">{result.characterName}</div>
                <div className="text-muted-foreground">
                  {result.hasApplicableChanges ? uiI18n.t("updatesToSaveLengthNumber", {ns: "novelCharacterWorkspace", length: uiTextValue((Object.keys(result.fields).length), "template")}) : uiI18n.t("noUpdatesToSave", {ns: "novelCharacterWorkspace"})}
                </div>
                <div>{VISIBLE_PROFILE_FIELDS.map((field) => result.fields[field.key]).filter(Boolean).join(" / ")}</div>
              </div>
            ))}
            {batchVisibleProfileResult.skippedCharacters.map((item) => (
              <div key={item.characterId} className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">
                {item.characterName}：{item.reason}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="grid gap-2 lg:grid-cols-2">
        {VISIBLE_PROFILE_FIELDS.map((field) => (
          <div key={field.key} className="rounded-lg border border-border/70 bg-muted/15 p-3">
            <div className="text-xs font-medium text-muted-foreground">{field.label}</div>
            <div className="mt-1 text-sm leading-6">{selectedCharacter[field.key] || uiI18n.t("toBeCompleted", {ns: "novelCharacterWorkspace"})}</div>
          </div>
        ))}
      </section>
    </div>
  );
}
