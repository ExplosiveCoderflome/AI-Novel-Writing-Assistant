import { findOutlineNodeTitle, formatOutlineValue, getOutlineNodeTitle, outlineFieldLabels, formatVolumeBeatDisplayLabel } from "../presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { BeatList } from "./volumeRhythm/BeatList";
import type { ReactNode } from "react";
import { useIsMutating, useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, BookOpen, Feather, PencilLine } from "lucide-react";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import type { PendingOutlineProposal } from "@/api/outlines";
import { Button } from "@/components/ui/button";
import { getOutlineNodes, type OutlineNode } from "../outlineNodes";

import { formFor, references } from "./OutlineNodeEditor";
import { outlineReviewThread } from "./outlineReviewThread";

export function isEmptyOutline(doc: OutlineDocument) {
  return !Object.entries(doc.story).some(([key, value]) => key !== "title" && key !== "nodeId" && value)
    && ![doc.volumes, doc.chapters, doc.characters, doc.facts, doc.payoffs].some(group => group.length);
}

export function IdeaStarter({ projectId, sessionId, sessionBar, value, onChange, busy, onGenerate, onDiscuss, onEdit, children }: {
  projectId: string; sessionId?: string; sessionBar?: ReactNode; value: string; onChange: (text: string) => void; busy: boolean;
  onGenerate: () => void; onDiscuss: () => void; onEdit: () => void; children: ReactNode;
}) {
  useUiTranslation("outlines");
  const thread = outlineReviewThread(projectId, undefined, sessionId);
  const history = useQuery({ queryKey: thread.queryKey, queryFn: thread.load });
  const sending = useIsMutating({ mutationKey: thread.queryKey }) > 0;
  const manual = <button type="button" className="outline-blank-edit" onClick={onEdit}>{uiI18n.t("currentWriteTheOutlineYourself", {ns: "outlines"})}</button>;
  if (!history.data) return <div className="outline-reading">
    {history.isError ? <p role="alert">{uiI18n.t("currentTheStoryDiscussionCouldNotBeLoaded", {ns: "outlines"})}<Button variant="ghost" onClick={() => void history.refetch()}>{uiI18n.t("retry", {ns: "outlines"})}</Button></p>
      : <p role="status">{uiI18n.t("currentLoadingTheStoryDiscussion", {ns: "outlines"})}</p>}
    {manual}
  </div>;
  if (history.data.length) return <div className="outline-idea-thread">
    {children}
    <div className="outline-idea-next">
      <Button variant="secondary" disabled={busy || sending || history.data.some(turn => turn.status === "running")} onClick={onGenerate}>
        {(uiI18n.t("currentCreateAnInitialDraftFromTheDiscussion", {ns: "outlines"}) + " ")}<ArrowRight />
      </Button>
      {manual}
    </div>
  </div>;
  return <><article className="outline-reading outline-idea">
    {sessionBar}
    <Feather size={32} aria-hidden="true" />
    <h2>{uiI18n.t("currentWhatStoryWouldYouLikeToWrite", {ns: "outlines"})}</h2>
    <p>{uiI18n.t("currentDescribeAPersonADifficultSituationOrA", {ns: "outlines"})}</p>
    <label htmlFor="outline-story-idea">{uiI18n.t("currentMyStoryIdea", {ns: "outlines"})}</label>
    <textarea id="outline-story-idea" value={value} maxLength={6000} rows={5} placeholder={uiI18n.t("currentWhatIfOneDay", {ns: "outlines"})}
      disabled={busy} onChange={e => onChange(e.target.value)} />
    <div className="outline-reading-actions"><Button disabled={busy || !value.trim()} onClick={onGenerate}>{(uiI18n.t("currentCreateAnInitialDraftFromThisIdea", {ns: "outlines"}) + " ")}<ArrowRight /></Button>
      <Button variant="ghost" disabled={busy} onClick={onDiscuss}>{uiI18n.t("currentHelpMeExploreTheIdeaFirst", {ns: "outlines"})}</Button></div>
  </article>{manual}</>;
}

export function PendingSuggestions({ proposals, version, document, onOpen }: {
  proposals: PendingOutlineProposal[]; version: number; document: OutlineDocument; onOpen: (id: string) => void;
}) {
  useUiTranslation("outlines");
  if (!proposals.length) return null;
  return <section className="outline-pending" aria-label={uiI18n.t("currentPendingSuggestions", {ns: "outlines"})}>
    <h3>{(uiI18n.t("currentSuggestionsForYouToReview", {ns: "outlines"}) + " ")}<small>{proposals.length}</small></h3>
    {proposals.map(item => <button type="button" key={item.id} onClick={() => onOpen(item.id)}>
      <span><b>{item.title || item.requestText || (item.characterId ? uiI18n.t("currentPendingCharacterTitle", {ns:"outlines",name:findOutlineNodeTitle(document, item.characterId)}) : uiI18n.t("currentOutlineChanges", {ns: "outlines"}))}</b>
        <small>{item.baseVersion === version ? uiI18n.t("currentBasedOnVAwaitingAcceptance", {ns: "outlines", version: uiTextValue((version), "template")}) : uiI18n.t("currentBasedOnVCompareWithCurrentV", {ns: "outlines", baseVersion: uiTextValue((item.baseVersion), "template"), version: uiTextValue((version), "template")})}</small></span><ArrowRight size={16} />
    </button>)}
  </section>;
}

