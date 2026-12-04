import {presentTakeoverField,presentTakeoverCardDetail} from "../presentation.ts";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { TakeoverProgressInspectionViewModel } from "../types";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";

interface TakeoverProgressInspectionPanelProps {
  inspection: TakeoverProgressInspectionViewModel;
  isLoadingTaskSnapshot: boolean;
  hasTaskSnapshotError: boolean;
}

export default function TakeoverProgressInspectionPanel({
  inspection,
  isLoadingTaskSnapshot,
  hasTaskSnapshotError,
}: TakeoverProgressInspectionPanelProps) {
  useUiTranslation("novelTakeover");
  return (
    <div className="mt-4 border-t border-border/70 pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="text-xs font-medium text-foreground">{uiI18n.t("inspectedProjectAssets", {ns: "novelTakeover"})}</div>
        <div className={`text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
        {isLoadingTaskSnapshot ? uiI18n.t("loadingDetailedTaskProgress", {ns: "novelTakeover"}) : presentTakeoverField(inspection,"summary")}
        </div>
      </div>
      <div className="mt-3 grid min-w-0 gap-2 md:grid-cols-2">
        {inspection.cards.map((card) => (
          <div key={card.title} className="min-w-0 rounded-lg bg-background/75 p-3">
            <div className="text-xs text-muted-foreground">{presentTakeoverField(card,"title")}</div>
            <div className="mt-1 text-sm font-medium text-foreground">{presentTakeoverField(card,"status")}</div>
            <div className={`mt-1 text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
              {presentTakeoverCardDetail(card)}
            </div>
          </div>
        ))}
      </div>
      {hasTaskSnapshotError ? (
        <div className={`mt-2 text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("couldNotLoadDetailedTaskProgressTheProjectAsset", {ns: "novelTakeover"})}</div>
      ) : null}
    </div>
  );
}
