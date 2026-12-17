import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { ArrowRight, BookMarked, NotebookPen, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import type { OutlineProject } from "@/api/outlines";
import { Button } from "@/components/ui/button";
import { useIsMobileViewport } from "@/components/layout/mobile/useIsMobileViewport";
import { featureFlags } from "@/config/featureFlags";
import {formatDateTime} from "@/i18n";

function updatedDay(item: OutlineProject) {
  return formatDateTime(item.updatedAt, { year: "numeric", month: "long", day: "numeric" });
}

function localDayKey(item: OutlineProject): string {
  const date = new Date(item.updatedAt);
  return Number.isNaN(date.getTime()) ? item.updatedAt : `${date.getFullYear()}-${date.getMonth()+1}-${date.getDate()}`;
}

function OutlineEntry({
  item,
  latest,
  feedback,
  onRequestDelete,
}: {
  item: OutlineProject;
  latest?: boolean;
  feedback: boolean;
  onRequestDelete?: (project: OutlineProject) => void;
}) {
  useUiTranslation("outlines");
  const clock = formatDateTime(item.updatedAt, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const summary = item.summary?.trim();
  const Title = latest ? "h3" : "h4";
  const deleteLabel = uiI18n.t("deleteOutlineForTitle", {
    ns: "outlines",
    title: uiTextValue(item.title, "template"),
  });
  return <div className={latest ? "outline-catalog-entry is-latest" : "outline-catalog-entry"}>
    <Link to={`/outlines/${item.id}`} className="outline-catalog-link">
      {latest && <span className="outline-folio-mark" aria-hidden="true"><NotebookPen /></span>}
      <div className="outline-catalog-description">
        {latest && <span className="outline-recent-label">{uiI18n.t("currentRecentlyEdited", {ns: "outlines"})}</span>}
        <Title>{item.title}</Title>
        {summary && <p>{summary}</p>}
      </div>
      <div className="outline-catalog-meta">
        {item.boundNovelId && <span className="outline-bound"><BookMarked size={13} aria-hidden="true" />{uiI18n.t("currentBookStarted", {ns: "outlines"})}</span>}
        <span><UiText namespace="outlines" messageKey="currentRevisionV" values={{currentVersion: (item.currentVersion)}} /></span>
        {item.outlineCounts ? <span><UiText namespace="outlines" messageKey="currentVolumesChapters" values={{volumes: (item.outlineCounts.volumes), chapters: (item.outlineCounts.chapters)}} /></span> : null}
        <time dateTime={item.updatedAt} title={uiI18n.t("currentUpdated", {ns: "outlines", value1: uiTextValue((updatedDay(item)), "template"), clock: uiTextValue((clock), "template")})}>
          {latest ? `${updatedDay(item)} ${clock}` : clock}
        </time>
      </div>
      <span className="outline-catalog-open">{latest && uiI18n.t("continueEditing", {ns: "outlines"})}<ArrowRight size={16} aria-hidden="true" /></span>
    </Link>
    {feedback && <Button asChild size="sm" variant="ghost" className="outline-feedback-link">
      <Link to={`/outlines/${item.id}#outline-feedback-panel`}>{uiI18n.t("chapterFeedback", {ns: "outlines"})}</Link></Button>}
    {onRequestDelete && <Button
      type="button"
      size="icon"
      variant="ghost"
      className="outline-delete-btn h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
      aria-label={deleteLabel}
      title={uiI18n.t("deleteOutlineAction", { ns: "outlines" })}
      onClick={() => onRequestDelete(item)}
    >
      <Trash2 size={15} aria-hidden="true" />
    </Button>}
  </div>;
}

export function OutlineLibrary({
  projects,
  onRequestDelete,
}: {
  projects: OutlineProject[];
  onRequestDelete?: (project: OutlineProject) => void;
}) {
  useUiTranslation("outlines");
  const isMobileViewport = useIsMobileViewport();
  const [latest, ...others] = projects;
  const days = new Map<string, OutlineProject[]>();
  for (const item of others) {
    const day = localDayKey(item);
    const group = days.get(day);
    if (group) group.push(item);
    else days.set(day, [item]);
  }
  const hasFeedback = (item: OutlineProject) => Boolean(featureFlags.outlineFeedbackEnabled && !isMobileViewport && item.boundNovelId);
  return <section aria-labelledby="outline-library-title" className="outline-library">
    <div className="outline-library-heading">
      <h2 id="outline-library-title">{uiI18n.t("currentMyOutlines", {ns: "outlines"})}</h2><span><UiText namespace="outlines" messageKey="currentOutlines" values={{length: (projects.length)}} /></span>
    </div>
    {latest && <OutlineEntry item={latest} latest feedback={hasFeedback(latest)} onRequestDelete={onRequestDelete} />}
    {Array.from(days, ([dayKey, items]) => { const day = updatedDay(items[0]); return <div className="outline-day" key={dayKey}>
      <h3 className="outline-day-title">{day}</h3>
      <ul aria-label={uiI18n.t("currentOutlinesUpdatedOn", {ns: "outlines", day: uiTextValue((day), "template")})}>{items.map(item => <li key={item.id}>
        <OutlineEntry item={item} feedback={hasFeedback(item)} onRequestDelete={onRequestDelete} />
      </li>)}</ul>
    </div>; })}
  </section>;
}

export function OutlineSamplePage() {
  useUiTranslation("outlines");
  return <div className="outline-sample" aria-hidden="true">
    <div className="outline-sample-page">
      <strong>{uiI18n.t("currentStoryOutline", {ns: "outlines"})}</strong>
      <span>{uiI18n.t("currentVolumeOne", {ns: "outlines"})}</span>
      <span>{uiI18n.t("currentChapterOne", {ns: "outlines"})}</span>
    </div>
  </div>;
}
