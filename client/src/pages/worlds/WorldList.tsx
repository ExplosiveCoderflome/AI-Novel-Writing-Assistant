import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Castle, ChevronDown, Compass, GitBranch, LibraryBig, MapPin, Pencil, Sparkles, Trash2 } from "lucide-react";
import type { WorldStructuredData } from "@ai-novel/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { deleteWorld, getWorldList } from "@/api/world";
import { queryKeys } from "@/api/queryKeys";
import { featureFlags } from "@/config/featureFlags";
import { toast } from "@/components/ui/toast";

interface WorldLibraryCardProjection {
  summary: string;
  identity: string | null;
  tone: string | null;
  coreConflict: string | null;
  ruleCount: number;
  forceCount: number;
  locationCount: number;
  relationCount: number;
  coreRules: string[];
  majorForces: string[];
  storyLocations: string[];
  tensions: string[];
}

function extractStructuredPreview(raw: string): string | null {
  const text = raw.trim();
  if (!text || (!text.startsWith("[") && !text.startsWith("{"))) {
    return null;
  }

  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      const parts = parsed
        .slice(0, 2)
        .map((item) => {
          if (typeof item === "string") {
            return item.trim();
          }
          if (!item || typeof item !== "object") {
            return "";
          }
          const record = item as Record<string, unknown>;
          const title = [record.name, record.title, record.label].find((value) => typeof value === "string");
          const description = [record.description, record.content, record.detail].find((value) => typeof value === "string");
          if (typeof title === "string" && typeof description === "string") {
            return `${title.trim()}：${description.trim()}`;
          }
          if (typeof title === "string") {
            return title.trim();
          }
          if (typeof description === "string") {
            return description.trim();
          }
          return "";
        })
        .filter(Boolean);
      if (parts.length > 0) {
        return parts.join("；");
      }
      return uiI18n.t("presentation.containsWorldHandbookContentOpenTheWorkspaceForDetails", {ns: "worlds"});
    }
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      const summary = [record.summary, record.description, record.content].find((value) => typeof value === "string");
      if (typeof summary === "string" && summary.trim()) {
        return summary.trim();
      }
      return uiI18n.t("presentation.containsWorldHandbookContentOpenTheWorkspaceForDetails", {ns: "worlds"});
    }
  } catch {
    return null;
  }

  return null;
}

function buildPreview(raw: string | null | undefined, fallback: string, limit: number): string {
  if (!raw?.trim()) {
    return fallback;
  }

  const normalized = raw.replace(/\s+/g, " ").trim();
  const structured = extractStructuredPreview(normalized);
  const preview = (structured ?? normalized).slice(0, limit);
  return preview.length < (structured ?? normalized).length ? `${preview}...` : preview;
}

function compactText(value: string | null | undefined, limit: number): string | null {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) {
    return null;
  }
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function parseStructuredWorldData(structureJson: string | null | undefined): WorldStructuredData | null {
  if (!structureJson?.trim()) {
    return null;
  }

  try {
    const parsed = JSON.parse(structureJson) as Partial<WorldStructuredData>;
    if (!parsed || typeof parsed !== "object" || !parsed.profile) {
      return null;
    }
    return parsed as WorldStructuredData;
  } catch {
    return null;
  }
}

