import { formatVolumeBeatDisplayLabel, formatOutlineValue, getOutlineNodeTitle, outlineFieldLabels } from "../presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";

import { ArrowUpRight } from "lucide-react";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import { getOutlineNodes, type OutlineNode } from "../outlineNodes";

const forms = {
  story: { get label() { return uiI18n.t("currentStoryOutlineb223ee", {ns: "outlines"}); }, main: ["premise", "synopsis"], more: ["endingDirection", "theme", "tone", "genre", "targetAudience", "notes"] },
  volume: { get label() { return uiI18n.t("currentVolume", {ns: "outlines"}); }, main: ["summary", "promise"], more: ["pressure", "protagonistChange", "climax", "endingHook", "planningDepth"] },
  chapter: { get label() { return uiI18n.t("currentChapterf12d1c", {ns: "outlines"}); }, main: ["summary", "conflict"], more: ["purpose", "emotionalBeat", "endingHook", "planningDepth"] },
  character: { get label() { return uiI18n.t("currentCharacter", {ns: "outlines"}); }, main: ["role", "summary", "goal", "motivation"], more: ["conflict", "secret", "arcDirection"] },
  payoff: { get label() { return uiI18n.t("foreshadowingAndHooks", {ns: "outlines"}); }, main: ["setupDescription", "payoffDescription"], more: ["kind"] },
  fact: { get label() { return uiI18n.t("fixedSettings", {ns: "outlines"}); }, main: ["content"], more: ["category", "immutable"] },
};

const prompts: Record<string, string> = {
  get premise() { return uiI18n.t("currentWhoWantsToAchieveWhatAndWhatDisrupts", {ns: "outlines"}); },
  get synopsis() { return uiI18n.t("currentOutlineTheMainStorylineFromTheOpeningTo", {ns: "outlines"}); },
  get summary() { return uiI18n.t("currentWhereDoesThisPartOfTheStoryBegin", {ns: "outlines"}); },
  get role() { return uiI18n.t("currentWhoIsThisPersonAndHowAreThey", {ns: "outlines"}); },
  get goal() { return uiI18n.t("currentWhatDoesThisPersonWantMost", {ns: "outlines"}); },
  get motivation() { return uiI18n.t("currentWhyDoesThisMatterSoMuchToThis", {ns: "outlines"}); },
  get setupDescription() { return uiI18n.t("currentWhereWillReadersFirstNoticeThisClue", {ns: "outlines"}); },
  get payoffDescription() { return uiI18n.t("currentWhatWillReadersUnderstandDifferentlyWhenTheTruth", {ns: "outlines"}); },
};

export function formFor(node: OutlineNode) {
  if ("premise" in node) return forms.story;
  if ("volumeNodeId" in node) return forms.chapter;
  if ("chapterNodeIds" in node) return forms.volume;
  if ("appearanceNodeIds" in node) return forms.character;
  if ("setupChapterNodeIds" in node) return forms.payoff;
  return forms.fact;
}

export function references(node: OutlineNode): string[] {
  if ("chapterNodeIds" in node) return node.chapterNodeIds;
  if ("volumeNodeId" in node) return [node.volumeNodeId, ...node.characterNodeIds, ...node.payoffNodeIds];
  if ("appearanceNodeIds" in node) return node.appearanceNodeIds;
  if ("setupChapterNodeIds" in node) return [...node.setupChapterNodeIds, ...node.payoffChapterNodeIds, ...node.relatedNodeIds];
  if ("scope" in node) return node.scope.nodeId ? [...node.relatedNodeIds, node.scope.nodeId] : node.relatedNodeIds;
  return [];
}

interface Props {
  node: OutlineNode;
  document: OutlineDocument;
  disabled: boolean;
  onChange: (field: string, value: string | boolean) => void;
  onSelect: (id: string) => void;
}

