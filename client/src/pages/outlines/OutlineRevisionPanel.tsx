import { findOutlineNodeTitle, formatOutlineValue, outlineFieldLabels } from "./presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { formatDateTime, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import {
  compareOutlineRevisions,
  getOutlineRevision,
  listOutlineRevisions,
  restoreOutlineRevision,
  type OutlineChange,
} from "@/api/outlines";
import { Button } from "@/components/ui/button";


const sourceTypeLabels: Record<string, string> = {
  get manual() { return uiI18n.t("currentEditManually", {ns: "outlines"}); },
  get proposal() { return uiI18n.t("currentAiProposalAccepted", {ns: "outlines"}); },
  get import() { return uiI18n.t("currentImported", {ns: "outlines"}); },
  get restore() { return uiI18n.t("currentRestoredFromHistory", {ns: "outlines"}); },
  get initial_generation() { return uiI18n.t("currentInitialOutlineAccepted", {ns: "outlines"}); },
};

const changeKindLabels = {
  get added() { return uiI18n.t("currentItemAdded", {ns: "outlines"}); },
  get removed() { return uiI18n.t("currentItemRemoved", {ns: "outlines"}); },
  get updated() { return uiI18n.t("currentFieldsUpdated", {ns: "outlines"}); },
  get moved() { return uiI18n.t("currentItemMoved", {ns: "outlines"}); },
} as const;

interface OutlineRevisionPanelProps {
  outlineId: string;
  currentVersion: number;
  document: OutlineDocument;
  restoreDisabled: boolean;
  onRestored: () => Promise<void>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function nodeRecord(value: unknown): Record<string, unknown> {
  const record = asRecord(value);
  return record.node && typeof record.node === "object" ? asRecord(record.node) : record;
}

function changeTitle(change: OutlineChange): string {
  const node = nodeRecord(change.after ?? change.before);
  return String(node.title ?? node.name ?? change.nodeId);
}

function VersionSelector({ label, value, versions, onChange }: {
  label: string;
  value: number;
  versions: Array<{ id: string; version: number }>;
  onChange: (version: number) => void;
}) {
  useUiTranslation("outlines");
  return (
    <label className="block space-y-1.5 text-xs text-muted-foreground">
      <span>{label}</span>
      <select
        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
        value={value}
        onChange={event => onChange(Number(event.target.value))}
      >
        {versions.map(revision => <option key={revision.id} value={revision.version}><UiText namespace="outlines" messageKey="revisionVersion" values={{version: (revision.version)}} /></option>)}
      </select>
    </label>
  );
}

function FieldDiff({ field, before, after, beforeDocument, afterDocument }: { field: string; before: unknown; after: unknown; beforeDocument?: OutlineDocument; afterDocument?: OutlineDocument }) {
  useUiTranslation("outlines");
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{outlineFieldLabels[field] ?? field}</p>
      <dl className="outline-comparison mt-1">
        <div className="bg-muted/40 p-2"><dt className="text-xs text-muted-foreground">{uiI18n.t("startVersion", {ns: "outlines"})}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-xs">{formatOutlineValue(before, field, beforeDocument)}</dd></div>
        <div className="bg-muted/40 p-2"><dt className="text-xs text-muted-foreground">{uiI18n.t("targetVersion", {ns: "outlines"})}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-xs">{formatOutlineValue(after, field, afterDocument)}</dd></div>
      </dl>
    </div>
  );
}

function ChangeDetails({ change, beforeDocument, afterDocument }: { change: OutlineChange; beforeDocument: OutlineDocument; afterDocument: OutlineDocument }) {
  useUiTranslation("outlines");
  if (change.kind === "moved") {
    const before = asRecord(change.before);
    const after = asRecord(change.after);
    const beforeParent = typeof before.parent === "string" && before.parent !== "story" ? findOutlineNodeTitle(beforeDocument, before.parent) : uiI18n.t("currentStoryOutlineb223ee", {ns: "outlines"});
    const afterParent = typeof after.parent === "string" && after.parent !== "story" ? findOutlineNodeTitle(afterDocument, after.parent) : uiI18n.t("currentStoryOutlineb223ee", {ns: "outlines"});
    return (
      <div className="mt-2 space-y-2">
        {before.parent !== after.parent ? <FieldDiff field="parent" before={beforeParent} after={afterParent} /> : null}
        {before.order !== after.order ? <FieldDiff field="order" before={before.order} after={after.order} /> : null}
      </div>
    );
  }

  const before = nodeRecord(change.before);
  const after = nodeRecord(change.after);
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(field => field !== "nodeId")
    .filter(field => change.kind !== "updated" || JSON.stringify(before[field]) !== JSON.stringify(after[field]));
  return (
    <div className="mt-2 space-y-3">
      {fields.map(field => <FieldDiff key={field} field={field} before={before[field]} after={after[field]} beforeDocument={beforeDocument} afterDocument={afterDocument} />)}
    </div>
  );
}

