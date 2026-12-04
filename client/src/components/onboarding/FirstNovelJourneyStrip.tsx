import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Compass } from "lucide-react";
import { Link } from "react-router-dom";
import { FirstNovelAction } from "./FirstNovelAction";
import { useFirstNovelJourney } from "./useFirstNovelJourney";

export default function FirstNovelJourneyStrip() {
  useUiTranslation("onboarding");
  const { journey, query } = useFirstNovelJourney();
  if (!journey && query.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3 py-2 text-sm text-muted-foreground">
        {uiI18n.t("journeyReadFailed", {ns: "onboarding"})}<button type="button" className="text-primary underline underline-offset-4" onClick={() => void query.refetch()}>{uiI18n.t("journeyReload", {ns: "onboarding"})}</button>
      </div>
    );
  }
  if (!journey || journey.graduated) {
    return null;
  }
  return (
    <section aria-label={uiI18n.t("journeyAccessibleName", {ns: "onboarding"})} className="flex flex-col gap-3 rounded-xl bg-muted/35 px-4 py-3.5 transition-colors duration-150 hover:bg-muted/45 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Compass className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{uiI18n.t("firstNovelGuide", {ns: "onboarding"})}</span>
            <span className="text-xs text-muted-foreground"><UiText namespace="onboarding" messageKey="stepsCompletedCount" values={{completedCount: (journey.completedCount), totalCount: (journey.totalCount)}} /></span>
          </div>
          <p className="mt-1 text-sm">{localizeMessage(journey.headlineUiMessage, journey.headline)}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <FirstNovelAction action={journey.primaryAction} />
        <Link to="/help" className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">{uiI18n.t("journeyFullRoute", {ns: "onboarding"})}</Link>
      </div>
    </section>
  );
}