function buildWorldLibraryProjection(world: {
  description?: string | null;
  overviewSummary?: string | null;
  conflicts?: string | null;
  geography?: string | null;
  background?: string | null;
  factions?: string | null;
  structureJson?: string | null;
}): WorldLibraryCardProjection {
  const structured = parseStructuredWorldData(world.structureJson);
  const legacySummary = buildPreview(world.description ?? world.overviewSummary, uiI18n.t("presentation.worldOverviewNeeded", {ns: "worlds"}), 120);
  const legacyDetail = buildPreview(
    world.conflicts ?? world.geography ?? world.background ?? world.factions,
    uiI18n.t("presentation.openTheWorkspaceToOrganizeCoreRulesMajorOrganizations", {ns: "worlds"}),
    160,
  );

  if (!structured) {
    return {
      summary: legacySummary,
      identity: legacyDetail,
      tone: null,
      coreConflict: null,
      ruleCount: 0,
      forceCount: 0,
      locationCount: 0,
      relationCount: 0,
      coreRules: [],
      majorForces: [],
      storyLocations: [],
      tensions: [legacyDetail],
    };
  }

  const coreRules = (structured.rules?.axioms ?? [])
    .map((rule) => compactText([rule.name, rule.summary].filter(Boolean).join("："), 72))
    .filter((item): item is string => Boolean(item))
    .slice(0, 3);
  const majorForces = [...(structured.forces ?? []), ...(structured.factions ?? [])]
    .map((force) => compactText("name" in force ? [force.name, "summary" in force ? force.summary : force.position].filter(Boolean).join("：") : "", 64))
    .filter((item): item is string => Boolean(item))
    .slice(0, 3);
  const storyLocations = (structured.locations ?? [])
    .map((location) => compactText([location.name, location.narrativeFunction || location.summary].filter(Boolean).join("："), 64))
    .filter((item): item is string => Boolean(item))
    .slice(0, 3);
  const tensions = [
    compactText(structured.profile?.coreConflict, 80),
    ...(structured.relations?.forceRelations ?? []).map((relation) =>
      compactText([relation.relation, relation.tension || relation.detail].filter(Boolean).join("："), 72),
    ),
    ...(structured.rules?.sharedConsequences ?? []).map((item) => compactText(item, 72)),
  ]
    .filter((item): item is string => Boolean(item))
    .slice(0, 3);

  return {
    summary: compactText(structured.profile?.summary, 130) ?? legacySummary,
    identity: compactText(structured.profile?.identity, 96),
    tone: compactText(structured.profile?.tone, 40),
    coreConflict: compactText(structured.profile?.coreConflict, 96),
    ruleCount: structured.rules?.axioms?.length ?? 0,
    forceCount: (structured.forces?.length ?? 0) + (structured.factions?.length ?? 0),
    locationCount: structured.locations?.length ?? 0,
    relationCount: (structured.relations?.forceRelations?.length ?? 0) + (structured.relations?.locationControls?.length ?? 0),
    coreRules,
    majorForces,
    storyLocations,
    tensions,
  };
}

