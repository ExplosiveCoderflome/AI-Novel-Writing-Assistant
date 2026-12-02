import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useMemo} from "react";
import {WorldVisualizationBoard} from "@/pages/worlds/components/visualization";
import type {WorkspaceBook} from "../model";
import {projectSavedWorldVisualization} from "./presentation";

export function WorldMapView({book, onOpenWorld}: {book:WorkspaceBook; onOpenWorld:()=>void}) {
  useUiTranslation("directorNext");
  const world = book.materials.world;
  const payload = useMemo(()=>projectSavedWorldVisualization(world),[world]);
  return <div className="min-w-0 space-y-4 px-2 sm:px-6">
    <div>
      <p className="mb-2 text-xs text-muted-foreground">{world?.name ?? uiI18n.t("thisBookWorld", {ns: "directorNext"})}</p>
      <h2 className="text-2xl font-semibold">{uiI18n.t("worldMap", {ns: "directorNext"})}</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{uiI18n.t("worldMapDescription", {ns: "directorNext"})}</p>
    </div>
    {world?.warnings?.map((warning,index)=><p key={index} role="alert" className="text-sm text-destructive">{warning}</p>)}
    {!payload?.geographyMap.nodes.length ? <p className="py-3 text-sm text-muted-foreground">{uiI18n.t("noLocationData", {ns: "directorNext"})}</p> : null}
    <button type="button" className="text-sm text-primary hover:underline focus-visible:underline" onClick={onOpenWorld}>{uiI18n.t("viewStoryWorld", {ns: "directorNext"})}</button>
    {payload ? <WorldVisualizationBoard payload={payload} initialMode="geography"/> : null}
  </div>;
}
