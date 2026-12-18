import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Badge } from "@/components/ui/badge";

export interface TensionCurveVolumeContext {
  roleLabel?: string | null;
  coreReward?: string | null;
  escalationFocus?: string | null;
  planningMode?: "hard" | "soft" | null;
}

interface TensionCurveVolumeContextBarProps {
  volume?: TensionCurveVolumeContext | null;
}

function contextText(value: string | null | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

export function TensionCurveVolumeContextBar({ volume }: TensionCurveVolumeContextBarProps) {
  useUiTranslation("tensionCurve");
  return (
    <div className="grid gap-3 rounded-xl border border-primary/15 bg-primary/5 p-3 text-sm lg:grid-cols-[auto_1fr_1fr_1fr] lg:items-start">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={volume?.planningMode === "hard" ? "secondary" : "outline"}>
          {volume?.planningMode === "hard" ? uiI18n.t("hardPlanning", {ns: "tensionCurve"}) : uiI18n.t("volumeLevelPositioning", {ns: "tensionCurve"})}
        </Badge>
      </div>
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{uiI18n.t("volumeRole", {ns: "tensionCurve"})}</div>
        <div className="mt-1 line-clamp-2 text-foreground">{contextText(volume?.roleLabel, uiI18n.t("volumeRoleFallback", {ns: "tensionCurve"}))}</div>
      </div>
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{uiI18n.t("readerShouldGain", {ns: "tensionCurve"})}</div>
        <div className="mt-1 line-clamp-2 text-foreground">{contextText(volume?.coreReward, uiI18n.t("readerRewardFallback", {ns: "tensionCurve"}))}</div>
      </div>
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{uiI18n.t("escalationFocus", {ns: "tensionCurve"})}</div>
        <div className="mt-1 line-clamp-2 text-foreground">{contextText(volume?.escalationFocus, uiI18n.t("escalationFallback", {ns: "tensionCurve"}))}</div>
      </div>
    </div>
  );
}
