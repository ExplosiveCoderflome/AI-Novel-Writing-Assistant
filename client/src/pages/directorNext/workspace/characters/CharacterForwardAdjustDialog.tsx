import {characterForwardFieldLabels} from "./presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {CharacterRenameDialog} from "./renaming";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { characterForwardFieldNames, type CharacterForwardPreview } from "@ai-novel/shared/types/characterForwardAdjustment";
import { getCharacterForwardPreview, characterForwardPreviewKey, saveCharacterForwardAdjustment } from "@/api/characterForwardAdjustment";
import type { ApiHttpError } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";

export function CharacterForwardAdjustDialog({ novelId, character, initialPreview, onClose }: {
  novelId: string;
  character: { id: string; name: string };
  initialPreview: CharacterForwardPreview;
  onClose: () => void;
}) {
  useUiTranslation("characterRename");
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const [base, setBase] = useState(initialPreview);
  const [fields, setFields] = useState(initialPreview.fields);
  const [renaming, setRenaming] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const changed = characterForwardFieldNames.filter(field => (fields[field]?.trim() || null) !== (base.fields[field]?.trim() || null));
  const refresh = useMutation({
    mutationFn: () => getCharacterForwardPreview(novelId, character.id),
    onSuccess: next => {
      setBase(next);
      setFields(next.fields);
      save.reset();
      queryClient.setQueryData(characterForwardPreviewKey(novelId, character.id), next);
    },
  });
  const save = useMutation({
    mutationFn: () => saveCharacterForwardAdjustment(novelId, character.id, {
      effectiveFromChapterOrder: base.effectiveFromChapterOrder,
      fingerprint: base.fingerprint,
      fields: Object.fromEntries(changed.map(field => [field, fields[field]?.trim() || null])),
    }),
    onSuccess: result => {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-workspace", "character-history", novelId, character.id] }),
        queryClient.invalidateQueries({ queryKey: ["director-character-appearances", novelId] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.characterDynamicsOverview(novelId) }),
        queryClient.invalidateQueries({ queryKey: characterForwardPreviewKey(novelId, character.id) }),
      ]);
      toast.success(uiI18n.t("profileCharacterAdjustmentsSavedEffectiveFromChapter", {ns:"directorNext", order:result.effectiveFromChapterOrder}));
      onClose();
    },
  });
  const conflict = (save.error as ApiHttpError | null)?.status === 409;
  const pending = save.isPending || refresh.isPending;
  function requestClose() {
    if (pending || renaming) return;
    if (changed.length) setDiscarding(true);
    else onClose();
  }

  return <Dialog open onOpenChange={open => { if (!open) requestClose(); }}>
    <AppDialogContent title={uiI18n.t("profileAdjust", {ns: "directorNext", name: uiTextValue((character.name), "template")})} description={uiI18n.t("profileUpdateThisCharacterSStateGoalsOrGrowth", {ns: "directorNext"})}
      footer={discarding ? <>
        <p className="mr-auto text-sm text-muted-foreground">{uiI18n.t("closeDiscardsChangesWarning", {ns: "directorNext"})}</p>
        <Button variant="ghost" onClick={() => setDiscarding(false)}>{uiI18n.t("continueEditingButton", {ns: "directorNext"})}</Button>
        <Button variant="outline" onClick={onClose}>{uiI18n.t("profileDiscardChanges", {ns: "directorNext"})}</Button>
      </> : <>
        <Button variant="ghost" disabled={pending} onClick={requestClose}>{uiI18n.t("cancelButton", {ns: "directorNext"})}</Button>
        <Button disabled={pending || !changed.length || !!base.blockedReason || conflict} onClick={() => save.mutate()}>
          {save.isPending ? uiI18n.t("saving", {ns: "directorNext"}) : uiI18n.t("profileSaveAdjustments", {ns: "directorNext"})}
        </Button>
      </>}>
      <div className="space-y-5">
        {renaming && <CharacterRenameDialog novelId={novelId} character={character} initialMode="story" onClose={() => setRenaming(false)}
          onUpdated={async () => {
            const next = await getCharacterForwardPreview(novelId, character.id);
            setFields(previous => ({...next.fields, ...Object.fromEntries(characterForwardFieldNames.filter(field => previous[field] !== base.fields[field]).map(field => [field, previous[field]]))}));
            setBase(next);
            await queryClient.invalidateQueries({queryKey: ["directorBookWorkspace", novelId]});
          }}/>}
        <div className="flex items-center justify-between gap-3 text-sm">
          <p className="text-muted-foreground">{uiI18n.t("forwardHelp", {ns: "characterRename"})}</p>
          <Button variant="outline" disabled={pending || discarding || !!base.blockedReason} onClick={() => setRenaming(true)}>{uiI18n.t("changeName", {ns: "characterRename"})}</Button>
        </div>
        <section className="space-y-2 rounded-md bg-muted/40 p-4 text-sm">
          {base.blockedReason ? <p role="status">{base.blockedReason}</p> : <>
            <h3 className="font-medium"><UiText namespace="directorNext" messageKey="profileEffectiveFromChapter" values={{effectiveFromChapterOrder: (base.effectiveFromChapterOrder)}} /></h3>
            <p className="text-muted-foreground">{base.effectiveFromChapterOrder > 1
              ? uiI18n.t("profileChapters1AreUnaffectedSavingDoesNotRewrite", {ns: "directorNext", value1: uiTextValue((base.effectiveFromChapterOrder - 1), "template")})
              : uiI18n.t("profileSavingDoesNotRewriteTheManuscript", {ns: "directorNext"})}</p>
            {base.affectedPlans.length ? <>
              <p className="font-medium">{uiI18n.t("profileChapterPlansToReviewAfterSaving", {ns: "directorNext"})}</p>
              <ul className="max-h-28 list-disc space-y-1 overflow-y-auto pl-5 text-muted-foreground">
                {base.affectedPlans.map(plan => <li key={plan.planId}><UiText namespace="directorNext" messageKey="chapterPlanHeading" values={{chapterOrder: (plan.chapterOrder), title: (plan.title)}} /></li>)}
              </ul>
            </> : <p className="text-muted-foreground">{uiI18n.t("profileNoChapterPlansNeedReview", {ns: "directorNext"})}</p>}
          </>}
        </section>
        {characterForwardFieldNames.map(field => <label key={field} className="block space-y-2 text-sm">
          <span>{characterForwardFieldLabels[field]}</span>
          <textarea className="w-full rounded-md border border-input bg-background px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            value={fields[field] ?? ""} onChange={event => setFields(previous => ({ ...previous, [field]: event.target.value }))}
            rows={field === "development" ? 4 : 2} maxLength={4000} disabled={pending || !!base.blockedReason || discarding}/>
        </label>)}
        {save.isError || refresh.isError ? <p role="alert" className="text-sm text-destructive">{refresh.error?.message ?? save.error?.message}</p> : null}
        {conflict || base.blockedReason ? <Button variant="outline" disabled={pending || discarding} onClick={() => refresh.mutate()}>
          {refresh.isPending ? uiI18n.t("profileLoadingPreview", {ns: "directorNext"}) : uiI18n.t("profileRefreshPreviewAndResetTheForm", {ns: "directorNext"})}
        </Button> : null}
      </div>
    </AppDialogContent>
  </Dialog>;
}
