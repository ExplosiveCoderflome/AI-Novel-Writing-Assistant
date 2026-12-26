import { getOutlineNodeTitle, findOutlineNodeTitle } from "../presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Feather } from "lucide-react";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import type { ImpactSummary } from "@ai-novel/shared/types/outlineCharacterImpact";
import { apiClient } from "@/api/client";
import type { OutlineConversationTurn } from "@ai-novel/shared/types/agentConversation/outline";
import { applyOutlineProposal, listOutlineRevisions, type OutlineProposal, type OutlineProject, type OutlineEditProposalPayload } from "@/api/outlines";
import { Button } from "@/components/ui/button";
import { OutlineProposalPanel } from "../OutlineProposalPanel";
import { outlineReviewThread, type LocalTarget } from "./outlineReviewThread";
import { findOutlineNode } from "../outlineNodes";

interface Props {
  projectId: string; proposalId: string; version: number; document: OutlineDocument; locked: boolean; busy: boolean;
  sessionId?: string;
  onReturn: (nodeId?: string) => void; onSelect: (id: string) => void;
  onApplied: (version: number, nodeId?: string) => void;
  onRequest: (text: string, priorId: string, target?: LocalTarget, sessionId?: string) => void;
}
const statuses: Record<string,string> = { get applied() { return uiI18n.t("currentAccepted", {ns: "outlines"}); }, get partially_applied() { return uiI18n.t("currentPartiallyAccepted", {ns: "outlines"}); }, get superseded() { return uiI18n.t("currentFollowUpSuggestionsAvailable", {ns: "outlines"}); }, get rejected() { return uiI18n.t("currentDiscarded", {ns: "outlines"}); }, get stale() { return uiI18n.t("currentANewerOutlineVersionIsAvailable", {ns: "outlines"}); } };

