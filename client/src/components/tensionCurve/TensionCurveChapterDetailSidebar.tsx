import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { ArrowRight, BookOpenText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export interface TensionCurveChapterContext {
  id: string;
  chapterId?: string | null;
  chapterOrder: number;
  beatKey?: string | null;
  title: string;
  summary?: string | null;
  purpose?: string | null;
  exclusiveEvent?: string | null;
  conflictLevel?: number | null;
  conflictLevelSource?: "ai" | "user" | null;
  locked?: boolean;
}

interface TensionCurveChapterDetailSidebarProps {
  chapter: TensionCurveChapterContext | null;
  beatLabel?: string | null;
  onOpenChapterDetail?: () => void;
}

function FieldBlock({ label, value }: { label: string; value?: string | null }) {
  useUiTranslation("tensionCurve");
  return (
    <div className="rounded-lg border border-border/70 bg-background p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-sm leading-6 text-foreground">{value?.trim() || uiI18n.t("fieldNotFilled", {ns: "tensionCurve"})}</div>
    </div>
  );
}

export function TensionCurveChapterDetailSidebar(props: TensionCurveChapterDetailSidebarProps) {
  useUiTranslation("tensionCurve");
  const { chapter, beatLabel, onOpenChapterDetail } = props;

  if (!chapter) {
    return (
      <aside className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{uiI18n.t("chapterNodeDetailHint", {ns: "tensionCurve"})}</aside>
    );
  }

  return (
    <aside className="space-y-3 rounded-xl border border-border/70 bg-muted/10 p-3">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge><UiText namespace="tensionCurve" messageKey="chapterNumber" values={{chapterOrder: (chapter.chapterOrder)}} /></Badge>
          {beatLabel ? <Badge variant="outline">{beatLabel}</Badge> : null}
          {chapter.conflictLevelSource === "user"
            ? <Badge variant="secondary">{uiI18n.t("manuallyPinned", {ns: "tensionCurve"})}</Badge>
            : chapter.conflictLevelSource === "ai"
              ? <Badge variant="outline">{uiI18n.t("aiManaged", {ns: "tensionCurve"})}</Badge>
              : <Badge variant="outline">{uiI18n.t("pending", {ns: "tensionCurve"})}</Badge>}
        </div>
        <div className="text-base font-semibold leading-6 text-foreground">{chapter.title || uiI18n.t("chapterNumber", {ns: "tensionCurve", chapterOrder: uiTextValue((chapter.chapterOrder), "template")})}</div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <BookOpenText className="h-3.5 w-3.5" aria-hidden="true" />
          {(uiI18n.t("conflictIntensity", {ns: "tensionCurve"}) + " ")}{typeof chapter.conflictLevel === "number" ? chapter.conflictLevel : uiI18n.t("pending", {ns: "tensionCurve"})}
        </div>
      </div>

      {chapter.locked ? <p className="rounded-md bg-muted/50 px-3 py-2 text-xs leading-5 text-muted-foreground">{uiI18n.t("writtenChapterReadonly", {ns: "tensionCurve"})}</p> : null}

      <FieldBlock label={uiI18n.t("chapterSummary", {ns: "tensionCurve"})} value={chapter.summary} />
      <FieldBlock label={uiI18n.t("chapterPurpose", {ns: "tensionCurve"})} value={chapter.purpose} />
      <FieldBlock label={uiI18n.t("exclusiveEvents", {ns: "tensionCurve"})} value={chapter.exclusiveEvent} />

      {onOpenChapterDetail ? (
        <Button type="button" className="w-full justify-between" variant="outline" onClick={onOpenChapterDetail}>
          {uiI18n.t("openChapterDetailCard", {ns: "tensionCurve"})}<ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      ) : null}
    </aside>
  );
}
