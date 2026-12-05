import { presentStatus, presentationFallback } from "@/i18n/presentation/labels";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber } from "@/i18n";
import type { ChapterRuntimePackage, RuntimeStyleReview } from "@ai-novel/shared/types/chapterRuntime";
import type { AuditReport, ReplanRecommendation, ReplanResult, StoryPlan, StoryStateSnapshot } from "@ai-novel/shared/types/novel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buildReplanRecommendationFromAuditReports } from "../../../chapterPlanning.shared";

function parseStringArray(value: string | null | undefined): string[] {
  if (!value?.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.map((item) => String(item ?? "").trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

function buildPlanView(runtimePackage: ChapterRuntimePackage | null, chapterPlan: StoryPlan | null | undefined) {
  if (runtimePackage?.context.plan) {
    return runtimePackage.context.plan;
  }
  if (!chapterPlan) {
    return null;
  }
  return {
    id: chapterPlan.id,
    chapterId: chapterPlan.chapterId ?? null,
    planRole: chapterPlan.planRole ?? null,
    phaseLabel: chapterPlan.phaseLabel ?? null,
    title: chapterPlan.title,
    objective: chapterPlan.objective,
    participants: parseStringArray(chapterPlan.participantsJson),
    reveals: parseStringArray(chapterPlan.revealsJson),
    riskNotes: parseStringArray(chapterPlan.riskNotesJson),
    mustAdvance: parseStringArray(chapterPlan.mustAdvanceJson),
    mustPreserve: parseStringArray(chapterPlan.mustPreserveJson),
    sourceIssueIds: parseStringArray(chapterPlan.sourceIssueIdsJson),
    replannedFromPlanId: chapterPlan.replannedFromPlanId ?? null,
    hookTarget: chapterPlan.hookTarget ?? null,
    rawPlanJson: chapterPlan.rawPlanJson ?? null,
    scenes: chapterPlan.scenes ?? [],
    createdAt: chapterPlan.createdAt,
    updatedAt: chapterPlan.updatedAt,
  };
}

function buildStateView(runtimePackage: ChapterRuntimePackage | null, stateSnapshot: StoryStateSnapshot | null | undefined) {
  if (runtimePackage?.context.stateSnapshot) {
    return runtimePackage.context.stateSnapshot;
  }
  if (!stateSnapshot) {
    return null;
  }
  return stateSnapshot;
}

function buildOpenConflictView(runtimePackage: ChapterRuntimePackage | null) {
  return runtimePackage?.context.openConflicts ?? [];
}

function buildAuditView(runtimePackage: ChapterRuntimePackage | null, auditReports: AuditReport[] | undefined) {
  if (runtimePackage?.audit) {
    return runtimePackage.audit;
  }
  const reports = auditReports ?? [];
  const openIssues = reports.flatMap((report) => report.issues).filter((issue) => issue.status === "open");
  const reportScores = reports
    .map((report) => report.overallScore ?? null)
    .filter((score): score is number => typeof score === "number");
  const overall = reportScores.length > 0
    ? Math.round(reportScores.reduce((sum, score) => sum + score, 0) / reportScores.length)
    : 0;
  return {
    score: {
      coherence: overall,
      repetition: overall,
      pacing: overall,
      voice: overall,
      engagement: overall,
      overall,
    },
    reports,
    openIssues,
    hasBlockingIssues: openIssues.some((issue) => issue.severity === "high" || issue.severity === "critical"),
  };
}

function buildReplanSummary(
  runtimePackage: ChapterRuntimePackage | null,
  auditReports: AuditReport[] | undefined,
  replanRecommendation?: ReplanRecommendation | null,
) {
  if (runtimePackage?.replanRecommendation) {
    return runtimePackage.replanRecommendation;
  }
  if (replanRecommendation) {
    return replanRecommendation;
  }
  return buildReplanRecommendationFromAuditReports(auditReports);
}

function buildTriggerLabel(triggerType: string): string {
  switch (triggerType) {
    case "manual":
      return uiI18n.t("presentation.manual", {ns: "novelChapterExecution"});
    case "auto_milestone":
      return uiI18n.t("presentation.automaticMilestone", {ns: "novelChapterExecution"});
    case "before_pipeline":
      return uiI18n.t("presentation.beforeBatchExecution", {ns: "novelChapterExecution"});
    default:
      return presentationFallback("stage");
  }
}

function buildWordControlModeLabel(mode: "prompt_only" | "balanced" | "hybrid" | string): string {
  switch (mode) {
    case "prompt_only":
      return uiI18n.t("presentation.naturalWritingFirst", {ns: "novelChapterExecution"});
    case "balanced":
      return uiI18n.t("presentation.standardLengthControl", {ns: "novelChapterExecution"});
    case "hybrid":
      return uiI18n.t("presentation.hybridLengthControl", {ns: "novelChapterExecution"});
    default:
      return presentationFallback("status");
  }
}

function formatVariance(value: number): string {
  const percentage = Math.round(value * 100);
  return formatNumber(percentage===0?0:percentage/100,{style:"percent",maximumFractionDigits:0,signDisplay:"exceptZero"});
}

function SeverityBadge({ severity }: { severity: string }) {
  useUiTranslation("novelChapterExecution");
  const variant = severity === "critical" || severity === "high" ? "default" : "secondary";
  return <Badge variant={variant}>{Object.hasOwn(EXECUTION_SEVERITY_KEYS,severity)?uiI18n.t(EXECUTION_SEVERITY_KEYS[severity],{ns:"novelChapterExecution"}):presentationFallback("status")}</Badge>;
}

const EXECUTION_SEVERITY_KEYS:Record<string,"presentation.critical"|"presentation.high"|"presentation.medium"|"presentation.low">={critical:"presentation.critical",high:"presentation.high",medium:"presentation.medium",low:"presentation.low"};

export function ChapterRuntimeLengthCard(props: {
  runtimePackage: ChapterRuntimePackage | null;
}) {
  useUiTranslation("novelChapterExecution");
  const lengthControl = props.runtimePackage?.lengthControl ?? null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{uiI18n.t("lengthControlAndExecutionHistory", {ns: "novelChapterExecution"})}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {lengthControl ? (
          <>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">{uiI18n.t("controlMode", {ns: "novelChapterExecution"})}</div>
                <div className="mt-1 font-medium">{buildWordControlModeLabel(lengthControl.wordControlMode)}</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {lengthControl.closingPhaseTriggered ? uiI18n.t("inTheClosingPhase", {ns: "novelChapterExecution"}) : uiI18n.t("writingNormally", {ns: "novelChapterExecution"})}
                </div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">{uiI18n.t("targetAndResult", {ns: "novelChapterExecution"})}</div>
                <div className="mt-1 font-medium"><UiText namespace="novelChapterExecution" messageKey="characters2" values={{finalWordCount: (lengthControl.finalWordCount), targetWordCount: (lengthControl.targetWordCount)}} /></div>
                <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="variance" values={{value1: (formatVariance(lengthControl.variance))}} /></div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">{uiI18n.t("lengthBudget", {ns: "novelChapterExecution"})}</div>
                <div className="mt-1 font-medium"><UiText namespace="novelChapterExecution" messageKey="characters3" values={{softMinWordCount: (lengthControl.softMinWordCount), softMaxWordCount: (lengthControl.softMaxWordCount)}} /></div>
                <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="hardLimitCharacters" values={{hardMaxWordCount: (lengthControl.hardMaxWordCount)}} /></div>
              </div>
              <div className="rounded-md border p-3">
                <div className="text-xs text-muted-foreground">{uiI18n.t("executionSignals", {ns: "novelChapterExecution"})}</div>
                <div className="mt-1 font-medium"><UiText namespace="novelChapterExecution" messageKey="hardStops" values={{hardStopsTriggered: (lengthControl.hardStopsTriggered)}} /></div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {uiI18n.t("presentation.sceneProgress",{ns:"novelChapterExecution",generated:lengthControl.generatedSceneCount,planned:lengthControl.plannedSceneCount})}
                </div>
              </div>
            </div>

            <div className="rounded-md border p-3 text-xs text-muted-foreground">
              <div className="font-medium text-foreground">{uiI18n.t("lengthAdjustmentHistory", {ns: "novelChapterExecution"})}</div>
              <div className="mt-1">
                {lengthControl.lengthRepairPath.length > 0
                  ? lengthControl.lengthRepairPath.join(" -> ")
                  : uiI18n.t("noAdditionalLengthAdjustmentWasNeeded", {ns: "novelChapterExecution"})}
              </div>
              <div className="mt-1">
                {lengthControl.overlengthRepairApplied ? uiI18n.t("theTextWasShortenedToFitTheLengthLimit", {ns: "novelChapterExecution"}) : uiI18n.t("noShorteningWasNeeded", {ns: "novelChapterExecution"})}
              </div>
            </div>

            {lengthControl.sceneResults.length > 0 ? (
              <div className="space-y-2">
                {lengthControl.sceneResults.map((scene, index) => (
                  <div key={`${scene.sceneIndex}-${index}`} className="rounded-md border p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">{uiI18n.t("presentation.sceneNumber",{ns:"novelChapterExecution",index:scene.sceneIndex})}</Badge>
                      <Badge variant="secondary"><UiText namespace="novelChapterExecution" messageKey="characters4" values={{actualWordCount: (scene.actualWordCount)}} /></Badge>
                      <Badge variant="outline">{buildWordControlModeLabel(scene.wordControlMode)}</Badge>
                      <Badge variant={scene.sceneStatus === "compressed" ? "default" : "outline"}>{scene.sceneStatus === "compressed"?uiI18n.t("presentation.compressed",{ns:"novelChapterExecution"}):presentStatus(scene.sceneStatus)}</Badge>
                    </div>
                    <div className="mt-2 text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="roundsHardStops" values={{roundCount: (scene.roundCount), hardStopCount: (scene.hardStopCount), value3: (scene.closingPhaseTriggered ? uiI18n.t("closingPhaseControlIncluded", {ns: "novelChapterExecution"}) : "")}} /></div>
                    {scene.roundResults.length > 0 ? (
                      <div className="mt-2 space-y-1 rounded-md border bg-muted/15 p-2">
                        {scene.roundResults.map((round) => (
                          <div key={`${scene.sceneIndex}-${round.roundIndex}`} className="text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="roundSuggestedCharactersActualCharacters" values={{roundIndex: (round.roundIndex), value2: (round.suggestedWordCount ?? "-"), actualWordCount: (round.actualWordCount), value4: (round.isFinalRound ? uiI18n.t("finalRound", {ns: "novelChapterExecution"}) : uiI18n.t("intermediateRound", {ns: "novelChapterExecution"})), value5: (round.hardStopTriggered ? uiI18n.t("hardStopReached", {ns: "novelChapterExecution"}) : uiI18n.t("endedNaturally", {ns: "novelChapterExecution"})), value6: (round.trimmedAtSentenceBoundary ? uiI18n.t("stoppedAtASentenceBoundary", {ns: "novelChapterExecution"}) : "")}} /></div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <div className="text-muted-foreground">{uiI18n.t("generateThisChapterToSeeHowItsLengthBudget", {ns: "novelChapterExecution"})}</div>
        )}
      </CardContent>
    </Card>
  );
}

export function ChapterRuntimeContextCard(props: {
  runtimePackage: ChapterRuntimePackage | null;
  chapterPlan?: StoryPlan | null;
  stateSnapshot?: StoryStateSnapshot | null;
}) {
  useUiTranslation("novelChapterExecution");
  const plan = buildPlanView(props.runtimePackage, props.chapterPlan);
  const stateSnapshot = buildStateView(props.runtimePackage, props.stateSnapshot);
  const openConflicts = buildOpenConflictView(props.runtimePackage);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{uiI18n.t("chapterGoalAndContext", {ns: "novelChapterExecution"})}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="space-y-1">
          <div className="font-medium">{uiI18n.t("chapterPlan", {ns: "novelChapterExecution"})}</div>
          {plan ? (
            <>
              <div className="text-muted-foreground">{plan.title}</div>
              <div>{plan.objective}</div>
              {(plan.planRole || plan.phaseLabel) ? (
                <div className="text-xs text-muted-foreground">
                  {[plan.planRole ? uiI18n.t("presentation.planRole",{ns:"novelChapterExecution",role:plan.planRole}) : "", plan.phaseLabel ? uiI18n.t("presentation.planPhase",{ns:"novelChapterExecution",phase:plan.phaseLabel}) : ""].filter(Boolean).join(" | ")}
                </div>
              ) : null}
              {plan.participants.length > 0 ? (
                <div className="text-xs text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="characters5" values={{value1: (plan.participants.join("、"))}} /></div>
              ) : null}
              {plan.mustAdvance.length > 0 ? (
                <div className="text-xs text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="mustAdvance" values={{value1: (plan.mustAdvance.join("；"))}} /></div>
              ) : null}
              {plan.mustPreserve.length > 0 ? (
                <div className="text-xs text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="mustPreserve" values={{value1: (plan.mustPreserve.join("；"))}} /></div>
              ) : null}
              {plan.replannedFromPlanId ? (
                <div className="text-xs text-muted-foreground">{uiI18n.t("thisChapterSPlanWasRevised", {ns: "novelChapterExecution"})}</div>
              ) : null}
              {plan.sourceIssueIds.length > 0 ? (
                <div className="text-xs text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="openReviewIssuesConsidered" values={{length: (plan.sourceIssueIds.length)}} /></div>
              ) : null}
              {plan.scenes.length > 0 ? (
                <div className="space-y-1 rounded-md border p-2 text-xs">
                  {plan.scenes.slice(0, 4).map((scene) => (
                    <div key={scene.id}>
                      <div className="font-medium">{scene.sortOrder}. {scene.title}</div>
                      <div className="text-muted-foreground">
                        {[scene.objective, scene.conflict, scene.reveal, scene.emotionBeat].filter(Boolean).join(" | ") || uiI18n.t("noAdditionalDetails", {ns: "novelChapterExecution"})}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <div className="text-muted-foreground">{uiI18n.t("noChapterPlanIsAvailable", {ns: "novelChapterExecution"})}</div>
          )}
        </div>

        <div className="space-y-1">
          <div className="font-medium">{uiI18n.t("stateSnapshot", {ns: "novelChapterExecution"})}</div>
          {stateSnapshot ? (
            <>
              <div>{stateSnapshot.summary || uiI18n.t("noSummary", {ns: "novelChapterExecution"})}</div>
              {stateSnapshot.characterStates.length > 0 ? (
                <div className="rounded-md border p-2 text-xs">
                  {stateSnapshot.characterStates.slice(0, 4).map((item) => (
                    <div key={item.characterId} className="text-muted-foreground">
                      {item.summary || item.emotion || item.currentGoal || presentationFallback("item")}
                    </div>
                  ))}
                </div>
              ) : null}
              {stateSnapshot.informationStates.length > 0 ? (
                <div className="text-xs text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="knowledgeState" values={{value1: (stateSnapshot.informationStates.slice(0, 3).map((item) => item.fact).join("；"))}} /></div>
              ) : null}
            </>
          ) : (
            <div className="text-muted-foreground">{uiI18n.t("noStateSnapshotIsAvailable", {ns: "novelChapterExecution"})}</div>
          )}
        </div>

        <div className="space-y-1">
          <div className="font-medium">{uiI18n.t("activeConflicts", {ns: "novelChapterExecution"})}</div>
          {openConflicts.length > 0 ? (
            <div className="space-y-2">
              {openConflicts.slice(0, 4).map((item) => (
                <div key={item.id} className="rounded-md border p-2 text-xs">
                  <div className="mb-1 flex items-center gap-2">
                    <SeverityBadge severity={item.severity} />
                    <span className="font-medium">{item.title}</span>
                  </div>
                  <div>{item.summary}</div>
                  {typeof item.lastSeenChapterOrder === "number" ? (
                    <div className="mt-1 text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="lastSeenInChapter" values={{lastSeenChapterOrder: (item.lastSeenChapterOrder)}} /></div>
                  ) : null}
                  {item.resolutionHint ? (
                    <div className="mt-1 text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="suggestion" values={{resolutionHint: (item.resolutionHint)}} /></div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-muted-foreground">{uiI18n.t("noActiveConflicts", {ns: "novelChapterExecution"})}</div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function ChapterRuntimeAuditCard(props: {
  runtimePackage: ChapterRuntimePackage | null;
  auditReports?: AuditReport[];
  replanRecommendation?: ReplanRecommendation | null;
  onReplan?: () => void;
  isReplanning?: boolean;
  lastReplanResult?: ReplanResult | null;
}) {
  useUiTranslation("novelChapterExecution");
  const audit = buildAuditView(props.runtimePackage, props.auditReports);
  const scoreAvailable = props.runtimePackage
    ? props.runtimePackage.meta?.scoreAvailable !== false && !props.runtimePackage.meta?.riskTags?.includes("acceptance_gate_unavailable")
    : (props.auditReports ?? []).some(report => typeof report.overallScore === "number");
  const replanSummary = buildReplanSummary(
    props.runtimePackage,
    props.auditReports,
    props.replanRecommendation,
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{uiI18n.t("issuesAndRevisionSuggestions", {ns: "novelChapterExecution"})}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex items-center gap-2">
          <div className="font-medium">{scoreAvailable ? uiI18n.t("overallScore", {ns: "novelChapterExecution", overall: uiTextValue((audit.score.overall), "template")}) : uiI18n.t("reviewIncompleteNoScoreAvailable", {ns: "novelChapterExecution"})}</div>
          <Badge variant={audit.hasBlockingIssues ? "default" : "outline"}>
            {audit.hasBlockingIssues ? uiI18n.t("needsAttention", {ns: "novelChapterExecution"}) : uiI18n.t("readyToContinue", {ns: "novelChapterExecution"})}
          </Badge>
        </div>
        <div className="text-xs text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="reviewReportsOpenIssues" values={{length: (audit.reports.length), length2: (audit.openIssues.length)}} /></div>
        {replanSummary ? (
          <div className="rounded-md border p-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="font-medium"><UiText namespace="novelChapterExecution" messageKey="upcomingChapterPlans" values={{value1: (replanSummary.recommended ? uiI18n.t("adjustmentRecommended", {ns: "novelChapterExecution"}) : uiI18n.t("noAdjustmentForNow", {ns: "novelChapterExecution"}))}} /></div>
              {typeof props.onReplan === "function" ? (
                <Button
                  size="sm"
                  variant={replanSummary.recommended ? "default" : "outline"}
                  onClick={props.onReplan}
                  disabled={props.isReplanning}
                >
                  {props.isReplanning ? uiI18n.t("adjusting", {ns: "novelChapterExecution"}) : replanSummary.recommended ? uiI18n.t("reviseUpcomingPlans", {ns: "novelChapterExecution"}) : uiI18n.t("viewPlanRevisions", {ns: "novelChapterExecution"})}
                </Button>
              ) : null}
            </div>
            <div className="text-muted-foreground">{replanSummary.reason}</div>
            {replanSummary.blockingIssueIds.length > 0 ? (
              <div className="mt-1 text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="highRiskIssues" values={{length: (replanSummary.blockingIssueIds.length)}} /></div>
            ) : null}
          </div>
        ) : null}
        {props.lastReplanResult ? (
          <div className="rounded-md border bg-muted/20 p-2 text-xs">
            <div className="font-medium">{uiI18n.t("latestPlanRevision", {ns: "novelChapterExecution"})}</div>
            <div className="mt-1 text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="affectedChapters" values={{value1: (props.lastReplanResult.affectedChapterOrders.join(", ") || uiI18n.t("none", {ns: "novelChapterExecution"}))}} /></div>
            <div className="text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="revisionWindowTrigger" values={{windowSize: (props.lastReplanResult.windowSize), value2: (buildTriggerLabel(props.lastReplanResult.triggerType))}} /></div>
            {props.lastReplanResult.sourceIssueIds.length > 0 ? (
              <div className="text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="sourceIssues" values={{length: (props.lastReplanResult.sourceIssueIds.length)}} /></div>
            ) : null}
          </div>
        ) : null}
        {audit.openIssues.length > 0 ? (
          <div className="space-y-2">
            {audit.openIssues.slice(0, 6).map((issue) => (
              <div key={issue.id} className="rounded-md border p-2 text-xs">
                <div className="mb-1 flex items-center gap-2">
                  <SeverityBadge severity={issue.severity} />
                  <span className="font-medium">{presentationFallback("field")}</span>
                </div>
                <div>{issue.description}</div>
                <div className="mt-1 text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="evidence" values={{evidence: (issue.evidence)}} /></div>
                <div className="mt-1 text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="suggestion2" values={{fixSuggestion: (issue.fixSuggestion)}} /></div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-muted-foreground">{uiI18n.t("noOpenIssues", {ns: "novelChapterExecution"})}</div>
        )}
      </CardContent>
    </Card>
  );
}

export function ChapterRuntimeStyleReviewCard(props: {
  styleReview?: RuntimeStyleReview;
}) {
  useUiTranslation("novelChapterExecution");
  const review = props.styleReview;
  const report = review?.report;
  const hasExpressionWarnings = Boolean(review && !review.autoRewritten && report?.violations.length);
  const statusLabel = !review
    ? uiI18n.t("expressionWaiting", {ns: "novelChapterExecution"})
    : review.autoRewritten
      ? uiI18n.t("expressionRewritten", {ns: "novelChapterExecution"})
      : report?.violations.length
        ? uiI18n.t("expressionWarnings", {ns: "novelChapterExecution"})
        : report
          ? uiI18n.t("expressionNatural", {ns: "novelChapterExecution"})
          : uiI18n.t("expressionIncomplete", {ns: "novelChapterExecution"});

  return (
    <div className="rounded-xl bg-muted/25 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-foreground">{uiI18n.t("expressionReviewTitle", {ns: "novelChapterExecution"})}</div>
        <Badge variant={hasExpressionWarnings ? "outline" : "secondary"}>{statusLabel}</Badge>
      </div>
      {!review ? (
        <div className="mt-2 text-xs leading-6 text-muted-foreground">{uiI18n.t("expressionReviewPending", {ns: "novelChapterExecution"})}</div>
      ) : !report ? (
        <div className="mt-2 text-xs leading-6 text-muted-foreground">{uiI18n.t("expressionReviewUnavailable", {ns: "novelChapterExecution"})}</div>
      ) : (
        <>
          <div className="mt-2 text-xs leading-6 text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="expressionRiskSummary" values={{riskScore: (report.riskScore), summary: (report.summary)}} /></div>
          {report.violations.length > 0 ? (
            <div className="mt-3 space-y-2">
              {report.violations.slice(0, 6).map((violation, index) => (
                <div key={`${violation.ruleId}-${index}`} className="rounded-lg bg-background/70 p-3 text-xs">
                  <div className="font-medium text-foreground">{violation.ruleName}</div>
                  <div className="mt-1 leading-5 text-muted-foreground">{violation.reason}</div>
                  {violation.suggestion ? <div className="mt-1 leading-5 text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="expressionSuggestion" values={{suggestion: (violation.suggestion)}} /></div> : null}
                </div>
              ))}
              {report.violations.length > 6 ? (
                <div className="text-xs text-muted-foreground"><UiText namespace="novelChapterExecution" messageKey="expressionMoreNotes" values={{value1: (report.violations.length - 6)}} /></div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
