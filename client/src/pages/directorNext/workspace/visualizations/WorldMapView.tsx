import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useContext, useMemo, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { ArrowRight, Globe2, Loader2, Sparkles } from "lucide-react";
import { enrichDirectorWorldMapLayout } from "@/api/directorNext";
import { useLLMStore } from "@/store/llmStore";
import { Button } from "@/components/ui/button";
import { WorldVisualizationBoard } from "@/pages/worlds/components/visualization";
import type { WorkspaceBook } from "../model";
import { WorkspaceSurface } from "../WorkspaceSurface";
import { projectSavedWorldVisualization } from "./presentation";

export function WorldMapView({ book, onOpenWorld, preview = false }: {
  book: WorkspaceBook;
  onOpenWorld: () => void;
  preview?: boolean;
}) {
  useUiTranslation("directorNext");
  const queryClient = useContext(QueryClientContext);
  const { provider, model } = useLLMStore();
  const [enriching, setEnriching] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const world = book.materials.world;
  const payload = useMemo(() => projectSavedWorldVisualization(world), [world]);
  const locations = payload?.geographyMap.nodes ?? [];
  const routes = payload?.geographyMap.edges ?? [];
  const hasMissingSpatialData = locations.length > 0 && (
    locations.some((loc) => typeof loc.x !== "number" || typeof loc.y !== "number")
    || (locations.length >= 2 && routes.length === 0)
  );
  const canEnrich = !preview && locations.length > 0 && Boolean(queryClient);

  const handleEnrichLayout = async () => {
    if (!provider || !model || enriching) return;
    setEnriching(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const response = await enrichDirectorWorldMapLayout(book.novel.id, { provider, model });
      const result = response.data;
      if (result) {
        setStatusMessage(
          result.addedForceRelations > 0
            ? uiI18n.t("worldMapEnrichDoneWithForces", {
              ns: "directorNext",
              locations: result.updatedLocations,
              connections: result.addedConnections,
              relations: result.addedForceRelations,
            })
            : uiI18n.t("worldMapEnrichDone", {
              ns: "directorNext",
              locations: result.updatedLocations,
              connections: result.addedConnections,
            }),
        );
      }
      await queryClient?.invalidateQueries({ queryKey: ["directorBookWorkspace", book.novel.id] });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : uiI18n.t("actionSubmitFailed", { ns: "directorNext" }));
    } finally {
      setEnriching(false);
    }
  };

  return <WorkspaceSurface mode="fluid" className="space-y-3 pb-4">
    <div className="flex flex-wrap items-start justify-between gap-2.5">
      <div className="min-w-0">
        <p className="mb-0.5 text-xs text-muted-foreground">{world?.name ?? uiI18n.t("thisBookWorld", {ns: "directorNext"})}</p>
        <h2 className="text-xl font-semibold sm:text-2xl">{uiI18n.t("worldMap", {ns: "directorNext"})}</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground sm:text-sm sm:leading-6">{uiI18n.t("worldMapDescription", {ns: "directorNext"})}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canEnrich ? (
          <Button
            type="button"
            size="sm"
            variant={hasMissingSpatialData ? "default" : "outline"}
            disabled={enriching || !provider || !model}
            onClick={() => void handleEnrichLayout()}
            className="gap-1.5 rounded-full"
          >
            {enriching ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="size-3.5" aria-hidden="true" />}
            <span>
              {enriching
                ? uiI18n.t("worldMapEnriching", { ns: "directorNext" })
                : hasMissingSpatialData
                  ? uiI18n.t("worldMapEnrichAction", { ns: "directorNext" })
                  : uiI18n.t("worldMapEnrichRefreshAction", { ns: "directorNext" })}
            </span>
          </Button>
        ) : null}
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-full bg-muted/45 px-3 py-1.5 text-xs font-medium text-foreground/85 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onOpenWorld}
        >
          <Globe2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span>{uiI18n.t("viewStoryWorld", {ns: "directorNext"})}</span>
          <ArrowRight className="size-3 text-muted-foreground" aria-hidden="true" />
        </button>
      </div>
    </div>

    {world?.warnings?.map((warning,index)=><p key={index} role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{warning}</p>)}
    {errorMessage ? <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{errorMessage}</p> : null}
    {statusMessage ? <p role="status" className="rounded-lg bg-primary/10 px-3 py-2 text-xs font-medium text-primary">{statusMessage}</p> : null}
    {canEnrich && hasMissingSpatialData && !statusMessage ? (
      <p className="rounded-xl bg-muted/30 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
        {uiI18n.t("worldMapEnrichMissingHint", { ns: "directorNext" })}
      </p>
    ) : null}
    {!locations.length ? <p className="py-3 text-sm text-muted-foreground">{uiI18n.t("noLocationData", {ns: "directorNext"})}</p> : null}
    {payload ? <WorldVisualizationBoard payload={payload} initialMode="geography"/> : null}
  </WorkspaceSurface>;
}

