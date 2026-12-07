import {presentDirectorIssuePreset} from "@/lib/directorPresentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { BookOpen, GitBranch, Settings2, Sparkles } from "lucide-react";
import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import LLMSelector from "@/components/common/LLMSelector";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";
import type { NovelBasicFormState } from "../novelBasicInfo.shared";
import { findDirectorIssuePolicyPreset, type DirectorIssuePolicy } from "@ai-novel/shared/types/directorIssue";
import { AutoDirectorIssuePolicyCard } from "@/pages/settings/AutoDirectorIssuePolicyCard";

interface StageModelRunProps {
  directorVersion: "v1" | "v2";
  availableDirectorVersions: ("v1" | "v2")[];
  onDirectorVersionChange: (version: "v1" | "v2") => void;
  versionLocked?: boolean;
  basicForm: NovelBasicFormState;
  onBasicFormChange: (patch: Partial<NovelBasicFormState>) => void;
  canGenerate: boolean;
  generationDisabledReasons: string[];
  needsCarryoverAdoption?: boolean;
  onOpenCarryoverPlan?: () => void;
  directorVersionsError: boolean;
  onRetryDirectorVersions: () => void;
  isGenerating: boolean;
  onBack: () => void;
  onGenerate: () => void;
  issuePolicy?: DirectorIssuePolicy | null;
  issuePolicyLoading: boolean;
  onIssuePolicyChange: (policy: DirectorIssuePolicy) => void;
}

