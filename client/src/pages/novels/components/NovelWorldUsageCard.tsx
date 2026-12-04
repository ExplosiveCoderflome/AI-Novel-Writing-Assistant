import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { Castle, MapPinned, ShieldAlert, SlidersHorizontal } from "lucide-react";
import type { StoryWorldSliceOverrides, StoryWorldSliceView } from "@ai-novel/shared/types/storyWorldSlice";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DetailDisclosure } from "./workspaceShell";

export interface NovelWorldUsageCardProps {
  view?: StoryWorldSliceView | null;
  message: string;
  isRefreshing: boolean;
  isSaving: boolean;
  onRefresh: () => void;
  onSave: (patch: StoryWorldSliceOverrides) => void;
}

export interface NovelWorldUsageDraftState {
  primaryLocationId: string;
  setPrimaryLocationId: (value: string) => void;
  requiredForceIds: string[];
  setRequiredForceIds: (updater: (prev: string[]) => string[]) => void;
  requiredLocationIds: string[];
  setRequiredLocationIds: (updater: (prev: string[]) => string[]) => void;
  requiredRuleIds: string[];
  setRequiredRuleIds: (updater: (prev: string[]) => string[]) => void;
  scopeNote: string;
  setScopeNote: (value: string) => void;
  savePayload: StoryWorldSliceOverrides;
}

function toggleId(ids: string[], id: string, checked: boolean): string[] {
  const set = new Set(ids);
  if (checked) {
    set.add(id);
  } else {
    set.delete(id);
  }
  return Array.from(set);
}

function labelStoryInputSource(source: string | null | undefined): string {
  switch (source) {
    case "explicit":
      return uiI18n.t("presentation.yourManuallyEnteredStoryIdea", {ns: "novelWorldUsageCard"});
    case "story_macro":
      return uiI18n.t("presentation.theStoryIdeaInTheOverallStoryPlan", {ns: "novelWorldUsageCard"});
    case "novel_description":
      return uiI18n.t("presentation.theNovelDescription", {ns: "novelWorldUsageCard"});
    default:
      return uiI18n.t("presentation.none", {ns: "novelWorldUsageCard"});
  }
}

function namesLine(items: Array<{ name: string }>, fallback: string): string {
  if (!items.length) {
    return fallback;
  }
  return items.slice(0, 3).map((item) => item.name).join(" · ");
}

function findPrimaryLocation(view: StoryWorldSliceView | null | undefined, primaryLocationId: string): string {
  if (primaryLocationId === "__none__") {
    return view?.slice?.activeLocations[0]?.name ?? uiI18n.t("presentation.notSpecified", {ns: "novelWorldUsageCard"});
  }
  return view?.availableLocations.find((item) => item.id === primaryLocationId)?.name ?? uiI18n.t("presentation.notSpecified", {ns: "novelWorldUsageCard"});
}

function MetricItem(props: { label: string; value: string; detail: string }) {
  useUiTranslation("novelWorldUsageCard");
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{props.label}</div>
      <div className="mt-1 truncate text-sm font-semibold text-foreground">{props.value}</div>
      <div className="mt-1 line-clamp-1 text-xs text-muted-foreground">{props.detail}</div>
    </div>
  );
}

function OverrideGroup({
  icon: Icon,
  title,
  description,
  emptyText,
  items,
  selectedIds,
  onToggle,
}: {
  icon: typeof Castle;
  title: string;
  description: string;
  emptyText: string;
  items: Array<{ id: string; name: string; summary: string }>;
  selectedIds: string[];
  onToggle: (id: string, checked: boolean) => void;
}) {
  useUiTranslation("novelWorldUsageCard");
  return (
    <div className="border-t border-border/60 pt-4">
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 h-4 w-4 text-primary" aria-hidden="true" />
        <div>
          <div className="text-sm font-medium text-foreground">{title}</div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">{description}</div>
        </div>
      </div>
      <div className="mt-3 grid gap-2">
        {items.length ? items.map((item) => (
          <label key={item.id} className="flex items-start gap-3 rounded-md bg-muted/20 px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={selectedIds.includes(item.id)}
              onChange={(event) => onToggle(item.id, event.target.checked)}
              className="mt-1"
            />
            <span>
              <span className="block font-medium text-foreground">{item.name}</span>
              <span className="block leading-6 text-muted-foreground">{item.summary}</span>
            </span>
          </label>
        )) : <div className="text-sm text-muted-foreground">{emptyText}</div>}
      </div>
    </div>
  );
}