export function OutlineNodeEditor({ node, document, disabled, onChange, onSelect }: Props) {
  useUiTranslation("outlines");
  const form = formFor(node);
  const titleField = "name" in node ? "name" : "title";
  const current = node as unknown as Record<string, unknown>;
  const parent = "volumeNodeId" in node ? document.volumes.find(volume => volume.nodeId === node.volumeNodeId) : undefined;
  const outgoing = new Set(references(node));
  const related = getOutlineNodes(document).filter(other =>
    other !== node && (outgoing.has(other.nodeId) || references(other).includes(node.nodeId)));

  function field(key: string) {
    const characterSummary = key === "summary" && "appearanceNodeIds" in node;
    const label = characterSummary ? uiI18n.t("currentCharacterBackground", {ns: "outlines"}) : outlineFieldLabels[key];
    if (key === "immutable") return <label key={key} className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={!!current[key]} disabled={disabled} className="accent-primary"
        onChange={event => onChange(key, event.target.checked)} />{uiI18n.t("currentThePlotMustRespectThisStoryFact", {ns: "outlines"})}</label>;
    const choices = key === "planningDepth" ? ["rough", "detailed"] : key === "kind" ? ["foreshadowing", "hook", "promise", "mystery", "other"] : null;
    return <label key={key} className="block space-y-2">
      <span className="text-sm font-medium">{label}</span>
      {choices ? <select className="outline-field" disabled={disabled} value={String(current[key] ?? "")}
        onChange={event => onChange(key, event.target.value)}>
        {choices.map(value => <option key={value} value={value}>{formatOutlineValue(value, key)}</option>)}
      </select> : <textarea className="outline-field outline-textarea" rows={key === "synopsis" || key === "summary" || key === "content" ? 4 : 2}
        disabled={disabled} value={String(current[key] ?? "")} placeholder={characterSummary ? uiI18n.t("currentDescribeThisPersonSBackgroundAndCircumstances", {ns: "outlines"}) : prompts[key]} onChange={event => onChange(key, event.target.value)} />}
    </label>;
  }

  return <div className="outline-editor-fields">
    <header className="mb-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{parent ? `${parent.title} / ${form.label}` : form.label}</span>
      </div>
      <input className="outline-title" aria-label={outlineFieldLabels[titleField]} disabled={disabled}
        placeholder={titleField === "name" ? uiI18n.t("currentEnterACharacterName", {ns: "outlines"}) : uiI18n.t("currentEnterATitle", {ns: "outlines"})} value={String(current[titleField])}
        onChange={event => onChange(titleField, event.target.value)} />
    </header>
    {parent?.beats && <label className="mb-4 block space-y-2 text-sm">{uiI18n.t("currentAssignedBeat", {ns: "outlines"})}<select className="outline-field" disabled={disabled} value={String(current.beatKey ?? "")} onChange={e=>onChange("beatKey",e.target.value)}>
        <option value="">{uiI18n.t("currentNotLinkedYet", {ns: "outlines"})}</option>{parent.beats.map(b=><option key={b.key} value={b.key}>{formatVolumeBeatDisplayLabel(b)}</option>)}
      </select></label>}
    <div className="space-y-5">{form.main.map(field)}</div>
    <details className="outline-more">
      <summary>{uiI18n.t("scope" in node ? "currentMoreOptions" : "currentMoreSettings", {ns:"outlines"})}</summary>
      <div className="space-y-5 pt-4">{form.more.map(field)}</div>
    </details>
    {related.length > 0 && <section className="border-t border-border/50 pt-4" aria-label={uiI18n.t("currentRelatedContent", {ns: "outlines"})}>
      <h3 className="mb-2 text-sm font-medium">{(uiI18n.t("currentRelatedContent", {ns: "outlines"}) + " ")}<span className="text-xs font-normal text-muted-foreground">{related.length}</span></h3>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">{related.map(item => <li key={item.nodeId}>
        <button className="inline-flex items-center gap-1 py-1 text-left text-sm text-primary hover:underline" type="button" onClick={() => onSelect(item.nodeId)}>
          {getOutlineNodeTitle(item)}<ArrowUpRight aria-hidden size={12} />
        </button>
      </li>)}</ul>
    </section>}
  </div>;
}