export function OutlineRevisionPanel({ outlineId, currentVersion, document, restoreDisabled, onRestored }: OutlineRevisionPanelProps) {
  useUiTranslation("outlines");
  const queryClient = useQueryClient();
  const revisions = useQuery({
    queryKey: ["outline-revisions", outlineId],
    queryFn: () => listOutlineRevisions(outlineId),
  });
  const ordered = useMemo(
    () => [...(revisions.data ?? [])].sort((left, right) => right.version - left.version),
    [revisions.data],
  );
  const [fromSelection, setFromSelection] = useState<number | null>(null);
  const [toSelection, setToSelection] = useState<number | null>(null);
  const fromVersion = fromSelection !== null && ordered.some(item => item.version === fromSelection)
    ? fromSelection
    : ordered[1]?.version ?? ordered[0]?.version ?? 0;
  const toVersion = toSelection !== null && ordered.some(item => item.version === toSelection)
    ? toSelection
    : ordered[0]?.version ?? 0;
  const diff = useQuery({
    queryKey: ["outline-diff", outlineId, fromVersion, toVersion],
    queryFn: () => compareOutlineRevisions(outlineId, fromVersion, toVersion),
    enabled: ordered.length > 1 && fromVersion > 0 && toVersion > 0 && fromVersion !== toVersion,
  });
  const fromRevision = ordered.find(item => item.version === fromVersion);
  const toRevision = ordered.find(item => item.version === toVersion);
  const before = useQuery({ queryKey: ["outline-revision", outlineId, fromRevision?.id], queryFn: () => getOutlineRevision(outlineId, fromRevision!.id), enabled: !!fromRevision });
  const after = useQuery({ queryKey: ["outline-revision", outlineId, toRevision?.id], queryFn: () => getOutlineRevision(outlineId, toRevision!.id), enabled: !!toRevision });
  const restore = useMutation({
    mutationKey: ["outline-revision-decision", outlineId],
    mutationFn: (revisionId: string) => restoreOutlineRevision(outlineId, revisionId, currentVersion),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["outline-revisions", outlineId] });
      await onRestored();
    },
  });

  return (
    <section className="space-y-4">
      <div>
        <h3 className="font-medium">{uiI18n.t("revisionHistory", {ns: "outlines"})}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{uiI18n.t("revisionHistoryHint", {ns: "outlines"})}</p>
      </div>

      {revisions.isLoading ? <p className="text-sm text-muted-foreground">{uiI18n.t("loadingRevisionHistory", {ns: "outlines"})}</p> : null}
      {revisions.isError ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("revisionHistoryLoadFailed", {ns: "outlines"})}</p> : null}

      {ordered.length ? (
        <>
          <ol className="space-y-2 text-sm">
            {ordered.map(revision => (
              <li key={revision.id} className="flex items-baseline justify-between gap-3">
                <span>v{revision.version} · {sourceTypeLabels[revision.sourceType] ?? revision.sourceType}</span>
                <time className="shrink-0 text-xs text-muted-foreground" dateTime={revision.createdAt}>{formatDateTime(revision.createdAt, {year: "numeric", month: "long", day: "numeric"})}</time>
              </li>
            ))}
          </ol>

          <div className="grid grid-cols-2 gap-2 border-t border-border/50 pt-4">
            <VersionSelector label={uiI18n.t("startVersion", {ns: "outlines"})} value={fromVersion} versions={ordered} onChange={setFromSelection} />
            <VersionSelector label={uiI18n.t("targetVersion", {ns: "outlines"})} value={toVersion} versions={ordered} onChange={setToSelection} />
          </div>

          {fromVersion === toVersion ? <p className="text-xs text-muted-foreground">{uiI18n.t("selectTwoDifferentVersions", {ns: "outlines"})}</p> : null}
          {ordered.length < 2 ? <p className="text-xs text-muted-foreground">{uiI18n.t("saveAnotherRevisionHint", {ns: "outlines"})}</p> : null}
          {diff.isLoading || before.isLoading || after.isLoading ? <p className="text-sm text-muted-foreground">{uiI18n.t("comparingRevisions", {ns: "outlines"})}</p> : null}
          {diff.isError || before.isError || after.isError ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("diffLoadFailed", {ns: "outlines"})}</p> : null}
          {diff.data && !diff.data.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noContentDifferences", {ns: "outlines"})}</p> : null}
          {diff.data?.length && before.data && after.data ? (
            <ul className="space-y-4">
              {diff.data.map(change => (
                <li key={`${change.kind}-${change.nodeId}`} className="bg-muted/25 p-3">
                  <p className="text-sm font-medium">{changeKindLabels[change.kind]} · {changeTitle(change)}</p>
                  <ChangeDetails change={change} beforeDocument={before.data?.document ?? document} afterDocument={after.data?.document ?? document} />
                </li>
              ))}
            </ul>
          ) : null}

          <div className="space-y-2 border-t border-border/50 pt-4">
            <Button
              className="w-full"
              variant="secondary"
              disabled={restoreDisabled || !fromRevision || fromVersion === currentVersion || restore.isPending}
              onClick={() => fromRevision && restore.mutate(fromRevision.id)}
            ><UiText namespace="outlines" messageKey="restoreAsNewRevision" values={{fromVersion: (fromVersion)}} /></Button>
            <p className="text-xs text-muted-foreground">{uiI18n.t("restoreKeepsHistoryHint", {ns: "outlines"})}</p>
            {restore.isError ? <p role="alert" className="text-xs text-destructive">{restore.error instanceof Error ? restore.error.message : uiI18n.t("restoreFailed", {ns: "outlines"})}</p> : null}
            {restore.isSuccess ? <p className="text-xs text-green-700 dark:text-green-400">{uiI18n.t("restoreSuccess", {ns: "outlines"})}</p> : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