export function useNovelWorldUsageDraft(props: NovelWorldUsageCardProps): NovelWorldUsageDraftState {
  const [primaryLocationId, setPrimaryLocationId] = useState<string>("__none__");
  const [requiredForceIds, setRequiredForceIds] = useState<string[]>([]);
  const [requiredLocationIds, setRequiredLocationIds] = useState<string[]>([]);
  const [requiredRuleIds, setRequiredRuleIds] = useState<string[]>([]);
  const [scopeNote, setScopeNote] = useState("");

  useEffect(() => {
    setPrimaryLocationId(props.view?.overrides.primaryLocationId ?? "__none__");
    setRequiredForceIds(props.view?.overrides.requiredForceIds ?? []);
    setRequiredLocationIds(props.view?.overrides.requiredLocationIds ?? []);
    setRequiredRuleIds(props.view?.overrides.requiredRuleIds ?? []);
    setScopeNote(props.view?.overrides.scopeNote ?? "");
  }, [props.view]);

  const savePayload = useMemo<StoryWorldSliceOverrides>(() => ({
    primaryLocationId: primaryLocationId === "__none__" ? null : primaryLocationId,
    requiredForceIds,
    requiredLocationIds,
    requiredRuleIds,
    scopeNote: scopeNote.trim() || null,
  }), [primaryLocationId, requiredForceIds, requiredLocationIds, requiredRuleIds, scopeNote]);

  return {
    primaryLocationId,
    setPrimaryLocationId,
    requiredForceIds,
    setRequiredForceIds,
    requiredLocationIds,
    setRequiredLocationIds,
    requiredRuleIds,
    setRequiredRuleIds,
    scopeNote,
    setScopeNote,
    savePayload,
  };
}

