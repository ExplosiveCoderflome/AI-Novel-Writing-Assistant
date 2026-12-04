import { findOutlineNodeTitle, getOutlineNodeTitle } from "./presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import type { OutlineImportPreview as OutlineImportPreviewData } from "@/api/outlines";
import { Button } from "@/components/ui/button";
import { type OutlineNode } from "./outlineNodes";
import {
  setImportChapterVolume,
  setImportReferences,
  toggleId,
  updateImportNodeTitle,
  type ImportReferenceCollection,
  type ImportReferenceField,
} from "./outlineImportEditing";

interface OutlineImportPreviewProps {
  preview: OutlineImportPreviewData;
  isConfirming: boolean;
  error?: unknown;
  onConfirm: (document: OutlineDocument) => void;
}

interface ReferenceOption {
  id: string;
  label: string;
}

const inputClassName = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const selectClassName = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

function optionsFromNodes(nodes: OutlineNode[]): ReferenceOption[] {
  return nodes.map(node => ({ id: node.nodeId, label: getOutlineNodeTitle(node) }));
}

function ReferenceChecklist({ label, options, selectedIds, onChange }: {
  label: string;
  options: ReferenceOption[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  useUiTranslation("outlines");
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-muted-foreground">{label}</legend>
      {options.length ? (
        <div className="grid gap-1.5 sm:grid-cols-2">
          {options.map(option => (
            <label key={option.id} className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0 accent-primary"
                checked={selectedIds.includes(option.id)}
                onChange={() => onChange(toggleId(selectedIds, option.id))}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      ) : <p className="text-xs text-muted-foreground">{uiI18n.t("noLinkableNodes", {ns: "outlines"})}</p>}
    </fieldset>
  );
}

function NodeTitleInput({ label, value, onChange }: { label: string; value: string; onChange: (title: string) => void }) {
  useUiTranslation("outlines");
  return <input aria-label={label} className={inputClassName} value={value} onChange={event => onChange(event.target.value)} />;
}

export function OutlineImportPreview({ preview, isConfirming, error, onConfirm }: OutlineImportPreviewProps) {
  useUiTranslation("outlines");
  const [document, setDocument] = useState<OutlineDocument>(preview.document);
  const chapterOptions = optionsFromNodes(document.chapters);
  const volumeOptions = optionsFromNodes(document.volumes);
  const characterOptions = optionsFromNodes(document.characters);
  const payoffOptions = optionsFromNodes(document.payoffs);
  const appearanceOptions = optionsFromNodes([...document.volumes, ...document.chapters]);
  const allNodeOptions = optionsFromNodes([
    document.story,
    ...document.volumes,
    ...document.chapters,
    ...document.characters,
    ...document.payoffs,
    ...document.facts,
  ]);

  const updateReferences = (
    collection: ImportReferenceCollection,
    nodeId: string,
    field: ImportReferenceField,
    referenceIds: string[],
  ) => setDocument(current => setImportReferences(current, collection, nodeId, field, referenceIds));

  const hasEmptyTitle = !document.story.title.trim()
    || document.volumes.some(node => !node.title.trim())
    || document.chapters.some(node => !node.title.trim())
    || document.characters.some(node => !node.name.trim())
    || document.payoffs.some(node => !node.title.trim())
    || document.facts.some(node => !node.title.trim());
  const hasInvalidFactScope = document.facts.some(fact => {
    if (fact.scope.type === "story") return false;
    if (!fact.scope.nodeId) return true;
    const candidates = fact.scope.type === "volume" ? document.volumes : document.chapters;
    return !candidates.some(node => node.nodeId === fact.scope.nodeId);
  });

  return (
    <section className="space-y-5 bg-muted/20 p-4" aria-label={uiI18n.t("importResultConfirmation", {ns: "outlines"})}>
      <div>
        <h3 className="font-medium">{uiI18n.t("confirmRecognitionResults", {ns: "outlines"})}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{uiI18n.t("adjustImportFieldsHint", {ns: "outlines"})}</p>
      </div>
      <p className="text-sm"><UiText namespace="outlines" messageKey="recognizedVolumesChapters" values={{length: (document.volumes.length), length2: (document.chapters.length), length3: (preview.unclassified.length)}} /></p>
      <p className="text-xs text-muted-foreground"><UiText namespace="outlines" messageKey="sourceCoverageSummary" values={{sourceLength: (preview.sourceLength), coveredLength: (preview.coveredLength)}} /></p>

      <label className="block space-y-1.5 text-sm text-muted-foreground">
        <span>{uiI18n.t("outlineTitle", {ns: "outlines"})}</span>
        <NodeTitleInput label={uiI18n.t("outlineTitle", {ns: "outlines"})} value={document.story.title} onChange={title => setDocument(current => ({ ...current, story: { ...current.story, title } }))} />
      </label>

      <section className="space-y-4">
        <h4 className="text-sm font-medium">{uiI18n.t("volumesAndChapters", {ns: "outlines"})}</h4>
        {document.volumes.map(volume => (
          <div key={volume.nodeId} className="space-y-3 bg-background/70 p-3">
            <NodeTitleInput
              label={uiI18n.t("volumeTitleLabel", {ns: "outlines", title: uiTextValue((volume.title), "template")})}
              value={volume.title}
              onChange={title => setDocument(current => updateImportNodeTitle(current, "volumes", volume.nodeId, title))}
            />
            <div className="ml-3 space-y-3 border-l border-border/50 pl-3">
              {document.chapters.filter(chapter => chapter.volumeNodeId === volume.nodeId).map(chapter => (
                <div key={chapter.nodeId} className="space-y-2">
                  <NodeTitleInput
                    label={uiI18n.t("chapterTitleLabel", {ns: "outlines", title: uiTextValue((chapter.title), "template")})}
                    value={chapter.title}
                    onChange={title => setDocument(current => updateImportNodeTitle(current, "chapters", chapter.nodeId, title))}
                  />
                  <label className="block space-y-1 text-xs text-muted-foreground">
                    <span>{uiI18n.t("belongsToVolume", {ns: "outlines"})}</span>
                    <select
                      className={selectClassName}
                      value={chapter.volumeNodeId}
                      onChange={event => setDocument(current => setImportChapterVolume(current, chapter.nodeId, event.target.value))}
                    >
                      {document.volumes.map(option => <option key={option.nodeId} value={option.nodeId}>{option.title}</option>)}
                    </select>
                  </label>
                  <details className="text-xs">
                    <summary className="cursor-pointer text-muted-foreground">{uiI18n.t("adjustCharacterForeshadowRefs", {ns: "outlines"})}</summary>
                    <div className="mt-3 space-y-3">
                      <ReferenceChecklist label={uiI18n.t("linkedCharacters", {ns: "outlines"})} options={characterOptions} selectedIds={chapter.characterNodeIds} onChange={ids => updateReferences("chapters", chapter.nodeId, "characterNodeIds", ids)} />
                      <ReferenceChecklist label={uiI18n.t("linkedForeshadowHooks", {ns: "outlines"})} options={payoffOptions} selectedIds={chapter.payoffNodeIds} onChange={ids => updateReferences("chapters", chapter.nodeId, "payoffNodeIds", ids)} />
                    </div>
                  </details>
                </div>
              ))}
              {!volume.chapterNodeIds.length ? <p className="text-xs text-muted-foreground">{uiI18n.t("volumeNoChapters", {ns: "outlines"})}</p> : null}
            </div>
          </div>
        ))}
      </section>

      {document.characters.length ? (
        <section className="space-y-3">
          <h4 className="text-sm font-medium">{uiI18n.t("charactersAndAppearances", {ns: "outlines"})}</h4>
          {document.characters.map(character => (
            <div key={character.nodeId} className="space-y-2">
              <NodeTitleInput label={uiI18n.t("characterNameLabel", {ns: "outlines", name: uiTextValue((character.name), "template")})} value={character.name} onChange={title => setDocument(current => updateImportNodeTitle(current, "characters", character.nodeId, title))} />
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">{uiI18n.t("adjustPlannedAppearances", {ns: "outlines"})}</summary>
                <ReferenceChecklist label={uiI18n.t("appearanceVolumeOrChapter", {ns: "outlines"})} options={appearanceOptions} selectedIds={character.appearanceNodeIds} onChange={ids => updateReferences("characters", character.nodeId, "appearanceNodeIds", ids)} />
              </details>
            </div>
          ))}
        </section>
      ) : null}

      {document.payoffs.length ? (
        <section className="space-y-3">
          <h4 className="text-sm font-medium">{uiI18n.t("foreshadowingAndHooks", {ns: "outlines"})}</h4>
          {document.payoffs.map(payoff => (
            <div key={payoff.nodeId} className="space-y-2">
              <NodeTitleInput label={uiI18n.t("foreshadowTitleLabel", {ns: "outlines", title: uiTextValue((payoff.title), "template")})} value={payoff.title} onChange={title => setDocument(current => updateImportNodeTitle(current, "payoffs", payoff.nodeId, title))} />
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">{uiI18n.t("adjustSetupPayoffLinks", {ns: "outlines"})}</summary>
                <div className="mt-3 space-y-3">
                  <ReferenceChecklist label={uiI18n.t("plannedSetupChapters", {ns: "outlines"})} options={chapterOptions} selectedIds={payoff.setupChapterNodeIds} onChange={ids => updateReferences("payoffs", payoff.nodeId, "setupChapterNodeIds", ids)} />
                  <ReferenceChecklist label={uiI18n.t("plannedPayoffChapters", {ns: "outlines"})} options={chapterOptions} selectedIds={payoff.payoffChapterNodeIds} onChange={ids => updateReferences("payoffs", payoff.nodeId, "payoffChapterNodeIds", ids)} />
                  <ReferenceChecklist label={uiI18n.t("otherLinkedNodes", {ns: "outlines"})} options={allNodeOptions.filter(option => option.id !== payoff.nodeId)} selectedIds={payoff.relatedNodeIds} onChange={ids => updateReferences("payoffs", payoff.nodeId, "relatedNodeIds", ids)} />
                </div>
              </details>
            </div>
          ))}
        </section>
      ) : null}

      {document.facts.length ? (
        <section className="space-y-3">
          <h4 className="text-sm font-medium">{uiI18n.t("fixedSettings", {ns: "outlines"})}</h4>
          {document.facts.map(fact => (
            <div key={fact.nodeId} className="space-y-2">
              <NodeTitleInput label={uiI18n.t("settingTitleLabel", {ns: "outlines", title: uiTextValue((fact.title), "template")})} value={fact.title} onChange={title => setDocument(current => updateImportNodeTitle(current, "facts", fact.nodeId, title))} />
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="space-y-1 text-xs text-muted-foreground">
                  <span>{uiI18n.t("scope", {ns: "outlines"})}</span>
                  <select
                    className={selectClassName}
                    value={fact.scope.type}
                    onChange={event => {
                      const type = event.target.value as "story" | "volume" | "chapter";
                      setDocument(current => ({
                        ...current,
                        facts: current.facts.map(item => item.nodeId === fact.nodeId ? { ...item, scope: { type } } : item),
                      }));
                    }}
                  >
                    <option value="story">{uiI18n.t("wholeBook", {ns: "outlines"})}</option>
                    <option value="volume">{uiI18n.t("specificVolume", {ns: "outlines"})}</option>
                    <option value="chapter">{uiI18n.t("specificChapter", {ns: "outlines"})}</option>
                  </select>
                </label>
                {fact.scope.type !== "story" ? (
                  <label className="space-y-1 text-xs text-muted-foreground">
                    <span>{fact.scope.type === "volume" ? uiI18n.t("selectVolume", {ns: "outlines"}) : uiI18n.t("selectChapter", {ns: "outlines"})}</span>
                    <select
                      className={selectClassName}
                      value={fact.scope.nodeId ?? ""}
                      onChange={event => setDocument(current => ({
                        ...current,
                        facts: current.facts.map(item => item.nodeId === fact.nodeId ? { ...item, scope: { type: fact.scope.type, nodeId: event.target.value } } : item),
                      }))}
                    >
                      <option value="" disabled>{uiI18n.t("pleaseSelect", {ns: "outlines"})}</option>
                      {(fact.scope.type === "volume" ? document.volumes : document.chapters).map(node => <option key={node.nodeId} value={node.nodeId}>{node.title}</option>)}
                    </select>
                  </label>
                ) : null}
              </div>
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">{uiI18n.t("adjustLinkedNodes", {ns: "outlines"})}</summary>
                <ReferenceChecklist label={uiI18n.t("linkedNodes", {ns: "outlines"})} options={allNodeOptions.filter(option => option.id !== fact.nodeId)} selectedIds={fact.relatedNodeIds} onChange={ids => updateReferences("facts", fact.nodeId, "relatedNodeIds", ids)} />
              </details>
            </div>
          ))}
        </section>
      ) : null}

      {preview.unclassified.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium"><UiText namespace="outlines" messageKey="viewUnclassifiedSource" values={{length: (preview.unclassified.length)}} /></summary>
          <div className="mt-3 space-y-2">{preview.unclassified.map((item, index) => <p key={index} className="whitespace-pre-wrap bg-muted/40 p-3 text-xs text-muted-foreground">{item}</p>)}</div>
        </details>
      ) : null}
      {preview.unmatchedSources.length ? <p role="alert" className="text-sm text-destructive"><UiText namespace="outlines" messageKey="unmatchedNodesWarning" values={{length: (preview.unmatchedSources.length)}} /></p> : null}
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">{uiI18n.t("verifyNodesAndSources", {ns: "outlines"})}</summary>
        <ul className="mt-3 space-y-3">
          {preview.coverage.map(item => (
            <li key={`${item.nodeId}-${item.start}-${item.end}`}>
              <p className="font-medium">{findOutlineNodeTitle(document, item.nodeId)}</p>
              <p className="mt-1 text-xs text-muted-foreground"><UiText namespace="outlines" messageKey="sourcePosition" values={{value1: (item.start + 1), end: (item.end)}} /></p>
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap bg-muted/50 p-3 text-xs text-muted-foreground">{item.text}</pre>
            </li>
          ))}
        </ul>
      </details>

      {hasEmptyTitle ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("fillTitlesBeforeConfirm", {ns: "outlines"})}</p> : null}
      {hasInvalidFactScope ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("selectScopeForFixedSettings", {ns: "outlines"})}</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : uiI18n.t("importConfirmFailed", {ns: "outlines"})}</p> : null}
      <Button onClick={() => onConfirm(document)} disabled={isConfirming || hasEmptyTitle || hasInvalidFactScope}>{isConfirming ? uiI18n.t("creatingOutline", {ns: "outlines"}) : uiI18n.t("confirmCreateOutline", {ns: "outlines"})}</Button>
    </section>
  );
}
