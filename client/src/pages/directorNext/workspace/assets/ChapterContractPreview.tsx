import { useQuery } from "@tanstack/react-query";
import { getChapterContractPreview } from "@/api/directorNext";
import type { ChapterContractPreview as Preview } from "@ai-novel/shared/types/director/chapterContract/preview";
import { AssetSection, SavedFields } from "./sections";

export function ChapterContractPreviewContent({preview}: {preview:Preview}) {
  const {chapterMission:mission,chapterBoundary:boundary} = preview;
  return <AssetSection title="写作合同预览（只读）">
    <p className="mb-3 text-xs text-muted-foreground">查看 AI 写作将使用的目标与边界；修改本章要求请使用章节规划。</p>
    {preview.needsSync ? <p role="status" className="mb-3 rounded-md bg-amber-500/10 p-3 text-sm">任务单与场景卡需重新同步。请在章节规划重新准备并同步后再写作；以下内容暂不能用于写作。</p> : null}
    <SavedFields fields={[["写作目标",mission.objective],["章节概要",mission.summary],["核心事件",boundary?.exclusiveEvent],
      ["入场状态",boundary?.entryState],["结尾状态",boundary?.endingState],["后续入口",boundary?.nextChapterEntryState],
      ["不可越界",boundary?.doNotCross.join("\n")],["受保护信息",boundary?.protectedReveals.join("\n")]]}/>
  </AssetSection>;
}

export function ChapterContractPreview({novelId,chapterId,revision}: {novelId:string;chapterId:string;revision:string}) {
  const query = useQuery({queryKey:["chapter-contract-preview",novelId,chapterId,revision],
    queryFn:async()=>{const result=await getChapterContractPreview(novelId,chapterId);if(!result.data) throw new Error(result.error || "写作合同预览不可用。");return result.data;},
    staleTime:0});
  if (query.isPending) return <p className="py-3 text-xs text-muted-foreground">正在读取写作合同…</p>;
  if (query.error) return <p role="status" className="py-3 text-sm text-muted-foreground">无法读取写作合同，请重新打开本章查看。</p>;
  return <ChapterContractPreviewContent preview={query.data}/>;
}