export default function StageModelRun({
  directorVersion,
  availableDirectorVersions,
  onDirectorVersionChange,
  versionLocked,
  basicForm,
  onBasicFormChange,
  canGenerate,
  generationDisabledReasons,
  needsCarryoverAdoption = false,
  onOpenCarryoverPlan,
  directorVersionsError,
  onRetryDirectorVersions,
  isGenerating,
  onBack,
  onGenerate,
  issuePolicy,
  issuePolicyLoading,
  onIssuePolicyChange,
}: StageModelRunProps) {
  useUiTranslation("novelSetup");
  const [issuePolicyDialogOpen, setIssuePolicyDialogOpen] = useState(false);
  const issuePolicyPreset=issuePolicy?findDirectorIssuePolicyPreset(issuePolicy):undefined;
  const issuePolicySummary = issuePolicy
    ? (issuePolicyPreset?presentDirectorIssuePreset(issuePolicyPreset,"name"):undefined) ?? uiI18n.t("presentation.customRulesForThisCreation", {ns: "novelSetup"})
    : uiI18n.t("presentation.useDefaultRules", {ns: "novelSetup"});

  return (
    <section className="mx-auto w-full max-w-5xl space-y-7 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="text-2xl font-semibold tracking-normal text-foreground">{uiI18n.t("confirmModelAndProductionSetup", {ns: "novelSetup"})}</div>
          <div className={`mt-2 max-w-2xl text-sm leading-6 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("routesAfterConfirmationAiWillSuggestTwoDirectionsFor", {ns: "novelSetup"})}</div>
        </div>
        <div className="rounded-full bg-muted/55 px-3 py-1 text-xs text-muted-foreground">{uiI18n.t("finalStepBeforeStarting", {ns: "novelSetup"})}</div>
      </div>

      <div className="space-y-6">
        <section className="space-y-2">
          <label htmlFor="opening-director-version" className="block text-sm font-medium">{uiI18n.t("directorVersionFallback", {ns: "novelSetup"})}</label>
          <select id="opening-director-version" value={directorVersion} disabled={versionLocked || isGenerating}
            onChange={event => onDirectorVersionChange(event.target.value as "v1" | "v2")}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm sm:max-w-sm">
            {availableDirectorVersions.map(version => <option key={version} value={version}>{version === "v2" ? uiI18n.t("directorV2NewDirector", {ns: "novelSetup"}) : uiI18n.t("directorV1OriginalDirector", {ns: "novelSetup"})}</option>)}
            {!availableDirectorVersions.includes(directorVersion) ? <option value={directorVersion}>{availableDirectorVersions.length ? uiI18n.t("directorDisabled", {ns: "novelSetup", value1: uiTextValue((directorVersion.toUpperCase()), "template")}) : directorVersionsError ? uiI18n.t("couldNotLoadDirectorVersions", {ns: "novelSetup"}) : uiI18n.t("loadingDirectorVersions", {ns: "novelSetup"})}</option> : null}
          </select>
          <p className="text-xs leading-5 text-muted-foreground">{directorVersion === "v2"
            ? uiI18n.t("routesWhenChoosingADirectionSelectAutomaticPreparationOr", {ns: "novelSetup"})
            : uiI18n.t("chooseTheCreativeWorkflowForThisNovelSetAutomatic", {ns: "novelSetup"})}</p>
          {versionLocked ? <p className="text-xs text-muted-foreground">{uiI18n.t("finishTheCurrentCreationTaskBeforeChoosingAnotherVersion", {ns: "novelSetup"})}</p> : null}
        </section>
        <section className="overflow-hidden rounded-2xl border border-border/70 bg-background shadow-[0_20px_55px_-45px_hsl(var(--foreground)/0.5)]">
          <div className="border-b border-border/60 bg-muted/15 px-5 py-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <GitBranch className="h-4 w-4 text-primary" />
              {uiI18n.t("howTheAutoDirectorProceeds", {ns: "novelSetup"})}</div>
          </div>
          <div className="grid gap-px bg-border/60 md:grid-cols-3">
            <div className="bg-background p-5">
              <Sparkles className="h-5 w-5 text-primary" />
              <div className="mt-3 text-sm font-semibold text-foreground">{uiI18n.t("chooseANovelDirection", {ns: "novelSetup"})}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("aiGeneratesTwoDistinctDirectionsForYouToChoose", {ns: "novelSetup"})}</div>
            </div>
            <div className="bg-background p-5">
              <BookOpen className="h-5 w-5 text-primary" />
              <div className="mt-3 text-sm font-semibold text-foreground">{uiI18n.t("routes2PrepareTheCastVolumesAndChapters", {ns: "novelSetup"})}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{directorVersion === "v2"
                ? uiI18n.t("routesWithStageByStageConfirmationAcceptChangesOr", {ns: "novelSetup"})
                : uiI18n.t("theSystemPreparesCharactersVolumeStrategyChapterPlansAnd", {ns: "novelSetup"})}</div>
            </div>
            <div className="bg-background p-5">
              <Settings2 className="h-5 w-5 text-primary" />
              <div className="mt-3 text-sm font-semibold text-foreground">{directorVersion === "v2" ? uiI18n.t("routes3ChooseChaptersToWrite", {ns: "novelSetup"}) : uiI18n.t("chooseHowToProduceTheProse", {ns: "novelSetup"})}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{directorVersion === "v2"
                ? uiI18n.t("routesReviewTheChapterRangeInTheDirectorWorkspace", {ns: "novelSetup"})
                : uiI18n.t("simpleCreationLetsAiWriteTheWholeNovelProfessional", {ns: "novelSetup"})}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-primary/10 bg-primary/[0.05] px-5 py-3 text-xs">
            <span className="font-medium text-foreground">{uiI18n.t("draftingWaitsForYourChoice", {ns: "novelSetup"})}</span>
            <span className="text-muted-foreground">{uiI18n.t("chapterProseIsNotGeneratedInAdvance", {ns: "novelSetup"})}</span>
          </div>
        </section>

        <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="text-sm font-medium text-foreground">{uiI18n.t("reviewAndReduceAiToneAfterDrafting", {ns: "novelSetup"})}</div>
            <div className={`text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("reviewEachChapterForStyleAndAiToneRisks", {ns: "novelSetup"})}</div>
          </div>
          <Switch
            aria-label={uiI18n.t("reviewAndReduceAiToneAfterDrafting", {ns: "novelSetup"})}
            checked={basicForm.postGenerationStyleReviewEnabled}
            onCheckedChange={(checked) => onBasicFormChange({ postGenerationStyleReviewEnabled: checked })}
          />
        </div>

        <details className="group rounded-2xl border border-border/70 bg-background px-5 py-4">
          <summary className="cursor-pointer list-none">
            <div className="text-sm font-medium text-foreground">{uiI18n.t("modelSettings", {ns: "novelSetup"})}</div>
            <div className={`mt-1 text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("setTheModelTemperatureAndOutputLimitForCreation", {ns: "novelSetup"})}</div>
          </summary>
          <div className="mt-4">
            <LLMSelector showParameters />
          </div>
        </details>

        <section className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-background px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-sm font-medium text-foreground">{uiI18n.t("issuePolicyForThisNovel", {ns: "novelSetup"})}</div>
            <div className={`mt-1 text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
              {issuePolicyLoading ? uiI18n.t("loadingDefaultRules", {ns: "novelSetup"}) : uiI18n.t("youCanStartWithTheseSettings", {ns: "novelSetup", issuePolicySummary: uiTextValue((issuePolicySummary), "template")})}
            </div>
          </div>
          <Button type="button" variant="outline" className="shrink-0" onClick={() => setIssuePolicyDialogOpen(true)}>
            <Settings2 className="mr-2 h-4 w-4" />
            {uiI18n.t("issuePolicyForThisNovel", {ns: "novelSetup"})}</Button>
        </section>

        <Dialog open={issuePolicyDialogOpen} onOpenChange={setIssuePolicyDialogOpen}>
          <DialogContent className="max-h-[88vh] max-w-3xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{uiI18n.t("issuePolicyForThisNovel", {ns: "novelSetup"})}</DialogTitle>
              <DialogDescription>{uiI18n.t("chooseHowThisNovelHandlesIssuesOrKeepThe", {ns: "novelSetup"})}</DialogDescription>
            </DialogHeader>
            <AutoDirectorIssuePolicyCard
              policy={issuePolicy}
              isLoading={issuePolicyLoading}
              isSaving={false}
              onSave={(policy) => {
                onIssuePolicyChange(policy);
                setIssuePolicyDialogOpen(false);
              }}
              saveButtonLabel={uiI18n.t("presentation.applyToThisNovelSCreationTask", {ns: "novelSetup"})}
            />
          </DialogContent>
        </Dialog>
      </div>

      <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-end sm:justify-between">
        <Button type="button" variant="ghost" onClick={onBack}>{uiI18n.t("backToWorldAndStyle", {ns: "novelSetup"})}</Button>
        <div className="space-y-2 sm:max-w-md sm:text-right">
          {!canGenerate && needsCarryoverAdoption && generationDisabledReasons.length === 1 && onOpenCarryoverPlan ? (
            <>
              <p id="direction-generation-disabled-reasons" role="status" className="text-sm font-medium text-amber-700 dark:text-amber-300">
                {uiI18n.t("carryoverStepRequiredHint", { ns: "novelSetup" })}
              </p>
              <Button type="button" onClick={onOpenCarryoverPlan}>
                {uiI18n.t("reviewAndAdoptCreationPlan", { ns: "novelSetup" })}
              </Button>
            </>
          ) : (
            <>
              {!canGenerate ? (
                <ul id="direction-generation-disabled-reasons" role="status" className="space-y-1 text-sm text-muted-foreground">
                  {generationDisabledReasons.map((reason) => <li key={reason}>{reason}</li>)}
                </ul>
              ) : null}
              <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                {needsCarryoverAdoption && onOpenCarryoverPlan ? (
                  <Button type="button" variant="secondary" size="sm" onClick={onOpenCarryoverPlan}>
                    {uiI18n.t("reviewAndAdoptCreationPlan", { ns: "novelSetup" })}
                  </Button>
                ) : null}
                {directorVersionsError ? (
                  <Button type="button" variant="ghost" size="sm" onClick={onRetryDirectorVersions}>{uiI18n.t("retryLoadingDirectorVersions", {ns: "novelSetup"})}</Button>
                ) : null}
                <Button type="button" onClick={onGenerate} disabled={!canGenerate}
                  aria-describedby={!canGenerate ? "direction-generation-disabled-reasons" : undefined}>
                  {isGenerating ? uiI18n.t("generatingStatus_51d362", {ns: "novelSetup"}) : uiI18n.t("generateDirections", {ns: "novelSetup"})}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
