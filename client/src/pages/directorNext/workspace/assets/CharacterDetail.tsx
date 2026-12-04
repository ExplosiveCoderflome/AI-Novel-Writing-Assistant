import {characterFieldLabel} from "../characters/presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type {DirectorCharacterMaterials} from "@ai-novel/shared/types/director/workspace";
import {Sparkles} from "lucide-react";
import {Button} from "@/components/ui/button";
import {AssetSection,SavedFields} from "./sections";

export function CharacterDetail({character, onCharacter, onEditCharacter, onResources, canAdjust = false}: {
  character: DirectorCharacterMaterials; onCharacter: (id:string)=>void; onEditCharacter?: (id:string)=>void;
  onResources?: (id:string)=>void; canAdjust?:boolean;
}) {
  useUiTranslation("directorNext");
  return <div className="divide-y divide-border/40">
    <section className="space-y-4 py-4"><SavedFields labelFor={characterFieldLabel} lead fields={[["storyFunction",character.storyFunction],["role",character.role],["relationToProtagonist",character.relationToProtagonist],["identityLabel",character.identityLabel],["factionLabel",character.factionLabel],["stanceLabel",character.stanceLabel],["personality",character.personality]]}/>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={()=>onCharacter(character.id)}>{canAdjust ? uiI18n.t("profileViewAndAdjustCharacter", {ns: "directorNext"}) : uiI18n.t("viewChangeHistory", {ns: "directorNext"})}</Button>
        {onEditCharacter && <Button variant="outline" onClick={()=>onEditCharacter(character.id)}>
          <Sparkles aria-hidden="true" className="size-4"/>{uiI18n.t("profileEditCharacterProfileWithAi", {ns: "directorNext"})}</Button>}
        {onResources && <Button variant="ghost" onClick={()=>onResources(character.id)}>{uiI18n.t("viewInventoryResources", {ns: "directorNext"})}</Button>}
      </div>
      <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("profileShowsSavedSettings", {ns: "directorNext"})}</p>
    </section>
    <AssetSection title={uiI18n.t("experienceAndMotivation", {ns: "directorNext"})} open><SavedFields labelFor={characterFieldLabel} fields={[["background",character.background],["outerGoal",character.outerGoal],["innerNeed",character.innerNeed],["fear",character.fear],["wound",character.wound],["misbelief",character.misbelief],["moralLine",character.moralLine]]}/></AssetSection>
    <AssetSection title={uiI18n.t("appearanceAndExpression", {ns: "directorNext"})}><SavedFields labelFor={characterFieldLabel} fields={[["firstImpression",character.firstImpression],["appearance",character.appearance],["physique",character.physique],["attireStyle",character.attireStyle],["signatureDetail",character.signatureDetail],["voiceTexture",character.voiceTexture],["presenceImpression",character.presenceImpression],["powerLevel",character.powerLevel],["realm",character.realm]]}/></AssetSection>
    <AssetSection title={uiI18n.t("secretsAndGrowth", {ns: "directorNext"})}><SavedFields labelFor={characterFieldLabel} fields={[["secret",character.secret],["development",character.development],["arcStart",character.arcStart],["arcMidpoint",character.arcMidpoint],["arcClimax",character.arcClimax],["arcEnd",character.arcEnd]]}/></AssetSection>
  </div>;
}
