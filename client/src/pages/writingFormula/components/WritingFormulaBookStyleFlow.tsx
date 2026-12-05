import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
﻿import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface WritingFormulaBookStyleFlowProps {
  novelId: string;
  novelTitle?: string;
  onOpenAdvanced: () => void;
  onOpenCreate: () => void;
}

export default function WritingFormulaBookStyleFlow(props: WritingFormulaBookStyleFlowProps) {
  useUiTranslation("writingFormula");
  const {
    novelId,
    novelTitle,
    onOpenAdvanced,
    onOpenCreate,
  } = props;
  const novelRoute = novelId ? `/novels/${novelId}/edit` : "/novels";

  return (
    <Card className="border-slate-200/80 bg-white/90 shadow-[0_20px_60px_rgba(15,23,42,0.06)]">
      <CardHeader>
        <CardTitle>{uiI18n.t("setTheNovelSDefaultWritingStyleInIts", {ns: "writingFormula"})}</CardTitle>
        <div className="text-sm leading-7 text-muted-foreground">{uiI18n.t("createTestAndOrganizeWritingStylesHereChooseThe", {ns: "writingFormula"})}</div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
          <div className="space-y-4 rounded-2xl border bg-slate-50/70 p-4">
            <div className="text-sm font-medium text-slate-900">{uiI18n.t("whereToChooseADefaultStyle", {ns: "writingFormula"})}</div>
            <div className="rounded-2xl border bg-white p-4 text-sm leading-7 text-slate-700">
              {novelId && novelTitle
                ? uiI18n.t("chooseTheDefaultWritingStyleForInTheNovel", {ns: "writingFormula", value1: uiTextValue((novelTitle ? `《${novelTitle}》` : ""), "template")})
                : uiI18n.t("openANovelSBasicInformationToChooseIts", {ns: "writingFormula"})}
            </div>
            <div className="rounded-2xl border bg-slate-950 p-4 text-white">
              <div className="text-sm font-medium">{uiI18n.t("whatEachPageDoes", {ns: "writingFormula"})}</div>
              <div className="mt-3 space-y-2 text-sm leading-7 text-slate-200">
                <div>{uiI18n.t("novelPageChooseADefaultStyleGetRecommendationsCompare", {ns: "writingFormula"})}</div>
                <div>{uiI18n.t("writingStylesOrganizeStylesWriteSamplesReduceAiTone", {ns: "writingFormula"})}</div>
              </div>
            </div>
          </div>

          <div className="space-y-4 rounded-2xl border bg-white p-4">
            <div className="text-sm font-medium text-slate-900">{uiI18n.t("nextStep", {ns: "writingFormula"})}</div>
            <div className="rounded-2xl border bg-slate-50/70 p-4 text-sm leading-7 text-slate-700">{uiI18n.t("chooseTheNovelSDefaultStyleOnItsPage", {ns: "writingFormula"})}</div>
            <div className="flex flex-wrap gap-3">
              <Button asChild type="button">
                <Link to={novelRoute}>{uiI18n.t("chooseADefaultStyleOnTheNovelPage", {ns: "writingFormula"})}</Link>
              </Button>
              <Button type="button" variant="outline" onClick={onOpenAdvanced}>{uiI18n.t("editSelectedStyle", {ns: "writingFormula"})}</Button>
              <Button type="button" variant="outline" onClick={onOpenCreate}>{uiI18n.t("createAWritingStyle", {ns: "writingFormula"})}</Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