export function NovelWorldUsageSummary(props: NovelWorldUsageCardProps & {
  draft: NovelWorldUsageDraftState;
  onOpenDetails?: () => void;
}) {
  useUiTranslation("novelWorldUsageCard");
  const slice = props.view?.slice ?? null;
  const hasWorld = props.view?.hasWorld ?? false;
  const primaryLocation = findPrimaryLocation(props.view, props.draft.primaryLocationId);
  const boundaryText = props.draft.scopeNote.trim() || slice?.storyScopeBoundary || uiI18n.t("presentation.organizeTheScopeToDefineThisBookSBoundaries", {ns: "novelWorldUsageCard"});
  const canSave = hasWorld && Boolean(props.view);

  return (
    <section id="novel-world-usage" className="rounded-2xl bg-background/80 p-4 shadow-sm ring-1 ring-border/35">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            {uiI18n.t("worldScopeForChapterWriting", {ns: "novelWorldUsageCard"})}</div>
          <div className="mt-2 text-sm leading-6 text-muted-foreground">
            {slice
              ? uiI18n.t("characterOutlineAndChapterGenerationPrioritizeTheseRulesOrganizations", {ns: "novelWorldUsageCard"})
              : hasWorld
                ? uiI18n.t("selectTheWorldDetailsThisBookNeedsSoChapter", {ns: "novelWorldUsageCard"})
                : uiI18n.t("createOrImportABookWorldThenSelectThe", {ns: "novelWorldUsageCard"})}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={props.onRefresh} disabled={!hasWorld || props.isRefreshing}>
            {props.isRefreshing ? uiI18n.t("organizing", {ns: "novelWorldUsageCard"}) : uiI18n.t("organizeThisBookSWorldScope", {ns: "novelWorldUsageCard"})}
          </Button>
          <Button type="button" variant="ghost" onClick={props.onOpenDetails} disabled={!hasWorld}>
            <SlidersHorizontal className="size-4" />
            {uiI18n.t("adjustRequiredDetails", {ns: "novelWorldUsageCard"})}</Button>
        </div>
      </div>

      {props.message ? (
        <div className="mt-3 rounded-md bg-muted/25 px-3 py-2 text-sm text-muted-foreground">
          {props.message}
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 md:grid-cols-4">
        <MetricItem label={uiI18n.t("mainSetting", {ns: "novelWorldUsageCard"})} value={primaryLocation} detail={props.view?.worldName ?? uiI18n.t("presentation.waitingForABookWorld", {ns: "novelWorldUsageCard"})} />
        <MetricItem
          label={uiI18n.t("activeOrganizations", {ns: "novelWorldUsageCard"})}
          value={uiI18n.t("presentation.organizations",{ns:"novelWorldUsageCard",count:slice?.activeForces.length??0})}
          detail={namesLine(slice?.activeForces ?? [], uiI18n.t("presentation.shownAfterOrganizing", {ns: "novelWorldUsageCard"}))}
        />
        <MetricItem
          label={uiI18n.t("storyLocations", {ns: "novelWorldUsageCard"})}
          value={uiI18n.t("presentation.locations",{ns:"novelWorldUsageCard",count:slice?.activeLocations.length??0})}
          detail={namesLine(slice?.activeLocations ?? [], uiI18n.t("presentation.shownAfterOrganizing", {ns: "novelWorldUsageCard"}))}
        />
        <MetricItem
          label={uiI18n.t("hardRules", {ns: "novelWorldUsageCard"})}
          value={uiI18n.t("presentation.rules",{ns:"novelWorldUsageCard",count:slice?.appliedRules.length??0})}
          detail={namesLine(slice?.appliedRules ?? [], uiI18n.t("presentation.shownAfterOrganizing", {ns: "novelWorldUsageCard"}))}
        />
      </div>

      <div className="mt-4 flex flex-col gap-3 border-t border-border/50 pt-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 text-sm leading-6 text-muted-foreground">
          <span className="font-medium text-foreground">{uiI18n.t("boundary", {ns: "novelWorldUsageCard"})}</span>
          <span className="line-clamp-2">{boundaryText}</span>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={!canSave || props.isSaving}
          onClick={() => props.onSave(props.draft.savePayload)}
        >
          {props.isSaving ? uiI18n.t("savingEllipsis", {ns: "novelWorldUsageCard"}) : uiI18n.t("saveRequiredDetails", {ns: "novelWorldUsageCard"})}
        </Button>
      </div>
    </section>
  );
}

export function NovelWorldUsageDetails(props: NovelWorldUsageCardProps & {
  draft: NovelWorldUsageDraftState;
}) {
  useUiTranslation("novelWorldUsageCard");
  const slice = props.view?.slice ?? null;
  const hasWorld = props.view?.hasWorld ?? false;
  const hasSlice = Boolean(slice);
  const canSave = hasWorld && Boolean(props.view);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="text-lg font-semibold text-foreground">{uiI18n.t("worldScopeForGeneration", {ns: "novelWorldUsageCard"})}</div>
          <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("chooseTheRulesOrganizationsAndLocationsChapterGenerationShould", {ns: "novelWorldUsageCard"})}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={props.onRefresh} disabled={!hasWorld || props.isRefreshing}>
            {props.isRefreshing ? uiI18n.t("organizing", {ns: "novelWorldUsageCard"}) : uiI18n.t("reorganizeTheWorldScope", {ns: "novelWorldUsageCard"})}
          </Button>
          <Button type="button" onClick={() => props.onSave(props.draft.savePayload)} disabled={!canSave || props.isSaving}>
            {props.isSaving ? uiI18n.t("savingEllipsis", {ns: "novelWorldUsageCard"}) : uiI18n.t("saveRequiredDetails", {ns: "novelWorldUsageCard"})}
          </Button>
        </div>
      </div>

      {props.message ? (
        <div className="rounded-md bg-muted/25 px-3 py-2 text-sm text-muted-foreground">
          {props.message}
        </div>
      ) : null}

      {!hasWorld ? (
        <div className="rounded-md border border-dashed border-border/70 px-4 py-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("thisNovelNeedsABookWorldImportOneFrom", {ns: "novelWorldUsageCard"})}</div>
      ) : null}

      {hasWorld ? (
        <div className="grid gap-4 md:grid-cols-2">
          <MetricItem label={uiI18n.t("thisBookWorld", {ns: "novelWorldUsageCard"})} value={props.view?.worldName ?? uiI18n.t("presentation.untitledWorld", {ns: "novelWorldUsageCard"})} detail={uiI18n.t("presentation.chapterGenerationUsesThisBookSCopyOfThe", {ns: "novelWorldUsageCard"})} />
          <MetricItem label={uiI18n.t("storyIdeaSource", {ns: "novelWorldUsageCard"})} value={labelStoryInputSource(props.view?.storyInputSource)} detail={uiI18n.t("presentation.theScopeIsSelectedToSuitTheCurrentStory", {ns: "novelWorldUsageCard"})} />
        </div>
      ) : null}

      {slice ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(360px,0.95fr)]">
          <section className="space-y-5">
            <div>
              <div className="text-sm font-medium text-foreground">{uiI18n.t("worldFoundation", {ns: "novelWorldUsageCard"})}</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">{slice.coreWorldFrame || uiI18n.t("none", {ns: "novelWorldUsageCard"})}</div>
            </div>
            <div>
              <div className="text-sm font-medium text-foreground">{uiI18n.t("relevantOrganizations", {ns: "novelWorldUsageCard"})}</div>
              <div className="mt-2 text-sm leading-6 text-muted-foreground">
                {namesLine(slice.activeForces, uiI18n.t("presentation.none", {ns: "novelWorldUsageCard"}))}
              </div>
            </div>
            <div>
              <div className="text-sm font-medium text-foreground">{uiI18n.t("relevantLocations", {ns: "novelWorldUsageCard"})}</div>
              <div className="mt-2 text-sm leading-6 text-muted-foreground">
                {namesLine(slice.activeLocations, uiI18n.t("presentation.none", {ns: "novelWorldUsageCard"}))}
              </div>
            </div>
            <div>
              <div className="text-sm font-medium text-foreground">{uiI18n.t("coreRules", {ns: "novelWorldUsageCard"})}</div>
              <div className="mt-2 space-y-3">
                {slice.appliedRules.length > 0 ? slice.appliedRules.map((item) => (
                  <div key={item.id} className="border-t border-border/50 pt-3 text-sm">
                    <div className="font-medium text-foreground">{item.name}</div>
                    <div className="mt-1 leading-6 text-muted-foreground">{item.summary}</div>
                  </div>
                )) : <div className="text-sm text-muted-foreground">{uiI18n.t("none", {ns: "novelWorldUsageCard"})}</div>}
              </div>
            </div>
            <div>
              <div className="text-sm font-medium text-foreground">{uiI18n.t("pressureSources", {ns: "novelWorldUsageCard"})}</div>
              <div className="mt-2 space-y-1 text-sm text-muted-foreground">
                {slice.pressureSources.length > 0 ? slice.pressureSources.map((item) => (
                  <div key={item}>{item}</div>
                )) : <div>{uiI18n.t("none", {ns: "novelWorldUsageCard"})}</div>}
              </div>
            </div>
            <div>
              <div className="text-sm font-medium text-foreground">{uiI18n.t("boundariesToPreserve", {ns: "novelWorldUsageCard"})}</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">{slice.storyScopeBoundary || uiI18n.t("none", {ns: "novelWorldUsageCard"})}</div>
            </div>
          </section>

          <section className="space-y-4 rounded-xl bg-muted/15 p-4">
            <div>
              <div className="text-sm font-medium text-foreground">{uiI18n.t("requiredDetails", {ns: "novelWorldUsageCard"})}</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("specifyOnlyTheFewDetailsThatMustAppearOr", {ns: "novelWorldUsageCard"})}</div>
            </div>
            <div>
              <label className="text-sm font-medium text-foreground">{uiI18n.t("mainSetting", {ns: "novelWorldUsageCard"})}</label>
              <Select value={props.draft.primaryLocationId} onValueChange={props.draft.setPrimaryLocationId}>
                <SelectTrigger className="mt-2">
                  <SelectValue placeholder={uiI18n.t("chooseTheMainSetting", {ns: "novelWorldUsageCard"})} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{uiI18n.t("noAdditionalSelection", {ns: "novelWorldUsageCard"})}</SelectItem>
                  {props.view?.availableLocations.map((item) => (
                    <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <DetailDisclosure title={uiI18n.t("requiredOrganizationsLocationsAndRules", {ns: "novelWorldUsageCard"})} description={uiI18n.t("useThisForOpeningLocationsKeyAlliesMainEnemies", {ns: "novelWorldUsageCard"})}>
              <div className="space-y-4">
                <OverrideGroup
                  icon={Castle}
                  title={uiI18n.t("requiredOrganizations", {ns: "novelWorldUsageCard"})}
                  description={uiI18n.t("organizationsTiedToTheProtagonistSOriginsMainEnemies", {ns: "novelWorldUsageCard"})}
                  emptyText={uiI18n.t("noOrganizationsAreAvailableInThisBookSWorld", {ns: "novelWorldUsageCard"})}
                  items={props.view?.availableForces ?? []}
                  selectedIds={props.draft.requiredForceIds}
                  onToggle={(id, checked) => props.draft.setRequiredForceIds((prev) => toggleId(prev, id, checked))}
                />
                <OverrideGroup
                  icon={MapPinned}
                  title={uiI18n.t("requiredLocations", {ns: "novelWorldUsageCard"})}
                  description={uiI18n.t("openingLocationsTrialGroundsConflictSitesAndRecurringSettings", {ns: "novelWorldUsageCard"})}
                  emptyText={uiI18n.t("noLocationsAreAvailableInThisBookSWorld", {ns: "novelWorldUsageCard"})}
                  items={props.view?.availableLocations ?? []}
                  selectedIds={props.draft.requiredLocationIds}
                  onToggle={(id, checked) => props.draft.setRequiredLocationIds((prev) => toggleId(prev, id, checked))}
                />
                <OverrideGroup
                  icon={ShieldAlert}
                  title={uiI18n.t("rulesToPreserve", {ns: "novelWorldUsageCard"})}
                  description={uiI18n.t("costsOfPowerIdentityTaboosAndBoundariesThatThe", {ns: "novelWorldUsageCard"})}
                  emptyText={uiI18n.t("noRulesAreAvailableInThisBookSWorld", {ns: "novelWorldUsageCard"})}
                  items={props.view?.availableRules ?? []}
                  selectedIds={props.draft.requiredRuleIds}
                  onToggle={(id, checked) => props.draft.setRequiredRuleIds((prev) => toggleId(prev, id, checked))}
                />
              </div>
            </DetailDisclosure>

            <div>
              <label className="text-sm font-medium text-foreground" htmlFor="story-world-scope-note">{uiI18n.t("boundariesForTheEarlyStory", {ns: "novelWorldUsageCard"})}</label>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("addABoundarySuchAsKeepingARealisticUrban", {ns: "novelWorldUsageCard"})}</div>
              <textarea
                id="story-world-scope-note"
                value={props.draft.scopeNote}
                onChange={(event) => props.draft.setScopeNote(event.target.value)}
                rows={4}
                className="mt-2 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                placeholder={uiI18n.t("forExamplePreserveTheRealisticBusinessSettingAndCharacter", {ns: "novelWorldUsageCard"})}
              />
            </div>
          </section>
        </div>
      ) : null}

      {hasWorld && !hasSlice ? (
        <div className="rounded-md border border-dashed border-border/70 px-4 py-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("theCurrentStorySWorldScopeIsNotReady", {ns: "novelWorldUsageCard"})}</div>
      ) : null}
    </div>
  );
}

export default function NovelWorldUsageCard(props: NovelWorldUsageCardProps) {
  useUiTranslation("novelWorldUsageCard");
  const draft = useNovelWorldUsageDraft(props);

  return (
    <div className="space-y-4">
      <NovelWorldUsageSummary {...props} draft={draft} />
      <DetailDisclosure title={uiI18n.t("worldScopeDetails", {ns: "novelWorldUsageCard"})} description={uiI18n.t("reviewAndAdjustTheWorldConstraintsNeededInThis", {ns: "novelWorldUsageCard"})}>
        <NovelWorldUsageDetails {...props} draft={draft} />
      </DetailDisclosure>
    </div>
  );
}
