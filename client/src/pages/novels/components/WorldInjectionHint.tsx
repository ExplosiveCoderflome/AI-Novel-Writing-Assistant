import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
interface WorldInjectionHintProps {
  worldInjectionSummary: string | null;
}

export default function WorldInjectionHint({ worldInjectionSummary }: WorldInjectionHintProps) {
  useUiTranslation("novelWorldInjectionHint");
  if (!worldInjectionSummary) {
    return (
      <div className="rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{uiI18n.t("noBookWorldIsAvailableGenerationWillUseThe", {ns: "novelWorldInjectionHint"})}</div>
    );
  }

  return (
    <details className="group rounded-md bg-muted/40 px-3 py-2 text-xs">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium">
        <span>{uiI18n.t("thisGenerationUsesTheBookSWorld", {ns: "novelWorldInjectionHint"})}</span>
        <span className="text-muted-foreground group-open:hidden">{uiI18n.t("viewDetails", {ns: "novelWorldInjectionHint"})}</span>
        <span className="hidden text-muted-foreground group-open:inline">{uiI18n.t("collapseDetails_0ae731", {ns: "novelWorldInjectionHint"})}</span>
      </summary>
      <pre className="mt-3 max-h-48 overflow-auto whitespace-pre-wrap border-t pt-3 text-muted-foreground">
        {worldInjectionSummary}
      </pre>
    </details>
  );
}