function WorldSampleLine({
  icon: Icon,
  label,
  items,
  fallback,
}: {
  icon: typeof Sparkles;
  label: string;
  items: string[];
  fallback: string;
}) {
  useUiTranslation("worlds");
  return (
    <div className="flex gap-2">
      <Icon className="mt-0.5 h-4 w-4 flex-none text-primary" aria-hidden="true" />
      <div className="min-w-0">
        <div className="text-xs font-medium text-foreground">{label}</div>
        <div className="mt-1 space-y-1 text-xs leading-5 text-muted-foreground">
          {(items.length > 0 ? items : [fallback]).map((item) => (
            <div key={item} className="line-clamp-2">
              {item}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function WorldList() {
  useUiTranslation("worlds");
  const queryClient = useQueryClient();
  const worldListQuery = useQuery({
    queryKey: queryKeys.worlds.all,
    queryFn: getWorldList,
  });

  const deleteWorldMutation = useMutation({
    mutationFn: (id: string) => deleteWorld(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.worlds.all });
      toast.success(uiI18n.t("presentation.worldSampleDeleted", {ns: "worlds"}));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.unableToDeleteWorldSample", {ns: "worlds"}));
    },
  });

  const worlds = worldListQuery.data?.data ?? [];

  const handleDelete = (worldId: string, worldName: string) => {
    const confirmed = window.confirm(uiI18n.t("presentation.confirmDeleteWorldSample",{ns:"worlds",name:worldName}));
    if (!confirmed) {
      return;
    }
    deleteWorldMutation.mutate(worldId);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/[0.07] text-primary">
            <LibraryBig className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{uiI18n.t("worldSampleLibrary", {ns: "worlds"})}</h1>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{uiI18n.t("browseReusableWorldSettingsForRulesOrganizationsLocationsAnd", {ns: "worlds"})}</p>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {featureFlags.worldWizardEnabled ? (
            <Button asChild className="rounded-full">
              <Link to="/worlds/generator">{uiI18n.t("generateWorldSample", {ns: "worlds"})}</Link>
            </Button>
          ) : null}
        </div>
      </div>

      <details className="group rounded-2xl bg-muted/20 px-5 py-3">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm marker:hidden">
          <span className="font-medium">{uiI18n.t("useASampleInANovel", {ns: "worlds"})}</span>
          <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="mt-3 grid gap-3 border-t border-border/30 pt-3 text-sm leading-6 text-muted-foreground md:grid-cols-3">
          <div><span className="mr-2 font-medium text-foreground">1</span>{uiI18n.t("organizeReusableWorldRulesOrganizationsLocationsAndTensions", {ns: "worlds"})}</div>
          <div><span className="mr-2 font-medium text-foreground">2</span>{uiI18n.t("importFromTheNovelSBasicInformationPageTo", {ns: "worlds"})}</div>
          <div><span className="mr-2 font-medium text-foreground">3</span>{uiI18n.t("whenTheSampleAndTheBookSWorldDiffer", {ns: "worlds"})}</div>
        </div>
      </details>

      {worldListQuery.isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3" aria-label={uiI18n.t("loadingWorldSamples", {ns: "worlds"})}>
          {[0, 1, 2].map((item) => (
            <div key={item} className="h-80 animate-pulse rounded-3xl bg-muted/30" />
          ))}
        </div>
      ) : worldListQuery.isError ? (
        <div className="flex min-h-52 flex-col items-center justify-center rounded-3xl bg-destructive/[0.04] px-6 text-center">
          <div className="font-medium">{uiI18n.t("unableToLoadWorldSamples", {ns: "worlds"})}</div>
          <div className="mt-1 text-sm text-muted-foreground">{uiI18n.t("checkYourNetworkConnectionAndTryAgain", {ns: "worlds"})}</div>
          <Button type="button" variant="outline" className="mt-4 rounded-full" onClick={() => void worldListQuery.refetch()}>{uiI18n.t("reload", {ns: "worlds"})}</Button>
        </div>
      ) : worlds.length === 0 ? (
        <div className="flex min-h-64 flex-col items-center justify-center rounded-3xl bg-muted/20 px-6 text-center">
          <BookOpen className="h-7 w-7 text-muted-foreground/60" aria-hidden="true" />
          <div className="mt-3 font-medium">{uiI18n.t("noWorldSamplesYet", {ns: "worlds"})}</div>
          <div className="mt-1 text-sm text-muted-foreground">{uiI18n.t("generateAReusableWorldWithRulesLocationsAndConflicts", {ns: "worlds"})}</div>
          {featureFlags.worldWizardEnabled ? (
            <Button asChild className="mt-5 rounded-full">
              <Link to="/worlds/generator">{uiI18n.t("generateYourFirstWorldSample", {ns: "worlds"})}</Link>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {worlds.map((world) => {
            const preview = buildWorldLibraryProjection(world);

            return (
              <article
                key={world.id}
                className="flex min-h-[390px] flex-col rounded-3xl border border-border/35 bg-card/70 p-5 transition-all hover:border-border/60 hover:shadow-[0_14px_36px_rgba(15,23,42,0.04)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="line-clamp-2 text-lg font-semibold tracking-tight">{world.name}</h2>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {world.worldType ? <Badge variant="secondary" className="border-0 bg-muted/60 font-normal">{world.worldType}</Badge> : null}
                      {preview.tone ? <Badge variant="secondary" className="border-0 bg-primary/[0.06] font-normal text-primary">{preview.tone}</Badge> : null}
                    </div>
                  </div>
                  <div className="flex h-10 w-10 flex-none items-center justify-center rounded-2xl bg-primary/[0.07] text-primary">
                    <BookOpen className="h-5 w-5" aria-hidden="true" />
                  </div>
                </div>

                <p className="mt-4 line-clamp-3 text-sm leading-6 text-muted-foreground">{preview.summary}</p>

                {preview.identity || preview.coreConflict ? (
                  <div className="mt-4 rounded-2xl bg-muted/25 px-4 py-3 text-sm leading-6">
                    {preview.identity ? <div className="line-clamp-2 font-medium text-foreground">{preview.identity}</div> : null}
                    {preview.coreConflict ? (
                      <div className="mt-1 line-clamp-2 text-muted-foreground">{preview.coreConflict}</div>
                    ) : null}
                  </div>
                ) : null}

                <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
                  <span><strong className="font-semibold tabular-nums text-foreground">{preview.ruleCount}</strong> {(" " + uiI18n.t("rulesCount", {ns: "worlds"}))}</span>
                  <span><strong className="font-semibold tabular-nums text-foreground">{preview.forceCount}</strong> {(" " + uiI18n.t("organizations3", {ns: "worlds"}))}</span>
                  <span><strong className="font-semibold tabular-nums text-foreground">{preview.locationCount}</strong> {(" " + uiI18n.t("locations2", {ns: "worlds"}))}</span>
                  <span><strong className="font-semibold tabular-nums text-foreground">{preview.relationCount}</strong> {(" " + uiI18n.t("relationships", {ns: "worlds"}))}</span>
                </div>

                <details className="group mt-4 border-t border-border/30 pt-3">
                  <summary className="flex cursor-pointer list-none items-center justify-between text-xs text-muted-foreground marker:hidden">
                    <span>{uiI18n.t("expandStoryClues", {ns: "worlds"})}</span>
                    <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <WorldSampleLine
                      icon={Sparkles}
                      label={uiI18n.t("powerAndRules", {ns: "worlds"})}
                      items={preview.coreRules}
                      fallback={uiI18n.t("presentation.openTheWorkspaceToOrganizeTheRulesThisWorld", {ns: "worlds"})}
                    />
                    <WorldSampleLine
                      icon={Castle}
                      label={uiI18n.t("organizationsAndRoles", {ns: "worlds"})}
                      items={preview.majorForces}
                      fallback={uiI18n.t("presentation.openTheWorkspaceToAddOrganizationsAndFactionsThat", {ns: "worlds"})}
                    />
                    <WorldSampleLine
                      icon={MapPin}
                      label={uiI18n.t("storySettings", {ns: "worlds"})}
                      items={preview.storyLocations}
                      fallback={uiI18n.t("presentation.openTheWorkspaceToIdentifyLocationsForTheOpening", {ns: "worlds"})}
                    />
                    <WorldSampleLine
                      icon={GitBranch}
                      label={uiI18n.t("reusableConflictThreads", {ns: "worlds"})}
                      items={preview.tensions}
                      fallback={uiI18n.t("presentation.openTheWorkspaceToOrganizeWorldConflictsForNovel", {ns: "worlds"})}
                    />
                  </div>
                  <div className="mt-4 text-[11px] text-muted-foreground"><UiText namespace="worlds" messageKey="versionV" values={{version: (world.version), status: (world.status)}} /></div>
                </details>

                <div className="mt-auto flex flex-wrap items-center gap-1 border-t border-border/30 pt-4">
                  <Button asChild size="sm" className="rounded-full">
                    <Link to={`/worlds/${world.id}/workspace`}>
                      <Compass className="mr-1 h-4 w-4" aria-hidden="true" />
                      {uiI18n.t("viewWorldHandbook", {ns: "worlds"})}</Link>
                  </Button>
                  <Button asChild size="sm" variant="ghost" className="rounded-full text-muted-foreground">
                    <Link to={`/worlds/${world.id}/workspace`}>
                      <Pencil className="mr-1 h-4 w-4" aria-hidden="true" />
                      {uiI18n.t("organizeSample", {ns: "worlds"})}</Link>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto rounded-full px-2 text-muted-foreground hover:text-destructive"
                    onClick={() => handleDelete(world.id, world.name)}
                    disabled={deleteWorldMutation.isPending && deleteWorldMutation.variables === world.id}
                    aria-label={uiI18n.t("deleteWorldSample", {ns: "worlds", name: uiTextValue((world.name), "template")})}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    {deleteWorldMutation.isPending && deleteWorldMutation.variables === world.id ? uiI18n.t("deletingStatus", {ns: "worlds"}) : uiI18n.t("delete", {ns: "worlds"})}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
