import {assetFieldLabel} from "../presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { ChevronRight } from "lucide-react";
import type { Selection, WorkspaceBook } from "../model";
import { beatChapterLabel } from "../presentation";
import { AssetSection, SavedFields } from "./sections";
import { VolumeSummaryText } from "../reading/VolumeSummaryEmphasis";

export function PlanningOverview({book, onSelect}: {book: WorkspaceBook; onSelect?: (selection: Selection) => void}) {
  useUiTranslation("directorNext");
  const strategy = book.planning?.strategyPlan;
  const volumes = book.planning
    ? book.planning.volumes.slice().sort((a, b) => a.sortOrder - b.sortOrder).map(volume => ({
        ...volume, range: beatChapterLabel(volume.chapters.map(plan => ({ plan }))),
      }))
    : book.materials.volumes.slice().sort((a, b) => a.order - b.order).map(volume => ({
        ...volume, range: volume.chapterCount ? uiI18n.t("navigationChapters8f2af5", {ns:"directorNext", count:volume.chapterCount}) : uiI18n.t("navigationChapterPlanningPending", {ns:"directorNext"}),
      }));
  return <div>
    {strategy ? <AssetSection title={uiI18n.t("assetsBookProgression", {ns: "directorNext"})} open={!volumes.length}>
      <SavedFields labelFor={assetFieldLabel} fields={[["assetsHowReaderRewardsDevelop",strategy.readerRewardLadder],["assetsHowConflictEscalates",strategy.escalationLadder],
        ["midSectionChanges",strategy.midpointShift],["planningNotes",strategy.notes]]}/>
    </AssetSection> : null}
    {volumes.length ? <ol aria-label={uiI18n.t("assetsStoriesByVolume", {ns: "directorNext"})} className="divide-y divide-border/60 border-y border-border/60">
      {volumes.map((volume, index) => <li key={volume.id} className="py-4">
        <div className="mb-1 flex flex-wrap items-baseline gap-x-3 text-xs leading-5 text-muted-foreground">
          <span><UiText namespace="directorNext" messageKey="assetsVolume" values={{value1: (index + 1)}} /></span><span>{volume.range}</span>
        </div>
        <h3 className="text-xl font-semibold leading-snug">
          {onSelect ? <button type="button" className="inline-flex max-w-full items-center gap-1 rounded-sm text-left hover:underline focus-visible:underline"
            aria-label={uiI18n.t("assetsViewVolumeOutline", {ns: "directorNext", title: uiTextValue((volume.title), "template")})} onClick={() => onSelect({kind:"volume",id:volume.id})}>
            <span className="min-w-0 break-words">{volume.title}</span><ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground"/>
          </button> : volume.title}
        </h3>
        {volume.summary?.trim() ? <p className="mt-2 max-w-[48em] whitespace-pre-wrap break-words text-base leading-7"><VolumeSummaryText id={volume.id} text={volume.summary}/></p> : null}
        {volume.mainPromise?.trim() ? <details className="mt-2" open={!volume.summary?.trim()}>
          <summary className="w-fit cursor-pointer rounded-sm py-1 text-sm font-medium text-muted-foreground hover:text-foreground">{uiI18n.t("readerExpectation", {ns: "directorNext"})}</summary>
          <p className="mt-1 max-w-[48em] whitespace-pre-wrap break-words text-sm leading-7">{volume.mainPromise}</p>
        </details> : null}
      </li>)}
    </ol> : <p className="py-5 text-sm text-muted-foreground">{uiI18n.t("planningOverviewEmpty", {ns: "directorNext"})}</p>}
  </div>;
}
