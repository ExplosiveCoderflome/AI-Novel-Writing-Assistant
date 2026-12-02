import {formatDateTime} from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { CharacterTimeline } from "@ai-novel/shared/types/novel";
import AiButton from "@/components/common/AiButton";
import { Badge } from "@/components/ui/badge";

interface CharacterTimelineTabProps {
  timelineEvents: CharacterTimeline[];
  onSyncTimeline: () => void;
  isSyncingTimeline: boolean;
  onSyncAllTimeline: () => void;
  isSyncingAllTimeline: boolean;
}

export default function CharacterTimelineTab(props: CharacterTimelineTabProps) {
  useUiTranslation("novelCharacterWorkspace");
  const { timelineEvents, onSyncTimeline, isSyncingTimeline, onSyncAllTimeline, isSyncingAllTimeline } = props;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border/70 bg-muted/10 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-sm font-medium">{uiI18n.t("characterEvents", {ns: "novelCharacterWorkspace"})}</div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("followChangesInThisCharacterSSituationThroughRecent", {ns: "novelCharacterWorkspace"})}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <AiButton size="sm" variant="outline" onClick={onSyncTimeline} disabled={isSyncingTimeline}>
              {isSyncingTimeline ? uiI18n.t("syncing", {ns: "novelCharacterWorkspace"}) : uiI18n.t("syncCharacterTimeline", {ns: "novelCharacterWorkspace"})}
            </AiButton>
            <AiButton size="sm" variant="outline" onClick={onSyncAllTimeline} disabled={isSyncingAllTimeline}>
              {isSyncingAllTimeline ? uiI18n.t("syncing", {ns: "novelCharacterWorkspace"}) : uiI18n.t("syncAllCharacterTimelines", {ns: "novelCharacterWorkspace"})}
            </AiButton>
          </div>
        </div>
      </section>

      {timelineEvents.length > 0 ? (
        <div className="space-y-2">
          {timelineEvents.slice(-12).reverse().map((event) => (
            <div key={event.id} className="rounded-xl border border-border/70 bg-background p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium">{event.title}</div>
                <Badge variant="outline">{event.source}</Badge>
              </div>
              <div className="text-xs text-muted-foreground">
                {event.chapterOrder ? uiI18n.t("chapterChapterorderNumber", {ns: "novelCharacterWorkspace", chapterOrder: uiTextValue((event.chapterOrder), "template")}) : uiI18n.t("noAssociatedChapter", {ns: "novelCharacterWorkspace"})} ·{" "}
                {formatDateTime(event.createdAt)}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{event.content}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{uiI18n.t("noEventsYetSyncTheCharacterTimelineToGet", {ns: "novelCharacterWorkspace"})}</div>
      )}
    </div>
  );
}
