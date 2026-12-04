import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { isStyleIssueRewritable, type StyleDetectionReport, type StyleProfile, type StyleRewriteGuard } from "@ai-novel/shared/types/styleEngine";
import { StyleRiskReport, StyleRewriteProtection } from "@/components/styleReview";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface WritingFormulaCleanPanelProps {
  selectedProfile: StyleProfile | null;
  detectInput: string;
  detectionReport: StyleDetectionReport | null;
  detectionPending: boolean;
  rewritePending: boolean;
  rewritePreview: string;
  rewriteGuard?: StyleRewriteGuard;
  onDetectInputChange: (value: string) => void;
  onDetect: () => void;
  onRewrite: () => void;
}

export default function WritingFormulaCleanPanel(props: WritingFormulaCleanPanelProps) {
  useUiTranslation("writingFormula");
  const {
    selectedProfile,
    detectInput,
    detectionReport,
    detectionPending,
    rewritePending,
    rewritePreview,
    onDetectInputChange,
    onDetect,
    onRewrite,
  } = props;

  const antiAiRuleNames = selectedProfile?.antiAiRules.map((rule) => rule.name) ?? [];

  return (
    <Card className="border-0 shadow-none">
      <CardHeader>
        <CardTitle>{uiI18n.t("reduceAiTone", {ns: "writingFormula"})}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {selectedProfile ? (
          <div className="rounded-2xl bg-muted/30 px-4 py-3 text-sm leading-7 text-muted-foreground"><UiText namespace="writingFormula" messageKey="analyzeAndReviseTheDraftUsingTheWritingStyle" values={{name: (selectedProfile.name)}} /></div>
        ) : (
          <div className="rounded-2xl bg-muted/30 px-4 py-3 text-sm leading-7 text-muted-foreground">{uiI18n.t("chooseAWritingStyleFromTheListBeforeAnalyzing", {ns: "writingFormula"})}</div>
        )}

        <div className="space-y-4 py-2">
          <div className="space-y-1">
            <div className="text-base font-semibold text-slate-950">{uiI18n.t("antiAiConstraintsUsedFirst", {ns: "writingFormula"})}</div>
            <div className="text-sm leading-6 text-slate-500">{uiI18n.t("linkedAntiAiRulesGuideTheAnalysisAndRevision", {ns: "writingFormula"})}</div>
          </div>
          {antiAiRuleNames.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {antiAiRuleNames.map((ruleName) => (
                <div key={`${selectedProfile?.id}-${ruleName}`} className="rounded-full bg-muted/30 px-3 py-1 text-sm text-muted-foreground">
                  {ruleName}
                </div>
              ))}
            </div>
          ) : (
            <div className="py-3 text-sm leading-6 text-muted-foreground">{uiI18n.t("thisStyleHasNoLinkedAntiAiRulesAnalysis", {ns: "writingFormula"})}</div>
          )}
        </div>

        <div className="space-y-4 py-2">
          <div className="space-y-1">
            <div className="text-base font-semibold text-slate-950">{uiI18n.t("analyzeProse", {ns: "writingFormula"})}</div>
            <div className="text-sm leading-6 text-slate-500">{uiI18n.t("pasteTheProseToReviewACompleteSceneMakes", {ns: "writingFormula"})}</div>
          </div>

          <textarea
            data-writing-formula-detect-input
            autoFocus
            className="min-h-[220px] w-full rounded-md border p-3 text-sm"
            placeholder={uiI18n.t("pasteProseToAnalyze", {ns: "writingFormula"})}
            value={detectInput}
            onChange={(event) => onDetectInputChange(event.target.value)}
          />

          <div className="flex flex-wrap gap-2">
            <Button onClick={onDetect} disabled={detectionPending || rewritePending || !selectedProfile || !detectInput.trim()}>{uiI18n.t("runAnalysis", {ns: "writingFormula"})}</Button>
            <Button variant="secondary" onClick={onRewrite} disabled={rewritePending || detectionPending || !selectedProfile || !detectInput.trim() || Boolean(detectionReport && !detectionReport.violations.some(issue => isStyleIssueRewritable(issue)))}>{uiI18n.t("previewALocalRevision", {ns: "writingFormula"})}</Button>
          </div>

          {detectionReport ? (
            <StyleRiskReport report={detectionReport} />
          ) : (
            <div className="py-3 text-sm leading-6 text-muted-foreground">{uiI18n.t("reviewExpressionIssuesEvidenceFromTheDraftAndSuggested", {ns: "writingFormula"})}</div>
          )}

          {rewritePreview ? (
            <div className="space-y-2">
              <StyleRewriteProtection guard={props.rewriteGuard} retainedOriginal={rewritePreview === detectInput} />
              <pre className="max-h-[320px] overflow-auto whitespace-pre-wrap rounded-xl bg-muted/20 p-4 text-sm">
                {rewritePreview}
              </pre>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
