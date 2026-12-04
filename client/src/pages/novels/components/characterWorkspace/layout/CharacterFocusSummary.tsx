import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { Character } from "@ai-novel/shared/types/novel";
import type { ReactNode } from "react";
import { Activity, BookOpen, Crown, Target } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { isProtagonistCharacter } from "../domain/identity";
import { castRoleLabel, genderLabel } from "../presentation/labels";

interface CharacterFocusSummaryProps {
  selectedCharacter: Character;
  lastAppearanceChapter?: number | null;
}

export default function CharacterFocusSummary(props: CharacterFocusSummaryProps) {
  useUiTranslation("novelCharacterFocusSummary");
  const { selectedCharacter, lastAppearanceChapter } = props;
  const isProtagonist = isProtagonistCharacter(selectedCharacter);
  const primaryLine = isProtagonist
    ? selectedCharacter.currentGoal || selectedCharacter.storyFunction || uiI18n.t("presentation.missingProtagonistGoal", {ns: "novelCharacterFocusSummary"})
    : selectedCharacter.relationToProtagonist || selectedCharacter.role || uiI18n.t("presentation.missingProtagonistRelationship", {ns: "novelCharacterFocusSummary"});
  const avatarText = selectedCharacter.name.trim().slice(0, 2) || uiI18n.t("presentation.unknownAvatar", {ns: "novelCharacterFocusSummary"});

  return (
    <section className="overflow-hidden rounded-2xl border border-border/70 bg-background shadow-sm">
      <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="relative min-w-0 bg-[linear-gradient(135deg,hsl(var(--background))_0%,hsl(var(--muted)/0.55)_100%)] p-5">
          <div className="absolute inset-y-5 left-0 w-1 rounded-r-full bg-emerald-500" />
          <div className="flex min-w-0 gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 text-lg font-semibold text-emerald-900">
              {avatarText}
            </div>
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-xl font-semibold tracking-normal">{selectedCharacter.name}</h2>
                {isProtagonist ? (
                  <Badge className="gap-1 bg-emerald-600 text-white hover:bg-emerald-600">
                    <Crown className="h-3 w-3" />
                    {uiI18n.t("protagonistBadge", {ns: "novelCharacterFocusSummary"})}</Badge>
                ) : (
                  <Badge variant="outline">{castRoleLabel(selectedCharacter.castRole)}</Badge>
                )}
                <Badge variant="secondary">{genderLabel(selectedCharacter.gender)}</Badge>
              </div>
              <div className="max-w-3xl text-sm leading-6 text-muted-foreground">
                {isProtagonist ? uiI18n.t("currentGoal", {ns: "novelCharacterFocusSummary"}) : uiI18n.t("relationshipAnchor", {ns: "novelCharacterFocusSummary"})}：<span className="font-medium text-foreground">{primaryLine}</span>
              </div>
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                <SignalPill icon={<BookOpen className="h-3.5 w-3.5" />} label={uiI18n.t("roleLabel", {ns: "novelCharacterFocusSummary"})} value={selectedCharacter.role || uiI18n.t("presentation.unspecified", {ns: "novelCharacterFocusSummary"})} />
                <SignalPill icon={<Activity className="h-3.5 w-3.5" />} label={uiI18n.t("statusLabel", {ns: "novelCharacterFocusSummary"})} value={selectedCharacter.currentState || uiI18n.t("presentation.toBeCompleted", {ns: "novelCharacterFocusSummary"})} />
                <SignalPill icon={<Target className="h-3.5 w-3.5" />} label={uiI18n.t("mostRecentAppearance", {ns: "novelCharacterFocusSummary"})} value={lastAppearanceChapter ? uiI18n.t("presentation.chapter", {ns: "novelCharacterFocusSummary", chapter: lastAppearanceChapter}) : uiI18n.t("presentation.none", {ns: "novelCharacterFocusSummary"})} />
              </div>
            </div>
          </div>
        </div>

        <div className="border-t border-border/60 bg-muted/15 p-5 lg:border-l lg:border-t-0">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("storyFunctionLabel", {ns: "novelCharacterFocusSummary"})}</div>
          <div className="mt-2 line-clamp-3 text-sm leading-6">
            {selectedCharacter.storyFunction || uiI18n.t("toBeCompleted", {ns: "novelCharacterFocusSummary"})}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
            <MiniMetric label={uiI18n.t("currentGoal", {ns: "novelCharacterFocusSummary"})} value={selectedCharacter.currentGoal || uiI18n.t("presentation.toBeCompleted", {ns: "novelCharacterFocusSummary"})} />
            <MiniMetric label={uiI18n.t("appearanceState", {ns: "novelCharacterFocusSummary"})} value={selectedCharacter.currentState || uiI18n.t("presentation.toBeCompleted", {ns: "novelCharacterFocusSummary"})} />
          </div>
        </div>
      </div>
    </section>
  );
}

function SignalPill(props: { icon: ReactNode; label: string; value: string }) {
  useUiTranslation("novelCharacterFocusSummary");
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-background/80 px-2.5 py-1">
      {props.icon}
      <span>{props.label}</span>
      <span className="max-w-[220px] truncate font-medium text-foreground">{props.value}</span>
    </span>
  );
}

function MiniMetric(props: { label: string; value: string }) {
  useUiTranslation("novelCharacterFocusSummary");
  return (
    <div className="min-w-0 rounded-xl border border-border/70 bg-background px-3 py-2">
      <div className="text-muted-foreground">{props.label}</div>
      <div className="mt-1 truncate font-medium">{props.value}</div>
    </div>
  );
}
