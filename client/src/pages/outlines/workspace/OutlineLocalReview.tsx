import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useRef, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import MarkdownViewer from "@/components/common/MarkdownViewer";
import { AgentThinking } from "@/components/agentConversation/AgentThinking";
import { useAgentReplyPreview } from "@/components/agentConversation/useAgentReplyPreview";
import { outlineReviewThread, type LocalTarget } from "./outlineReviewThread";

export type LocalReviewDraft = { text: string; priorId?: string };
interface Props {
  children: ReactNode;
  projectId: string; target: LocalTarget; title: string; version: number;
  expanded: boolean; disabled: boolean; draft: LocalReviewDraft;
  onExpand: () => void; onChange: (draft: LocalReviewDraft) => void;
  onSend: (text: string, priorId?: string) => void; onOpen: (id: string) => void;
}
const statusLabels: Record<string, string> = { get pending() { return uiI18n.t("currentAwaitingAcceptance", {ns: "outlines"}); }, get applied() { return uiI18n.t("currentAccepted", {ns: "outlines"}); }, get partially_applied() { return uiI18n.t("currentPartiallyAccepted", {ns: "outlines"}); }, get rejected() { return uiI18n.t("currentDiscarded", {ns: "outlines"}); }, get superseded() { return uiI18n.t("currentFollowUpSuggestionsAvailable", {ns: "outlines"}); }, get stale() { return uiI18n.t("currentEarlierSuggestion", {ns: "outlines"}); } };

