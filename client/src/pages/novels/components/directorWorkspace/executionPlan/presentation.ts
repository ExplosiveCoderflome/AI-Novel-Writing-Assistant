import type {DirectorAutoExecutionPlan} from "@ai-novel/shared/types/novelDirector";
import {i18n} from "@/i18n";
import {normalizePositiveInteger} from "./domain.ts";

export function presentDirectorAutoExecutionPlanLabel(plan: DirectorAutoExecutionPlan | null | undefined): string {
  const ns = "novelDirectorAutoExecutionPlanShared";
  if (plan?.mode === "book") return i18n.t("presentation.book", {ns});
  if (plan?.mode === "chapter_range") {
    const start = normalizePositiveInteger(plan.startOrder,1);
    const end = Math.max(start,normalizePositiveInteger(plan.endOrder,start));
    return start === end ? i18n.t("presentation.chapter", {ns,chapter:start}) : i18n.t("presentation.range", {ns,start,end});
  }
  if (plan?.mode === "volume") return i18n.t("presentation.volume", {ns,volume:normalizePositiveInteger(plan.volumeOrder,1)});
  return i18n.t("presentation.range", {ns,start:1,end:normalizePositiveInteger(plan?.endOrder,10)});
}
