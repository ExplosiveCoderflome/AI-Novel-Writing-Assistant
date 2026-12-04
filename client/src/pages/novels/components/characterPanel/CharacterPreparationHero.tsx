import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { Character } from "@ai-novel/shared/types/novel";
import AiButton from "@/components/common/AiButton";
import { Button } from "@/components/ui/button";
import { StatusRail, StepActionBar, StepHero } from "../workspaceShell";

interface CharacterPreparationHeroProps {
  characters: Character[];
  coreCharacterCount: number;
  selectedCharacter?: Character;
  baseCharacterCount: number;
  pendingCharacterResourceCount: number;
  onOpenCreateDialog: () => void;
  onOpenSupplementalDialog: () => void;
  onEvolveCharacter: () => void;
  isEvolvingCharacter: boolean;
  selectedCharacterId: string;
}

export default function CharacterPreparationHero(props: CharacterPreparationHeroProps) {
  useUiTranslation("novelCharacterPanel");
  const {
    characters,
    coreCharacterCount,
    selectedCharacter,
    baseCharacterCount,
    pendingCharacterResourceCount,
    onOpenCreateDialog,
    onOpenSupplementalDialog,
    onEvolveCharacter,
    isEvolvingCharacter,
    selectedCharacterId,
  } = props;
  const recommendedAction = getRecommendedAction({
    characterCount: characters.length,
    coreCharacterCount,
    selectedCharacter,
    pendingCharacterResourceCount,
  });

  return (
    <StepHero
      eyebrow={uiI18n.t("presentation.characterCast", {ns: "novelCharacterPanel"})}
      title={uiI18n.t("characterPreparation", {ns: "novelCharacterPanel"})}
      description={uiI18n.t("buildTheCastThenMaintainEachCharacterSProfile", {ns: "novelCharacterPanel"})}
      className="border border-border/60 bg-[linear-gradient(135deg,hsl(var(--background))_0%,hsl(var(--muted))_100%)] shadow-sm"
    >
      <StatusRail
        items={[
          {
            label: uiI18n.t("presentation.createdCharacters", {ns: "novelCharacterPanel"}),
            value: characters.length,
            description: characters.length > 0 ? uiI18n.t("presentation.castTakingShape", {ns: "novelCharacterPanel"}) : uiI18n.t("presentation.createProtagonistFirst", {ns: "novelCharacterPanel"}),
            tone: characters.length > 0 ? "success" : "warning",
          },
          {
            label: uiI18n.t("presentation.coreCharacters", {ns: "novelCharacterPanel"}),
            value: coreCharacterCount,
            description: coreCharacterCount > 0 ? uiI18n.t("presentation.developCoreCast", {ns: "novelCharacterPanel"}) : uiI18n.t("presentation.identifyCoreCast", {ns: "novelCharacterPanel"}),
            tone: coreCharacterCount > 0 ? "success" : "warning",
          },
          {
            label: uiI18n.t("presentation.currentFocus", {ns: "novelCharacterPanel"}),
            value: selectedCharacter?.name ?? uiI18n.t("presentation.noCharacterSelected", {ns: "novelCharacterPanel"}),
            description: selectedCharacter?.role || uiI18n.t("presentation.importableTemplates", {ns: "novelCharacterPanel", count: baseCharacterCount}),
            tone: selectedCharacter ? "info" : "neutral",
          },
        ]}
      />
      <StepActionBar
        className="mt-4 border border-border/60 bg-background/80"
        label={uiI18n.t("suggestedNextStep", {ns: "novelCharacterPanel"})}
        description={recommendedAction}
        actions={(
          <>
            <Button onClick={onOpenCreateDialog}>{uiI18n.t("addCharacter", {ns: "novelCharacterPanel"})}</Button>
            <AiButton variant="outline" onClick={onOpenSupplementalDialog}>{uiI18n.t("addSupportingCharacters", {ns: "novelCharacterPanel"})}</AiButton>
            <AiButton
              variant="secondary"
              onClick={onEvolveCharacter}
              disabled={isEvolvingCharacter || !selectedCharacterId}
            >
              {isEvolvingCharacter ? uiI18n.t("evolving", {ns: "novelCharacterPanel"}) : uiI18n.t("evolveCurrentStateWithAi", {ns: "novelCharacterPanel"})}
            </AiButton>
          </>
        )}
      />
    </StepHero>
  );
}

function getRecommendedAction(input: {
  characterCount: number;
  coreCharacterCount: number;
  selectedCharacter?: Character;
  pendingCharacterResourceCount: number;
}): string {
  if (input.characterCount === 0) {
    return uiI18n.t("presentation.recommendCreateProtagonist", {ns: "novelCharacterPanel"});
  }
  if (input.coreCharacterCount === 0) {
    return uiI18n.t("presentation.recommendIdentifyCoreCast", {ns: "novelCharacterPanel"});
  }
  if (input.pendingCharacterResourceCount > 0) {
    return uiI18n.t("presentation.reviewResourceChanges", {ns: "novelCharacterPanel", count: input.pendingCharacterResourceCount});
  }
  if (!input.selectedCharacter) {
    return uiI18n.t("presentation.recommendSelectCharacter", {ns: "novelCharacterPanel"});
  }
  return uiI18n.t("presentation.recommendReviewState", {ns: "novelCharacterPanel"});
}
