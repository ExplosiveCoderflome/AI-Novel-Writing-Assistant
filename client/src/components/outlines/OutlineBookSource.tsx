import { findOutlineNodeTitle, formatOutlineValue, outlineFieldLabels } from "../../pages/outlines/presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link} from "react-router-dom";
import {applyOutlineSourceChanges, getOutlineRevision} from "@/api/outlines";
import type {ApiHttpError} from "@/api/client";
import {queryKeys} from "@/api/queryKeys";
import type {OutlineBookBindingView, OutlineSourceChangesInput, OutlineSyncableSourceChange} from "@ai-novel/shared/types/outlineOpenBook";
import {Button} from "@/components/ui/button";
import {OutlineSetupRecovery} from "./OutlineSetupRecovery";
import {OutlinePreservationDetails} from "./OutlinePreservationDetails";


const changeKey = ({ nodeId, field }: { nodeId: string; field: string }) => `${nodeId}:${field}`;

function readOnlySourceDifferences(binding: OutlineBookBindingView, pendingChanges: OutlineSyncableSourceChange[]) {
  const pendingKeys = new Set(pendingChanges.map(changeKey));
  const volumeIds = new Set(binding.mapping.volumes.map(volume => volume.nodeId));
  const effectiveText = new Map(binding.policy.rules
    .filter(rule => rule.field === "synopsis" || (rule.field === "summary" && volumeIds.has(rule.nodeId)))
    .map(rule => [changeKey(rule), rule.value]));

  return (binding.sourceDifferences ?? []).flatMap(change => {
    const left = change.before as Record<string, unknown> | undefined;
    const right = change.after as Record<string, unknown> | undefined;
    const before = (change.kind === "moved" ? left?.node : left) as Record<string, unknown> | undefined;
    const after = (change.kind === "moved" ? right?.node : right) as Record<string, unknown> | undefined;
    const fields = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter(field => {
      const key = changeKey({nodeId: change.nodeId, field});
      const latest = after?.[field];
      return field !== "nodeId" && JSON.stringify(before?.[field]) !== JSON.stringify(latest)
        && !pendingKeys.has(key) && !(typeof latest === "string" && effectiveText.get(key) === latest);
    });
    return change.kind !== "updated" || fields.length ? [{...change, before, after, fields}] : [];
  });
}

