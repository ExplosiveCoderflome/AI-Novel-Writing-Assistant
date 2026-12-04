import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {Button} from "@/components/ui/button";
import type {Selection,WorkspaceBook} from "../model";
import {resolveLedgerChapter} from "./model";

export function SourceChapter({book,source,onSelect,label=uiI18n.t("assetsSource", {ns:"directorNext"})}:{book:WorkspaceBook;source:{chapterId?:string|null;chapterOrder?:number|null};onSelect:(selection:Selection)=>void;label?:string}) {
  useUiTranslation("directorNext");
  const chapter=resolveLedgerChapter(book,source);
  if(!source.chapterId && !source.chapterOrder) return null;
  return chapter ? <Button variant="ghost" size="sm" className="h-auto max-w-full whitespace-normal px-0 text-left text-xs text-primary hover:bg-transparent" onClick={()=>onSelect({kind:"chapter",id:chapter.id})}><UiText namespace="directorNext" messageKey="sourceChapterLink" values={{label: (label), order: (chapter.order), title: (chapter.title)}} /></Button>
    : <p className="text-xs text-muted-foreground">{uiI18n.t("assetsLabeledValue", {ns:"directorNext", label,value:(source.chapterOrder ? uiI18n.t("chapterSourceUnavailable", {ns: "directorNext", chapterOrder: uiTextValue((source.chapterOrder), "template")}) : uiI18n.t("sourceManuscriptUnavailable", {ns: "directorNext"}))})}</p>;
}

export function SavedSources({book,evidence,sources,onSelect}:{book:WorkspaceBook;evidence:{summary:string;chapterId?:string|null;chapterOrder?:number|null}[];sources:{refLabel:string;chapterId?:string|null;chapterOrder?:number|null}[];onSelect:(selection:Selection)=>void}) {
  useUiTranslation("directorNext");
  return <section className="space-y-3"><h4 className="text-xs font-medium text-muted-foreground">{uiI18n.t("savedEvidenceAndSources", {ns: "directorNext"})}</h4>
    {!evidence.length && !sources.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noEvidenceRecords", {ns: "directorNext"})}</p> : null}
    {evidence.map((row,index)=><div key={`e${index}`}><p className="whitespace-pre-wrap text-sm leading-7">{row.summary}</p><SourceChapter book={book} source={row} onSelect={onSelect}/></div>)}
    {sources.map((row,index)=><div key={`s${index}`}><p className="text-sm leading-7">{row.refLabel}</p><SourceChapter book={book} source={row} onSelect={onSelect}/></div>)}
  </section>;
}
