import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { BookOpen } from "lucide-react";
import {Button} from "@/components/ui/button";
import type {Selection,WorkspaceBook} from "../model";
import {resolveLedgerChapter} from "./model";

export function SourceChapter({book,source,onSelect,label=uiI18n.t("assetsSource", {ns:"directorNext"})}:{book:WorkspaceBook;source:{chapterId?:string|null;chapterOrder?:number|null};onSelect:(selection:Selection)=>void;label?:string}) {
  useUiTranslation("directorNext");
  const chapter=resolveLedgerChapter(book,source);
  if(!source.chapterId && !source.chapterOrder) return null;
  return chapter ? <Button variant="ghost" size="sm" className="h-auto max-w-full gap-1.5 whitespace-normal rounded-full bg-primary/8 px-2.5 py-1 text-left text-xs font-medium text-primary hover:bg-primary/15" onClick={()=>onSelect({kind:"chapter",id:chapter.id})}><BookOpen aria-hidden="true" className="size-3 shrink-0" /><UiText namespace="directorNext" messageKey="sourceChapterLink" values={{label: (label), order: (chapter.order), title: (chapter.title)}} /></Button>
    : <p className="inline-flex items-center rounded-full bg-muted/50 px-2.5 py-1 text-xs text-muted-foreground">{uiI18n.t("assetsLabeledValue", {ns:"directorNext", label,value:(source.chapterOrder ? uiI18n.t("chapterSourceUnavailable", {ns: "directorNext", chapterOrder: uiTextValue((source.chapterOrder), "template")}) : uiI18n.t("sourceManuscriptUnavailable", {ns: "directorNext"}))})}</p>;
}

export function SavedSources({book,evidence,sources,onSelect}:{book:WorkspaceBook;evidence:{summary:string;chapterId?:string|null;chapterOrder?:number|null}[];sources:{refLabel:string;chapterId?:string|null;chapterOrder?:number|null}[];onSelect:(selection:Selection)=>void}) {
  useUiTranslation("directorNext");
  return <section className="space-y-3"><h4 className="text-xs font-medium text-muted-foreground">{uiI18n.t("savedEvidenceAndSources", {ns: "directorNext"})}</h4>
    {!evidence.length && !sources.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noEvidenceRecords", {ns: "directorNext"})}</p> : null}
    {evidence.map((row,index)=><div key={`e${index}`} className="space-y-1.5 rounded-lg bg-background/60 p-3"><p className="whitespace-pre-wrap text-sm leading-7 text-foreground/85">{row.summary}</p><SourceChapter book={book} source={row} onSelect={onSelect}/></div>)}
    {sources.map((row,index)=><div key={`s${index}`} className="space-y-1.5 rounded-lg bg-background/60 p-3"><p className="text-sm leading-7 text-foreground/85">{row.refLabel}</p><SourceChapter book={book} source={row} onSelect={onSelect}/></div>)}
  </section>;
}
