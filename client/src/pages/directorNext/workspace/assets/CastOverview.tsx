import {characterFieldLabel} from "../characters/presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { Selection, WorkspaceBook } from "../model";
import { ChevronRight } from "lucide-react";
import { SavedFields } from "./sections";

export function CastOverview({book, onSelect}: {book: WorkspaceBook; onSelect?: (selection: Selection) => void}) {
  useUiTranslation("directorNext");
  return <div className="divide-y divide-border/40">
    {book.materials.characters.map(person => <section key={person.id} className="py-5">
      <h3 className="mb-3 text-xl font-semibold">{onSelect
        ? <button type="button" className="inline-flex max-w-full items-center gap-1 rounded-sm text-left hover:underline focus-visible:underline" aria-label={uiI18n.t("profileViewCharacterProfile", {ns: "directorNext", name: uiTextValue((person.name), "template")})} onClick={() => onSelect({kind:"character",id:person.id})}><span className="min-w-0 break-words">{person.name}</span><ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground"/></button>
        : person.name}</h3>
      <SavedFields labelFor={characterFieldLabel} lead fields={[["storyFunction",person.storyFunction],["role",person.role],["currentGoal",person.currentGoal],["personality",person.personality]]}/>
    </section>)}
    {!book.materials.characters.length ? <p className="py-5 text-sm text-muted-foreground">{uiI18n.t("castOverviewEmpty", {ns: "directorNext"})}</p> : null}
  </div>;
}