export function OutlineReading({ document, node, version, onEdit, reviewAction, renderLocalReview, notices, volumeRhythm, onSelect }: {
  document: OutlineDocument; node: OutlineNode; version: number; onEdit: () => void; onSelect: (id: string) => void;
  reviewAction?: ReactNode; renderLocalReview?: (passages: ReactNode) => ReactNode; notices?: ReactNode; volumeRhythm?: ReactNode;
}) {
  useUiTranslation("outlines");
  const form = formFor(node);
  const isStory = node.nodeId === document.story.nodeId;
  const person = "appearanceNodeIds" in node ? node : null;
  const fields = node as unknown as Record<string, unknown>;
  const links = new Set(references(node));
  const related = getOutlineNodes(document).filter(other => other !== node && (links.has(other.nodeId) || references(other).includes(node.nodeId)));
  const link = (item: OutlineNode) => <button className="outline-reading-link" type="button" key={item.nodeId} onClick={() => onSelect(item.nodeId)}>{getOutlineNodeTitle(item)} <ArrowUpRight size={13} /></button>;
  const title = getOutlineNodeTitle(node);
  const passages = <>
      {"volumeNodeId" in node && node.beatKey && <p className="outline-reading-counts"><UiText namespace="outlines" messageKey="currentAssignedBeat3c3fb9" values={{value1: (formatVolumeBeatDisplayLabel(document.volumes.find(v=>v.nodeId===node.volumeNodeId)?.beats?.find(b=>b.key===node.beatKey) ?? {key:node.beatKey}))}} /></p>}
      {notices}
      {isStory && <p className="outline-reading-counts"><UiText namespace="outlines" messageKey="currentDocumentCounts" values={{volumes:document.volumes.length,chapters:document.chapters.length,characters:document.characters.length}} /></p>}
      {[...form.main, ...form.more].filter(key => fields[key] !== undefined && fields[key] !== "" && key !== "planningDepth").map(key => <section className="outline-passage" key={key}>
        <h3>{person && key === "summary" ? uiI18n.t("currentCharacterBackground", {ns: "outlines"}) : outlineFieldLabels[key]}</h3><p>{formatOutlineValue(fields[key], key, document)}</p>
      </section>)}
      {volumeRhythm}
      {isStory && <>
        {!!document.volumes.length && <section className="outline-passage"><h3>{uiI18n.t("currentVolumesAndChapters", {ns: "outlines"})}</h3>{[...document.volumes].sort((a,b) => a.order-b.order).map(vol =>
          <details key={vol.nodeId} className="outline-volume"><summary>{vol.title} <small><UiText namespace="outlines" messageKey="currentChapters" values={{length: (vol.chapterNodeIds.length)}} /></small></summary>
            <p>{vol.summary}</p>
            {vol.beats && <BeatList beats={vol.beats} chapters={document.chapters.filter(ch=>ch.volumeNodeId===vol.nodeId)} onSelect={onSelect}/>}
            <div>{vol.chapterNodeIds.map(id => document.chapters.find(ch => ch.nodeId === id)).map(ch => ch && !ch.beatKey && link(ch))}</div>
          </details>)}</section>}
        {!!document.characters.length && <section className="outline-passage"><h3>{uiI18n.t("currentCharacter", {ns: "outlines"})}</h3><div className="outline-person-list">{document.characters.map(p => <div key={p.nodeId}>{link(p)}<p>{p.role || p.summary}</p></div>)}</div></section>}
      </>}
      {person && <section className="outline-passage"><h3>{uiI18n.t("currentAppearancesByVolumeAndChapter", {ns: "outlines"})}</h3>
        {related.filter(item => "volumeNodeId" in item || "chapterNodeIds" in item).map(link)}
        {!related.some(item => "volumeNodeId" in item || "chapterNodeIds" in item) && <p>{uiI18n.t("currentNoAppearancesArePlannedYet", {ns: "outlines"})}</p>}</section>}
      {related.some(item => !person || !("volumeNodeId" in item || "chapterNodeIds" in item)) && <section className="outline-passage" aria-label={uiI18n.t("currentRelatedContent", {ns: "outlines"})}><h3>{uiI18n.t("currentRelatedContent", {ns: "outlines"})}</h3>
        {related.filter(item => !person || !("volumeNodeId" in item || "chapterNodeIds" in item)).map(link)}</section>}
  </>;
  return <article className={reviewAction ? "outline-reading outline-local-page" : "outline-reading"}>
    <header className="outline-reading-heading">
      <div className="outline-reading-meta"><span><BookOpen size={14} /><UiText namespace="outlines" messageKey="currentReadingHeading" values={{type:form.label,version}} /></span><button onClick={onEdit}><PencilLine size={14} /> {(" " + uiI18n.t("currentEditManually", {ns: "outlines"}))}</button></div>
      <div className="outline-reading-title"><h2 title={title}>{title}</h2>{reviewAction}</div>
    </header>
    {renderLocalReview ? renderLocalReview(passages) : <div className="outline-reading-body">{passages}</div>}
  </article>;
}
