import {localizeMessage,formatNumber} from "@/i18n";
import {resourceStatusLabel,resourceFunctionLabel} from "./presentation/labels.ts";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { Character } from "@ai-novel/shared/types/novel";
import type { CharacterResourceLedgerItem } from "@ai-novel/shared/types/characterResource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  getResourceDisplayMode,
} from "./policy.ts";

interface CharacterResourceTabProps {
  selectedCharacter: Character;
  selectedCharacterResources: CharacterResourceLedgerItem[];
  pendingCharacterResourceCount: number;
  onBackfillCharacterResources?: () => void;
  isBackfillingCharacterResources: boolean;
}

export default function CharacterResourceTab(props: CharacterResourceTabProps) {
  useUiTranslation("novelCharacterWorkspace");
  const {
    selectedCharacter,
    selectedCharacterResources,
    pendingCharacterResourceCount,
    onBackfillCharacterResources,
    isBackfillingCharacterResources,
  } = props;
  const resourceDisplayMode = getResourceDisplayMode(selectedCharacter);
  const displayedResources = selectedCharacterResources
    .filter(resourceDisplayMode.shouldShowResource)
    .slice(0, resourceDisplayMode.limit);

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border/70 bg-muted/10 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-sm font-medium">{uiI18n.t("keyResources", {ns: "novelCharacterWorkspace"})}</div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">{localizeMessage(resourceDisplayMode.helperUiMessage,resourceDisplayMode.helper)}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onBackfillCharacterResources?.()}
              disabled={isBackfillingCharacterResources || !onBackfillCharacterResources}
            >
              {isBackfillingCharacterResources ? uiI18n.t("fillingInResources", {ns: "novelCharacterWorkspace"}) : uiI18n.t("fillInFromRecentChapters", {ns: "novelCharacterWorkspace"})}
            </Button>
            <Badge variant="outline">{localizeMessage(resourceDisplayMode.labelUiMessage,resourceDisplayMode.label)}</Badge>
            {pendingCharacterResourceCount > 0 ? (
              <Badge variant="secondary"><UiText namespace="novelCharacterWorkspace" messageKey="resourceChangesAwaitingConfirmationPendingcharacterresourcecountNumber" values={{pendingCharacterResourceCount: (pendingCharacterResourceCount)}} /></Badge>
            ) : null}
          </div>
        </div>
      </section>

      {displayedResources.length > 0 ? (
        <div className="grid gap-2 lg:grid-cols-2">
          {displayedResources.map((resource) => (
            <div key={resource.id} className="rounded-lg border border-border/70 bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="font-medium">{resource.name}</div>
                <Badge variant={resource.status === "available" || resource.status === "borrowed" ? "default" : "outline"}>
                  {resourceStatusLabel(resource.status)}
                </Badge>
                <Badge variant="secondary">{resourceFunctionLabel(resource.narrativeFunction)}</Badge>
              </div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{resource.summary}</div>
              <div className="mt-2 grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
                <div><UiText namespace="novelCharacterWorkspace" messageKey="holderValue1" values={{value1: (resource.holderCharacterName || selectedCharacter.name)}} /></div>
                <div><UiText namespace="novelCharacterWorkspace" messageKey="readerKnowledgeValue1" values={{value1: (resource.readerKnows ? uiI18n.t("knownToReaders", {ns: "novelCharacterWorkspace"}) : uiI18n.t("notRevealed", {ns: "novelCharacterWorkspace"}))}} /></div>
                {resource.expectedUseEndChapterOrder ? (
                  <div><UiText namespace="novelCharacterWorkspace" messageKey="useWindowChaptersValue1ExpecteduseendchapterorderNumber" values={{value1: typeof resource.expectedUseStartChapterOrder==="number"?formatNumber(resource.expectedUseStartChapterOrder):"?", expectedUseEndChapterOrder: (resource.expectedUseEndChapterOrder)}} /></div>
                ) : null}
                {resource.constraints.length > 0 ? (
                  <div><UiText namespace="novelCharacterWorkspace" messageKey="constraintsValue1" values={{value1: (resource.constraints.slice(0, 2).join(" / "))}} /></div>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{uiI18n.t("keyItemsCluesCredentialsAndHiddenAdvantagesAppearHere", {ns: "novelCharacterWorkspace"})}</div>
      )}
    </div>
  );
}
