import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CharacterRenameMode, CharacterRenamePage, CharacterRenameSelection, CharacterRenameStatus } from "@ai-novel/shared/types/characters/rename";
import { executeCharacterRename, listCharacterRenames, previewCharacterRename, readCharacterRename } from "@/api/characters/rename";
import { getCharacterForwardPreview } from "@/api/characterForwardAdjustment";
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
      return previewCharacterRename(novelId, character.id, {requestId: crypto.randomUUID(), newName: newName.trim(), mode, ambiguousName,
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
    <AppDialogContent title="修改角色姓名" description="选择改名方式，核对影响范围后保存。"
      onEscapeKeyDown={event => {if (busy) event.preventDefault();}} onInteractOutside={event => {if (busy) event.preventDefault();}}
      footer={<>
        <Button variant="ghost" disabled={busy} onClick={onClose}>关闭</Button>
        {!result ? <Button disabled={busy || !newName.trim()} onClick={() => preview.mutate()}>{preview.isPending ? "正在扫描全书…" : "扫描影响范围"}</Button>
          : confirmRevert ? <>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmRevert(false)}>保留修改</Button>
            <Button variant="destructive" disabled={busy} onClick={() => execute.mutate("revert")}>{execute.isPending ? "正在回退…" : "确认回退"}</Button>
          </> : <>
            {canRevert && <Button variant="outline" disabled={busy} onClick={() => setConfirmRevert(true)}>回退本次改名</Button>}
            {canApply && <Button disabled={busy} onClick={() => execute.mutate("apply")}>{execute.isPending ? "正在保存…" : operation?.status === "preview" ? "确认改名" : "继续改名"}</Button>}
          </>}
      </>}>
      <div className="space-y-5">
        {!result ? <>
          <p className="text-sm">当前姓名：<strong>{character.name}</strong></p>
          <label className="block space-y-2 text-sm font-medium">新姓名<Input autoFocus value={newName} onChange={event => setNewName(event.target.value)} maxLength={80} disabled={busy}/></label>
          <fieldset className="space-y-3 text-sm" disabled={busy}>
            <legend className="mb-2 font-medium">这次为什么改名？</legend>
            <label className="flex items-start gap-2"><input type="radio" name="character-rename-mode" className="mt-1" checked={mode === "setting"} onChange={() => setMode("setting")}/>
              <span>调整角色设定<span className="mt-1 block text-xs leading-5 text-muted-foreground">核对全书中的旧名，替换选中的正文与资料。</span></span></label>
            <label className="flex items-start gap-2"><input type="radio" name="character-rename-mode" className="mt-1" checked={mode === "story"} onChange={() => setMode("story")}/>
              <span>角色在剧情中改名<span className="mt-1 block text-xs leading-5 text-muted-foreground">从下一个未完成章节生效，保留已有正文中的旧名。</span></span></label>
          </fieldset>
          {mode === "setting" && <label className="flex items-start gap-2 text-sm text-muted-foreground"><input type="checkbox" className="mt-1" checked={ambiguousName} onChange={event => setAmbiguousName(event.target.checked)} disabled={busy}/>
            旧名也可能是常用词，希望逐条确认替换位置。</label>}
        </> : <>
          <div className="space-y-2 rounded-md bg-muted/40 p-4 text-sm" role="status">
            <p className="font-medium">{operation!.oldName} → {operation!.newName} · {statusLabels[operation!.status]}</p>
            {operation!.mode === "story" ? <p>从第 {operation!.effectiveFromChapterOrder} 章起使用新名。</p>
              : operation!.status === "preview" ? <p>发现 {operation!.counts.occurrences} 处旧名，含 {operation!.counts.ambiguous} 处待逐条核对。选中 {chosen} 处，保留 {operation!.counts.occurrences - chosen} 处。</p>
              : <p>替换 {operation!.counts.replaced} 处；扫描范围内保留 {operation!.counts.remaining} 处旧名。冲突资料 {operation!.counts.conflicts} 项。</p>}
            <p className="text-xs leading-5 text-muted-foreground">旧名会保留为曾用名，供后续写作识别同一角色。历史版本与原始证据保留原文。</p>
          </div>
          {operation!.status === "preview" && operation!.mode === "setting" && renameSelectedCount(result.items.filter(item => item.category === "prose"), selection) > 0 && <p className="text-sm text-muted-foreground">扫描不调用模型。保存正文后会在后台重新整理章节资料，可能产生模型调用费用。</p>}
          {operation!.warnings.map(warning => <p key={warning} className="text-sm text-muted-foreground">{warning}</p>)}
          {operation!.error && <p className="text-sm text-destructive">{operation!.error}</p>}
          {confirmRevert && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm">回退会核对每项资料。改名后再次编辑的位置会跳过，请核对下方结果。</p>}
          <CharacterRenamePreview key={operation!.id} result={result} selection={selection} onSelection={setSelection} disabled={busy}/>
          {["preview", "completed", "completed_with_conflicts", "reverted", "reverted_with_conflicts"].includes(operation!.status) && <Button variant="outline" disabled={busy} onClick={reset}>
            {operation!.status === "preview" ? "修改姓名或改名方式" : "发起另一项姓名修改"}
          </Button>}
        </>}
        {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
        <details className="border-t border-border/50 pt-4 text-sm" open={!result && history.data?.some(item => ["partial", "applying", "rolling_back"].includes(item.status)) || undefined}>
          <summary className="cursor-pointer font-medium">姓名修改记录</summary>
          <div className="mt-2 divide-y divide-border/40">
            {history.data?.map(record => <button key={record.id} type="button" disabled={busy} onClick={() => {execute.reset(); preview.reset(); read.mutate(record.id);}}
              className="flex w-full items-center justify-between gap-3 py-3 text-left hover:text-primary disabled:opacity-50">
              <span>{record.oldName} → {record.newName}</span><span className="text-xs text-muted-foreground">{statusLabels[record.status]}</span>
            </button>)}
            {history.isPending && <p className="py-3 text-muted-foreground">正在读取记录…</p>}
            {history.data?.length === 0 && <p className="py-3 text-muted-foreground">暂无姓名修改记录。</p>}
            {history.isError && <Button variant="ghost" onClick={() => void history.refetch()}>重新读取记录</Button>}
          </div>
        </details>
      </div>
    </AppDialogContent>
  </Dialog>;
}
