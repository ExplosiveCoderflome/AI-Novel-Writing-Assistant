import { authorFeedback, createUiMessageError } from "../../i18n/index.ts";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useState} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import type {DirectorUnknownClaimsView} from "@ai-novel/shared/types/director/unknownClaims";
import {createDirectorCommandKey, submitDirectorCommand} from "@/api/directorNext";
import {queryKeys} from "@/api/queryKeys";
import {Button} from "@/components/ui/button";

export default function UnknownClaimsRecovery({claims, runId, novelId, expectedVersion, disabled = false}: {
  claims: DirectorUnknownClaimsView; runId: string; novelId: string; expectedVersion: number; disabled?: boolean;
}) {
  useUiTranslation("directorNext");
  const [checked, setChecked] = useState(false);
  const [commandKey, setCommandKey] = useState(createDirectorCommandKey);
  const [deferred, setDeferred] = useState(false);
  const queries = useQueryClient();
  const mutation = useMutation({mutationFn: () => {
    if (!checked) throw createUiMessageError(authorFeedback("checkChapter"));
    return submitDirectorCommand({type: "resume", runId, expectedVersion, idempotencyKey: commandKey,
      resolveUnknownClaims: {chapterId: claims.chapterId}});
  }, onSuccess: async () => {
    await Promise.all([
      queries.invalidateQueries({queryKey: queryKeys.directorNext.summary(novelId)}),
      queries.invalidateQueries({queryKey: queryKeys.directorNext.detail(novelId)}),
      queries.invalidateQueries({queryKey: queryKeys.directorNext.runs(false)}),
      queries.invalidateQueries({queryKey: queryKeys.directorNext.runs(true)}),
    ]);
  }});
  const busy = disabled || mutation.isPending || mutation.isSuccess;
  if (deferred) return <section id="director-unknown-claims" className="space-y-3 py-4" role="status">
    <p className="text-xs leading-5 text-muted-foreground"><UiText namespace="directorNext" messageKey="chapterPausedProgressSaved_ca4e4a" values={{chapterOrder: (claims.chapterOrder)}} /></p>
    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setDeferred(false)}>{uiI18n.t("viewPendingStep", {ns: "directorNext"})}</Button>
  </section>;
  return <section id="director-unknown-claims" aria-labelledby="unknown-claims-title" className="scroll-mt-4 space-y-3 border-t border-border/60 py-4">
    <h3 id="unknown-claims-title" className="text-sm font-semibold"><UiText namespace="directorNext" messageKey="chapterStepPendingConfirmation" values={{chapterOrder: (claims.chapterOrder)}} /></h3>
    <p role="status" className="text-xs leading-5 text-muted-foreground">{uiI18n.t("interruptedStepResultUnsaved", {ns: "directorNext"})}</p>
    <p className="text-xs leading-5 text-muted-foreground"><UiText namespace="directorNext" messageKey="checkChapterManuscriptInstructions" values={{chapterOrder: (claims.chapterOrder)}} /></p>
    <label className="flex items-start gap-2 text-xs leading-5"><input type="checkbox" className="mt-1" checked={checked} disabled={busy}
      onChange={event => {setChecked(event.target.checked); setCommandKey(createDirectorCommandKey());}}/>{(uiI18n.t("checkedChapterManuscriptPrefix", {ns: "directorNext"}) + " ")}{claims.chapterOrder} {(" " + uiI18n.t("manuscriptCompleteSuffix", {ns: "directorNext"}))}</label>
    <Button className="w-full" disabled={busy || !checked} onClick={() => mutation.mutate()}>{mutation.isPending ? uiI18n.t("submitting", {ns: "directorNext"}) : mutation.isSuccess ? uiI18n.t("submittedResuming", {ns: "directorNext"}) : uiI18n.t("confirmAndRerunStep", {ns: "directorNext"})}</Button>
    <Button className="w-full" variant="ghost" disabled={busy} onClick={() => setDeferred(true)}>{uiI18n.t("keepPaused", {ns: "directorNext"})}</Button>
    {mutation.isError ? <p role="alert" className="text-xs text-destructive">{mutation.error.message}</p> : null}
  </section>;
}
