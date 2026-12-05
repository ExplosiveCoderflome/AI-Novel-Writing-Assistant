import { formatVolumeBeatDisplayLabel } from "../../presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { VolumeBeat } from "@ai-novel/shared/types/novel";


type ChapterLink = {nodeId?:string; title:string; beatKey?:string | null};
export function BeatList({beats, chapters, onSelect}: {beats:VolumeBeat[]; chapters:ChapterLink[]; onSelect?:(id:string)=>void}) {
  useUiTranslation("outlines");
  return <ol>{beats.map(beat => {
    const linked = chapters.filter(ch => ch.beatKey === beat.key);
    return <li className="outline-volume" key={beat.key}><details>
      <summary>{formatVolumeBeatDisplayLabel(beat)} <small><UiText namespace="outlines" messageKey="currentLinkedChapters" values={{chapterSpanHint: (beat.chapterSpanHint), length: (linked.length)}} /></small></summary>
      <p>{beat.summary}</p><ul>{beat.mustDeliver.map((text,i) => <li key={i}>{text}</li>)}</ul>
      {linked.length ? <ul>{linked.map((ch,index) => <li key={ch.nodeId ?? index}>
        {onSelect && ch.nodeId ? <button type="button" className="outline-reading-link" onClick={()=>onSelect(ch.nodeId!)}>{ch.title}</button> : ch.title}
      </li>)}</ul> : <p className="text-sm text-muted-foreground">{uiI18n.t("currentNoChaptersAreLinkedYet", {ns: "outlines"})}</p>}
    </details></li>;
  })}</ol>;
}
