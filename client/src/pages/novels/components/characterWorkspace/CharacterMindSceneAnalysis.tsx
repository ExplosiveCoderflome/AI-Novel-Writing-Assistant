import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import type { CharacterMindSnapshot } from "@ai-novel/shared/types/characterMind";
import { Brain, ChevronDown, ChevronUp, CircleAlert, Lightbulb, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface CharacterMindSceneAnalysisProps {
  className?: string;
  characterName: string;
  mind: CharacterMindSnapshot;
}

export default function CharacterMindSceneAnalysis(props: CharacterMindSceneAnalysisProps) {
  useUiTranslation("novelCharacterWorkspace");
  const [isExpanded, setIsExpanded] = useState(false);
  return (
    <aside className={cn("min-w-0 rounded-3xl border border-border/70 bg-background p-5 shadow-sm xl:sticky xl:top-0", props.className)}>
      <div className="flex items-center gap-2 text-sm font-semibold"><Brain className="h-4 w-4 text-primary" />{uiI18n.t("characterContextAnalysis", {ns: "novelCharacterWorkspace"})}</div>
      <p className="mt-1 text-xs leading-5 text-muted-foreground"><UiText namespace="novelCharacterWorkspace" messageKey="thisAiInterpretationHelpsExplainCharacternameSResponsesAnd" values={{characterName: (props.characterName)}} /></p>

      <section className="mt-5 rounded-2xl border border-primary/15 bg-primary/[0.045] p-4">
        <div className="text-xs font-medium text-primary">{uiI18n.t("howTheySeeTheSituation", {ns: "novelCharacterWorkspace"})}</div>
        <p className="mt-2 text-sm leading-7 text-foreground">{props.mind.currentInterpretation}</p>
      </section>

      <div className="mt-4 space-y-3">
        <AnalysisItem icon={Lightbulb} title={uiI18n.t("conversationFocus", {ns: "novelCharacterWorkspace"})} value={props.mind.activePlan || props.mind.privateIntent || uiI18n.t("presentation.noStableFocus", {ns: "novelCharacterWorkspace"})} />
        <AnalysisItem icon={CircleAlert} title={uiI18n.t("possibleMisunderstandings", {ns: "novelCharacterWorkspace"})} value={props.mind.misbeliefs[0] || uiI18n.t("presentation.noClearMisunderstanding", {ns: "novelCharacterWorkspace"})} tone="warning" />
        <AnalysisItem icon={ShieldCheck} title={uiI18n.t("responseUnderPressure", {ns: "novelCharacterWorkspace"})} value={props.mind.actionTendency || uiI18n.t("presentation.noStableResponse", {ns: "novelCharacterWorkspace"})} />
      </div>

      <Button className="mt-4 w-full justify-between" size="sm" variant="ghost" onClick={() => setIsExpanded((current) => !current)}>
        {isExpanded ? uiI18n.t("collapseFullAnalysis", {ns: "novelCharacterWorkspace"}) : uiI18n.t("viewFullAnalysis", {ns: "novelCharacterWorkspace"})}
        {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </Button>
      {isExpanded ? <div className="mt-3 space-y-3 border-t border-border/60 pt-4">
        <AnalysisItem title={uiI18n.t("currentEmotionsAndStance", {ns: "novelCharacterWorkspace"})} value={props.mind.emotionalStance || uiI18n.t("presentation.noStableAssessment", {ns: "novelCharacterWorkspace"})} />
        <AnalysisItem title={uiI18n.t("whatCouldChangeTheirDecision", {ns: "novelCharacterWorkspace"})} value={props.mind.decisionTrigger || uiI18n.t("presentation.noStableAssessment", {ns: "novelCharacterWorkspace"})} />
        <AnalysisItem title={uiI18n.t("currentBeliefs", {ns: "novelCharacterWorkspace"})} value={props.mind.beliefs.join("；") || uiI18n.t("presentation.noTrackedBeliefs", {ns: "novelCharacterWorkspace"})} />
        <AnalysisItem title={uiI18n.t("evidenceForTheInterpretation", {ns: "novelCharacterWorkspace"})} value={props.mind.evidence.join("；") || uiI18n.t("presentation.noEvidence", {ns: "novelCharacterWorkspace"})} />
      </div> : null}

      <div className="mt-5 flex flex-wrap gap-2 border-t border-border/60 pt-4 text-xs text-muted-foreground">
        <Badge variant="outline"><UiText namespace="novelCharacterWorkspace" messageKey="sourceLabel" values={{value1: (props.mind.sourceType === "artifact_delta" ? uiI18n.t("changesAfterChapterFinalization", {ns: "novelCharacterWorkspace"}) : props.mind.sourceType === "bootstrap" ? uiI18n.t("characterPreparation", {ns: "novelCharacterWorkspace"}) : uiI18n.t("manualPreparation", {ns: "novelCharacterWorkspace"}))}} /></Badge>
        {typeof props.mind.confidence === "number" ? <Badge variant="outline"><UiText namespace="novelCharacterWorkspace" messageKey="confidenceValue1Number" values={{value1: (Math.round(props.mind.confidence * 100))}} /></Badge> : null}
      </div>
    </aside>
  );
}

function AnalysisItem(props: { icon?: typeof Brain; title: string; value: string; tone?: "warning" }) {
  useUiTranslation("novelCharacterWorkspace");
  const Icon = props.icon;
  return <section className="rounded-2xl border border-border/70 bg-muted/[0.16] p-3.5"><div className={`flex items-center gap-1.5 text-xs font-medium ${props.tone === "warning" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}>{Icon ? <Icon className="h-3.5 w-3.5" /> : null}{props.title}</div><p className="mt-1.5 text-sm leading-6 text-foreground">{props.value}</p></section>;
}
