import {i18n} from "@/i18n";
export const payoffStatusLabels={
 get setup(){return i18n.t("assetsSetUp",{ns:"directorNext"});},
 get hinted(){return i18n.t("assetsHinted",{ns:"directorNext"});},
 get pending_payoff(){return i18n.t("assetsPayoffPending",{ns:"directorNext"});},
 get paid_off(){return i18n.t("assetsPaidOff",{ns:"directorNext"});},
 get failed(){return i18n.t("assetsPayoffFailed",{ns:"directorNext"});},
 get overdue(){return i18n.t("assetsPayoffOverdue",{ns:"directorNext"});}
};
export const resourceStatusLabels={
 get available(){return i18n.t("assetsAvailable",{ns:"directorNext"});},
 get hidden(){return i18n.t("assetsHidden",{ns:"directorNext"});},
 get borrowed(){return i18n.t("assetsBorrowed",{ns:"directorNext"});},
 get transferred(){return i18n.t("assetsTransferred",{ns:"directorNext"});},
 get lost(){return i18n.t("assetsLost",{ns:"directorNext"});},
 get consumed(){return i18n.t("assetsConsumed",{ns:"directorNext"});},
 get damaged(){return i18n.t("assetsDamaged",{ns:"directorNext"});},
 get destroyed(){return i18n.t("assetsDestroyed",{ns:"directorNext"});},
 get stale(){return i18n.t("assetsStatusNeedsReview",{ns:"directorNext"});}
};
export const resourceFunctionLabels={
 get tool(){return i18n.t("assetsTool",{ns:"directorNext"});},
 get clue(){return i18n.t("assetsClue",{ns:"directorNext"});},
 get weapon(){return i18n.t("assetsWeapon",{ns:"directorNext"});},
 get proof(){return i18n.t("assetsEvidence",{ns:"directorNext"});},
 get key(){return i18n.t("assetsKeyItem",{ns:"directorNext"});},
 get cost(){return i18n.t("assetsCost",{ns:"directorNext"});},
 get promise(){return i18n.t("foreshadowingLabel",{ns:"directorNext"});},
 get hidden_card(){return i18n.t("assetsHiddenAdvantage",{ns:"directorNext"});},
 get constraint(){return i18n.t("assetsConstraint",{ns:"directorNext"});}
};
export const resourceEventLabels={
 get introduced(){return i18n.t("firstAppearance",{ns:"directorNext"});},
 get acquired(){return i18n.t("assetsAcquired",{ns:"directorNext"});},
 get revealed(){return i18n.t("assetsRevealed",{ns:"directorNext"});},
 get used(){return i18n.t("assetsUsed",{ns:"directorNext"});},
 get transferred(){return i18n.t("assetsTransferredae7c4c",{ns:"directorNext"});},
 get lost(){return i18n.t("assetsLostb3206f",{ns:"directorNext"});},
 get consumed(){return i18n.t("assetsConsumed0214e7",{ns:"directorNext"});},
 get damaged(){return i18n.t("assetsDamaged5a10fb",{ns:"directorNext"});},
 get destroyed(){return i18n.t("assetsDestroyed6ae25c",{ns:"directorNext"});},
 get recovered(){return i18n.t("assetsRecovered",{ns:"directorNext"});},
 get stale_marked(){return i18n.t("assetsMarkedForReview",{ns:"directorNext"});}
};
export function chapterWindow(from?:number|null,to?:number|null):string {
 if(from&&to)return from===to?i18n.t("proseChapter68d33e",{ns:"directorNext",from}):i18n.t("navigationChapters1168df",{ns:"directorNext",from,to});
 return from?i18n.t("assetsFromChapter",{ns:"directorNext",from}):to?i18n.t("assetsThroughChapter",{ns:"directorNext",to}):i18n.t("assetsNoChapterRangeSpecified",{ns:"directorNext"});
}
