import { findOutlineNodeTitle, formatOutlineValue, outlineFieldLabels, localizeOutlineText } from "./presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { BeatList } from "./workspace/volumeRhythm/BeatList";
import type { VolumeBeat } from "@ai-novel/shared/types/novel";
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { getOutlineRevision, listOutlineRevisions } from "@/api/outlines";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import type {
  OutlineInitialProposalPayload,
  OutlineProposal,
  OutlineProposalOperation,
} from "@/api/outlines";
import { Button } from "@/components/ui/button";
import {
  findMissingOperationDependencies,
  canApplyOperationSelection,
} from "./outlineProposalSelection";
import { InitialDraftReading } from "./workspace/InitialDraftReading";
import { findOutlineNode } from "./outlineNodes";

const operationKindLabels = {
  get add_node() { return uiI18n.t("currentAdd0006d6", {ns: "outlines"}); },
  get update_fields() { return uiI18n.t("currentEdit", {ns: "outlines"}); },
  get remove_node() { return uiI18n.t("currentRemove", {ns: "outlines"}); },
  get move_node() { return uiI18n.t("currentMove", {ns: "outlines"}); },
} as const;

const nodeTypeLabels = {
  get volume() { return uiI18n.t("currentVolume", {ns: "outlines"}); },
  get chapter() { return uiI18n.t("currentChapterf12d1c", {ns: "outlines"}); },
  get character() { return uiI18n.t("currentCharacter", {ns: "outlines"}); },
  get payoff() { return uiI18n.t("currentSetupOrHook", {ns: "outlines"}); },
  get fact() { return uiI18n.t("fixedSettings", {ns: "outlines"}); },
} as const;

interface OutlineProposalPanelProps {
  round?: number;
  proposal: OutlineProposal;
  document: OutlineDocument;
  isApplying: boolean;
  applyDisabled?: boolean;
  readOnly?: boolean;
  appliedIds?: string[];
  renderContext?: (base: OutlineDocument) => ReactNode;
  onApply: (operationIds: string[]) => void;
  currentVersion: number;
  personName?: string;
  onLater: () => void;
}

function operationTitle(operation: OutlineProposalOperation, document: OutlineDocument): string {
  const targetTitle = operation.nodeId ? findOutlineNodeTitle(document, operation.nodeId) : "";
  if (operation.kind === "add_node") {
    const title = operation.fields?.title ?? operation.fields?.name ?? uiI18n.t("currentNewItem", {ns: "outlines"});
    return uiI18n.t("currentOperationAddTitle", {ns:"outlines",type:operation.nodeType ? nodeTypeLabels[operation.nodeType] : uiI18n.t("currentItem", {ns: "outlines"}),title:String(title)});
  }
  return uiI18n.t("currentOperationTitle", {ns:"outlines",operation:operationKindLabels[operation.kind],title:targetTitle||uiI18n.t("currentItem", {ns: "outlines"})});
}

