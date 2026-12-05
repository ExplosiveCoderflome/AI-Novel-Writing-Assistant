import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Info } from "lucide-react";

export function ComicImageGenerationNotice() {
  useUiTranslation("comic");
  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
      <Info className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="leading-5">{uiI18n.t("comicImageModelNotice", {ns: "comic"})}</p>
    </div>
  );
}
