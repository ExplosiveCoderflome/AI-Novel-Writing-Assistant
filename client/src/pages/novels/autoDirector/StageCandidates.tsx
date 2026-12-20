import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import NovelAutoDirectorCandidateBatches from "../components/NovelAutoDirectorCandidateBatches";
import NovelAutoDirectorProgressPanel from "../components/NovelAutoDirectorProgressPanel";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { getAPIKeySettings, getModelRoutes } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { useLLMStore } from "@/store/llmStore";
import { openingRetryChoices, usesOpeningRetry } from "./recovery";
import type { useAutoDirectorCreateController } from "./useAutoDirectorCreateController";
import NovelProductionExperienceHandoff from "../components/NovelProductionExperienceHandoff";
import type { CandidateSelection } from "./candidateReview/useCandidateSelection";
import { isProductionExperienceChoicePending } from "@/lib/novelRoutes";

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
  const demo = useDemoSession();
  const current = useLLMStore();
  const retryOpening = !demo && !!directorTask
    && (controller.dialogMode === "execution_failed" || directorTask.pendingManualRecovery === true)
    && usesOpeningRetry(directorTask, controller.directorVersion);
  const providers = useQuery({
    queryKey: queryKeys.settings.apiKeys, queryFn: getAPIKeySettings, enabled: retryOpening,
  });
  const routes = useQuery({
    queryKey: queryKeys.settings.modelRoutes, queryFn: getModelRoutes, enabled: retryOpening,
  });
  const available = new Set<string>((providers.data?.data ?? [])
    .filter(item => item.isConfigured && item.isActive).map(item => item.provider));
  const choices = openingRetryChoices({
    current,
    planner: routes.data?.data?.routes.find(route => route.taskType === "planner"),
    saved: directorTask,
  }, available);
  const savedDisabled = directorTask?.provider && !available.has(directorTask.provider);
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
        {retryOpening && (
          <div className="space-y-2">
            {providers.isError ? (
              <Button type="button" variant="outline" onClick={() => void providers.refetch()}>
                {t("presentation.reloadRetryProviders")}
              </Button>
            ) : !providers.isPending && (savedDisabled || !choices.length) ? (
              <p className="text-sm text-muted-foreground" role="status">{t("presentation.chooseRetryModel")}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {choices.map(({ source, provider, model }, index) => (
                <Button
                  key={source}
                  type="button"
                  variant={index === 0 ? "default" : "outline"}
                  className="h-auto max-w-full whitespace-normal break-all"
                  disabled={controller.continueMutation.isPending}
                  onClick={() => controller.continueMutation.mutate({ provider, model })}
                >
                  {t(`presentation.retryModel.${source}`)} · {provider} / {model}
                </Button>
              ))}
            </div>
          </div>
        )}
        <NovelAutoDirectorProgressPanel
          mode={controller.dialogMode}
          task={controller.directorTask}
          taskId={controller.workflowTaskId}
          titleHint={controller.pendingTitleHint}
          fallbackError={controller.executionError}
          onConfirmAndContinue={retryOpening && savedDisabled ? undefined : () => controller.continueMutation.mutate(undefined)}
          isConfirmingAndContinuing={controller.continueMutation.isPending}
          quickRetryLabel={retryOpening ? undefined : uiI18n.t("presentation.quickRetry", {ns: "novelSetup"})}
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

