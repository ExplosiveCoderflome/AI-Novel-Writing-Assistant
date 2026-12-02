import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { ShortStoryReferenceView } from "@ai-novel/shared/types/shortStoryReference";
import { Link } from "react-router-dom";

export function ShortStoryReferenceSummary({ reference, confirmed = true }: { reference: ShortStoryReferenceView; confirmed?: boolean }) {
  useUiTranslation("creation");
  return (
    <section className="rounded-xl bg-muted/35 p-4 text-sm leading-6" aria-label={uiI18n.t("shortStoryReferenceBasis", {ns: "creation"})}>
      <div className="font-medium">{uiI18n.t("referenceNovelLabel", {ns: "creation"})}<Link className="text-primary underline-offset-4 hover:underline" to={`/book-analysis/${reference.analysisId}`}>{reference.sourceTitle}</Link></div>
      <p className="mt-1 text-xs text-muted-foreground"><UiText namespace="creation" messageKey="documentVersionBorrowingNote" values={{documentVersionNumber: (reference.documentVersionNumber)}} /></p>
      <p className="mt-2">{reference.goal}</p>
      {reference.sourceState !== "available" ? <p className="mt-2 text-amber-700 dark:text-amber-400">
        {confirmed
          ? reference.sourceState === "updated" ? uiI18n.t("referenceAnalysisUpdatedNotice", {ns: "creation"}) : uiI18n.t("referenceSourceUnavailableNotice", {ns: "creation"})
          : reference.sourceState === "updated" ? uiI18n.t("referenceAnalysisUpdatedAction", {ns: "creation"}) : uiI18n.t("referenceSourceUnavailableAction", {ns: "creation"})}
      </p> : null}
      <details className="mt-3 text-muted-foreground">
        <summary className="cursor-pointer">{uiI18n.t("viewBorrowingAndConstraints", {ns: "creation"})}</summary>
        {[
          ["结构", reference.structureLessons], ["节奏", reference.pacingLessons],
          ["写法", reference.styleLessons], ["结尾兑现", reference.endingLessons], ["原创约束", reference.originalityConstraints],
        ].map(([label, items]) => <div className="mt-3" key={String(label)}>
          <div className="font-medium text-foreground">{label}</div>
          <ul className="list-disc pl-5">{(items as string[]).map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div>)}
        {reference.endingEvidence === "not_available" ? <p className="mt-2">{uiI18n.t("missingEndingEvidenceNotice", {ns: "creation"})}</p> : null}
      </details>
    </section>
  );
}
