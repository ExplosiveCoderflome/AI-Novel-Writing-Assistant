import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useRef, useState, type ReactNode} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import type {BatchProseReview} from "@ai-novel/shared/types/director/proseReview/discussion";
import {createDirectorCommandKey, submitDirectorCommand} from "@/api/directorNext";
import {queryKeys} from "@/api/queryKeys";
import {Button} from "@/components/ui/button";
import {AppDialogContent, Dialog} from "@/components/ui/dialog";

export type PlanEditorRenderer = (input: {runId:string; expectedVersion:number; onClose:()=>void}) => ReactNode;

export interface ChapterProseApproval {planVersionId: string; approveForProse: string}

export interface BatchProseApproval {
  chapters: Array<{chapterId: string; baseHash: string}>;
  nextRange: {from: number; to: number} | null;
  blockedByCharacters?: boolean;
  onConfirmed?: () => void;
}

export default function DirectorGate({
  runId,
  novelId,
  expectedVersion,
  reviewType,
  canConfirm = true,
  renderPlanEditor,
  proseApproval,
  batchProseApproval,
}: {
  runId:string;
  novelId:string;
  expectedVersion:number;
  reviewType?:string;
  canConfirm?:boolean;
  renderPlanEditor?:PlanEditorRenderer;
  proseApproval?:ChapterProseApproval;
  batchProseApproval?:BatchProseApproval;
}) {
  useUiTranslation("directorNext");
  const queries=useQueryClient();
  const [regenerating, setRegenerating]=useState(false);
  const [guidance, setGuidance]=useState("");
  const [editing, setEditing]=useState(false);
  const batchRequestRef = useRef({body: "", key: ""});
  const editLabel = reviewType === "chapter_task_sheet" ? uiI18n.t("navigationDiscussOrEditTasksAndScenesWithAi", {ns:"directorNext"})
    : reviewType === "character_cast" ? uiI18n.t("navigationDiscussOrEditTheCastWithAi", {ns:"directorNext"}) : reviewType === "volume_strategy" ? uiI18n.t("navigationDiscussOrEditVolumeOutlinesWithAi", {ns:"directorNext"}) : undefined;
  const directBatchReview = reviewType === "chapter_batch_closed" && Boolean(batchProseApproval?.chapters.length);
  const confirmSaved = reviewType === "chapter_execution_contract" || reviewType === "chapter_batch_closed";
  const canGenerate=reviewType==="chapter_task_sheet" || reviewType==="volume_strategy";
  const hasSecondaryActions = Boolean(
    (canConfirm && editLabel && renderPlanEditor)
    || (canConfirm && !directBatchReview && confirmSaved)
    || canGenerate
    || reviewType === "chapter_execution_contract",
  );
  const chapterApproval = reviewType === "chapter_task_sheet" ? proseApproval : undefined;
  const nextRange = directBatchReview ? (batchProseApproval?.nextRange ?? null) : null;
  const nextLabel = nextRange
    ? (nextRange.from === nextRange.to
      ? uiI18n.t("proseChapter68d33e", {ns: "directorNext", from: nextRange.from})
      : uiI18n.t("proseChapters", {ns: "directorNext", from: nextRange.from, to: nextRange.to}))
    : null;
  const blockedByCharacters = Boolean(directBatchReview && batchProseApproval?.blockedByCharacters);
  const mutation=useMutation({
    mutationFn:(input:"confirm"|"confirm_after_edit"|"regenerate"|{kind:"batch_confirm"; continueWriting:boolean})=>{
      if (typeof input === "object" && input.kind === "batch_confirm" && batchProseApproval) {
        const review: BatchProseReview = {
          chapters: batchProseApproval.chapters,
          ...(input.continueWriting && batchProseApproval.nextRange ? {nextRange: batchProseApproval.nextRange} : {}),
        };
        const body = JSON.stringify(review);
        if (body !== batchRequestRef.current.body) {
          batchRequestRef.current = {body, key: createDirectorCommandKey()};
        }
        return submitDirectorCommand({
          type: "resolve_gate",
          runId,
          decision: "confirm",
          expectedVersion,
          proseReview: review,
          idempotencyKey: batchRequestRef.current.key,
        });
      }
      const decision = typeof input === "string" ? input : "confirm";
      return submitDirectorCommand({type:"resolve_gate",runId,decision,expectedVersion,idempotencyKey:createDirectorCommandKey(),
        ...(decision === "confirm" && chapterApproval ? {chapterPlanEdit: {...chapterApproval, chapters: []}} : {}),
        ...(decision==="regenerate" && canGenerate && guidance.trim() ? {guidance:guidance.trim()} : {})});
    },
    onSuccess:async(_data, variables)=>{
      setRegenerating(false);setGuidance("");
      await Promise.all([queries.invalidateQueries({queryKey:queryKeys.directorNext.summary(novelId)}),queries.invalidateQueries({queryKey:queryKeys.directorNext.detail(novelId)}),queries.invalidateQueries({queryKey:["directorBookWorkspace",novelId]})]);
      if (typeof variables === "object" && variables.kind === "batch_confirm") {
        batchProseApproval?.onConfirmed?.();
      }
    },
  });
  return <section className="space-y-3 border-t border-border/50 pt-4 pb-1">
    {canConfirm ? <>
      {directBatchReview ? <>
        <p className={`text-xs leading-5 ${blockedByCharacters ? "text-warning" : "text-muted-foreground"}`}>
          {uiI18n.t(blockedByCharacters ? "batchProseConfirmBlockedByCharacters" : "batchProseDirectConfirmHint", {ns: "directorNext"})}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={mutation.isPending || blockedByCharacters}
            onClick={() => mutation.mutate({kind: "batch_confirm", continueWriting: Boolean(nextRange)})}
          >
            {mutation.isPending
              ? uiI18n.t("proseSavingAndSyncingTheManuscript", {ns: "directorNext"})
              : nextLabel
                ? uiI18n.t("proseConfirmAndContinueWriting", {ns: "directorNext", nextLabel: uiTextValue(nextLabel, "template")})
                : uiI18n.t("proseConfirmThisManuscriptBatch", {ns: "directorNext"})}
          </Button>
          {nextRange ? (
            <Button
              variant="outline"
              size="sm"
              disabled={mutation.isPending || blockedByCharacters}
              onClick={() => mutation.mutate({kind: "batch_confirm", continueWriting: false})}
            >
              {uiI18n.t("proseConfirmThisBatchOnly", {ns: "directorNext"})}
            </Button>
          ) : null}
        </div>
      </> : <>
      <p className="text-xs leading-5 text-muted-foreground">{editLabel && renderPlanEditor ? canGenerate ? uiI18n.t("navigationReviewTheResultOnTheLeftThenConfirm5277a2", {ns:"directorNext"}) : uiI18n.t("navigationReviewTheResultOnTheLeftThenConfirme57f5c", {ns:"directorNext"}) : canGenerate ? uiI18n.t("navigationReviewTheResultOnTheLeftThenConfirm8477a4", {ns:"directorNext"}) : uiI18n.t("navigationReviewTheResultOnTheLeftThenConfirmbe6b86", {ns:"directorNext"})}</p>
      <Button disabled={mutation.isPending} onClick={()=>mutation.mutate("confirm")}>{chapterApproval ? uiI18n.t("proseConfirmThisChapterBatchAndContinueWriting", {ns: "directorNext"}) : uiI18n.t("confirmAndContinue", {ns: "directorNext"})}</Button></>}
    </> : null}
    {hasSecondaryActions ? <div className="flex flex-wrap gap-2">
      {canConfirm && editLabel && renderPlanEditor ? <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={()=>setEditing(true)}>{editLabel}</Button> : null}
      {canConfirm && !directBatchReview && confirmSaved ? <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={()=>mutation.mutate("confirm_after_edit")}>{uiI18n.t("confirmSavedChanges", {ns: "directorNext"})}</Button> : null}
      {canGenerate ? <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={()=>{mutation.reset();setRegenerating(true);}}>{uiI18n.t("regenerateThisStage", {ns: "directorNext"})}</Button>
        : reviewType==="chapter_execution_contract" ? <Button variant="ghost" size="sm" disabled={mutation.isPending} onClick={()=>mutation.mutate("regenerate")}>{uiI18n.t("resyncExecutionPlan", {ns: "directorNext"})}</Button> : null}
    </div> : null}
    {mutation.isError && !regenerating ? <p role="alert" className="text-xs text-destructive">{mutation.error.message}</p>:null}
    <Dialog open={regenerating} onOpenChange={open=>{if(!mutation.isPending)setRegenerating(open);}}>
      <AppDialogContent title={uiI18n.t("regenerateThisStage", {ns: "directorNext"})} description={uiI18n.t("regenerationGuidanceHint", {ns: "directorNext"})}
        footer={<><Button variant="ghost" disabled={mutation.isPending} onClick={()=>setRegenerating(false)}>{uiI18n.t("backToView", {ns: "directorNext"})}</Button><Button disabled={mutation.isPending} onClick={()=>mutation.mutate("regenerate")}>{mutation.isPending ? uiI18n.t("submitting", {ns: "directorNext"}) : guidance.trim() ? uiI18n.t("regenerateWithSuggestions", {ns: "directorNext"}) : uiI18n.t("regenerate", {ns: "directorNext"})}</Button></>}>
        <label className="space-y-2 text-sm"><span>{uiI18n.t("manualCorrectionSuggestions", {ns: "directorNext"})}</span><textarea className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50" value={guidance} onChange={event=>setGuidance(event.target.value)} maxLength={6000} disabled={mutation.isPending} rows={6} placeholder={uiI18n.t("correctionSuggestionExample", {ns: "directorNext"})}/></label>
        {mutation.isError ? <p role="alert" className="mt-3 text-sm text-destructive">{mutation.error.message}</p>:null}
      </AppDialogContent>
    </Dialog>
    {canConfirm && editing ? renderPlanEditor?.({runId,expectedVersion,onClose:()=>setEditing(false)}) : null}
  </section>;
}