function FieldChanges({ operation, document, titles, current, version, oldVersion, historical }: { historical: boolean; current?: OutlineDocument; version: number; oldVersion?: number; operation: OutlineProposalOperation; document: OutlineDocument; titles: Record<string, string> }) {
  useUiTranslation("outlines");
  const target = operation.nodeId ? findOutlineNode(document, operation.nodeId) : undefined;
  const targetRecord = target as unknown as Record<string, unknown> | undefined;
  const live = current && operation.nodeId ? findOutlineNode(current, operation.nodeId) as unknown as Record<string, unknown> | undefined : undefined;
  if (operation.kind === "move_node") {
    return (
      <dl className="outline-comparison text-xs">
        <div><dt className="text-muted-foreground">{current ? uiI18n.t("currentVolumeInCurrentDraftV", {ns: "outlines", version: uiTextValue((version), "template")}) : uiI18n.t("originalVolume", {ns: "outlines"})}</dt><dd className="mt-1 whitespace-pre-wrap">{(current ? live : targetRecord)?.volumeNodeId ? findOutlineNodeTitle(current ?? document, String((current ? live : targetRecord)?.volumeNodeId)) : uiI18n.t("emptyValue", {ns: "outlines"})}</dd></div>
        <div><dt className="text-muted-foreground">{current ? uiI18n.t("currentVolumeInTheEarlierSuggestion", {ns: "outlines"}) : uiI18n.t("adjustedVolume", {ns: "outlines"})}</dt><dd className="mt-1 whitespace-pre-wrap">{operation.parentNodeId ? findOutlineNodeTitle(document, operation.parentNodeId) : uiI18n.t("emptyValue", {ns: "outlines"})}</dd></div>
      </dl>
    );
  }
  if (operation.kind === "remove_node") {
    return <p className="text-xs text-muted-foreground">{uiI18n.t("nodeRemovalNotice", {ns: "outlines"})}</p>;
  }
  const fields = Object.entries(operation.fields ?? {});
  if (!fields.length) return null;
  return (
    <div className="space-y-2">
      {fields.map(([field, after]) => (
        <div key={field} className="text-xs">
          <p className="font-medium text-muted-foreground">{outlineFieldLabels[field] ?? field}</p>
          <dl className="outline-comparison mt-1">
            <div className="bg-muted/40 p-2"><dt className="text-muted-foreground">{historical ? uiI18n.t("currentOriginalAtThatRevision", {ns: "outlines"}) : uiI18n.t("currentCurrentDraft", {ns: "outlines"})} v{version}</dt><dd className="mt-1 whitespace-pre-wrap break-words">{formatOutlineValue((current ? live : targetRecord)?.[field], field, current ?? document)}</dd></div>
            <div className="bg-muted/40 p-2"><dt className="text-muted-foreground">{current ? uiI18n.t("currentEarlierSuggestionBasedOnV", {ns: "outlines", oldVersion: uiTextValue((oldVersion), "template")}) : uiI18n.t("currentSuggestedDraft", {ns: "outlines"})}</dt><dd className="mt-1 whitespace-pre-wrap break-words">{formatOutlineValue(after, field, document, titles)}</dd></div>
          </dl>
          {current && <details className="outline-base-text"><summary><UiText namespace="outlines" messageKey="currentViewTheOriginalTextAtV" values={{oldVersion: (oldVersion)}} /></summary><p>{formatOutlineValue(targetRecord?.[field], field, document)}</p></details>}
        </div>
      ))}
    </div>
  );
}

