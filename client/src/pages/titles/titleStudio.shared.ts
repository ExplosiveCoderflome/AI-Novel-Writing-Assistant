import { i18n as uiI18n } from "../../i18n/index.ts";
import type { TitleSuggestionStyle } from "@ai-novel/shared/types/title";

export function getTitleStyleLabel(style: TitleSuggestionStyle): string {
  switch (style) {
    case "literary":
      return uiI18n.t("presentation.narrative", {ns: "titles"});
    case "conflict":
      return uiI18n.t("presentation.conflictHook", {ns: "titles"});
    case "suspense":
      return uiI18n.t("presentation.suspense", {ns: "titles"});
    case "high_concept":
      return uiI18n.t("presentation.highConcept", {ns: "titles"});
    default:
      return uiI18n.t("presentation.titleStrategy", {ns: "titles"});
  }
}

export function getClickRateBadgeClass(rate: number): string {
  if (rate >= 90) {
    return "bg-rose-500 text-white";
  }
  if (rate >= 80) {
    return "bg-orange-500 text-white";
  }
  if (rate >= 70) {
    return "bg-amber-500 text-black";
  }
  return "bg-muted text-muted-foreground";
}

export function truncateText(value: string | null | undefined, maxLength = 120): string {
  const text = (value ?? "").trim();
  if (!text) {
    return "";
  }
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength)}...`;
}
