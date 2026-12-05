import {atlasScopeTitle,atlasTopicText,atlasPromptTitle,atlasPromptTopicTitle} from "../presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, LibraryBig, Search } from "lucide-react";
import { usePromptCatalog } from "../../hooks/usePromptCatalog";
import type { OpenCatalog } from "../PromptText";
import { AssetReader } from "./AssetReader";
import { AtlasCanvas } from "./AtlasCanvas";
import { indexAtlasPrompts, type AtlasPrompt } from "./atlasIndex";
import { atlasScopes, type AtlasLocation } from "./atlasTopics";
import "./promptAtlas.css";

function AtlasSearch({ prompts, select }: { prompts: AtlasPrompt[]; select: (prompt: AtlasPrompt) => void }) {
  useUiTranslation("promptWorkbench");
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const query = text.trim().toLowerCase();
  const matches = useMemo(() => query ? prompts.filter(p =>
    [atlasPromptTitle(p), atlasPromptTopicTitle(p), p.id, p.versions[0].shortDescription].some(value => value.toLowerCase().includes(query))) : [], [prompts, query, uiI18n.resolvedLanguage]);
  const show = open && !!query;
  return <div className="atlas-search" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    onKeyDown={e => { if (e.key === "Escape") { search.current?.focus(); setOpen(false); } }}>
    <Search size={15} /><input ref={search} type="search" value={text} placeholder={uiI18n.t("flowSearchByNameOrPromptId", {ns: "promptWorkbench"})} aria-label={uiI18n.t("flowSearchPromptsAcrossAllMaps", {ns: "promptWorkbench"})}
      onFocus={() => setOpen(true)} onChange={e => { setText(e.target.value); setOpen(true); }}
      onKeyDown={e => {
        if (e.key === "ArrowDown" && show && matches.length) {
          e.preventDefault(); e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(".atlas-results button")?.focus();
        }
        if (e.key === "Enter" && query && matches[0]) { select(matches[0]); setText(""); setOpen(false); }
      }} />
    {show && <div className="atlas-results" aria-label={uiI18n.t("flowMatchingPrompts", {ns: "promptWorkbench"})}>
      {matches.length ? matches.map(p => <button key={p.id} type="button" onClick={() => { select(p); setText(""); setOpen(false); }}>
        <span>{atlasPromptTitle(p)}<small>{atlasPromptTopicTitle(p)}</small></span><ArrowUpRight size={14} />
      </button>) : <p role="status">{uiI18n.t("flowNoMatchingPromptsFound", {ns: "promptWorkbench"})}</p>}
    </div>}
  </div>;
}

export function PromptAtlas({ initial, back, onOpenCatalog }: { initial: AtlasLocation; back: () => void; onOpenCatalog: OpenCatalog }) {
  useUiTranslation("promptWorkbench");
  const [where, setWhere] = useState(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const root = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const catalog = usePromptCatalog("");
  const prompts = useMemo(() => indexAtlasPrompts(catalog.prompts), [catalog.prompts]);
  const scope = atlasScopes.find(item => item.id === where.scope) ?? atlasScopes[0];
  const topic = scope.topics.find(item => item.id === where.topic) ?? scope.topics[0];
  const visible = useMemo(() => prompts.filter(p => p.topic === topic.id), [prompts, topic]);
  const entry = visible.find(p => p.id === selected);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const select = useCallback((prompt: AtlasPrompt) => {
    setWhere({ scope: prompt.scope, topic: prompt.topic }); setSelected(prompt.id);
  }, []);
  function navigate(location: AtlasLocation) { setWhere(location); setSelected(null); setFocused(false); }
  function close() {
    setSelected(null); setFocused(false);
    requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>(`[data-prompt-id="${selected}"]`)?.focus({ preventScroll: true }));
  }
  return <section className="book-atlas prompt-atlas" data-stage={scope.skin} aria-label={uiI18n.t("flowWritingPromptAtlas", {ns: "promptWorkbench"})} ref={root}>
    <nav className="atlas-scope-nav" aria-label={uiI18n.t("flowPromptAtlasScope", {ns: "promptWorkbench"})}>
      <button type="button" className="atlas-back" onClick={back}><ArrowLeft size={15} />{uiI18n.t("flowBackToTheFlowchart", {ns: "promptWorkbench"})}</button>
      <div>{atlasScopes.map(item => <button type="button" key={item.id} data-stage={item.skin} aria-current={item === scope ? "page" : undefined}
        onClick={() => navigate({ scope: item.id })}>{item.id === "tools" && <LibraryBig size={13} />}{atlasScopeTitle(item)}</button>)}</div>
    </nav>
    <header className="atlas-index-heading">
      <div><h2 tabIndex={-1} ref={heading}>{atlasScopeTitle(scope)}<span>{uiI18n.t("flowPromptAtlas", {ns: "promptWorkbench"})}</span></h2><p>{atlasTopicText(topic,"description")}</p></div>
      <div className="atlas-index-actions">
        <label>{uiI18n.t("flowTopic", {ns: "promptWorkbench"})}<select value={topic.id} onChange={e => navigate({ scope: scope.id, topic: e.target.value })}>
          {scope.topics.map(t => <option value={t.id} key={t.id}>{atlasTopicText(t)}</option>)}</select></label>
        <AtlasSearch prompts={prompts} select={select} />
      </div>
    </header>
    <div className={`book-atlas-spread ${entry ? "reading" : ""} ${focused ? "focused" : ""}`}>
      <div className="book-map-pane">
        {catalog.query.isError ? <div className="atlas-index-status" role="alert">{uiI18n.t("flowThePromptCatalogCouldNotBeLoaded", {ns: "promptWorkbench"})}<button type="button" onClick={() => void catalog.refetch()}>{uiI18n.t("reload", {ns: "promptWorkbench"})}</button></div>
          : catalog.query.isPending ? <p className="atlas-index-status" role="status">{uiI18n.t("flowLoadingThePromptCatalog", {ns: "promptWorkbench"})}</p>
          : visible.length ? <AtlasCanvas stage={scope.id} topic={topic} prompts={visible} selected={selected} select={select} />
          : <p className="atlas-index-status" role="status">{uiI18n.t("flowNoReadablePromptsInThisTopic", {ns: "promptWorkbench"})}</p>}
        <footer className="book-map-key"><span><i />{uiI18n.t("flowPromptsForTheSamePurpose", {ns: "promptWorkbench"})}</span><small>{uiI18n.t("flowSelectAPromptToReadOrCopyIts", {ns: "promptWorkbench"})}</small></footer>
      </div>
      {entry && <div className="book-map-reader"><AssetReader key={entry.id} prompt={entry} focused={focused}
        backToMap={close} toggleFocus={() => setFocused(v => !v)} onOpenCatalog={onOpenCatalog} /></div>}
    </div>
  </section>;
}
