import {i18n as uiI18n, useTranslation as useUiTranslation} from "@/i18n";
import type { CharacterCastRole } from "@ai-novel/shared/types/novelCharacter";
import type { WorkspaceCharacter } from "../model";

const castLabels: Record<CharacterCastRole, { label: string; detail: string }> = {
  protagonist: { get label() { return uiI18n.t("protagonistBadge", {ns:"directorNext"}); }, get detail() { return uiI18n.t("protagonistBadge", {ns:"directorNext"}); } },
  antagonist: { get label() { return uiI18n.t("navigationOpponent", {ns:"directorNext"}); }, get detail() { return uiI18n.t("navigationMainOpponent", {ns:"directorNext"}); } },
  ally: { get label() { return uiI18n.t("navigationSupportingCharacter", {ns:"directorNext"}); }, get detail() { return uiI18n.t("navigationAlly", {ns:"directorNext"}); } },
  foil: { get label() { return uiI18n.t("navigationSupportingCharacter", {ns:"directorNext"}); }, get detail() { return uiI18n.t("navigationFoil", {ns:"directorNext"}); } },
  mentor: { get label() { return uiI18n.t("navigationSupportingCharacter", {ns:"directorNext"}); }, get detail() { return uiI18n.t("navigationMentor", {ns:"directorNext"}); } },
  love_interest: { get label() { return uiI18n.t("navigationSupportingCharacter", {ns:"directorNext"}); }, get detail() { return uiI18n.t("navigationLoveInterest", {ns:"directorNext"}); } },
  pressure_source: { get label() { return uiI18n.t("navigationSupportingCharacter", {ns:"directorNext"}); }, get detail() { return uiI18n.t("navigationPressureSource", {ns:"directorNext"}); } },
  catalyst: { get label() { return uiI18n.t("navigationSupportingCharacter", {ns:"directorNext"}); }, get detail() { return uiI18n.t("navigationCatalyst", {ns:"directorNext"}); } },
};

export function CharacterDirectoryItem({ character, active, onSelect }: {
  character: WorkspaceCharacter;
  active: boolean;
  onSelect: () => void;
}) {
  useUiTranslation("directorNext");
  const cast = character.castRole ? castLabels[character.castRole] : undefined;
  const label = cast?.label ?? uiI18n.t("navigationStoryRolePending", {ns:"directorNext"});
  const detail = cast ? uiI18n.t("navigationStoryRole", {ns:"directorNext", label:cast.label,detail:cast.detail}) : label;
  const identity = character.role?.trim() || character.identityLabel?.trim() || uiI18n.t("navigationIdentityPending", {ns:"directorNext"});
  return <button type="button" aria-current={active ? "true" : undefined}
    aria-label={uiI18n.t("navigationCharacterIdentityDescription", {ns:"directorNext", name:character.name,detail,identity})}
    className={`relative flex w-full min-w-0 flex-col gap-1 rounded-md px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-primary/10 font-medium text-primary before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-[3px] before:rounded-full before:bg-primary" : "text-foreground/80"}`}
    onClick={onSelect}>
    <span className="flex w-full min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 truncate" title={character.name}>{character.name}</span>
      <span title={detail} className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${character.castRole === "protagonist" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>{label}</span>
    </span>
    <span title={identity} className="w-full truncate text-xs font-normal text-muted-foreground">{identity}</span>
  </button>;
}
