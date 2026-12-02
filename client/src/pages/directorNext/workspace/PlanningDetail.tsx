import {VolumeSummaryText} from "./reading/VolumeSummaryEmphasis";
import type { Selection, WorkspaceBook } from "./model";
import { buildStoryDirectory, beatSelection, chapterSelection } from "./planning";
import { Button } from "@/components/ui/button";
import { AssetSection, SavedFields } from "./assets/sections";
import { ChapterContractPreview } from "./assets/ChapterContractPreview";

export function PlanningDetail({book,selected,onSelect,onOpenChapterReview}: {
  book:WorkspaceBook;selected:Selection;onSelect:(item:Selection)=>void;onOpenChapterReview?:()=>void;
}) {
  const tree = buildStoryDirectory(book,book.planning);
  const group = tree.volumes.find(group => selected.kind === "volume" ? group.volume.id === selected.id
    : selected.kind === "beat" ? group.volume.id === selected.volumeId
    : group.chapters.some(row => selected.kind === "chapter" ? row.chapter?.id === selected.id : selected.kind === "plan" && row.plan?.id === selected.id));
  if (!group) return selected.kind === "chapter" && book.planning ? <p className="px-6 pb-4 text-xs text-muted-foreground">本章尚未关联卷与节奏段。</p> : null;
  const entry = group.chapters.find(row => selected.kind === "chapter" ? row.chapter?.id === selected.id : selected.kind === "plan" && row.plan?.id === selected.id);
  const beatGroup = group.beats.find(row => selected.kind === "beat" ? row.beat.key === selected.id : row.beat.key === entry?.plan?.beatKey);
  const beat = beatGroup?.beat;
  const compact = selected.kind === "chapter";
  const volume = group.volume;
  const chapters = selected.kind === "beat" ? beatGroup?.chapters ?? [] : group.chapters;
  const targets = entry?.plan;
  const notice = book.characterForwardPlanNotices?.find(item => item.planId === targets?.id);
  const reviewReady = !!notice && book.reviewContexts?.some(context => context.type === "chapter_task_sheet" && context.chapterId === notice.planId);
  const goal = <SavedFields lead fields={[["剧情目标",targets?.purpose],["章节概要",targets?.summary],["核心事件",targets?.exclusiveEvent],["结尾状态",targets?.endingState]]}/>;
  return <div className={`px-2 pb-5 [container-type:inline-size] sm:px-6 ${compact ? "mx-auto max-w-[42rem]" : "min-w-0"}`}>
    <nav aria-label="故事归属" className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <button className="hover:text-primary focus-visible:underline" onClick={()=>onSelect({kind:"volume",id:volume.id})}>{volume.title}</button>
      {beat ? <><span>/</span><button className="hover:text-primary focus-visible:underline" onClick={()=>onSelect(beatSelection(volume.id,beat))}>{beat.title || beat.label}</button></> : entry ? <span>/ 节奏段待关联</span> : null}
      {entry ? <span>/ 第{entry.plan?.chapterOrder}章</span> : null}
    </nav>
    {notice ? <div className="mb-4 space-y-2 rounded-md bg-muted/40 p-3 text-sm">
      <p>待核对 · 本章计划涉及调整过的角色。</p>
      {reviewReady && onOpenChapterReview ? <Button size="sm" variant="outline" onClick={onOpenChapterReview}>前往章节确认</Button>
        : <p className="text-xs text-muted-foreground">可查看本章安排，并在章节任务待确认时编辑。</p>}
    </div> : null}
    {compact ? targets ? <AssetSection title="本章目标">{goal}</AssetSection> : null : <>
      <h2 className="mb-4 text-2xl font-semibold">{selected.kind === "volume" ? volume.title : selected.kind === "beat" ? beat?.title || beat?.label : targets?.title}</h2>
      {selected.kind === "volume" ? <>
        <SavedFields lead fields={[["本卷故事",volume.summary,<VolumeSummaryText id={volume.id} text={volume.summary}/>],["读者期待",volume.mainPromise],["主要压力",volume.primaryPressureSource]]}/>
        {volume.climax || volume.payoffType ? <AssetSection title="本卷高潮与收束"><SavedFields fields={[["本卷高潮",volume.climax],["本卷兑现",volume.payoffType]]}/></AssetSection> : null}
        <h3 className="mt-5 text-sm font-medium">节奏段 · {group.beats.length}</h3>
        {group.beats.map(({beat,chapters})=><button key={beat.key} onClick={()=>onSelect(beatSelection(volume.id,beat))} className="flex w-full justify-between gap-3 border-b border-border/30 py-3 text-left text-sm hover:text-primary"><span>{beat.title || beat.label}</span><span className="text-xs text-muted-foreground">{chapters.filter(row=>row.chapter?.content?.trim()).length}/{chapters.length} 章可阅读</span></button>)}
        {!group.beats.length ? <p className="py-3 text-sm text-muted-foreground">节奏段待规划</p> : null}
      </> : selected.kind === "beat" ? <>
        <SavedFields lead fields={[["剧情方向",beat?.summary],["建议章节范围",beat?.chapterSpanHint]]}/>
        {beat?.mustDeliver.length ? <section className="py-3"><h3 className="mb-2 text-sm font-medium">必须兑现</h3><ul className="list-disc space-y-2 pl-5">{beat.mustDeliver.map((item,index)=><li key={index} className="leading-7">{item}</li>)}</ul></section> : null}
      </> : <><p className="mb-3 text-sm text-muted-foreground">章节规划 · 待写正文</p>{goal}{targets?.taskSheet ? <AssetSection title="任务说明"><p className="max-w-[46em] whitespace-pre-wrap break-words text-sm leading-7">{targets.taskSheet}</p></AssetSection> : null}</>}
      {selected.kind !== "plan" ? <section className="mt-5"><h3 className="text-sm font-medium">所属章节</h3>{chapters.map(row=><button key={row.plan?.id} onClick={()=>onSelect(chapterSelection(row))} className="flex w-full items-center justify-between gap-3 border-b border-border/30 py-3 text-left text-sm hover:text-primary"><span>第{row.plan?.chapterOrder}章 · {row.chapter?.title ?? row.plan?.title}</span><span className="shrink-0 text-xs text-muted-foreground">{row.chapter?.content?.trim() ? "可阅读" : "待写正文"}</span></button>)}{!chapters.length ? <p className="py-3 text-sm text-muted-foreground">暂无章节规划</p> : null}</section> : null}
    </>}
    {entry?.chapter ? <ChapterContractPreview novelId={book.novel.id} chapterId={entry.chapter.id}
      revision={JSON.stringify([targets,entry.chapter.updatedAt])}/> : null}
  </div>;
}
