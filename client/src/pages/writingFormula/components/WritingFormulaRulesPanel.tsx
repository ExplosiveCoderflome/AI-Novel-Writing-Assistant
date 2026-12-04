import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo } from "react";
import type { AntiAiRule } from "@ai-novel/shared/types/styleEngine";
import { ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface WritingFormulaRulesPanelProps {
  antiAiRules: AntiAiRule[];
  onToggleRule: (rule: AntiAiRule, enabled: boolean) => void;
}

export default function WritingFormulaRulesPanel(props: WritingFormulaRulesPanelProps) {
  useUiTranslation("writingFormula");
  const { antiAiRules } = props;

  const enabledCount = useMemo(
    () => antiAiRules.filter((rule) => rule.enabled).length,
    [antiAiRules],
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5" />
          {uiI18n.t("antiAiRulesTitle", {ns: "writingFormula"})}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="rounded-md border bg-muted/20 p-3 text-sm"><UiText namespace="writingFormula" messageKey="enabledRules" values={{enabledCount: (enabledCount), length: (antiAiRules.length)}} /></div>
        <div className="text-sm leading-6 text-muted-foreground">{uiI18n.t("viewCreateAndAdjustAntiAiRulesInThe", {ns: "writingFormula"})}</div>
        <Button className="w-full" variant="secondary" asChild>
          <Link to="/anti-ai-rules">{uiI18n.t("openRuleCenter", {ns: "writingFormula"})}</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
