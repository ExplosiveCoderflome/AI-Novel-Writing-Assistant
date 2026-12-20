import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import type {DirectorCharacterCandidatePage, DirectorCharacterCandidateReview, CharacterCandidateAction} from "@ai-novel/shared/types/director/characterCandidates";
import {getDirectorCharacterCandidates, resolveDirectorCharacterCandidates} from "@/api/directorNext";
import {Button} from "@/components/ui/button";
import {queryKeys} from "@/api/queryKeys";

export function useDirectorCharacterCandidates(runId: string, enabled: boolean) {
  return useQuery({queryKey: ["director-character-candidates", runId], enabled,
    queryFn: () => getDirectorCharacterCandidates(runId), refetchInterval: enabled ? 4000 : false});
}

interface CandidateProps {runId: string; novelId: string; proseReview?: boolean; onResolved?: () => void}

function Review({review, page, runId, novelId, proseReview, onResolved}: CandidateProps & {review: DirectorCharacterCandidateReview; page: DirectorCharacterCandidatePage}) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const pending = review.items.filter(i => i.status === "pending");
  const [choices, setChoices] = useState<Record<string, {action: CharacterCandidateAction | ""; targetId?: string}>>(() => Object.fromEntries(pending.map(i => [i.id,
    {action: i.recommendation === "defer" ? "" : i.recommendation, targetId: i.targetId ?? undefined}])));
  const mutation = useMutation({mutationFn: async () => {
    await resolveDirectorCharacterCandidates(runId, {reviewId: review.id, revision: review.revision, contentHash: review.contentHash,
      decisions: pending.map(i => ({candidateId: i.id, action: choices[i.id].action as CharacterCandidateAction, targetId: choices[i.id].targetId}))});
  }, onSuccess: async () => {
    await Promise.all([
      queryClient.invalidateQueries({queryKey: ["director-character-candidates", runId]}),
      queryClient.invalidateQueries({queryKey: queryKeys.directorNext.summary(novelId)}),
      queryClient.invalidateQueries({queryKey: queryKeys.directorNext.detail(novelId)}),
      queryClient.invalidateQueries({queryKey: ["directorBookWorkspace", novelId]}),
      queryClient.invalidateQueries({queryKey: ["director-character-appearances", novelId]}),
      queryClient.invalidateQueries({queryKey: ["director-chapter-change-report", novelId]}),
    ]);
    onResolved?.();
  }});
  const complete = pending.every(i => choices[i.id]?.action && (choices[i.id].action !== "merge" || choices[i.id].targetId));
  const handled = review.items.length - pending.length;
  return <div className="space-y-3 py-3">
    <p className="text-sm font-medium"><UiText namespace="directorNext" messageKey="characterReviewChapterSummary" values={{chapterOrder: (review.chapterOrder), value2: (pending.length ? (" " + uiI18n.t("pendingCount", {ns: "directorNext", length: uiTextValue((pending.length), "template")})) : (" " + uiI18n.t("handledCount", {ns: "directorNext", handled: uiTextValue((handled), "template")})))}} /></p>
    {review.blocking ? <p className="text-xs leading-5 text-muted-foreground">{proseReview
      ? uiI18n.t("navigationSomeCharactersInTheRevisedManuscriptNeedReview", {ns: "directorNext"})
      : uiI18n.t("reviewCharactersHint", {ns: "directorNext"})}</p> : null}
    {pending.map(item => <div key={item.id} className="space-y-2 rounded-md bg-muted/30 p-3">
      <p className="text-sm font-medium">{item.name}{item.role ? ` · ${item.role}` : ""}</p>
      {item.summary ? <p className="text-xs leading-5">{item.summary}</p> : null}
      <p className="text-xs leading-5 text-muted-foreground">{item.reason}</p>
      {item.evidence.length ? <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">{uiI18n.t("viewManuscriptEvidence", {ns: "directorNext"})}</summary><p className="mt-2 whitespace-pre-wrap leading-5">{item.evidence.join("\n")}</p></details> : null}
      <label className="block text-xs">{uiI18n.t("handlingMethod", {ns: "directorNext"})}<select aria-label={uiI18n.t("handlingMethodForName", {ns: "directorNext", name: uiTextValue((item.name), "template")})} className="mt-1 w-full rounded-md border border-input bg-background p-2" disabled={!page.editable || mutation.isPending}
          value={choices[item.id]?.action ?? ""} onChange={e => setChoices(c => ({...c, [item.id]: {...c[item.id], action: e.target.value as CharacterCandidateAction | ""}}))}>
          <option value="">{uiI18n.t("pleaseSelect", {ns: "directorNext"})}</option><option value="create">{uiI18n.t("addAsBookCharacter", {ns: "directorNext"})}</option><option value="merge">{uiI18n.t("linkExistingCharacter", {ns: "directorNext"})}</option><option value="ignore">{uiI18n.t("ignoreCandidate", {ns: "directorNext"})}</option>
        </select>
      </label>
      {choices[item.id]?.action === "merge" ? <label className="block text-xs">{uiI18n.t("linkedCharacter", {ns: "directorNext"})}<select aria-label={uiI18n.t("linkedCharacterForName", {ns: "directorNext", name: uiTextValue((item.name), "template")})} className="mt-1 w-full rounded-md border border-input bg-background p-2" disabled={!page.editable || mutation.isPending}
          value={choices[item.id]?.targetId ?? ""} onChange={e => setChoices(c => ({...c, [item.id]: {...c[item.id], targetId: e.target.value}}))}>
          <option value="">{uiI18n.t("selectBookCharacter", {ns: "directorNext"})}</option>{page.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label> : null}
    </div>)}
    {pending.length ? <>
      {!page.editable ? <p className="text-xs text-muted-foreground">{uiI18n.t("confirmAfterRoundHint", {ns: "directorNext"})}</p> : null}
      <Button className="h-auto w-full whitespace-normal py-2" disabled={!page.editable || !complete || mutation.isPending} onClick={() => mutation.mutate()}>{mutation.isPending ? uiI18n.t("saving", {ns: "directorNext"}) : uiI18n.t("confirmCharacterResults", {ns: "directorNext"})}</Button>
    </> : null}
    {mutation.isError ? <p role="alert" className="text-xs text-destructive">{mutation.error.message}</p> : null}
  </div>;
}

export default function DirectorCharacterCandidates({page, ...props}: CandidateProps & {page?: DirectorCharacterCandidatePage}) {
  useUiTranslation("directorNext");
  if (!page?.reviews.length) return null;
  const pending = page.reviews.filter(r => r.items.some(i => i.status === "pending"));
  const handled = page.reviews.flatMap(r => r.items).filter(i => i.status !== "pending").length;
  return <section className="border-t border-border/60 py-4" aria-label={uiI18n.t("chapterCharacters", {ns: "directorNext"})}>
    <h3 className="text-sm font-semibold">{uiI18n.t("charactersFoundInManuscript", {ns: "directorNext"})}</h3>
    {handled ? <p className="mt-2 text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="handledCandidatesNote" values={{handled: (handled)}} /></p> : null}
    {pending.map(review => <Review key={`${review.id}:${review.revision}`} review={review} page={page} {...props}/>)}
  </section>;
}
