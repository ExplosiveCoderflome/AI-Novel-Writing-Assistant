import { i18n as uiI18n } from "@/i18n";
import type {
  CharacterCastRole,
  CharacterGender,
  SupplementalCharacterCandidate,
  SupplementalCharacterGenerationMode,
} from "@ai-novel/shared/types/novel";

export const CAST_ROLE_LABELS: Record<CharacterCastRole, string> = {
  get protagonist(){return uiI18n.t("presentation.protagonist", {ns: "novelCharacterPanel"});},
  get antagonist(){return uiI18n.t("presentation.antagonist", {ns: "novelCharacterPanel"});},
  get ally(){return uiI18n.t("presentation.ally", {ns: "novelCharacterPanel"});},
  get foil(){return uiI18n.t("presentation.foil", {ns: "novelCharacterPanel"});},
  get mentor(){return uiI18n.t("presentation.mentor", {ns: "novelCharacterPanel"});},
  get love_interest(){return uiI18n.t("presentation.loveInterest", {ns: "novelCharacterPanel"});},
  get pressure_source(){return uiI18n.t("presentation.pressureSource", {ns: "novelCharacterPanel"});},
  get catalyst(){return uiI18n.t("presentation.catalyst", {ns: "novelCharacterPanel"});},
};

export const CHARACTER_GENDER_LABELS: Record<CharacterGender, string> = {
  get male(){return uiI18n.t("presentation.male", {ns: "novelCharacterPanel"});},
  get female(){return uiI18n.t("presentation.female", {ns: "novelCharacterPanel"});},
  get other(){return uiI18n.t("presentation.other", {ns: "novelCharacterPanel"});},
  get unknown(){return uiI18n.t("presentation.unknown", {ns: "novelCharacterPanel"});},
};

export const SUPPLEMENTAL_MODE_LABELS: Record<SupplementalCharacterGenerationMode, string> = {
  get auto(){return uiI18n.t("presentation.aiDecides", {ns: "novelCharacterPanel"});},
  get linked(){return uiI18n.t("presentation.linkedCharacter", {ns: "novelCharacterPanel"});},
  get independent(){return uiI18n.t("presentation.independentCharacter", {ns: "novelCharacterPanel"});},
};

export function getCastRoleLabel(castRole?: CharacterCastRole | "auto" | null): string {
  if (!castRole || castRole === "auto") {
    return uiI18n.t("presentation.aiDecides", {ns: "novelCharacterPanel"});
  }
  return CAST_ROLE_LABELS[castRole] ?? castRole;
}

export function getCharacterGenderLabel(gender?: CharacterGender | null): string {
  if (!gender) {
    return uiI18n.t("presentation.unknown", {ns: "novelCharacterPanel"});
  }
  return CHARACTER_GENDER_LABELS[gender] ?? gender;
}

export function getSupplementalRelationLabel(
  candidate: SupplementalCharacterCandidate,
  relation: SupplementalCharacterCandidate["relations"][number],
): string {
  if (relation.sourceName === candidate.name) {
    return relation.targetName;
  }
  if (relation.targetName === candidate.name) {
    return relation.sourceName;
  }
  return `${relation.sourceName} -> ${relation.targetName}`;
}
