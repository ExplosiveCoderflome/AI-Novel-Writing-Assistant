import { useState } from "react";
import { characterRenameCategoryLabels, type CharacterRenameItem, type CharacterRenamePage, type CharacterRenameSelection } from "@ai-novel/shared/types/characters/rename";
import { characterProfileLabels } from "@ai-novel/shared/types/director/characterProfile";
import { Button } from "@/components/ui/button";

const fieldLabels: Record<string, string> = {...characterProfileLabels, content: "正文", title: "标题", summary: "概述", participantsJson: "参与人物",
  documentJson: "大纲", contentJson: "规划版本", beforeJson: "调整前资料", afterJson: "调整后资料", description: "简介", rawPlanJson: "计划内容",
  ownerName: "所属人物", holderCharacterName: "持有人", rawStateJson: "故事状态", characterStates: "角色状态", taskSheet: "章节任务", sceneCards: "场景安排"};

export function renameSelectedCount(items: CharacterRenameItem[], selection: CharacterRenameSelection) {
  return items.reduce((sum, item) => {
    if (selection.excludedCategories.includes(item.category) || selection.excludedItemIds.includes(item.id)
      || (item.chapterId && selection.excludedChapterIds.includes(item.chapterId))) return sum;
    return sum + item.occurrences.filter(match => !match.ambiguous || selection.includedAmbiguousIds.includes(`${item.id}:${match.id}`)).length;
  }, 0);
}

export function CharacterRenamePreview({result, selection, onSelection, disabled}: {
  result: CharacterRenamePage; selection: CharacterRenameSelection;
  onSelection: (value: CharacterRenameSelection) => void; disabled: boolean;
}) {
  const [page, setPage] = useState(0);
  const editable = result.operation.status === "preview";
  function toggle(field: keyof CharacterRenameSelection, value: string) {
    onSelection({...selection, [field]: selection[field].includes(value) ? selection[field].filter(item => item !== value) : [...selection[field], value]});
  }
  const categories = [...new Set(result.items.map(item => item.category))];
  const chapters = [...new Map(result.items.filter(item => item.chapterId).map(item => [item.chapterId!, item.chapterOrder])).entries()]
    .sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0));
  const visible = result.items.slice(page * 30, page * 30 + 30);
  return <div className="space-y-5">
    {editable && categories.length > 0 && <fieldset disabled={disabled} className="space-y-3">
      <legend className="mb-2 text-sm font-medium">选择替换范围</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {categories.map(category => <label key={category} className="flex items-center gap-2">
          <input type="checkbox" checked={!selection.excludedCategories.includes(category)} onChange={() => toggle("excludedCategories", category)}/>
          {characterRenameCategoryLabels[category]}（{result.items.filter(item => item.category === category).reduce((n, item) => n + item.occurrences.length, 0)} 处）
        </label>)}
      </div>
      {chapters.length > 0 && <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">按章节排除（{chapters.length} 章）</summary>
        <div className="mt-3 flex max-h-40 flex-wrap gap-x-5 gap-y-2 overflow-y-auto">
          {chapters.map(([id, order]) => <label key={id} className="flex items-center gap-2">
            <input type="checkbox" checked={!selection.excludedChapterIds.includes(id)} onChange={() => toggle("excludedChapterIds", id)}/>
            {order ? `第 ${order} 章` : "关联章节"}
          </label>)}
        </div>
      </details>}
    </fieldset>}
    <div className="divide-y divide-border/50">
      {visible.map(item => {
        const excluded = selection.excludedCategories.includes(item.category) || selection.excludedItemIds.includes(item.id)
          || !!(item.chapterId && selection.excludedChapterIds.includes(item.chapterId));
        return <details key={item.id} className="py-3" open={item.status === "conflict" || undefined}>
          <summary className="cursor-pointer text-sm">
            <span className="font-medium">{item.title}</span>
            <span className="ml-2 text-muted-foreground">{fieldLabels[item.field] ?? "资料内容"} · {item.occurrences.length} 处</span>
            {item.status === "conflict" && <span className="ml-2 text-destructive">已跳过</span>}
            {editable && excluded && <span className="ml-2 text-muted-foreground">不替换</span>}
          </summary>
          <div className="mt-3 space-y-3 pl-1">
            {editable && item.occurrences.length > 0 && <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={!selection.excludedItemIds.includes(item.id)} disabled={disabled} onChange={() => toggle("excludedItemIds", item.id)}/>
              替换这项资料中选中的位置
            </label>}
            {item.error && <p role="status" className="text-sm text-destructive">{item.error}</p>}
            {item.occurrences.length === 0 && <p className="text-xs text-muted-foreground">规划版本随所选卷章资料一起保存。</p>}
            <div className="max-h-72 space-y-3 overflow-y-auto">
              {item.occurrences.map(match => <div key={match.id} className="space-y-1 text-sm">
                {match.ambiguous && editable ? <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={selection.includedAmbiguousIds.includes(`${item.id}:${match.id}`)}
                    disabled={disabled || excluded} onChange={() => toggle("includedAmbiguousIds", `${item.id}:${match.id}`)}/>
                  <span><span className="block text-xs text-muted-foreground">{match.reason}</span><span className="whitespace-pre-wrap break-words">…{match.context}…</span></span>
                </label> : <p className="whitespace-pre-wrap break-words text-muted-foreground">…{match.context}…</p>}
              </div>)}
            </div>
          </div>
        </details>;
      })}
    </div>
    {result.items.length > 30 && <div className="flex items-center justify-between text-xs text-muted-foreground">
      <Button variant="ghost" size="sm" disabled={page === 0} onClick={() => setPage(value => value - 1)}>上一页</Button>
      <span>第 {page + 1} / {Math.ceil(result.items.length / 30)} 页</span>
      <Button variant="ghost" size="sm" disabled={(page + 1) * 30 >= result.items.length} onClick={() => setPage(value => value + 1)}>下一页</Button>
    </div>}
  </div>;
}
