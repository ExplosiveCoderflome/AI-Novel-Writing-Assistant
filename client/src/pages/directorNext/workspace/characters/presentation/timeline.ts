import {i18n} from "@/i18n";
export const appearanceLabels={
 get present() {return i18n.t("actualAppearance",{ns:"directorNext"});},
 get mention() {return i18n.t("navigationMentionedOnly",{ns:"directorNext"});},
 get flashback() {return i18n.t("navigationFlashbackAppearance",{ns:"directorNext"});},
 get dream() {return i18n.t("navigationDreamAppearance",{ns:"directorNext"});}
};
