import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { isStyleIssueRewritable, type StyleDetectionReport, type StyleRewriteGuard } from "@ai-novel/shared/types/styleEngine";

const layerLabels = { surface: "句子表达", discourse: "段落衔接", narrative: "叙事建议" };

export function StyleRiskReport({ report }: { report: StyleDetectionReport }) {
  useUiTranslation("styleReview");
  return <section aria-label={uiI18n.t("styleCheckResults", {ns: "styleReview"})} className="space-y-4 text-sm">
    <div className="space-y-1">
      <div className="font-medium text-foreground"><UiText namespace="styleReview" messageKey="expressionRiskScore" values={{riskScore: (report.riskScore)}} /></div>
      <p className="leading-6 text-muted-foreground">{report.summary}</p>
    </div>
    {report.violations.length ? <div className="divide-y divide-border/40">
      {report.violations.map((issue, index) => <article key={`${issue.ruleId}-${index}`} className="space-y-2 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h4 className="font-medium text-foreground">{issue.ruleName}</h4>
          <span className="text-xs text-muted-foreground">{issue.layer ? layerLabels[issue.layer] : uiI18n.t("styleReminder", {ns: "styleReview"})} · {isStyleIssueRewritable(issue) ? uiI18n.t("locallyEditable", {ns: "styleReview"}) : uiI18n.t("suggestionsOnly", {ns: "styleReview"})}</span>
        </div>
        <p className="leading-6 text-muted-foreground">{issue.reason}</p>
        <blockquote className="whitespace-pre-wrap rounded-md bg-muted/30 px-3 py-2 leading-6 text-foreground">{issue.excerpt}</blockquote>
        <p className="leading-6 text-muted-foreground"><UiText namespace="styleReview" messageKey="suggestionLabel" values={{suggestion: (issue.suggestion)}} /></p>
        {issue.layer === "narrative" ? <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("aiDraftRevisionPlan", {ns: "styleReview"})}</p> : null}
      </article>)}
    </div> : <p className="text-muted-foreground">{uiI18n.t("noExpressionIssues", {ns: "styleReview"})}</p>}
  </section>;
}

export function StyleRewriteProtection({ guard, retainedOriginal }: { guard?: StyleRewriteGuard; retainedOriginal?: boolean }) {
  useUiTranslation("styleReview");
  const blocked = guard?.checks.filter(check => check.status === "blocked") ?? [];
  return <div role="status" className={`space-y-1 rounded-md px-3 py-2 text-sm leading-6 ${blocked.length ? "bg-amber-500/10 text-foreground" : "bg-muted/30 text-muted-foreground"}`}>
    <p className="font-medium">{retainedOriginal ? uiI18n.t("keepOriginal", {ns: "styleReview"}) : uiI18n.t("localRevisionPreview", {ns: "styleReview"})}</p>
    {blocked.map(check => <p key={check.code}>{check.reason}</p>)}
    {!blocked.length ? <p>{retainedOriginal ? uiI18n.t("noSafeReplacements", {ns: "styleReview"}) : uiI18n.t("compareToneActionsInfo", {ns: "styleReview"})}</p> : null}
    {guard?.checks.some(check => check.code === "semantic_facts" && check.status === "not_checked") && !retainedOriginal
      ? <p className="text-xs">{uiI18n.t("verifyPreviewWithSettings", {ns: "styleReview"})}</p> : null}
  </div>;
}
