import {characterFieldLabel} from "../characters/presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type {DirectorCharacterMaterials} from "@ai-novel/shared/types/director/workspace";
import {MessageCircle, Package, Sparkles} from "lucide-react";
import {Button} from "@/components/ui/button";
import {AssetSection,SavedFields} from "./sections";

export function CharacterDetail({character, onCharacter, onTalkToCharacter, onEditCharacter, onResources, canAdjust = false}: {
  character: DirectorCharacterMaterials; onCharacter: (id:string)=>void; onTalkToCharacter?: (id:string)=>void; onEditCharacter?: (id:string)=>void;
  onResources?: (id:string)=>void; canAdjust?:boolean;
}) {
  useUiTranslation("directorNext");
  const metaChips: [string, string | null | undefined][] = [
    ["role", character.role],
    ["identityLabel", character.identityLabel],
    ["factionLabel", character.factionLabel],
    ["stanceLabel", character.stanceLabel],
    ["relationToProtagonist", character.relationToProtagonist],
  ];
  const savedChips = metaChips.filter(([, value]) => value?.trim());
  const overviewFields: [string, string | null | undefined][] = [
    ["storyFunction", character.storyFunction],
    ["personality", character.personality],
  ];
  const hasOverviewText = overviewFields.some(([, value]) => value?.trim());

  const arcStages: [string, string | null | undefined][] = [
    ["arcStart", character.arcStart],
    ["arcMidpoint", character.arcMidpoint],
    ["arcClimax", character.arcClimax],
    ["arcEnd", character.arcEnd],
  ];
  const savedArcStages = arcStages.filter(([, value]) => value?.trim());
  const secretFields: [string, string | null | undefined][] = [
    ["secret", character.secret],
    ["development", character.development],
  ];
  const hasSecretText = secretFields.some(([, value]) => value?.trim());

  return <div className="space-y-5 pt-1">
    <section className="space-y-4 rounded-xl bg-muted/25 p-5">
      {savedChips.length ? (
        <div className="flex flex-wrap gap-2">
          {savedChips.map(([field, value]) => (
            <span key={field} className="inline-flex items-center gap-1.5 rounded-full bg-background/80 px-3 py-1 text-xs">
              <span className="text-muted-foreground">{characterFieldLabel(field)}</span>
              <span className="font-medium text-foreground">{value}</span>
            </span>
          ))}
        </div>
      ) : null}

      {hasOverviewText || !savedChips.length ? (
        <SavedFields labelFor={characterFieldLabel} lead fields={overviewFields} />
      ) : null}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {onTalkToCharacter && <Button size="sm" onClick={()=>onTalkToCharacter(character.id)}>
          <MessageCircle aria-hidden="true" className="size-3.5"/>{uiI18n.t("dialogueAndChanges.chatWithCharacterAction", {ns: "directorNext"})}</Button>}
        <Button size="sm" variant="outline" onClick={()=>onCharacter(character.id)}>{canAdjust ? uiI18n.t("profileViewAndAdjustCharacter", {ns: "directorNext"}) : uiI18n.t("viewChangeHistory", {ns: "directorNext"})}</Button>
        {onEditCharacter && <Button size="sm" variant="outline" onClick={()=>onEditCharacter(character.id)}>
          <Sparkles aria-hidden="true" className="size-3.5"/>{uiI18n.t("profileEditCharacterProfileWithAi", {ns: "directorNext"})}</Button>}
        {onResources && <Button size="sm" variant="ghost" onClick={()=>onResources(character.id)}>
          <Package aria-hidden="true" className="size-3.5"/>{uiI18n.t("viewInventoryResources", {ns: "directorNext"})}</Button>}
      </div>
      <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("profileShowsSavedSettings", {ns: "directorNext"})}</p>
    </section>

    <div className="divide-y divide-border/40">
      <AssetSection title={uiI18n.t("experienceAndMotivation", {ns: "directorNext"})} open><SavedFields labelFor={characterFieldLabel} fields={[["background",character.background],["outerGoal",character.outerGoal],["innerNeed",character.innerNeed],["fear",character.fear],["wound",character.wound],["misbelief",character.misbelief],["moralLine",character.moralLine]]}/></AssetSection>
      <AssetSection title={uiI18n.t("appearanceAndExpression", {ns: "directorNext"})}><SavedFields labelFor={characterFieldLabel} fields={[["firstImpression",character.firstImpression],["appearance",character.appearance],["physique",character.physique],["attireStyle",character.attireStyle],["signatureDetail",character.signatureDetail],["voiceTexture",character.voiceTexture],["presenceImpression",character.presenceImpression],["powerLevel",character.powerLevel],["realm",character.realm]]}/></AssetSection>
      <AssetSection title={uiI18n.t("secretsAndGrowth", {ns: "directorNext"})}>
        {hasSecretText || !savedArcStages.length ? (
          <SavedFields labelFor={characterFieldLabel} fields={secretFields}/>
        ) : null}
        {savedArcStages.length ? (
          <div className="space-y-2.5">
            <h4 className="text-xs font-medium text-muted-foreground">{uiI18n.t("characterArcHeading", {ns: "directorNext"})}</h4>
            <div className="grid grid-cols-1 gap-2.5 [@container_(min-width:44rem)]:grid-cols-2 [@container_(min-width:60rem)]:grid-cols-4">
              {savedArcStages.map(([field, value], index) => (
                <div key={field} className="flex flex-col gap-1.5 rounded-xl bg-muted/25 p-3.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/12 text-[11px] font-semibold tabular-nums text-primary">{index + 1}</span>
                    <span className="text-xs font-medium text-muted-foreground">{characterFieldLabel(field)}</span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground/85">{value}</p>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </AssetSection>
    </div>
  </div>;
}
