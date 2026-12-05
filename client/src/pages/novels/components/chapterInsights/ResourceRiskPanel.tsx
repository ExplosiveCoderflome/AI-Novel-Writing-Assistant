import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { RefreshCw } from "lucide-react";
import type { CharacterResourceLedgerItem } from "@ai-novel/shared/types/characterResource";
import type { ChapterExecutionInsightsSidebarProps } from "./chapterInsights.types";
import { getTimelineCheckLabel } from "./TimelinePanel";
import { Badge } from "@/components/ui/badge";
import {resourceStatusLabel} from "./presentation/status";
import { Button } from "@/components/ui/button";

function ResourceGroup(props: {
  title: string;
  items: CharacterResourceLedgerItem[];
  emptyText: string;
}) {
  useUiTranslation("novelChapterInsights");
  const { title, items, emptyText } = props;
  return (
    <div className="rounded-lg border border-border/70 bg-background p-3">
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      {items.length > 0 ? (
        <div className="mt-2 space-y-2">
          {items.slice(0, 4).map((item) => (
            <div key={item.id} className="rounded-md border border-border/60 bg-muted/15 p-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 text-sm font-medium">{item.name}</span>
                <Badge variant="outline">{resourceStatusLabel(item.status)}</Badge>
              </div>
              <div className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">{item.summary}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-2 text-xs leading-5 text-muted-foreground">{emptyText}</div>
      )}
    </div>
  );
}

export default function ResourceRiskPanel(props: ChapterExecutionInsightsSidebarProps) {
  useUiTranslation("novelChapterInsights");
  const {
    selectedChapter,
    chapterResourceContext,
    isLoadingChapterResourceContext = false,
    resourceWorkflowMode = "manual",
    pendingCharacterResourceProposals = [],
    onExtractChapterResources,
    isExtractingChapterResources = false,
    onConfirmCharacterResourceProposal,
    onRejectCharacterResourceProposal,
    confirmingCharacterResourceProposalId = "",
    rejectingCharacterResourceProposalId = "",
    chapterRuntimePackage,
  } = props;

  const isAutoDirectorMode = resourceWorkflowMode === "auto_director";
  const modeHint = isAutoDirectorMode
    ? uiI18n.t("presentation.aiDirectorSyncsRoutineResourceChangesAndAsksYou", {ns: "novelChapterInsights"})
    : uiI18n.t("presentation.reviewResourceChangesAfterEditingTheTextConfirmedChanges", {ns: "novelChapterInsights"});
  const openConflicts = chapterRuntimePackage?.context.openConflicts ?? [];
  const blockingIssues = chapterRuntimePackage?.audit.openIssues ?? [];
  const failureSummary = chapterRuntimePackage?.failureClassification?.summary?.trim() ?? "";
  const timelineCheck = chapterRuntimePackage?.timelineCheck ?? null;

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border/70 bg-background p-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("resourcesAndRisks", {ns: "novelChapterInsights"})}</div>
            <div className="mt-1 text-sm font-medium text-foreground">{uiI18n.t("keyChapterResourcesAndRisks", {ns: "novelChapterInsights"})}</div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">{modeHint}</div>
          </div>
          <div className="flex flex-col items-end gap-2">
            <Badge variant={isAutoDirectorMode ? "secondary" : "outline"}>{isAutoDirectorMode ? uiI18n.t("automaticSync", {ns: "novelChapterInsights"}) : uiI18n.t("manualReview", {ns: "novelChapterInsights"})}</Badge>
            {pendingCharacterResourceProposals.length > 0 ? <Badge variant="secondary">{pendingCharacterResourceProposals.length}</Badge> : null}
          </div>
        </div>
        {!isAutoDirectorMode ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onExtractChapterResources?.()}
            disabled={isExtractingChapterResources || !onExtractChapterResources}
            className="mt-3 w-full justify-center gap-2"
          >
            <RefreshCw className={isExtractingChapterResources ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            {isExtractingChapterResources ? uiI18n.t("reviewing", {ns: "novelChapterInsights"}) : uiI18n.t("reviewChapterResources", {ns: "novelChapterInsights"})}
          </Button>
        ) : null}
      </div>

      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-1">
        <div className="rounded-xl border border-border/70 bg-background p-3">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("riskSummary", {ns: "novelChapterInsights"})}</div>
          <div className="mt-2 space-y-2 text-xs leading-5 text-muted-foreground">
            <div className="flex items-center justify-between gap-2">
              <span>{uiI18n.t("failureClassification", {ns: "novelChapterInsights"})}</span>
              <span className="font-medium text-foreground">{failureSummary || uiI18n.t("none", {ns: "novelChapterInsights"})}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>{uiI18n.t("openConflicts", {ns: "novelChapterInsights"})}</span>
              <span className="font-medium text-foreground">{openConflicts.length}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>{uiI18n.t("blockingIssues", {ns: "novelChapterInsights"})}</span>
              <span className="font-medium text-foreground">{blockingIssues.length}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>{uiI18n.t("timeline", {ns: "novelChapterInsights"})}</span>
              <span className="font-medium text-foreground">{timelineCheck ? getTimelineCheckLabel(timelineCheck.status) : uiI18n.t("notChecked", {ns: "novelChapterInsights"})}</span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border/70 bg-background p-3">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("currentChapter", {ns: "novelChapterInsights"})}</div>
          <div className="mt-2 text-sm font-medium text-foreground">
            {selectedChapter ? uiI18n.t("chapter", {ns: "novelChapterInsights", order: uiTextValue((selectedChapter.order), "template"), value2: uiTextValue((selectedChapter.title || uiI18n.t("untitledChapter", {ns: "novelChapterInsights"})), "template")}) : uiI18n.t("noChapterSelected2", {ns: "novelChapterInsights"})}
          </div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">
            {chapterResourceContext?.summary ?? uiI18n.t("selectAChapterToSeeWhichResourcesAreAvailable", {ns: "novelChapterInsights"})}
          </div>
        </div>
      </div>

      {isLoadingChapterResourceContext ? (
        <div className="rounded-xl border border-dashed border-border/70 bg-muted/10 p-3 text-xs leading-6 text-muted-foreground">{uiI18n.t("loadingResourceConstraints", {ns: "novelChapterInsights"})}</div>
      ) : null}

      <div className="space-y-3">
        <ResourceGroup title={uiI18n.t("availableResources", {ns: "novelChapterInsights"})} items={chapterResourceContext?.availableItems ?? []} emptyText={uiI18n.t("noAvailableResourcesNeedSpecialAttention", {ns: "novelChapterInsights"})} />
        <ResourceGroup title={uiI18n.t("setupNeeded", {ns: "novelChapterInsights"})} items={chapterResourceContext?.setupNeededItems ?? []} emptyText={uiI18n.t("noResourcesNeedSetupFirst", {ns: "novelChapterInsights"})} />
        <ResourceGroup title={uiI18n.t("notAvailableForUse", {ns: "novelChapterInsights"})} items={chapterResourceContext?.blockedItems ?? []} emptyText={uiI18n.t("noKeyResourcesHaveBeenConsumedLostOrDestroyed", {ns: "novelChapterInsights"})} />
        <ResourceGroup title={uiI18n.t("recordedHighRiskResources", {ns: "novelChapterInsights"})} items={chapterResourceContext?.highRiskCommittedItems ?? []} emptyText={uiI18n.t("noRecordedHighRiskResourcesRequireCaution", {ns: "novelChapterInsights"})} />

        {pendingCharacterResourceProposals.length > 0 ? (
          <div className="space-y-2 rounded-lg border border-border/70 bg-muted/10 p-3">
            <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("resourceChangesToReview", {ns: "novelChapterInsights"})}</div>
            {pendingCharacterResourceProposals.slice(0, 2).map((proposal) => (
              <div key={proposal.id} className="space-y-2 rounded-md border border-border/70 bg-background p-2">
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1 text-sm font-medium leading-5">{proposal.summary}</div>
                  <Badge variant="outline">{proposal.sourceType === "chapter_background_sync" ? uiI18n.t("foundByAutomaticSync", {ns: "novelChapterInsights"}) : uiI18n.t("foundByManualReview", {ns: "novelChapterInsights"})}</Badge>
                </div>
                {proposal.evidence[0] ? <div className="line-clamp-2 text-[11px] leading-5 text-muted-foreground"><UiText namespace="novelChapterInsights" messageKey="evidence" values={{value1: (proposal.evidence[0])}} /></div> : null}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => onConfirmCharacterResourceProposal?.(proposal.id)} disabled={confirmingCharacterResourceProposalId === proposal.id}>
                    {confirmingCharacterResourceProposalId === proposal.id ? uiI18n.t("confirming", {ns: "novelChapterInsights"}) : uiI18n.t("confirm", {ns: "novelChapterInsights"})}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onRejectCharacterResourceProposal?.(proposal.id)}
                    disabled={rejectingCharacterResourceProposalId === proposal.id}
                  >
                    {rejectingCharacterResourceProposalId === proposal.id ? uiI18n.t("processing", {ns: "novelChapterInsights"}) : uiI18n.t("ignore", {ns: "novelChapterInsights"})}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
