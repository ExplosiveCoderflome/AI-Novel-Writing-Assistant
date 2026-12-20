import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import NovelAutoDirectorCandidateBatches from "../components/NovelAutoDirectorCandidateBatches";
import NovelAutoDirectorProgressPanel from "../components/NovelAutoDirectorProgressPanel";
import { Button } from "@/components/ui/button";
import type { useAutoDirectorCreateController } from "./useAutoDirectorCreateController";
import NovelProductionExperienceHandoff from "../components/NovelProductionExperienceHandoff";
import type { CandidateSelection } from "./candidateReview/useCandidateSelection";
import { isProductionExperienceChoicePending } from "@/lib/novelRoutes";
import { OpeningRetryPanel } from "@/components/autoDirector/OpeningRetryPanel";

type AutoDirectorCreateController = ReturnType<typeof useAutoDirectorCreateController>;

interface StageCandidatesProps {
  controller: AutoDirectorCreateController;
  selection: CandidateSelection;
  isApplying: boolean;
  onRegenerateSettings: () => void;
}

export default function StageCandidates({
  controller,
  selection,
  isApplying,
  onRegenerateSettings,
}: StageCandidatesProps) {
  const { t } = useUiTranslation("novelSetup");
  const directorTask = controller.directorTask;
  const openingMode = controller.directorVersion === "v2" && (controller.runMode === "stage_review" || controller.runMode === "auto_to_ready")
    ? controller.runMode : undefined;
  if (
    directorTask
    && isProductionExperienceChoicePending(directorTask)
    && directorTask.resumeTarget?.novelId
  ) {
    return (
      <NovelProductionExperienceHandoff
        taskId={directorTask.id}
        novelId={directorTask.resumeTarget.novelId}
        novelTitle={directorTask.title}
      />
    );
  }

  if (controller.dialogMode !== "candidate_selection") {
    return (
      <section className="space-y-4">
        {controller.needsOpeningRetry && directorTask ? (
          <OpeningRetryPanel key={directorTask.id + directorTask.updatedAt} taskId={directorTask.id}
            lastError={directorTask.lastError ?? directorTask.failureDetails} />
        ) : null}
        <NovelAutoDirectorProgressPanel
          mode={controller.dialogMode}
          task={controller.directorTask}
          taskId={controller.workflowTaskId}
          titleHint={controller.pendingTitleHint}
          fallbackError={controller.executionError}
          onConfirmAndContinue={controller.isV2Opening ? undefined : () => controller.continueMutation.mutate()}
          isConfirmingAndContinuing={controller.continueMutation.isPending}
          quickRetryLabel={uiI18n.t("presentation.quickRetry", {ns: "novelSetup"})}
        />
      </section>
    );
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-4 pb-1 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold leading-9">{uiI18n.t("directionCandidates", {ns: "novelSetup"})}</h2>
          <div className="mt-1 max-w-3xl break-words text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
            {t(openingMode ? "presentation.compareWithReview" : "presentation.compareDirections")}
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0 text-muted-foreground hover:text-foreground"
          onClick={onRegenerateSettings}
        >{uiI18n.t("reviseSettings", {ns: "novelSetup"})}</Button>
      </div>
      <NovelAutoDirectorCandidateBatches
        batches={controller.batches}
        openingMode={openingMode}
        discussionKey={controller.workflowTaskId ? selection.active?.key : undefined}
        titlePatchFeedbacks={controller.titlePatchFeedbacks}
        onTitlePatchFeedbackChange={(candidateId, value) => controller.setTitlePatchFeedbacks((prev) => ({
          ...prev,
          [candidateId]: value,
        }))}
        isRefiningTitle={controller.refineTitleMutation.isPending}
        isConfirming={controller.confirmMutation.isPending}
        isApplying={isApplying}
        onApplyCandidateTitleOption={controller.applyCandidateTitleOption}
        onRefineTitle={(batchId, candidate, nextFeedback) => controller.refineTitleMutation.mutate({
          batchId,
          candidate,
          feedback: nextFeedback,
        })}
        onConfirmCandidate={controller.handleConfirmCandidate}
      />
    </section>
  );
}

