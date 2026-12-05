import {characterFieldLabel} from "../characters/presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { CharacterCastRole } from "@ai-novel/shared/types/novelCharacter";
import type { Selection, WorkspaceBook } from "../model";
import { CalendarDays, ChevronRight, Network } from "lucide-react";
import { SavedFields } from "./sections";

function castRoleBadge(castRole?: CharacterCastRole | null): { label: string; className: string } | null {
  if (!castRole) return null;
  if (castRole === "protagonist") {
    return { label: uiI18n.t("protagonistBadge", {ns: "directorNext"}), className: "bg-primary/12 text-primary" };
  }
  if (castRole === "antagonist") {
    return { label: uiI18n.t("navigationOpponent", {ns: "directorNext"}), className: "bg-warning/15 text-warning" };
  }
  return { label: uiI18n.t("navigationSupportingCharacter", {ns: "directorNext"}), className: "bg-background/80 text-muted-foreground" };
}

export function CastOverview({book, onSelect}: {book: WorkspaceBook; onSelect?: (selection: Selection) => void}) {
  useUiTranslation("directorNext");
  const characters = book.materials.characters;

  return <div className="space-y-4 pt-1">
    {onSelect ? (
      <div className="flex flex-wrap items-center gap-2" aria-label={uiI18n.t("castQuickLinksAria", {ns: "directorNext"})}>
        <button
          type="button"
          onClick={() => onSelect({ kind: "character_graph" })}
          className="inline-flex items-center gap-1.5 rounded-full bg-muted/45 px-3 py-1.5 text-xs font-medium text-foreground/85 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Network aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span>{uiI18n.t("characterGraph", {ns: "directorNext"})}</span>
        </button>
        <button
          type="button"
          onClick={() => onSelect({ kind: "character_timeline" })}
          className="inline-flex items-center gap-1.5 rounded-full bg-muted/45 px-3 py-1.5 text-xs font-medium text-foreground/85 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <CalendarDays aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span>{uiI18n.t("characterTimelineHeading", {ns: "directorNext"})}</span>
        </button>
      </div>
    ) : null}

    {characters.length ? (
      <div className="grid grid-cols-1 gap-3 [@container_(min-width:44rem)]:grid-cols-2">
        {characters.map(person => {
          const badge = castRoleBadge(person.castRole);
          const metaChips = [person.role, person.identityLabel, person.factionLabel].filter((value): value is string => Boolean(value?.trim()));
          return (
            <section key={person.id} className="flex flex-col gap-3 rounded-xl bg-muted/25 p-4 transition-colors hover:bg-muted/40">
              <div className="flex items-start justify-between gap-2">
                <h3 className="min-w-0 text-lg font-semibold leading-snug">
                  {onSelect
                    ? <button type="button" className="group inline-flex max-w-full items-center gap-1 rounded-sm text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={uiI18n.t("profileViewCharacterProfile", {ns: "directorNext", name: uiTextValue((person.name), "template")})} onClick={() => onSelect({kind:"character",id:person.id})}><span className="min-w-0 break-words">{person.name}</span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-primary"/></button>
                    : person.name}
                </h3>
                {badge ? <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.className}`}>{badge.label}</span> : null}
              </div>

              {metaChips.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {metaChips.map((chip, index) => (
                    <span key={index} className="inline-flex items-center rounded-full bg-background/80 px-2.5 py-0.5 text-xs text-muted-foreground">{chip}</span>
                  ))}
                </div>
              ) : null}

              <SavedFields labelFor={characterFieldLabel} fields={[
                ["storyFunction", person.storyFunction],
                ["currentGoal", person.currentGoal],
                ["personality", person.personality],
              ]}/>
            </section>
          );
        })}
      </div>
    ) : <p className="rounded-xl bg-muted/20 px-4 py-8 text-center text-sm text-muted-foreground">{uiI18n.t("castOverviewEmpty", {ns: "directorNext"})}</p>}
  </div>;
}
