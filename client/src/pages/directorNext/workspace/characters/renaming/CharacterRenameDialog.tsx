import { localizeMessage } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CharacterRenameMode, CharacterRenamePage, CharacterRenameSelection, CharacterRenameStatus } from "@ai-novel/shared/types/characters/rename";
import { executeCharacterRename, listCharacterRenames, previewCharacterRename, readCharacterRename } from "@/api/characters/rename";
import { getCharacterForwardPreview } from "@/api/characterForwardAdjustment";
import { createDirectorCommandKey } from "@/api/directorNext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { CharacterRenamePreview, renameSelectedCount } from "./CharacterRenamePreview";

const emptySelection = (): CharacterRenameSelection => ({excludedCategories: [], excludedChapterIds: [], excludedItemIds: [], includedAmbiguousIds: []});
const statusLabels: Record<CharacterRenameStatus, string> = {preview: "待确认", applying: "执行中", partial: "待继续", completed: "已完成",
  completed_with_conflicts: "已完成，部分位置需核对", rolling_back: "待完成回退", reverted: "已回退", reverted_with_conflicts: "已回退，部分位置需核对"};

export function CharacterRenameDialog({novelId, character, initialName = "", initialMode = "setting", onUpdated, onClose}: {
  novelId: string; character: {id: string; name: string}; initialName?: string; initialMode?: CharacterRenameMode;
  onUpdated: () => Promise<void>; onClose: () => void;
}) {
  useUiTranslation("characterRename");
  const queries = useQueryClient();
  const historyKey = ["character-renames", novelId, character.id];
  const history = useQuery({queryKey: historyKey, queryFn: () => listCharacterRenames(novelId, character.id)});
  const [newName, setNewName] = useState(initialName);
  const [mode, setMode] = useState<CharacterRenameMode>(initialMode);
  const [ambiguousName, setAmbiguousName] = useState(false);
  const [result, setResult] = useState<CharacterRenamePage | null>(null);
  const [selection, setSelection] = useState(emptySelection);
  const [confirmRevert, setConfirmRevert] = useState(false);
  function accept(next: CharacterRenamePage) {setResult(next); setSelection(next.operation.selection); setConfirmRevert(false);}
  const read = useMutation({mutationFn: (id: string) => readCharacterRename(novelId, character.id, id), onSuccess: accept});
  const preview = useMutation({
    mutationFn: async () => {
      const forward = mode === "story" ? await getCharacterForwardPreview(novelId, character.id) : null;
      if (forward?.blockedReason) throw new Error(forward.blockedReason);
      return previewCharacterRename(novelId, character.id, {requestId: createDirectorCommandKey(), newName: newName.trim(), mode, ambiguousName,
        ...(forward ? {effectiveFromChapterOrder: forward.effectiveFromChapterOrder} : {})});
    },
    onSuccess: next => {accept(next); void queries.invalidateQueries({queryKey: historyKey});},
  });
  const execute = useMutation({
    mutationFn: (action: "apply" | "revert") => executeCharacterRename(novelId, character.id, result!.operation.id, action, selection),
    onSuccess: async next => {accept(next); await queries.invalidateQueries({queryKey: historyKey}); await onUpdated();},
    onError: async () => {
      if (result) {
        try {accept(await readCharacterRename(novelId, character.id, result.operation.id)); await onUpdated();} catch { /* Keep the execution error visible. */ }
      }
      void queries.invalidateQueries({queryKey: historyKey});
    },
  });
  const busy = preview.isPending || read.isPending || execute.isPending;
  const operation = result?.operation;
  const canApply = operation && ["preview", "partial", "applying"].includes(operation.status);
  const canRevert = operation && ["partial", "applying", "rolling_back", "completed", "completed_with_conflicts"].includes(operation.status);
  const chosen = result ? renameSelectedCount(result.items, selection) : 0;
  const error = execute.error ?? preview.error ?? read.error;
  const reset = () => {setResult(null); setSelection(emptySelection()); setConfirmRevert(false); preview.reset(); execute.reset(); read.reset();};
  return <Dialog open onOpenChange={open => {if (!open && !busy) onClose();}}>
    <AppDialogContent title={uiI18n.t("title", {ns: "characterRename"})} description={uiI18n.t("description", {ns: "characterRename"})}
      onEscapeKeyDown={event => {if (busy) event.preventDefault();}} onInteractOutside={event => {if (busy) event.preventDefault();}}
      footer={<>
        <Button variant="ghost" disabled={busy} onClick={onClose}>{uiI18n.t("close", {ns: "characterRename"})}</Button>
        {!result ? <Button disabled={busy || !newName.trim()} onClick={() => preview.mutate()}>{preview.isPending ? uiI18n.t("scanning", {ns: "characterRename"}) : uiI18n.t("scan", {ns: "characterRename"})}</Button>
          : confirmRevert ? <>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmRevert(false)}>{uiI18n.t("keepChanges", {ns: "characterRename"})}</Button>
            <Button variant="destructive" disabled={busy} onClick={() => execute.mutate("revert")}>{execute.isPending ? uiI18n.t("reverting", {ns: "characterRename"}) : uiI18n.t("confirmRevert", {ns: "characterRename"})}</Button>
          </> : <>
            {canRevert && <Button variant="outline" disabled={busy} onClick={() => setConfirmRevert(true)}>{uiI18n.t("revert", {ns: "characterRename"})}</Button>}
            {canApply && <Button disabled={busy} onClick={() => execute.mutate("apply")}>{execute.isPending ? uiI18n.t("saving", {ns: "characterRename"}) : operation?.status === "preview" ? uiI18n.t("confirm", {ns: "characterRename"}) : uiI18n.t("continue", {ns: "characterRename"})}</Button>}
          </>}
      </>}>
      <div className="space-y-5">
        {!result ? <>
          <p className="text-sm">{uiI18n.t("currentName", {ns: "characterRename"})}<strong>{character.name}</strong></p>
          <label className="block space-y-2 text-sm font-medium">{uiI18n.t("newName", {ns: "characterRename"})}<Input autoFocus value={newName} onChange={event => setNewName(event.target.value)} maxLength={80} disabled={busy}/></label>
          <fieldset className="space-y-3 text-sm" disabled={busy}>
            <legend className="mb-2 font-medium">{uiI18n.t("whyRename", {ns: "characterRename"})}</legend>
            <label className="flex items-start gap-2"><input type="radio" name="character-rename-mode" className="mt-1" checked={mode === "setting"} onChange={() => setMode("setting")}/>
              <span>{uiI18n.t("settingMode", {ns: "characterRename"})}<span className="mt-1 block text-xs leading-5 text-muted-foreground">{uiI18n.t("settingHelp", {ns: "characterRename"})}</span></span></label>
            <label className="flex items-start gap-2"><input type="radio" name="character-rename-mode" className="mt-1" checked={mode === "story"} onChange={() => setMode("story")}/>
              <span>{uiI18n.t("storyMode", {ns: "characterRename"})}<span className="mt-1 block text-xs leading-5 text-muted-foreground">{uiI18n.t("storyHelp", {ns: "characterRename"})}</span></span></label>
          </fieldset>
          {mode === "setting" && <label className="flex items-start gap-2 text-sm text-muted-foreground"><input type="checkbox" className="mt-1" checked={ambiguousName} onChange={event => setAmbiguousName(event.target.checked)} disabled={busy}/>
            {uiI18n.t("ambiguousName", {ns: "characterRename"})}</label>}
        </> : <>
          <div className="space-y-2 rounded-md bg-muted/40 p-4 text-sm" role="status">
            <p className="font-medium">{operation!.oldName} → {operation!.newName} · {localizeMessage({key: `characterRename:statuses.${operation!.status}`}, statusLabels[operation!.status])}</p>
            {operation!.mode === "story" ? <p><UiText namespace="characterRename" messageKey="effectiveChapter" values={{effectiveFromChapterOrder: (operation!.effectiveFromChapterOrder)}} /></p>
              : operation!.status === "preview" ? <p><UiText namespace="characterRename" messageKey="scanSummary" values={{occurrences: (operation!.counts.occurrences), ambiguous: (operation!.counts.ambiguous), chosen: (chosen), value4: (operation!.counts.occurrences - chosen)}} /></p>
              : <p><UiText namespace="characterRename" messageKey="applySummary" values={{replaced: (operation!.counts.replaced), remaining: (operation!.counts.remaining), conflicts: (operation!.counts.conflicts)}} /></p>}
            <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("aliasNotice", {ns: "characterRename"})}</p>
          </div>
          {operation!.status === "preview" && operation!.mode === "setting" && renameSelectedCount(result.items.filter(item => item.category === "prose"), selection) > 0 && <p className="text-sm text-muted-foreground">{uiI18n.t("costNotice", {ns: "characterRename"})}</p>}
          {operation!.warnings.map((warning, index) => <p key={warning} className="text-sm text-muted-foreground">{localizeMessage(operation!.warningUiMessages?.[index], warning)}</p>)}
          {operation!.error && <p className="text-sm text-destructive">{localizeMessage(operation!.errorUiMessage, operation!.error)}</p>}
          {confirmRevert && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm">{uiI18n.t("revertNotice", {ns: "characterRename"})}</p>}
          <CharacterRenamePreview key={operation!.id} result={result} selection={selection} onSelection={setSelection} disabled={busy}/>
          {["preview", "completed", "completed_with_conflicts", "reverted", "reverted_with_conflicts"].includes(operation!.status) && <Button variant="outline" disabled={busy} onClick={reset}>
            {operation!.status === "preview" ? uiI18n.t("editRequest", {ns: "characterRename"}) : uiI18n.t("anotherRequest", {ns: "characterRename"})}
          </Button>}
        </>}
        {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
        <details className="border-t border-border/50 pt-4 text-sm" open={!result && history.data?.some(item => ["partial", "applying", "rolling_back"].includes(item.status)) || undefined}>
          <summary className="cursor-pointer font-medium">{uiI18n.t("history", {ns: "characterRename"})}</summary>
          <div className="mt-2 divide-y divide-border/40">
            {history.data?.map(record => <button key={record.id} type="button" disabled={busy} onClick={() => {execute.reset(); preview.reset(); read.mutate(record.id);}}
              className="flex w-full items-center justify-between gap-3 py-3 text-left hover:text-primary disabled:opacity-50">
              <span>{record.oldName} → {record.newName}</span><span className="text-xs text-muted-foreground">{localizeMessage({key: `characterRename:statuses.${record.status}`}, statusLabels[record.status])}</span>
            </button>)}
            {history.isPending && <p className="py-3 text-muted-foreground">{uiI18n.t("loadingHistory", {ns: "characterRename"})}</p>}
            {history.data?.length === 0 && <p className="py-3 text-muted-foreground">{uiI18n.t("emptyHistory", {ns: "characterRename"})}</p>}
            {history.isError && <Button variant="ghost" onClick={() => void history.refetch()}>{uiI18n.t("reloadHistory", {ns: "characterRename"})}</Button>}
          </div>
        </details>
      </div>
    </AppDialogContent>
  </Dialog>;
}