export function OutlineLocalReview({ projectId, target, title, version, expanded, disabled, draft, onExpand, onChange, onSend, onOpen, children }: Props) {
  useUiTranslation("outlines");
  const thread = outlineReviewThread(projectId, target);
  const history = useQuery({ queryKey: thread.queryKey, queryFn: thread.load,
    refetchInterval: query => query.state.data?.some(turn => turn.status === "running") ? 1500 : false });
  const turns = history.data ?? [];
  const latest = turns.at(-1);
  const running = turns.find(turn => turn.status === "running");
  const live = useAgentReplyPreview(running && thread.streamUrl(running.id), running?.id, history.refetch);
  const stop = useMutation({ mutationFn: thread.interrupt, onSettled: () => history.refetch() });
  const input = useRef<HTMLTextAreaElement>(null);
  const { targetLabel, placeholder, hint } = {
    character: { targetLabel: uiI18n.t("currentCharacter", {ns: "outlines"}), placeholder: uiI18n.t("currentLocalCharacterPlaceholder", {ns:"outlines",title}), hint: uiI18n.t("currentReviewAppearancesAndSetupsTogetherAcceptedChangesEnter", {ns: "outlines"}) },
    chapter: { targetLabel: uiI18n.t("currentChapterf12d1c", {ns: "outlines"}), placeholder: uiI18n.t("currentHowWouldYouLikeToAdjustThisChapter", {ns: "outlines"}), hint: uiI18n.t("currentSuggestionsAffectOnlyThisChapterAndEnterThe", {ns: "outlines"}) },
    volume: { targetLabel: uiI18n.t("volumeFallback", {ns: "outlines"}), placeholder: uiI18n.t("currentHowWouldYouLikeToAdjustThisVolume", {ns: "outlines"}), hint: uiI18n.t("currentSuggestionsAffectOnlyThisVolumeOutlineAndEnter", {ns: "outlines"}) },
  }[target.kind];
  useEffect(() => {
    if (expanded) input.current?.focus({ preventScroll: true });
  }, [expanded]);
  const prior = turns.find(turn => turn.result && turn.result.id === draft.priorId);
  const composer = <form id="outline-local-form" className="outline-local-composer"
    aria-label={uiI18n.t("currentLocalChangeRegion", {ns:"outlines",type:targetLabel})} onSubmit={event => {
      event.preventDefault();
      if (draft.text.trim() && !disabled && !running && history.isSuccess) onSend(draft.text.trim(), draft.priorId);
    }}>
      <label><span className="sr-only">{target.kind === "character" ? uiI18n.t("currentHowWouldYouLikeToRevise", {ns: "outlines", title: uiTextValue((title), "template")}) : uiI18n.t("currentHowWouldYouLikeToAdjust", {ns: "outlines", title: uiTextValue((title), "template")})}</span>
        <textarea ref={input} rows={2} maxLength={6000} value={draft.text} onChange={e => onChange({...draft, text:e.target.value})}
          placeholder={placeholder} /></label>
      {prior && <p className="outline-local-note"><UiText namespace="outlines" messageKey="currentUsingSuggestion" values={{text:prior.requestText}} />{" "}<button type="button" className="underline" onClick={() => onChange({text:draft.text})}>{uiI18n.t("currentRemoveReference", {ns: "outlines"})}</button></p>}
      <div className="outline-local-send">
        <p className="outline-local-note">{hint}</p>
        <Button size="sm" disabled={disabled || !!running || !history.isSuccess || !draft.text.trim()}>{uiI18n.t("currentSuggestChanges", {ns: "outlines"})}</Button>
      </div>
    </form>;
  const activity = <section className="outline-local-review" aria-label={uiI18n.t("currentLocalChangeHistory", {ns:"outlines",type:targetLabel})}>
    {running && <div role="status" className="outline-local-reply"><p>{live?.stage || uiI18n.t("currentPreparingRevisionSuggestions", {ns: "outlines"})}</p>
      <AgentThinking steps={live?.thinking ?? running.thinking} running />{live?.text && <MarkdownViewer content={live.text} />}
      <button type="button" className="outline-reading-link" disabled={stop.isPending} onClick={() => stop.mutate(running.id)}>{uiI18n.t("currentEndThisRound", {ns: "outlines"})}</button></div>}
    {expanded && !running && latest?.status === "completed" && !latest.result && latest.replyText && <div className="outline-local-reply"><h4>{uiI18n.t("currentThisReply", {ns: "outlines"})}</h4><MarkdownViewer content={latest.replyText} /></div>}
    {history.isError && <p role="alert">{uiI18n.t("currentTheChangeHistoryCouldNotBeLoaded", {ns: "outlines"})}<button onClick={() => void history.refetch()}>{uiI18n.t("reload", {ns: "outlines"})}</button></p>}
    {stop.isError && <p role="alert">{stop.error.message}</p>}
    {!!turns.length && <details className="outline-local-history"><summary>{(uiI18n.t("currentEarlierSuggestions", {ns: "outlines"}) + " ")}<small><UiText namespace="outlines" messageKey="currentRounds" values={{length: (turns.length)}} /></small></summary>
      <ol>{[...turns].reverse().map(turn => {
        const result = turn.result;
        return <li key={turn.id}><strong>{turn.requestText}</strong>
          <small><UiText namespace="outlines" messageKey="currentBasedOnV" values={{contextVersion: (turn.contextVersion), value2: (result ? result.baseVersion !== version && result.status === "pending" ? uiI18n.t("currentEarlierSuggestion", {ns: "outlines"}) : statusLabels[result.status] ?? uiI18n.t("currentFinished", {ns: "outlines"})
            : turn.status === "completed" ? uiI18n.t("currentDiscussionReply", {ns: "outlines"}) : turn.status === "running" ? uiI18n.t("currentGenerating", {ns: "outlines"}) : turn.status === "interrupted" ? uiI18n.t("currentFinished", {ns: "outlines"}) : uiI18n.t("currentGenerationFailed", {ns: "outlines"}))}} /></small>
          {result && <button className="outline-reading-link" onClick={() => onOpen(result.id)}>{result.baseVersion !== version && result.status === "pending" ? uiI18n.t("currentCompareWithTheCurrentDraft", {ns: "outlines"}) : uiI18n.t("currentViewSuggestions", {ns: "outlines"})}</button>}
          {result && ["applied","partially_applied","pending"].includes(result.status) && <button className="outline-reading-link" onClick={() => {
            onChange({...draft, priorId:result.id}); onExpand(); input.current?.focus({ preventScroll: true });
          }}>{uiI18n.t("currentContinueFromThisSuggestion", {ns: "outlines"})}</button>}
          {(turn.replyText || !!turn.thinking?.length) && <details><summary>{uiI18n.t("currentViewThisRoundSReply", {ns: "outlines"})}</summary><AgentThinking steps={turn.thinking} running={false} />{turn.replyText && <MarkdownViewer content={turn.replyText} />}</details>}
          {(turn.status === "failed" || turn.status === "interrupted") && <button className="outline-reading-link" onClick={() => {
            onChange({text:turn.requestText, priorId:turn.parentResultId ?? undefined}); onExpand(); input.current?.focus({ preventScroll: true });
          }}>{uiI18n.t("currentContinueWithThisRequest", {ns: "outlines"})}</button>}
        </li>;
      })}</ol></details>}
  </section>;
  return <>
    <div className="outline-reading-body">{activity}{children}</div>
    {expanded && <footer className="outline-local-dock">{composer}</footer>}
  </>;
}