export function OutlineBookSource({binding, onOpenPreparation}: {
  binding: OutlineBookBindingView;
  onOpenPreparation?: () => void;
}) {
  const { t } = useUiTranslation("outlines");
  const source=useQuery({queryKey:["outline-revision",binding.projectId,binding.revisionId],queryFn:()=>getOutlineRevision(binding.projectId,binding.revisionId)});
  const changes = binding.syncableChanges ?? [];
  const readOnlyDifferences = readOnlySourceDifferences(binding, changes);
  const remainingCount = changes.length + readOnlyDifferences.length;
  const revisionSummary = t("sourceRemainingDifferences", {version: binding.currentVersion, count: remainingCount});
  const previewKey = `${binding.currentRevisionId}:${binding.policyVersion}`;
  const [selection, setSelection] = useState<{ key: string; fields: Set<string> }>();
  const selectedFields = changes.filter(change => selection?.key === previewKey && selection.fields.has(changeKey(change)));
  const queries = useQueryClient();
  const refreshBook = () => Promise.all([
    queries.invalidateQueries({queryKey:["directorBookWorkspace",binding.novelId]}),
    queries.invalidateQueries({queryKey:["directorNovelMetadata",binding.novelId]}),
    queries.invalidateQueries({queryKey:["outline-book-binding",binding.projectId]}),
    queries.invalidateQueries({queryKey:queryKeys.directorNext.summary(binding.novelId)}),
    queries.invalidateQueries({queryKey:queryKeys.directorNext.detail(binding.novelId)}),
  ]);
  const apply = useMutation({
    mutationFn: (input: OutlineSourceChangesInput) => applyOutlineSourceChanges(binding.projectId, input),
    onSuccess: async () => {
      setSelection(undefined);
      await refreshBook();
    },
    onError: async (error: ApiHttpError) => {
      if (error.code === "OUTLINE_SOURCE_SYNC_STALE" || error.code === "OUTLINE_POLICY_CONFLICT") {
        setSelection(undefined);
        await refreshBook();
      }
    },
  });
  const appliedFields = apply.data?.policy.rules.filter(rule => apply.variables?.fields.some(field =>
    field.nodeId === rule.nodeId && field.field === rule.field
  )) ?? [];
  const receiptAheadOfPreview = Boolean(apply.data && apply.data.policyVersion > binding.policyVersion);
  const submitSelection = () => {
    if (!receiptAheadOfPreview && binding.currentRevisionId && selectedFields.length) {
      apply.mutate({
        sourceRevisionId: binding.currentRevisionId,
        expectedPolicyVersion: binding.policyVersion,
        fields: selectedFields.map(({nodeId, field}) => ({nodeId, field})),
      });
    }
  };
  const errorCode = apply.error?.code;
  const errorText = errorCode === "OUTLINE_SOURCE_SYNC_STALE" || errorCode === "OUTLINE_POLICY_CONFLICT"
    ? t("sourceChangesStale")
    : errorCode === "OUTLINE_SOURCE_SYNC_BUSY"
      ? t("sourceChangesRunBusy")
      : errorCode === "OUTLINE_SOURCE_SYNC_RENAME_BUSY"
        ? t("sourceChangesRenameBusy")
      : apply.error?.message;
  const fieldLabel = (nodeId: string, field: string) => {
    if (field === "synopsis") return t("sourceStorySynopsis");
    const volumeIndex = binding.mapping.volumes.findIndex(volume => volume.nodeId === nodeId);
    const volume = source.data && volumeIndex >= 0
      ? findOutlineNodeTitle(source.data.document, nodeId)
      : t("sourceVolumeNumber", {number: volumeIndex + 1});
    return t("sourceVolumeSummary", {volume});
  };
  const kinds={get added() { return uiI18n.t("currentAdd0006d6", {ns: "outlines"}); },get removed() { return uiI18n.t("currentRemove", {ns: "outlines"}); },get updated() { return uiI18n.t("currentEdit", {ns: "outlines"}); },get moved() { return uiI18n.t("currentMove", {ns: "outlines"}); }};
  return <section className="shrink-0 rounded-md bg-muted/30 px-4 py-3 text-sm" aria-label={uiI18n.t("outlineSourceBindingSummary", {ns: "outlines"})}>
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"><p><strong>{uiI18n.t("writeFromOutline", {ns: "outlines"})}</strong><span className="ml-3 text-muted-foreground"><UiText namespace="outlines" messageKey="bindingRevisionSummary" values={{revisionVersion: (binding.revisionVersion), length: (binding.mapping.volumes.length), length3: (binding.mapping.chapters.length)}} /></span></p><Button asChild variant="ghost" size="sm"><Link to={`/outlines/${binding.projectId}`}>{uiI18n.t("openSourceOutlineWorkspace", {ns: "outlines"})}</Link></Button></div>
    <p className="mt-1 text-xs leading-6 text-muted-foreground">{uiI18n.t("outlineOpenBookNotes", {ns: "outlines"})}</p>
    <details className="mt-2"><summary className="cursor-pointer text-xs"><UiText namespace="outlines" messageKey="viewAdoptedOutlineDetails" values={{revisionVersion: (binding.revisionVersion)}} /></summary><div className="mt-3 max-h-72 space-y-4 overflow-y-auto pr-2">
      {source.data ? <OutlinePreservationDetails policy={binding.policy} document={source.data.document}/> : <p className="text-xs text-muted-foreground">{source.isError ? uiI18n.t("sourceRevisionLoadFailed", {ns: "outlines"}) : uiI18n.t("loadingSourceRevision", {ns: "outlines"})}</p>}
      {binding.mapping.volumes.map(volume=><p key={volume.nodeId} className="text-xs"><UiText namespace="outlines" messageKey="volumeChapterBudgetSummary" values={{value1: (source.data ? findOutlineNodeTitle(source.data.document,volume.nodeId) : uiI18n.t("volumeFallback", {ns: "outlines"})), chapterQuota: (volume.chapterQuota), from: (volume.from), to: (volume.to)}} /></p>)}
    </div></details>
    {remainingCount > 0 ? (
      <details className="mt-2 text-sm" aria-label={t("sourceOutlineNewRevisionDiff")}>
        <summary className="cursor-pointer font-medium">
          {revisionSummary}
        </summary>
        <div className="mt-3 space-y-3">
          {changes.length > 0 ? (
            <>
              <p className="text-xs leading-6 text-muted-foreground">{t("sourceChangesInstructions")}</p>
              <div className="max-h-72 divide-y divide-border/40 overflow-y-auto pr-2">
                {changes.map(change => {
                  const key = changeKey(change);
                  return <section key={key} className="space-y-2 py-3 first:pt-1">
                    <label className="flex w-fit cursor-pointer items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        checked={selectedFields.some(item => changeKey(item) === key)}
                        disabled={apply.isPending || receiptAheadOfPreview}
                        className="size-4 shrink-0 accent-primary"
                        onChange={event => {
                          const checked = event.currentTarget.checked;
                          setSelection(previous => {
                            const fields = new Set(previous?.key === previewKey ? previous.fields : []);
                            if (checked) fields.add(key);
                            else fields.delete(key);
                            return { key: previewKey, fields };
                          });
                        }}
                      />
                      <span>{fieldLabel(change.nodeId, change.field)}</span>
                    </label>
                    <dl className="grid gap-3 text-xs leading-6 md:grid-cols-2">
                      <div className="min-w-0"><dt className="font-medium">{t("sourceCurrentBookText")}</dt><dd className="whitespace-pre-wrap break-words text-muted-foreground">{change.before || t("sourceFieldEmpty")}</dd></div>
                      <div className="min-w-0"><dt className="font-medium">{t("sourceLatestOutlineText")}</dt><dd className="whitespace-pre-wrap break-words">{change.after || t("sourceFieldEmpty")}</dd></div>
                    </dl>
                  </section>;
                })}
              </div>
              <Button type="button" size="sm" disabled={apply.isPending || receiptAheadOfPreview || !binding.currentRevisionId || !selectedFields.length} onClick={submitSelection}>
                {apply.isPending ? t("sourceChangesApplying") : t("applySelectedSourceChanges")}
              </Button>
              {receiptAheadOfPreview ? <Button type="button" variant="ghost" size="sm" onClick={() => void refreshBook()}>{t("refreshSourceChanges")}</Button> : null}
            </>
          ) : binding.currentRevisionId ? <p className="text-xs leading-6 text-muted-foreground">{t("sourceTextMatchesBook")}</p> : null}
          {readOnlyDifferences.length > 0 ? <details>
            <summary className="cursor-pointer text-xs">{t("sourceReadOnlyDifferences")}</summary>
            <div className="mt-3 max-h-64 space-y-3 overflow-y-auto pr-2">{readOnlyDifferences.map(({nodeId,kind,before,after,fields})=>{
              const title=kind==="added" ? String(after?.title ?? after?.name ?? uiI18n.t("currentNewContent", {ns: "outlines"})) : source.data ? findOutlineNodeTitle(source.data.document,nodeId) : uiI18n.t("currentRelatedWritingContent", {ns: "outlines"});
              return <section key={nodeId} className="border-t border-border/40 pt-2">
                <h3 className="text-sm font-medium">{kinds[kind]} · {title}</h3>
                {kind==="moved" ? <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("nodePositionAdjusted", {ns: "outlines"})}</p> : null}
                {fields.filter(field=>outlineFieldLabels[field]).map(field=><div key={field} className="mt-2 text-xs leading-6">
                  <p className="font-medium">{outlineFieldLabels[field]}</p>
                  <p className="text-muted-foreground"><UiText namespace="outlines" messageKey="sourceOriginalTextLabel" values={{value1: formatOutlineValue(before?.[field],field,source.data?.document)}} /></p>
                  <p><UiText namespace="outlines" messageKey="newRevisionLabel" values={{value1: formatOutlineValue(after?.[field],field,source.data?.document)}} /></p>
                </div>)}
              </section>;
            })}</div>
          </details> : null}
          <Button asChild variant="ghost" size="sm"><Link to={`/outlines/${binding.projectId}`}>{t("viewVersionsInOutlineWorkspace")}</Link></Button>
        </div>
      </details>
    ) : binding.currentRevisionId && binding.currentVersion !== binding.revisionVersion ? (
      <div className="mt-2">
        <p className="font-medium">{revisionSummary}</p>
        <p className="text-xs leading-6 text-muted-foreground">{t("sourceTextMatchesBook")}</p>
      </div>
    ) : null}
    {errorText ? <p role="alert" className="mt-2 text-xs leading-6 text-destructive">{errorText}</p> : null}
    {apply.isSuccess ? <div role="status" className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <span>{t("sourceChangesApplied")}</span>
      {onOpenPreparation ? <Button variant="ghost" size="sm" onClick={onOpenPreparation}>{t("openChapterPreparation")}</Button> : null}
    </div> : null}
    {appliedFields.length ? <details className="mt-2 text-xs">
      <summary className="cursor-pointer">{t("sourceAppliedText")}</summary>
      <dl className="mt-2 max-h-48 divide-y divide-border/40 overflow-y-auto pr-2">
        {appliedFields.map(rule => <div key={`${rule.nodeId}:${rule.field}`} className="py-2">
          <dt className="font-medium">{fieldLabel(rule.nodeId, rule.field)}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-words leading-6">{String(rule.value || t("sourceFieldEmpty"))}</dd>
        </div>)}
      </dl>
    </details> : null}
    {binding.setupState.error ? <OutlineSetupRecovery binding={binding}/> : null}
  </section>;
}