export function OutlineProposalPanel({ proposal, document: currentDocument, isApplying, applyDisabled, readOnly, appliedIds, renderContext, onApply, onLater, currentVersion, personName, round }: OutlineProposalPanelProps) {
  useUiTranslation("outlines");
  const revisions = useQuery({ queryKey: ["outline-revisions", proposal.projectId], queryFn: () => listOutlineRevisions(proposal.projectId) });
  const baseRevision = revisions.data?.find(item => item.version === proposal.baseVersion);
  const base = useQuery({ queryKey: ["outline-revision", proposal.projectId, baseRevision?.id], queryFn: () => getOutlineRevision(proposal.projectId, baseRevision!.id), enabled: !!baseRevision });
  const document = base.data?.document ?? currentDocument;
  const payload = useMemo(
    () => JSON.parse(proposal.proposalJson) as OutlineInitialProposalPayload | { operations: OutlineProposalOperation[] },
    [proposal.proposalJson],
  );
  const stale = proposal.status === "pending" && proposal.baseVersion !== currentVersion;
  const replacesOutline = proposal.kind === "initial_generation" && (Object.entries(document.story).some(([key, value]) =>
    key !== "title" && key !== "nodeId" && Boolean(value)) || [document.volumes, document.chapters, document.characters, document.payoffs, document.facts].some(group => group.length));
  const operations = "operations" in payload ? payload.operations : [];
  const titles: Record<string, string> = {};
  for (const operation of operations) {
    const title = operation.fields?.title ?? operation.fields?.name;
    if (typeof title === "string") {
      if (operation.nodeId) titles[operation.nodeId] = title;
      if (operation.clientRef) titles[operation.clientRef] = title;
    }
  }
  const operationTitles = Object.fromEntries(operations.map(operation => [operation.operationId, operationTitle(operation, document)]));
  const displayText = (text: string) => localizeOutlineText(text, operationTitles);
  const allOperationIds = useMemo(() => operations.map(operation => operation.operationId), [operations]);
  const [selectedIds, setSelectedIds] = useState<string[]>(allOperationIds);
  const selected = new Set(selectedIds);
  const missingDependencies = findMissingOperationDependencies(operations, selectedIds);
  const allMissingDependencies = findMissingOperationDependencies(operations, allOperationIds);
  const selectedIsComplete = canApplyOperationSelection(operations, selectedIds);

  const only = operations.find(op => selected.has(op.operationId));
  const personFields = personName && selectedIds.length === 1 && only?.kind === "update_fields"
    && document.characters.some(p => p.nodeId === only.nodeId && p.name === personName) ? Object.keys(only.fields ?? {}).length : 0;
  const toggleOperation = (operationId: string) => {
    setSelectedIds(current => current.includes(operationId)
      ? current.filter(id => id !== operationId)
      : [...current, operationId]);
  };

  const dependencyName = (operationId: string) => {
    const dependency = operations.find(operation => operation.operationId === operationId);
    return dependency ? operationTitle(dependency, document) : uiI18n.t("currentRelatedChange", {ns: "outlines"});
  };

  if (revisions.isLoading || base.isLoading) return <p className="text-sm text-muted-foreground">{uiI18n.t("loadingProposalBaseRevision", {ns: "outlines"})}</p>;
  if (revisions.isError || base.isError || !base.data) return <p role="alert" className="text-sm text-destructive">{uiI18n.t("currentTheOutlineAtThatRevisionCouldNotBe", {ns: "outlines"})}<button className="underline" onClick={() => { void revisions.refetch(); if (baseRevision) void base.refetch(); }}>{uiI18n.t("reload", {ns: "outlines"})}</button></p>;

  if (proposal.kind === "volume_beats") {
    const sheet = operations.find(op => Array.isArray(op.fields?.beats));
    const volume = document.volumes.find(v=>v.nodeId===sheet?.nodeId);
    if (!sheet || !volume) return <p role="alert">{uiI18n.t("currentTheBeatSuggestionsForThisVolumeCouldNot", {ns: "outlines"})}</p>;
    const assigned = new Map(operations.map(op=>[op.nodeId,op.fields?.beatKey as string | undefined]));
    const chapters = document.chapters.filter(ch=>ch.volumeNodeId===volume.nodeId).sort((a,b)=>a.order-b.order);
    const current = currentDocument.volumes.find(v=>v.nodeId===volume.nodeId);
    return <section className="outline-proposal-body"><h3>{uiI18n.t("currentSuggestedVolumeBeatsAndChapterAssignments", {ns: "outlines"})}</h3>
      <BeatList beats={sheet.fields!.beats as VolumeBeat[]} chapters={chapters.map(ch=>({...ch,beatKey:assigned.get(ch.nodeId)}))}/>
      {current?.beats && <details className="outline-volume"><summary>{uiI18n.t("currentCompareWithTheCurrentDraftSBeats", {ns: "outlines"})}</summary><BeatList beats={current.beats} chapters={currentDocument.chapters.filter(c=>c.volumeNodeId===current.nodeId)}/></details>}
      {!readOnly && <Button disabled={applyDisabled || isApplying} onClick={()=>onApply(allOperationIds)}>{uiI18n.t("currentAcceptThisVolumeSBeatsAndChapterAssignments", {ns: "outlines"})}</Button>}
    </section>;
  }
  return (
    <section className="space-y-4 outline-proposal-body">
      <div>
        <p className="mt-1 text-xs text-muted-foreground"><UiText namespace="outlines" messageKey="currentBasedOnRevisionV" values={{value1: (round && (uiI18n.t("currentRound", {ns: "outlines", round: uiTextValue((round), "template")}) + " ")), baseVersion: (proposal.baseVersion), value3: (stale ? uiI18n.t("currentExpandEachItemToViewTheOriginalText", {ns: "outlines"}) : readOnly ? uiI18n.t("currentCompareTheChangesAtThatRevision", {ns: "outlines"}) : "operations" in payload ? uiI18n.t("currentSelectTheChangesYouWantToKeepThen", {ns: "outlines"}) : replacesOutline ? uiI18n.t("currentAcceptingThisDraftReplacesTheCompleteOutlineOf", {ns: "outlines", title: uiTextValue((document.story.title), "template"), baseVersion: uiTextValue((proposal.baseVersion), "template")}) : uiI18n.t("currentReviewTheStoryPlanAfterAcceptingItYou", {ns: "outlines"}))}} /></p>
      </div>

      {"operations" in payload ? (
        <>
          {!readOnly && operations.length > 1 && <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground"><UiText namespace="outlines" messageKey="selectedCount" values={{length: (selectedIds.length), length2: (operations.length)}} /></span>
            <Button type="button" size="sm" variant="ghost" disabled={isApplying}
              onClick={() => setSelectedIds(selectedIds.length === operations.length ? [] : allOperationIds)}>
              {selectedIds.length === operations.length ? uiI18n.t("currentDeselectAll", {ns: "outlines"}) : uiI18n.t("selectAll", {ns: "outlines"})}
            </Button>
          </div>}
          <ul className="divide-y divide-border/60">
            {operations.map(operation => {
              const fields = Object.keys(operation.fields ?? {});
              const ownMissing = missingDependencies.find(result => result.operationId === operation.operationId);
              return (
                <li key={operation.operationId} className="space-y-3 py-4">
                  <label className="flex cursor-pointer items-start gap-2">
                    {!readOnly && <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 shrink-0 accent-primary"
                      disabled={isApplying}
                      checked={selected.has(operation.operationId)}
                      onChange={() => toggleOperation(operation.operationId)}
                    />}
                    <span className="text-sm font-medium">{operationTitle(operation, document)}</span>
                    {readOnly && appliedIds && <span className="text-xs text-muted-foreground">{appliedIds.includes(operation.operationId) ? uiI18n.t("currentAccepted", {ns: "outlines"}) : uiI18n.t("currentNotAccepted", {ns: "outlines"})}</span>}
                  </label>
                  {operation.kind === "update_fields" && fields.length > 1 && <p className="text-xs text-muted-foreground"><UiText namespace="outlines" messageKey="currentFieldsCombinedIntoOneChange" values={{value1: (fields.map(field => outlineFieldLabels[field] ?? field).join(uiI18n.t("currentListSeparator", {ns:"outlines"}))), length: (fields.length)}} /></p>}
                  {operation.dependsOn.length ? (
                    <p className="text-xs text-muted-foreground"><UiText namespace="outlines" messageKey="prerequisiteDependencies" values={{value1: (operation.dependsOn.map(dependencyName).join(uiI18n.t("currentListSeparator", {ns:"outlines"})))}} /></p>
                  ) : null}
                  {!readOnly && ownMissing ? (
                    <p role="alert" className="text-xs text-destructive"><UiText namespace="outlines" messageKey="alsoSelectRequired" values={{value1: (ownMissing.dependencyIds.map(dependencyName).join(uiI18n.t("currentListSeparator", {ns:"outlines"})))}} /></p>
                  ) : null}
                  <FieldChanges operation={operation} document={document} titles={titles} version={stale ? currentVersion : proposal.baseVersion} current={stale ? currentDocument : undefined} oldVersion={proposal.baseVersion} historical={!stale && proposal.baseVersion !== currentVersion} />
                  <p className="text-xs text-muted-foreground"><UiText namespace="outlines" messageKey="suggestionReasonLabel" values={{value1: (displayText(operation.reason))}} /></p>
                  {operation.affectedNodeIds.length ? (
                    <p className="text-xs text-muted-foreground"><UiText namespace="outlines" messageKey="affectedScope" values={{value1: (operation.affectedNodeIds.map(id => titles[id] ?? findOutlineNodeTitle(document, id)).join(uiI18n.t("currentListSeparator", {ns:"outlines"})))}} /></p>
                  ) : null}
                  {operation.risks.length ? <p className="text-xs text-amber-700 dark:text-amber-400"><UiText namespace="outlines" messageKey="risksToNote" values={{value1: (displayText(operation.risks.join(uiI18n.t("currentObjectSeparator", {ns:"outlines"}))))}} /></p> : null}
                </li>
              );
            })}
          </ul>
          {!readOnly && operations.length > 0 && !selectedIds.length ? <p role="alert" className="text-xs text-destructive">{uiI18n.t("selectAtLeastOneOperation", {ns: "outlines"})}</p> : null}
          {!readOnly && missingDependencies.length ? <p role="alert" className="text-xs text-destructive">{uiI18n.t("currentSelectTheRelatedChangesMarkedAboveTogether", {ns: "outlines"})}</p> : null}
          {allMissingDependencies.length ? <p role="alert" className="text-xs text-destructive">{uiI18n.t("unknownDependencyOperations", {ns: "outlines"})}</p> : null}
        </>
      ) : <InitialDraftReading payload={payload} />}

      {renderContext?.(document)}
      {!readOnly && <div className="outline-reading-actions">
        {"operations" in payload ? operations.length > 0 && (
          <Button onClick={() => onApply(selectedIds)} disabled={isApplying || applyDisabled || !selectedIsComplete}>
            {isApplying ? uiI18n.t("currentProcessing", {ns: "outlines"}) : personFields ? uiI18n.t("currentAcceptChangesToFields", {ns: "outlines", personName: uiTextValue((personName), "template"), personFields: uiTextValue((personFields), "template")}) : uiI18n.t("applySelectedCount", {ns: "outlines", length: uiTextValue((selectedIds.length), "template")})}
          </Button>
        ) : (
          <Button onClick={() => onApply([])} disabled={isApplying || applyDisabled}>{replacesOutline ? uiI18n.t("currentConfirmReplacingTheCompleteOutlineWithThisDraft", {ns: "outlines"}) : uiI18n.t("currentUseThisInitialDraft", {ns: "outlines"})}</Button>
        )}
        <Button variant="ghost" onClick={onLater} disabled={isApplying}>{uiI18n.t("currentSetAsideForNow", {ns: "outlines"})}</Button>
      </div>}
    </section>
  );
}
