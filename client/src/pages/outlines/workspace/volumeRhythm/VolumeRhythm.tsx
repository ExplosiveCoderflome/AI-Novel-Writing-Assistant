import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import { BeatList } from "./BeatList";
import { inferRequiredChapterCountFromBeatSheet } from "@ai-novel/shared/types/volumeBeatCoverage";
import { generateOutlineVolumeBeats } from "@/api/outlines";
import { Button } from "@/components/ui/button";

export function VolumeRhythm({projectId, volume, chapters, version, disabled, onOpen, onSelect}: {
  projectId:string; volume:OutlineDocument["volumes"][number]; chapters:OutlineDocument["chapters"];
  version:number; disabled:boolean; onOpen:(id:string)=>void; onSelect:(id:string)=>void;
}) {
  useUiTranslation("outlines");
  const [count, setCount] = useState(String(Math.max(1, chapters.length, volume.beats ? inferRequiredChapterCountFromBeatSheet({beats:volume.beats}) : 0)));
  const cache = useQueryClient();
  const mutationKey = ["outline-volume-beats", projectId, volume.nodeId, version];
  const pending = useIsMutating({mutationKey}) > 0;
  const generate = useMutation({
    mutationKey,
    mutationFn: () => generateOutlineVolumeBeats(projectId,volume.nodeId,version,Number(count)),
    onSuccess: () => cache.invalidateQueries({queryKey:["outline-pending",projectId]}),
  });
  return <section className="outline-passage" aria-label={uiI18n.t("currentVolumeBeats", {ns: "outlines"})}><h3>{uiI18n.t("currentVolumeBeats", {ns: "outlines"})}</h3>
    {volume.beats ? <BeatList beats={volume.beats} chapters={chapters} onSelect={onSelect}/> : <p>{uiI18n.t("currentPlanThisVolumeSTurningPointsAndChoose", {ns: "outlines"})}</p>}
    <form className="mt-3 flex flex-wrap items-center gap-3" onSubmit={event => {event.preventDefault(); if (!disabled && !pending) generate.mutate(undefined,{onSuccess:p => onOpen(p.id)});}}>
      <label className="inline-flex items-center gap-2 text-sm">{uiI18n.t("currentPlannedChapterCountForThisVolume", {ns: "outlines"})}<input className="outline-field w-20" type="number" required min={Math.max(1,chapters.length)} max={2000} value={count} onChange={e=>setCount(e.target.value)}/></label>
      <Button size="sm" variant="secondary" disabled={disabled || pending}>{pending ? uiI18n.t("currentPlanningThisVolume", {ns: "outlines"}) : volume.beats ? uiI18n.t("currentSuggestVolumeBeatsAgain", {ns: "outlines"}) : uiI18n.t("currentSuggestVolumeBeats", {ns: "outlines"})}</Button>
    </form>{generate.isError && <p role="alert">{generate.error.message}</p>}
  </section>;
}