export function OutlineReviewReading({ projectId, proposalId, version, document, locked, busy, sessionId, onReturn, onSelect, onApplied, onRequest }: Props) {
  useUiTranslation("outlines");
  const cache = useQueryClient();
  const [guidance, setGuidance] = useState("");
  const [followUp, setFollowUp] = useState(false);
  const review = useQuery({ queryKey: ["outline-review", projectId, proposalId], queryFn: async () =>
    (await apiClient.get(`/outlines/${projectId}/proposals/${proposalId}`, { errorPresentation: "inline" })).data.data as OutlineProposal | null });
  const proposal = review.data;
  const payload = proposal ? JSON.parse(proposal.proposalJson) as OutlineEditProposalPayload & { impact?: ImpactSummary; chapterId?: string; volumeId?: string; appliedOperationIds?: string[] } : null;
  const impact = payload?.impact;
  const target: LocalTarget | undefined = impact ? {kind:"character", id:impact.characterId}
    : proposal?.kind === "volume_edit" && payload?.volumeId ? {kind:"volume", id:payload.volumeId}
    : proposal?.kind === "chapter_edit" && payload?.chapterId ? {kind:"chapter", id:payload.chapterId} : undefined;
  const operationNodes = [...new Set(payload?.operations?.map(op => op.nodeId))];
  const ownerId = target?.id ?? payload?.volumeId ?? (operationNodes.length === 1 ? operationNodes[0] : undefined);
  const owner = ownerId ? findOutlineNode(document, ownerId) : undefined;
  const localHistoryKey = outlineReviewThread(projectId, target).queryKey;
  const effectiveSessionId = !target && !payload?.volumeId
    ? (proposal?.sessionId ?? sessionId ?? "default")
    : undefined;
  const wholeThread = outlineReviewThread(projectId, undefined, effectiveSessionId);
  const wholeHistory = useQuery<OutlineConversationTurn[]>({
    queryKey: wholeThread.queryKey,
    queryFn: async () => (await wholeThread.load()) as unknown as OutlineConversationTurn[],
    enabled: !!proposal && !target && !payload?.volumeId,
  });
  const revisions = useQuery({ queryKey: ["outline-revisions", projectId], queryFn: () => listOutlineRevisions(projectId) });
  const roundIndex = wholeHistory.data?.findIndex(turn => turn.result?.id === proposalId) ?? -1;
  const adopted = revisions.data?.find(rev => rev.sourceProposalId === proposalId)?.version;
  const person = owner && "appearanceNodeIds" in owner ? owner : undefined;
  const decision = useMutation({
    mutationKey: ["outline-discussion-decision", projectId],
    mutationFn: (ids: string[]) => applyOutlineProposal(projectId, proposalId, ids),
    onSuccess: result => {
      cache.setQueryData<OutlineProject>(["outline", projectId], old => old && ({ ...old, currentVersion: result.revision.version, title: result.document.story.title, document: result.document }));
      onApplied(result.revision.version, ownerId && findOutlineNode(result.document, ownerId) ? ownerId : result.document.story.nodeId);
    },
    onSettled: async () => {
      await Promise.all(["outline", "outline-review", "outline-pending", "outline-revisions", "outlines"].map(key =>
        cache.invalidateQueries({ queryKey: key === "outlines" ? [key] : [key, projectId] })));
      await cache.invalidateQueries({ queryKey: localHistoryKey });
      await cache.invalidateQueries({ queryKey: ["agent-conversation", "outline-workbench", projectId] });
      await cache.invalidateQueries({ queryKey: ["assistant-sessions", "outline_workbench", projectId] });
    },
  });
  const reject = useMutation({ mutationKey: ["outline-discussion-decision", projectId],
    mutationFn: () => apiClient.post(`/outlines/${projectId}/proposals/${proposalId}/reject`, {}, { errorPresentation: "inline" }),
    onSuccess: () => { onReturn(ownerId); void cache.invalidateQueries({queryKey:["outline-pending",projectId]}); void cache.invalidateQueries({queryKey:["outline-review",projectId]});
      void cache.invalidateQueries({ queryKey: localHistoryKey });
      void cache.invalidateQueries({ queryKey: ["agent-conversation", "outline-workbench", projectId] });
      void cache.invalidateQueries({ queryKey: ["assistant-sessions", "outline_workbench", projectId] }); },
  });
  const back = <button type="button" className="outline-reading-link" onClick={() => onReturn(ownerId)}><ArrowLeft size={14} />{uiI18n.t("currentBackToTheCurrentDraft", {ns: "outlines"})}</button>;
  if (review.isLoading) return <p role="status" className="outline-reading">{uiI18n.t("currentLoadingSuggestions", {ns: "outlines"})}</p>;
  if (!proposal || proposal.projectId !== projectId || !["initial_generation","character_impact","chapter_edit","volume_edit","volume_beats","edit"].includes(proposal.kind)) return <div className="outline-reading">{back}<p role="alert">{uiI18n.t("currentThisOutlineSuggestionCouldNotBeOpened", {ns: "outlines"})}</p><Button onClick={() => void review.refetch()}>{uiI18n.t("reload", {ns: "outlines"})}</Button></div>;
  const pending = proposal.status === "pending", stale = pending && proposal.baseVersion !== version;
  const initial = proposal.kind === "initial_generation";
  const canRequest = proposal.kind !== "volume_beats" && pending && (!target || !!owner);
  const submitting = locked || decision.isPending || reject.isPending || busy;
  const topic = owner ? getOutlineNodeTitle(owner) : (initial ? uiI18n.t("currentInitialDraft", {ns: "outlines"}) : uiI18n.t("outline", {ns: "outlines"}));
  return <article className="outline-reading outline-review-reading">
    <header className="outline-reading-meta">{back}<span>{pending ? stale ? uiI18n.t("currentEarlierSuggestion", {ns: "outlines"}) : uiI18n.t("currentAwaitingAcceptance", {ns: "outlines"}) : statuses[proposal.status] ?? uiI18n.t("currentFinished", {ns: "outlines"})}{adopted && uiI18n.t("currentAsV", {ns: "outlines", adopted: uiTextValue((adopted), "template")})}</span></header>
    {(!initial || stale) && <h2>{uiI18n.t(stale?"currentReviewEarlierTitle":"currentSuggestedChangesTitle", {ns:"outlines",topic})}</h2>}
    {stale && <p className="outline-version-note"><UiText namespace="outlines" messageKey="currentThisSuggestionWasMadeForVTheCurrent" values={{baseVersion: (proposal.baseVersion), version: (version), value3: (proposal.kind === "volume_beats" ? uiI18n.t("currentReturnToThisVolumeToPlanItsBeats", {ns: "outlines"}) : uiI18n.t("currentChooseTheDirectionsYouWantToKeepAnd", {ns: "outlines"}))}} /></p>}
    {stale && initial && <details className="outline-volume"><summary><UiText namespace="outlines" messageKey="currentViewCurrentDraftVOf" values={{version: (version), title: (document.story.title)}} /></summary>
      <p>{document.story.premise}</p><p>{document.story.synopsis}</p><p>{document.volumes.map(vol => vol.title).join(uiI18n.t("currentListSeparator", {ns:"outlines"}))}</p><p>{document.characters.map(p => p.name).join(uiI18n.t("currentListSeparator", {ns:"outlines"}))}</p>
    </details>}
    {proposal.requestText && !initial && <p className="outline-request-quote">{proposal.requestText}</p>}
    <OutlineProposalPanel proposal={proposal} document={document} currentVersion={version} round={roundIndex >= 0 ? roundIndex + 1 : undefined} personName={person?.name} readOnly={!pending || stale}
      appliedIds={impact?.appliedOperationIds ?? payload?.appliedOperationIds} isApplying={decision.isPending} applyDisabled={submitting}
      onApply={ids => { if (!submitting && pending && !stale) decision.mutate(ids); }} onLater={() => onReturn(ownerId)}
      renderContext={base => impact && <div className="outline-impact-context">
        {person && !!person.appearanceNodeIds.length && <section><h3>{uiI18n.t("currentAppearancesInTheCurrentDraft", {ns: "outlines"})}</h3>{person.appearanceNodeIds.map(ref =>
          <button type="button" className="outline-reading-link" key={ref} onClick={() => onSelect(ref)}>{findOutlineNodeTitle(document, ref)} ↗</button>)}</section>}
        {!!impact.retained.length && <details><summary><UiText namespace="outlines" messageKey="currentSuggestedEventsAndFactsToPreserve" values={{length: (impact.retained.length)}} /></summary><ul>{impact.retained.map((item,i) =>
          <li key={i}><b>{findOutlineNodeTitle(base,item.nodeId)}</b>　{item.reason}</li>)}</ul></details>}
        {!!impact.writtenChapterIds.length && <details><summary>{uiI18n.t("currentChaptersWithManuscriptText", {ns: "outlines"})}</summary><p>{impact.writtenChapterIds.map(id => findOutlineNodeTitle(base,id)).join(uiI18n.t("currentListSeparator", {ns:"outlines"}))}</p></details>}
      </div>} />
    {pending && target && !owner && <p role="status">{uiI18n.t("currentThisItemIsNotInTheCurrentDraft", {ns: "outlines"})}</p>}
    {canRequest && (stale || followUp ? <form className="outline-review-followup" onSubmit={e => {
      e.preventDefault(); if (!submitting && (stale || guidance.trim())) onRequest(guidance.trim() || "请对照这份旧建议与当前大纲，重新给出适合当前稿的修改建议。", proposalId, target, effectiveSessionId);
    }}>
      <label> {stale ? uiI18n.t("currentWhatWouldYouLikeToKeepFromThe", {ns: "outlines"}) : uiI18n.t("currentWhatElseWouldYouLikeToAdjust", {ns: "outlines"})}
        <textarea value={guidance} onChange={e => setGuidance(e.target.value)} maxLength={6000} rows={2}
          placeholder={stale ? uiI18n.t("currentOptionallyDescribeAMotivationEventOrSentenceYou", {ns: "outlines"}) : uiI18n.t("currentDescribeTheDirectionYouWantToTake", {ns: "outlines"})} /></label>
      <div className="outline-reading-actions"><Button disabled={submitting || (!stale && !guidance.trim())}>{stale ? uiI18n.t("currentSuggestChangesBasedOnTheCurrentOutline", {ns: "outlines"}) : uiI18n.t("currentGenerateRevisedSuggestions", {ns: "outlines"})}</Button>
        {stale && <Button type="button" variant="ghost" onClick={() => onReturn(ownerId)}>{uiI18n.t("currentKeepTheCurrentDraft", {ns: "outlines"})}</Button>}</div>
    </form> : <button type="button" className="outline-reading-link" onClick={() => setFollowUp(true)}><Feather size={14} />{initial ? uiI18n.t("currentTryADifferentDirection", {ns: "outlines"}) : uiI18n.t("currentAddAnotherRequest", {ns: "outlines"})}</button>)}
    {pending && !stale && <details className="outline-review-options"><summary>{uiI18n.t("currentOtherActions", {ns: "outlines"})}</summary><button disabled={submitting} onClick={() => {
      if (window.confirm(uiI18n.t("currentDiscardThisSuggestionItWillRemainAvailableIn", {ns: "outlines"}))) reject.mutate();
    }}>{uiI18n.t("currentDiscardThisSuggestion", {ns: "outlines"})}</button></details>}
    {(decision.error || reject.error) && <p role="alert">{(decision.error || reject.error)?.message}</p>}
  </article>;
}
