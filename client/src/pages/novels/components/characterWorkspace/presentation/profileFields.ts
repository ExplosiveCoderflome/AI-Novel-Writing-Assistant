import {i18n as uiI18n} from "@/i18n";
import type {CharacterVisibleProfileField} from "@ai-novel/shared/types/novel";
export const VISIBLE_PROFILE_FIELDS: Array<{
  key: CharacterVisibleProfileField;
  label: string;
  placeholder: string;
}> = [
  { key: "appearance", get label(){return uiI18n.t("presentation.appearanceLabel", {ns: "novelCharacterWorkspace"});}, get placeholder(){return uiI18n.t("presentation.appearancePlaceholder", {ns: "novelCharacterWorkspace"});} },
  { key: "physique", get label(){return uiI18n.t("presentation.physiqueLabel", {ns: "novelCharacterWorkspace"});}, get placeholder(){return uiI18n.t("presentation.physiquePlaceholder", {ns: "novelCharacterWorkspace"});} },
  { key: "attireStyle", get label(){return uiI18n.t("presentation.attireLabel", {ns: "novelCharacterWorkspace"});}, get placeholder(){return uiI18n.t("presentation.attirePlaceholder", {ns: "novelCharacterWorkspace"});} },
  { key: "signatureDetail", get label(){return uiI18n.t("presentation.signatureLabel", {ns: "novelCharacterWorkspace"});}, get placeholder(){return uiI18n.t("presentation.signaturePlaceholder", {ns: "novelCharacterWorkspace"});} },
  { key: "voiceTexture", get label(){return uiI18n.t("presentation.voiceLabel", {ns: "novelCharacterWorkspace"});}, get placeholder(){return uiI18n.t("presentation.voicePlaceholder", {ns: "novelCharacterWorkspace"});} },
  { key: "presenceImpression", get label(){return uiI18n.t("presentation.presenceLabel", {ns: "novelCharacterWorkspace"});}, get placeholder(){return uiI18n.t("presentation.presencePlaceholder", {ns: "novelCharacterWorkspace"});} },
];
