import { Loader2, RotateCcw, Save } from "lucide-react";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import { Button } from "@/components/ui/button";
import { getLocale, i18n as uiI18n, toUiText as uiTextValue, useTranslation as useUiTranslation } from "@/i18n";
import { MODEL_ROUTE_LABELS } from "../../modelRouteLabels";

interface ModelRoutesStickyBarProps {
  dirtyTaskTypes: ModelRouteTaskType[];
  isSaving: boolean;
  onDiscard: () => void;
  onSaveAll: () => void;
}

export function ModelRoutesStickyBar({
  dirtyTaskTypes,
  isSaving,
  onDiscard,
  onSaveAll,
}: ModelRoutesStickyBarProps) {
  useUiTranslation("settingsPages");
  if (dirtyTaskTypes.length === 0) {
    return null;
  }

  const previewNames = dirtyTaskTypes
    .slice(0, 3)
    .map((taskType) => MODEL_ROUTE_LABELS[taskType]?.title ?? taskType)
    .join(getLocale() === "en" ? ", " : "、");
  const extraCount = dirtyTaskTypes.length - 3;

  return (
    <div
      role="region"
      aria-label={uiI18n.t("quickSwitch.stickyBarAria", { ns: "settingsPages" })}
      className="sticky bottom-4 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background/95 px-4 py-3 shadow-lg backdrop-blur-sm"
    >
      <div className="min-w-0 space-y-0.5">
        <div className="text-sm font-medium text-foreground">
          {uiI18n.t("quickSwitch.stickyUnsavedSummary", {
            ns: "settingsPages",
            count: dirtyTaskTypes.length,
          })}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {previewNames}{extraCount > 0 ? ` +${extraCount}` : ""}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={isSaving} onClick={onDiscard}>
          <RotateCcw className="h-3.5 w-3.5" />
          {uiI18n.t("quickSwitch.discardChangesButton", { ns: "settingsPages" })}
        </Button>
        <Button type="button" size="sm" disabled={isSaving} onClick={onSaveAll}>
          {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {isSaving
            ? uiI18n.t("savingEllipsis", { ns: "settingsPages" })
            : uiI18n.t("saveAllChanges", {
              ns: "settingsPages",
              value1: uiTextValue(` (${dirtyTaskTypes.length})`, "template"),
            })}
        </Button>
      </div>
    </div>
  );
}
