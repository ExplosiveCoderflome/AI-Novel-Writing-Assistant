import {i18n} from "@/i18n";
import {beatChapterLabel as savedChapterLabel,type PlannedChapter} from "../planning";

export function beatChapterLabel(chapters: readonly PlannedChapter[]): string {
 return savedChapterLabel(chapters,{
  pending:i18n.t("navigationChapterPlanningPending",{ns:"directorNext"}),
  separator:i18n.t("profileListSeparator",{ns:"directorNext"}),
  rangeLabel:ranges=>i18n.t("navigationChapterse10e39",{ns:"directorNext",ranges}),
 });
}

export {assetFieldLabel} from "./assetFields";
