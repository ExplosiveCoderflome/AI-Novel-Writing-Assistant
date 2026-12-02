import UiText from "@/components/i18n/LocalizedText";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type { ShortStoryReferenceView } from "@ai-novel/shared/types/shortStoryReference";
import { Link } from "react-router-dom";

const referenceFields = ["structureLessons", "pacingLessons", "styleLessons", "endingLessons", "originalityConstraints"] as const;

export function ShortStoryReferenceSummary({ reference, confirmed = true }: { reference: ShortStoryReferenceView; confirmed?: boolean }) {
  const { t } = useUiTranslation(["creation", "shortStory"]);
  return (
    <section className="rounded-xl bg-muted/35 p-4 text-sm leading-6" aria-label={uiI18n.t("shortStoryReferenceBasis", {ns: "creation"})}>
      <div className="font-medium">{uiI18n.t("referenceNovelLabel", {ns: "creation"})} <Link className="text-primary underline-offset-4 hover:underline" to={`/book-analysis/${reference.analysisId}`}>{reference.sourceTitle}</Link></div>
      <p className="mt-1 text-xs text-muted-foreground"><UiText namespace="creation" messageKey="documentVersionBorrowingNote" values={{documentVersionNumber: formatNumber(reference.documentVersionNumber)}} /></p>
      <p className="mt-2">{reference.goal}</p>
      {reference.sourceState !== "available" ? <p className="mt-2 text-amber-700 dark:text-amber-400">
        {confirmed
          ? reference.sourceState === "updated" ? uiI18n.t("referenceAnalysisUpdatedNotice", {ns: "creation"}) : uiI18n.t("referenceSourceUnavailableNotice", {ns: "creation"})
          : reference.sourceState === "updated" ? uiI18n.t("referenceAnalysisUpdatedAction", {ns: "creation"}) : uiI18n.t("referenceSourceUnavailableAction", {ns: "creation"})}
      </p> : null}
      <details className="mt-3 text-muted-foreground">
        <summary className="cursor-pointer">{uiI18n.t("viewBorrowingAndConstraints", {ns: "creation"})}</summary>
        {referenceFields.map((field) => <div className="mt-3" key={field}>
          <div className="font-medium text-foreground">{t(`presentation.referenceFields.${field}`, { ns: "shortStory" })}</div>
          <ul className="list-disc pl-5">{reference[field].map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div>)}
        {reference.endingEvidence === "not_available" ? <p className="mt-2">{uiI18n.t("missingEndingEvidenceNotice", {ns: "creation"})}</p> : null}
      </details>
    </section>
  );
}
