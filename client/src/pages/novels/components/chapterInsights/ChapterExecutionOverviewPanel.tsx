import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber, formatDateTime } from "@/i18n";
import { Link } from "react-router-dom";
import type { ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import type { Chapter, StoryPlan } from "@ai-novel/shared/types/novel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { chapterStatusLabel, generationStateLabel, resolveDisplayedChapterStatus } from "../chapterExecution.shared";

interface ChapterExecutionOverviewPanelProps {
  selectedChapter?: Chapter;
  chapterPlan?: StoryPlan | null;
  chapterQualityReport?: {
    coherence: number;
    repetition: number;
    pacing: number;
    voice: number;
    engagement: number;
    overall: number;
    issues?: string | null;
  } | null;
  chapterRuntimePackage?: ChapterRuntimePackage | null;
  reviewResult?: {
    issues?: Array<{ category: string; fixSuggestion: string }>;
  } | null;
  openAuditIssues?: Array<{ id: string; auditType: string; fixSuggestion: string }>;
}

function getQualityBadgeVariant(quality: number): "default" | "outline" | "secondary" {
  if (quality >= 85) {
    return "default";
  }
  if (quality >= 70) {
    return "outline";
  }
  return "secondary";
}

function OverviewStat(props: { label: string; value: string; hint?: string }) {
  useUiTranslation("novelChapterInsights");
  return (
    <div className="rounded-xl border border-border/70 bg-muted/10 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-xs text-muted-foreground">{props.label}</div>
        <div className="shrink-0 text-right text-sm font-semibold text-foreground">{props.value}</div>
      </div>
      {props.hint ? <div className="mt-1 text-xs leading-5 text-muted-foreground">{props.hint}</div> : null}
    </div>
  );
}

export default function ChapterExecutionOverviewPanel(props: ChapterExecutionOverviewPanelProps) {
  useUiTranslation("novelChapterInsights");
  const {
    selectedChapter,
    chapterPlan,
    chapterQualityReport,
    chapterRuntimePackage,
    reviewResult,
    openAuditIssues = [],
  } = props;

  if (!selectedChapter) {
    return (
      <section className="rounded-2xl border border-dashed border-border/70 bg-background p-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("selectAChapterToSeeItsStatusGoalCharacter", {ns: "novelChapterInsights"})}</section>
    );
  }

  const chapterLabel = uiI18n.t("presentation.chapterNumber",{ns:"novelChapterInsights",order:selectedChapter.order});
  const chapterTitle = selectedChapter.title || uiI18n.t("presentation.untitledChapter", {ns: "novelChapterInsights"});
  const chapterObjective = chapterPlan?.objective ?? selectedChapter.expectation ?? uiI18n.t("presentation.addAChapterPlanToDefineThisChapterS", {ns: "novelChapterInsights"});
  const runtimePackage = chapterRuntimePackage?.chapterId === selectedChapter.id ? chapterRuntimePackage : null;
  const lengthControl = runtimePackage?.lengthControl ?? null;
  const qualityOverall = chapterQualityReport?.overall ?? selectedChapter.qualityScore ?? null;
  const displayedStatus = resolveDisplayedChapterStatus(selectedChapter);
  const statusLabel = chapterStatusLabel(displayedStatus);
  const generationLabel = generationStateLabel(selectedChapter.generationState);
  const currentWordCount = runtimePackage?.draft.wordCount ?? selectedChapter.content?.trim().length ?? 0;
  const targetWordCount = selectedChapter.targetWordCount ?? null;
  const issueCount = openAuditIssues.length || reviewResult?.issues?.length || 0;
  const updatedAt = selectedChapter.updatedAt ? formatDateTime(selectedChapter.updatedAt) : uiI18n.t("presentation.none", {ns: "novelChapterInsights"});

  return (
    <section className="space-y-3 rounded-2xl border border-border/70 bg-background/95 p-4">
      <div className="flex flex-col gap-3">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{chapterLabel}</Badge>
            <Badge variant={displayedStatus === "needs_repair" ? "destructive" : displayedStatus === "pending_review" ? "secondary" : "default"}>
              {statusLabel}
            </Badge>
            {generationLabel ? <Badge variant="outline">{generationLabel}</Badge> : null}
            {typeof qualityOverall === "number" ? (
              <Badge variant={getQualityBadgeVariant(qualityOverall)}><UiText namespace="novelChapterInsights" messageKey="quality2" values={{qualityOverall: (qualityOverall)}} /></Badge>
            ) : null}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("chapterOverview2", {ns: "novelChapterInsights"})}</div>
            <div className="text-base font-semibold text-foreground">{chapterTitle}</div>
            <p className="line-clamp-6 text-sm leading-6 text-muted-foreground">
              {chapterObjective}
            </p>
          </div>
        </div>

        <Button asChild size="sm" variant="outline" className="w-full justify-center">
          <Link to={`/novels/${selectedChapter.novelId}/chapters/${selectedChapter.id}`}>{uiI18n.t("openChapterEditor", {ns: "novelChapterInsights"})}</Link>
        </Button>
      </div>

      <div className="space-y-2">
        <OverviewStat label={uiI18n.t("characterCount", {ns: "novelChapterInsights"})} value={formatNumber(currentWordCount)} hint={uiI18n.t("presentation.theLengthOfTheTextShownInTheMain", {ns: "novelChapterInsights"})} />
        <OverviewStat label={uiI18n.t("chapterGoal", {ns: "novelChapterInsights"})} value={targetWordCount ? uiI18n.t("presentation.characterCount",{ns:"novelChapterInsights",count:targetWordCount}) : uiI18n.t("presentation.notSet", {ns: "novelChapterInsights"})} hint={uiI18n.t("presentation.compareTheCurrentLengthWithThisChapterSTarget", {ns: "novelChapterInsights"})} />
        <OverviewStat label={uiI18n.t("openIssues", {ns: "novelChapterInsights"})} value={formatNumber(issueCount)} hint={uiI18n.t("presentation.reviewTheseIssuesBeforeDecidingTheNextStep", {ns: "novelChapterInsights"})} />
        <OverviewStat label={uiI18n.t("lastUpdated", {ns: "novelChapterInsights"})} value={updatedAt} hint={uiI18n.t("presentation.checkWhetherTheChapterNeedsAnotherReview", {ns: "novelChapterInsights"})} />
      </div>

      {lengthControl ? (
        <div className="space-y-2">
          <OverviewStat
            label={uiI18n.t("lengthBudget", {ns: "novelChapterInsights"})}
            value={uiI18n.t("presentation.lengthRange",{ns:"novelChapterInsights",minimum:lengthControl.softMinWordCount,maximum:lengthControl.softMaxWordCount})}
            hint={uiI18n.t("presentation.hardLimit",{ns:"novelChapterInsights",limit:lengthControl.hardMaxWordCount})}
          />
          <OverviewStat
            label={uiI18n.t("lengthControlMode", {ns: "novelChapterInsights"})}
            value={lengthControl.wordControlMode === "prompt_only" ? uiI18n.t("presentation.naturalWritingFirst", {ns: "novelChapterInsights"}) : lengthControl.wordControlMode === "balanced" ? uiI18n.t("presentation.standardLengthControl", {ns: "novelChapterInsights"}) : uiI18n.t("presentation.hybridLengthControl", {ns: "novelChapterInsights"})}
            hint={uiI18n.t("presentation.variance",{ns:"novelChapterInsights",value:formatNumber(Math.round(lengthControl.variance*100)/100,{style:"percent",maximumFractionDigits:0})})}
          />
        </div>
      ) : null}
    </section>
  );
}
