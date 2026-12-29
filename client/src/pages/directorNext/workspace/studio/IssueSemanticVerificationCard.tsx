import type { SecondDraftIssueSemanticVerificationResult } from "@ai-novel/shared/types/novel";
import { useTranslation } from "@/i18n";

interface IssueSemanticVerificationCardProps {
  verification: SecondDraftIssueSemanticVerificationResult;
}

export function IssueSemanticVerificationCard({ verification }: IssueSemanticVerificationCardProps) {
  const { t } = useTranslation("directorNext");

  const verdictLabel = (() => {
    switch (verification.verdict) {
      case "resolved":
        return t("readerStudio.handoff.verifyVerdictResolved");
      case "partially_addressed":
        return t("readerStudio.handoff.verifyVerdictPartial");
      case "still_needs_revision":
        return t("readerStudio.handoff.verifyVerdictStillNeedsRevision");
      case "cannot_determine":
      default:
        return t("readerStudio.handoff.verifyVerdictCannotDetermine");
    }
  })();

  const verdictTone =
    verification.verdict === "resolved"
      ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
      : verification.verdict === "still_needs_revision"
        ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
        : verification.verdict === "partially_addressed"
          ? "bg-primary/12 text-primary"
          : "bg-muted text-muted-foreground";

  return (
    <div
      data-issue-semantic-verification={verification.proposalId}
      className="space-y-1.5 rounded-lg bg-muted/35 px-3 py-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-2 py-0.5 font-medium ${verdictTone}`}>
          {verdictLabel}
        </span>
        {verification.cached ? (
          <span className="rounded bg-background/80 px-2 py-0.5 text-[11px] text-muted-foreground">
            {t("readerStudio.handoff.verifyCachedTag")}
          </span>
        ) : null}
        <span className="text-[11px] text-muted-foreground">
          {t("readerStudio.handoff.verifyAdvisoryNote")}
        </span>
      </div>
      <p className="leading-5 text-foreground/90">{verification.summary}</p>
      {verification.evidenceQuote ? (
        <p className="rounded bg-background/70 px-2.5 py-1 text-[11px] leading-5 text-foreground/85">
          <span className="font-medium text-muted-foreground">
            {t("readerStudio.handoff.verifyEvidenceLabel")}
            {t("readerStudio.punctuation.colon")}
          </span>
          “{verification.evidenceQuote}”
          {!verification.evidenceQuoteVerified ? (
            <span className="ml-1.5 text-amber-700 dark:text-amber-300">
              [{t("readerStudio.handoff.verifyEvidenceUnverified")}]
            </span>
          ) : null}
        </p>
      ) : null}
      {verification.remainingGap ? (
        <p className="leading-5 text-muted-foreground">
          <span className="font-medium text-foreground/80">
            {t("readerStudio.handoff.verifyRemainingGapLabel")}
            {t("readerStudio.punctuation.colon")}
          </span>
          {verification.remainingGap}
        </p>
      ) : null}
      <p className="leading-5 text-muted-foreground">
        <span className="font-medium text-foreground/80">
          {t("readerStudio.handoff.verifyNextStepLabel")}
          {t("readerStudio.punctuation.colon")}
        </span>
        {verification.suggestedNextStep}
      </p>
    </div>
  );
}
