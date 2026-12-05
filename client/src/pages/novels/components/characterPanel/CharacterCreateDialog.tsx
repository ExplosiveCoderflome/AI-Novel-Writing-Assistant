import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { BaseCharacter } from "@ai-novel/shared/types/novel";
import AiButton from "@/components/common/AiButton";
import SelectControl from "@/components/common/SelectControl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { CharacterCreateDialogProps } from "./characterPanel.types";

interface CharacterCreateDialogFullProps extends CharacterCreateDialogProps {
  baseCharacters: BaseCharacter[];
  selectedBaseCharacterId: string;
  onSelectedBaseCharacterChange: (id: string) => void;
  selectedBaseCharacter?: BaseCharacter;
  importedBaseCharacterIds: Set<string>;
  onImportBaseCharacter: () => void;
  isImportingBaseCharacter: boolean;
}

export default function CharacterCreateDialog(props: CharacterCreateDialogFullProps) {
  useUiTranslation("novelCharacterPanel");
  const {
    open,
    onOpenChange,
    quickCharacterForm,
    onQuickCharacterFormChange,
    onQuickCreateCharacter,
    isQuickCreating,
    baseCharacters,
    selectedBaseCharacterId,
    onSelectedBaseCharacterChange,
    selectedBaseCharacter,
    importedBaseCharacterIds,
    onImportBaseCharacter,
    isImportingBaseCharacter,
  } = props;
  const [relationToProtagonist, setRelationToProtagonist] = useState("");
  const [storyFunction, setStoryFunction] = useState("");
  const [wizardKeywords, setWizardKeywords] = useState("");
  const [autoGenerateProfile, setAutoGenerateProfile] = useState(true);
  const previousQuickCreating = useRef(isQuickCreating);

  useEffect(() => {
    if (previousQuickCreating.current && !isQuickCreating && !quickCharacterForm.name.trim()) {
      onOpenChange(false);
      setRelationToProtagonist("");
      setStoryFunction("");
      setWizardKeywords("");
      setAutoGenerateProfile(true);
    }
    previousQuickCreating.current = isQuickCreating;
  }, [isQuickCreating, onOpenChange, quickCharacterForm.name]);

  const handleQuickCreate = () => {
    onQuickCreateCharacter({
      name: quickCharacterForm.name,
      role: quickCharacterForm.role,
      relationToProtagonist,
      storyFunction,
      keywords: wizardKeywords,
      autoGenerateProfile,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{uiI18n.t("addCharacter", {ns: "novelCharacterPanel"})}</DialogTitle>
          <DialogDescription>{uiI18n.t("addACharacterToTheCastQuicklyThenDevelop", {ns: "novelCharacterPanel"})}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
          <div className="space-y-3 rounded-xl border border-border/70 bg-muted/10 p-4">
            <div className="space-y-1">
              <div className="font-medium">{uiI18n.t("quickCreate", {ns: "novelCharacterPanel"})}</div>
              <div className="text-xs text-muted-foreground">{uiI18n.t("createACharacterReadyToEnterTheStoryThen", {ns: "novelCharacterPanel"})}</div>
            </div>
            <Input
              placeholder={uiI18n.t("characterNameRequired", {ns: "novelCharacterPanel"})}
              value={quickCharacterForm.name}
              onChange={(event) => onQuickCharacterFormChange("name", event.target.value)}
            />
            <SelectControl
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={quickCharacterForm.role}
              onChange={(event) => onQuickCharacterFormChange("role", event.target.value)}
            >
              <option value="主角">{uiI18n.t("protagonistBadge", {ns: "novelCharacterPanel"})}</option>
              <option value="配角">{uiI18n.t("supportingCharacter", {ns: "novelCharacterPanel"})}</option>
              <option value="反派">{uiI18n.t("antagonist", {ns: "novelCharacterPanel"})}</option>
              <option value="导师">{uiI18n.t("mentor", {ns: "novelCharacterPanel"})}</option>
              <option value="情感线">{uiI18n.t("emotionalLine", {ns: "novelCharacterPanel"})}</option>
              <option value="功能角色">{uiI18n.t("functionalCharacter", {ns: "novelCharacterPanel"})}</option>
            </SelectControl>
            <Input
              placeholder={uiI18n.t("relationshipWithTheProtagonistEGTentativeCooperation", {ns: "novelCharacterPanel"})}
              value={relationToProtagonist}
              onChange={(event) => setRelationToProtagonist(event.target.value)}
            />
            <Input
              placeholder={uiI18n.t("storyFunctionEGAdvancingTheTruthInvestigation", {ns: "novelCharacterPanel"})}
              value={storyFunction}
              onChange={(event) => setStoryFunction(event.target.value)}
            />
            <Input
              placeholder={uiI18n.t("characterKeywordsCommaSeparated", {ns: "novelCharacterPanel"})}
              value={wizardKeywords}
              onChange={(event) => setWizardKeywords(event.target.value)}
            />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={autoGenerateProfile}
                onChange={(event) => setAutoGenerateProfile(event.target.checked)}
              />
              {uiI18n.t("developPersonalityBackgroundCharacterArcAndCurrentStateAutomatically", {ns: "novelCharacterPanel"})}</label>
            <AiButton onClick={handleQuickCreate} disabled={isQuickCreating || !quickCharacterForm.name.trim()}>
              {isQuickCreating ? uiI18n.t("generatingStatus_51d362", {ns: "novelCharacterPanel"}) : uiI18n.t("generateCharacterProfileWithAi", {ns: "novelCharacterPanel"})}
            </AiButton>
          </div>

          <div className="space-y-3 rounded-xl border border-border/70 bg-background p-4">
            <div className="space-y-1">
              <div className="font-medium">{uiI18n.t("importFromTheCharacterLibrary", {ns: "novelCharacterPanel"})}</div>
              <div className="text-xs text-muted-foreground">{uiI18n.t("reuseAnExistingTemplateThenAdaptItToThis", {ns: "novelCharacterPanel"})}</div>
            </div>
            {baseCharacters.length > 0 ? (
              <>
                <SelectControl
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={selectedBaseCharacterId}
                  onChange={(event) => onSelectedBaseCharacterChange(event.target.value)}
                >
                  {baseCharacters.map((character) => (
                    <option key={character.id} value={character.id}>
                      {character.name}（{character.role}）
                    </option>
                  ))}
                </SelectControl>
                {selectedBaseCharacter ? (
                  <div className="space-y-2 rounded-xl border bg-muted/20 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{selectedBaseCharacter.name}</span>
                      <Badge variant={importedBaseCharacterIds.has(selectedBaseCharacter.id) ? "outline" : "secondary"}>
                        {importedBaseCharacterIds.has(selectedBaseCharacter.id) ? uiI18n.t("linked", {ns: "novelCharacterPanel"}) : uiI18n.t("notLinked", {ns: "novelCharacterPanel"})}
                      </Badge>
                    </div>
                    <div className="line-clamp-3 text-xs text-muted-foreground"><UiText namespace="novelCharacterPanel" messageKey="personalityValue1" values={{value1: (selectedBaseCharacter.personality || uiI18n.t("none", {ns: "novelCharacterPanel"}))}} /></div>
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    onClick={onImportBaseCharacter}
                    disabled={
                      isImportingBaseCharacter
                      || !selectedBaseCharacter
                      || importedBaseCharacterIds.has(selectedBaseCharacter.id)
                    }
                  >
                    {isImportingBaseCharacter ? uiI18n.t("importingStatus", {ns: "novelCharacterPanel"}) : uiI18n.t("importIntoThisNovel", {ns: "novelCharacterPanel"})}
                  </Button>
                  <Button asChild variant="outline">
                    <Link to="/base-characters">{uiI18n.t("manageCharacterLibrary", {ns: "novelCharacterPanel"})}</Link>
                  </Button>
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{uiI18n.t("theCharacterLibraryIsEmptyCreateACharacterFirst", {ns: "novelCharacterPanel"})}</div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
