import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Columns2,
  Feather,
  Loader2,
  RotateCcw,
  Square,
  Trash2,
} from "lucide-react";
import type {
  BookOpeningBrief,
  BookOpeningTrialPacing,
  BookOpeningTrialPov,
  BookOpeningTrialPreference,
  BookOpeningTrialScene,
  CreateBookOpeningTrialSceneInput,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import {
  BOOK_OPENING_TRIAL_LIMITS,
  BOOK_OPENING_TRIAL_PACINGS,
  BOOK_OPENING_TRIAL_POVS,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import { bookOpeningTrialStreamUrl } from "@/api/directorBookOpeningAgent";
import { AgentThinking } from "@/components/agentConversation/AgentThinking";
import { useAgentReplyPreview } from "@/components/agentConversation/useAgentReplyPreview";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

const TARGET_WORD_PRESETS = [300, 450, 600] as const;

interface BookOpeningTrialDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  brief: BookOpeningBrief;
  trialScenes: BookOpeningTrialScene[];
  adoptedTrialPreference: BookOpeningTrialPreference | null;
  reasoningEnabled: boolean;
  isCreating: boolean;
  isMutating: boolean;
  errorMessage: string | null;
  onCreateTrial: (input: Omit<CreateBookOpeningTrialSceneInput, "requestId">) => void;
  onStopTrial: (trialId: string) => void;
  onAdoptTrial: (trialId: string) => void;
  onClearAdoption: () => void;
  onDeleteTrial: (trialId: string) => void;
  onDiscardAllTrials: () => void;
  onRefreshSession: () => Promise<unknown>;
}

export function BookOpeningTrialDialog({
  open,
  onOpenChange,
  sessionId,
  brief,
  trialScenes,
  adoptedTrialPreference,
  reasoningEnabled,
  isCreating,
  isMutating,
  errorMessage,
  onCreateTrial,
  onStopTrial,
  onAdoptTrial,
  onClearAdoption,
  onDeleteTrial,
  onDiscardAllTrials,
  onRefreshSession,
}: BookOpeningTrialDialogProps) {
  useUiTranslation("directorNext");
  const [pov, setPov] = useState<BookOpeningTrialPov>("third_limited");
  const [pacing, setPacing] = useState<BookOpeningTrialPacing>("balanced");
  const [targetWords, setTargetWords] = useState<number>(BOOK_OPENING_TRIAL_LIMITS.defaultTargetWords);
  const [toneNote, setToneNote] = useState("");
  const [scenePrompt, setScenePrompt] = useState("");
  const [selectedTrialId, setSelectedTrialId] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareRightId, setCompareRightId] = useState<string | null>(null);

  const runningTrial = trialScenes.find((scene) => scene.status === "running") ?? null;
  const completedTrials = useMemo(
    () => trialScenes.filter((scene) => scene.status === "completed"),
    [trialScenes],
  );
  const latestFailedTrial = trialScenes.find((scene) => scene.status === "failed" || scene.status === "interrupted") ?? null;
  const streamUrl = open && runningTrial ? bookOpeningTrialStreamUrl(sessionId, runningTrial.id) : undefined;
  const livePreview = useAgentReplyPreview(streamUrl, runningTrial?.id, onRefreshSession);

  useEffect(() => {
    if (completedTrials.length === 0) {
      setSelectedTrialId(null);
      setCompareMode(false);
      setCompareRightId(null);
      return;
    }
    if (!selectedTrialId || !completedTrials.some((item) => item.id === selectedTrialId)) {
      const preferred = completedTrials.find((item) => item.payload.adopted) ?? completedTrials[0];
      setSelectedTrialId(preferred.id);
    }
    if (completedTrials.length < 2) {
      setCompareMode(false);
      setCompareRightId(null);
    } else if (!compareRightId || !completedTrials.some((item) => item.id === compareRightId) || compareRightId === selectedTrialId) {
      const secondary = completedTrials.find((item) => item.id !== (selectedTrialId ?? completedTrials[0].id));
      setCompareRightId(secondary?.id ?? null);
    }
  }, [completedTrials, selectedTrialId, compareRightId]);

  const selectedTrial = completedTrials.find((item) => item.id === selectedTrialId) ?? completedTrials[0] ?? null;
  const rightCompareTrial = completedTrials.find((item) => item.id === compareRightId && item.id !== selectedTrial?.id)
    ?? completedTrials.find((item) => item.id !== selectedTrial?.id)
    ?? null;

  const tonePresets = [
    uiI18n.t("bookOpeningTrialTonePreset1", { ns: "directorNext" }),
    uiI18n.t("bookOpeningTrialTonePreset2", { ns: "directorNext" }),
    uiI18n.t("bookOpeningTrialTonePreset3", { ns: "directorNext" }),
  ];

  const handleApplyParametersFromTrial = (trial: BookOpeningTrialScene) => {
    setPov(trial.payload.pov);
    setPacing(trial.payload.pacing);
    setTargetWords(trial.payload.targetWords);
    setToneNote(trial.payload.toneNote);
    setScenePrompt(trial.payload.scenePrompt);
  };

  const handleSubmit = () => {
    if (runningTrial || isCreating) return;
    onCreateTrial({
      pov,
      pacing,
      targetWords,
      toneNote: toneNote.trim() || undefined,
      scenePrompt: scenePrompt.trim() || undefined,
      writingLanguage: brief.writingLanguage,
      reasoningEnabled,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AppDialogContent
        className="max-w-4xl"
        title={uiI18n.t("bookOpeningTrialDialogTitle", { ns: "directorNext" })}
        description={uiI18n.t("bookOpeningTrialDialogDesc", { ns: "directorNext" })}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-muted-foreground">
              {adoptedTrialPreference
                ? uiI18n.t("bookOpeningTrialAdoptedBannerHint", { ns: "directorNext" })
                : brief.workingTitle
                  ? `《${brief.workingTitle}》`
                  : null}
            </div>
            <div className="flex items-center gap-2">
              {trialScenes.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={isMutating}
                  onClick={onDiscardAllTrials}
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {uiI18n.t("bookOpeningTrialDiscardAll", { ns: "directorNext" })}
                </Button>
              ) : null}
              <Button type="button" size="sm" variant="outline" onClick={() => onOpenChange(false)}>
                {uiI18n.t("common.close", { ns: "directorNext", defaultValue: "关闭" })}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-5">
          {/* Controls block */}
          <section className="space-y-4 rounded-xl bg-muted/25 p-4">
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted-foreground">
                  {uiI18n.t("bookOpeningTrialFieldPov", { ns: "directorNext" })}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {BOOK_OPENING_TRIAL_POVS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      disabled={Boolean(runningTrial) || isCreating}
                      onClick={() => setPov(option)}
                      className={pov === option
                        ? "rounded-md border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                        : "rounded-md bg-background/85 px-2.5 py-1 text-xs text-muted-foreground transition hover:bg-background hover:text-foreground"}
                    >
                      {uiI18n.t(`bookOpeningTrialPov_${option}`, { ns: "directorNext" })}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted-foreground">
                  {uiI18n.t("bookOpeningTrialFieldPacing", { ns: "directorNext" })}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {BOOK_OPENING_TRIAL_PACINGS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      disabled={Boolean(runningTrial) || isCreating}
                      onClick={() => setPacing(option)}
                      className={pacing === option
                        ? "rounded-md border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                        : "rounded-md bg-background/85 px-2.5 py-1 text-xs text-muted-foreground transition hover:bg-background hover:text-foreground"}
                    >
                      {uiI18n.t(`bookOpeningTrialPacing_${option}`, { ns: "directorNext" })}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted-foreground">
                  {uiI18n.t("bookOpeningTrialFieldTargetWords", { ns: "directorNext" })}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {TARGET_WORD_PRESETS.map((words) => (
                    <button
                      key={words}
                      type="button"
                      disabled={Boolean(runningTrial) || isCreating}
                      onClick={() => setTargetWords(words)}
                      className={targetWords === words
                        ? "rounded-md border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary tabular-nums"
                        : "rounded-md bg-background/85 px-2.5 py-1 text-xs text-muted-foreground transition hover:bg-background hover:text-foreground tabular-nums"}
                    >
                      {uiI18n.t("bookOpeningTrialTargetWordsOption", { ns: "directorNext", count: words })}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-muted-foreground">
                  {uiI18n.t("bookOpeningTrialFieldTone", { ns: "directorNext" })}
                </label>
                <Input
                  value={toneNote}
                  disabled={Boolean(runningTrial) || isCreating}
                  maxLength={BOOK_OPENING_TRIAL_LIMITS.toneNote}
                  onChange={(event) => setToneNote(event.target.value)}
                  placeholder={uiI18n.t("bookOpeningTrialTonePlaceholder", { ns: "directorNext" })}
                  className="h-9 bg-background text-xs"
                />
                <div className="flex flex-wrap gap-1.5">
                  {tonePresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={Boolean(runningTrial) || isCreating}
                      onClick={() => setToneNote(preset)}
                      className="rounded-md bg-background/80 px-2 py-0.5 text-[11px] text-muted-foreground transition hover:bg-background hover:text-foreground"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-muted-foreground">
                  {uiI18n.t("bookOpeningTrialFieldScene", { ns: "directorNext" })}
                </label>
                <Input
                  value={scenePrompt}
                  disabled={Boolean(runningTrial) || isCreating}
                  maxLength={BOOK_OPENING_TRIAL_LIMITS.scenePrompt}
                  onChange={(event) => setScenePrompt(event.target.value)}
                  placeholder={uiI18n.t("bookOpeningTrialScenePlaceholder", { ns: "directorNext" })}
                  className="h-9 bg-background text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-muted-foreground">
                {brief.toneKeywords.length > 0 ? brief.toneKeywords.slice(0, 4).join(" · ") : brief.logline.slice(0, 48)}
              </div>
              {runningTrial ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onStopTrial(runningTrial.id)}
                >
                  <Square className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {uiI18n.t("bookOpeningTrialStopCta", { ns: "directorNext" })}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={isCreating}
                  onClick={handleSubmit}
                >
                  {isCreating ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Feather className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {completedTrials.length > 0
                    ? uiI18n.t("bookOpeningTrialRetryCta", { ns: "directorNext" })
                    : uiI18n.t("bookOpeningTrialStartCta", { ns: "directorNext" })}
                </Button>
              )}
            </div>
          </section>

          {errorMessage ? (
            <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
              {errorMessage}
            </div>
          ) : null}

          {!runningTrial && latestFailedTrial?.errorMessage && completedTrials.length === 0 ? (
            <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
              {latestFailedTrial.errorMessage}
            </div>
          ) : null}

          {/* Live streaming draft while generating */}
          {runningTrial ? (
            <section className="space-y-3 rounded-xl bg-primary/[0.04] p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-primary">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>{livePreview?.stage || uiI18n.t("bookOpeningTrialRunningStatus", { ns: "directorNext" })}</span>
              </div>
              {livePreview?.thinking?.length ? (
                <AgentThinking steps={livePreview.thinking} running />
              ) : null}
              {livePreview?.text ? (
                <div className="whitespace-pre-wrap text-sm leading-7 text-foreground">
                  {livePreview.text}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* Completed trials selector & viewer */}
          {completedTrials.length === 0 && !runningTrial ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              {uiI18n.t("bookOpeningTrialEmptyHint", { ns: "directorNext" })}
            </div>
          ) : completedTrials.length > 0 ? (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {completedTrials.map((trial, index) => {
                    const isSelected = trial.id === selectedTrial?.id;
                    return (
                      <button
                        key={trial.id}
                        type="button"
                        onClick={() => setSelectedTrialId(trial.id)}
                        className={isSelected
                          ? "inline-flex items-center gap-1.5 rounded-md border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                          : "inline-flex items-center gap-1.5 rounded-md bg-muted/50 px-2.5 py-1 text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground"}
                      >
                        <span>
                          {trial.payload.sceneTitle
                            || uiI18n.t("bookOpeningTrialVersionTab", { ns: "directorNext", index: completedTrials.length - index })}
                        </span>
                        <span className="text-[11px] opacity-75 tabular-nums">
                          {uiI18n.t("bookOpeningTrialWordCount", { ns: "directorNext", words: formatNumber(trial.payload.wordCount) })}
                        </span>
                        {trial.payload.adopted ? (
                          <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {completedTrials.length >= 2 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={compareMode ? "secondary" : "ghost"}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setCompareMode((prev) => !prev)}
                  >
                    <Columns2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    {compareMode
                      ? uiI18n.t("bookOpeningTrialCompareSingle", { ns: "directorNext" })
                      : uiI18n.t("bookOpeningTrialCompareToggle", { ns: "directorNext" })}
                  </Button>
                ) : null}
              </div>

              {compareMode && selectedTrial && rightCompareTrial ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground">
                    <span>{uiI18n.t("bookOpeningTrialCompareRight", { ns: "directorNext" })}：</span>
                    <select
                      value={rightCompareTrial.id}
                      onChange={(event) => setCompareRightId(event.target.value)}
                      className="h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                    >
                      {completedTrials
                        .filter((item) => item.id !== selectedTrial.id)
                        .map((item, idx) => (
                          <option key={item.id} value={item.id}>
                            {item.payload.sceneTitle || uiI18n.t("bookOpeningTrialVersionTab", { ns: "directorNext", index: idx + 1 })}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">
                    <TrialScenePane
                      trial={selectedTrial}
                      isMutating={isMutating}
                      onAdopt={onAdoptTrial}
                      onClearAdoption={onClearAdoption}
                      onIterate={handleApplyParametersFromTrial}
                      onDelete={onDeleteTrial}
                    />
                    <TrialScenePane
                      trial={rightCompareTrial}
                      isMutating={isMutating}
                      onAdopt={onAdoptTrial}
                      onClearAdoption={onClearAdoption}
                      onIterate={handleApplyParametersFromTrial}
                      onDelete={onDeleteTrial}
                    />
                  </div>
                </div>
              ) : selectedTrial ? (
                <TrialScenePane
                  trial={selectedTrial}
                  isMutating={isMutating}
                  onAdopt={onAdoptTrial}
                  onClearAdoption={onClearAdoption}
                  onIterate={handleApplyParametersFromTrial}
                  onDelete={onDeleteTrial}
                />
              ) : null}
            </section>
          ) : null}
        </div>
      </AppDialogContent>
    </Dialog>
  );
}

function TrialScenePane({
  trial,
  isMutating,
  onAdopt,
  onClearAdoption,
  onIterate,
  onDelete,
}: {
  trial: BookOpeningTrialScene;
  isMutating: boolean;
  onAdopt: (trialId: string) => void;
  onClearAdoption: () => void;
  onIterate: (trial: BookOpeningTrialScene) => void;
  onDelete: (trialId: string) => void;
}) {
  return (
    <article className="space-y-3 rounded-xl bg-muted/20 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold text-foreground">
              {trial.payload.sceneTitle || uiI18n.t("bookOpeningTrialDialogTitle", { ns: "directorNext" })}
            </h4>
            {trial.payload.adopted ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                {uiI18n.t("bookOpeningTrialAdoptedBadge", { ns: "directorNext" })}
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="rounded bg-background/85 px-1.5 py-0.5">
              {uiI18n.t(`bookOpeningTrialPov_${trial.payload.pov}`, { ns: "directorNext" })}
            </span>
            <span className="rounded bg-background/85 px-1.5 py-0.5">
              {uiI18n.t(`bookOpeningTrialPacing_${trial.payload.pacing}`, { ns: "directorNext" })}
            </span>
            {trial.payload.toneNote ? (
              <span className="rounded bg-background/85 px-1.5 py-0.5">
                {trial.payload.toneNote}
              </span>
            ) : null}
            <span className="tabular-nums">
              {uiI18n.t("bookOpeningTrialWordCount", { ns: "directorNext", words: formatNumber(trial.payload.wordCount) })}
            </span>
          </div>
        </div>
      </div>

      <div className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-background/80 px-4 py-3 text-sm leading-7 text-foreground">
        {trial.payload.prose}
      </div>

      {(trial.payload.voiceSummary || trial.payload.pacingSummary || trial.payload.directionNote) ? (
        <div className="space-y-1.5 border-t border-border/40 pt-3 text-xs leading-5 text-muted-foreground">
          {trial.payload.voiceSummary ? (
            <div>
              <span className="font-medium text-foreground/80">
                {uiI18n.t("bookOpeningTrialVoiceLabel", { ns: "directorNext" })}：
              </span>
              {trial.payload.voiceSummary}
            </div>
          ) : null}
          {trial.payload.pacingSummary ? (
            <div>
              <span className="font-medium text-foreground/80">
                {uiI18n.t("bookOpeningTrialPacingLabel", { ns: "directorNext" })}：
              </span>
              {trial.payload.pacingSummary}
            </div>
          ) : null}
          {trial.payload.directionNote ? (
            <div>
              <span className="font-medium text-foreground/80">
                {uiI18n.t("bookOpeningTrialDirectionLabel", { ns: "directorNext" })}：
              </span>
              {trial.payload.directionNote}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {trial.payload.adopted ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isMutating}
            onClick={onClearAdoption}
          >
            {uiI18n.t("bookOpeningTrialUnadoptCta", { ns: "directorNext" })}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            disabled={isMutating}
            onClick={() => onAdopt(trial.id)}
          >
            <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            {uiI18n.t("bookOpeningTrialAdoptCta", { ns: "directorNext" })}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={isMutating}
          onClick={() => onIterate(trial)}
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          {uiI18n.t("bookOpeningTrialIterateCta", { ns: "directorNext" })}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="ml-auto text-muted-foreground hover:text-destructive"
          disabled={isMutating}
          onClick={() => onDelete(trial.id)}
        >
          <Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
          {uiI18n.t("bookOpeningTrialDeleteOne", { ns: "directorNext" })}
        </Button>
      </div>
    </article>
  );
}
