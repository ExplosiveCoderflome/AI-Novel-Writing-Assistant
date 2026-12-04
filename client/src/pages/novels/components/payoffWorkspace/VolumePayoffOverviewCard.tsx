import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { VolumePlan } from "@ai-novel/shared/types/novel";

interface VolumePayoffOverviewCardProps {
  selectedVolume: VolumePlan;
}

function normalizePayoffText(value: string): string {
  return value.trim().toLowerCase().replace(/[\s，。、《》“”"'‘’()（）\-—]/g, "");
}

function isLikelySamePayoff(left: string, right: string): boolean {
  const normalizedLeft = normalizePayoffText(left);
  const normalizedRight = normalizePayoffText(right);
  if (!normalizedLeft || !normalizedRight) {
    return false;
  }
  return (
    normalizedLeft === normalizedRight
    || normalizedLeft.includes(normalizedRight)
    || normalizedRight.includes(normalizedLeft)
  );
}

export default function VolumePayoffOverviewCard(props: VolumePayoffOverviewCardProps) {
  useUiTranslation("novelVolumePayoffOverviewCard");
  const { selectedVolume } = props;
  const chapterPayoffGroups = selectedVolume.chapters
    .map((chapter) => ({
      chapterId: chapter.id,
      chapterOrder: chapter.chapterOrder,
      chapterTitle: chapter.title?.trim() || uiI18n.t("presentation.untitledChapter", {ns: "novelVolumePayoffOverviewCard"}),
      refs: chapter.payoffRefs.map((item) => item.trim()).filter(Boolean),
    }))
    .filter((chapter) => chapter.refs.length > 0);

  const chapterPayoffEntries = chapterPayoffGroups.flatMap((chapter) =>
    chapter.refs.map((ref) => ({
      ref,
      chapterOrder: chapter.chapterOrder,
      chapterTitle: chapter.chapterTitle,
    })),
  );

  const openPayoffRows = selectedVolume.openPayoffs
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => ({
      item,
      linkedChapters: chapterPayoffEntries.filter((entry) => isLikelySamePayoff(item, entry.ref)),
    }));

  const linkedOpenPayoffCount = openPayoffRows.filter((item) => item.linkedChapters.length > 0).length;
  const unplannedOpenPayoffs = openPayoffRows.filter((item) => item.linkedChapters.length === 0);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <CardTitle className="text-base">{uiI18n.t("volumeForeshadowingAndPayoffs", {ns: "novelVolumePayoffOverviewCard"})}</CardTitle>
            <div className="text-sm text-muted-foreground">{uiI18n.t("compareThisVolumeSPromisedPayoffsWithItsChapter", {ns: "novelVolumePayoffOverviewCard"})}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline"><UiText namespace="novelVolumePayoffOverviewCard" messageKey="volumeSortorderNumber" values={{sortOrder: (selectedVolume.sortOrder)}} /></Badge>
            <Badge variant="outline"><UiText namespace="novelVolumePayoffOverviewCard" messageKey="pendingLengthNumber" values={{length: (openPayoffRows.length)}} /></Badge>
            <Badge variant="outline"><UiText namespace="novelVolumePayoffOverviewCard" messageKey="linkedToChaptersLinkedopenpayoffcountNumber" values={{linkedOpenPayoffCount: (linkedOpenPayoffCount)}} /></Badge>
            <Badge variant={unplannedOpenPayoffs.length > 0 ? "secondary" : "outline"}><UiText namespace="novelVolumePayoffOverviewCard" messageKey="unlinkedLengthNumber" values={{length: (unplannedOpenPayoffs.length)}} /></Badge>
            <Badge variant="outline"><UiText namespace="novelVolumePayoffOverviewCard" messageKey="chapterPlansLengthNumber" values={{length: (chapterPayoffGroups.length)}} /></Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid gap-3 xl:grid-cols-[minmax(280px,0.9fr)_minmax(0,1.35fr)]">
          <div className="rounded-xl border border-border/70 bg-muted/20 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="font-medium text-foreground">{uiI18n.t("promisedPayoffsInThisVolume", {ns: "novelVolumePayoffOverviewCard"})}</div>
              <Badge variant="outline">{openPayoffRows.length}</Badge>
            </div>
            <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("reviewWhatThisVolumeNeedsToSetUpAnd", {ns: "novelVolumePayoffOverviewCard"})}</div>
            <div className="mt-3 space-y-2 text-sm">
              {openPayoffRows.length > 0 ? (
                openPayoffRows.map((item) => (
                  <div
                    key={item.item}
                    className="rounded-lg border border-border/70 bg-background p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="font-medium text-foreground">{item.item}</div>
                      <Badge variant={item.linkedChapters.length > 0 ? "default" : "secondary"}>
                        {item.linkedChapters.length > 0 ? uiI18n.t("linkedToChapters", {ns: "novelVolumePayoffOverviewCard"}) : uiI18n.t("noChapterAssigned", {ns: "novelVolumePayoffOverviewCard"})}
                      </Badge>
                    </div>
                    {item.linkedChapters.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
                        {item.linkedChapters.map((entry) => (
                          <span
                            key={`${item.item}-${entry.chapterOrder}-${entry.ref}`}
                            className="rounded-full border border-border/70 px-2 py-1"
                          ><UiText namespace="novelVolumePayoffOverviewCard" messageKey="chapterChapterorderNumberChaptertitle" values={{chapterOrder: (entry.chapterOrder), chapterTitle: (entry.chapterTitle)}} /></span>
                        ))}
                      </div>
                    ) : (
                      <div className="mt-2 text-xs text-muted-foreground">{uiI18n.t("assignThisPayoffToAChapterWhenPlanningThe", {ns: "novelVolumePayoffOverviewCard"})}</div>
                    )}
                  </div>
                ))
              ) : (
                <div className="rounded-lg border border-dashed border-border/70 bg-background p-3 text-xs text-muted-foreground">{uiI18n.t("noPromisedPayoffsAreListedForThisVolume", {ns: "novelVolumePayoffOverviewCard"})}</div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-border/70 bg-muted/20 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="font-medium text-foreground">{uiI18n.t("chapterPayoffPlans", {ns: "novelVolumePayoffOverviewCard"})}</div>
              <Badge variant="outline">{chapterPayoffGroups.length}</Badge>
            </div>
            <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("reviewChapterLinksToCheckThatTheVolumeS", {ns: "novelVolumePayoffOverviewCard"})}</div>
            <div className="mt-3 space-y-2 text-sm">
              {chapterPayoffGroups.length > 0 ? (
                chapterPayoffGroups.map((chapter) => (
                  <div
                    key={chapter.chapterId}
                    className="rounded-lg border border-border/70 bg-background p-3"
                  >
                    <div className="font-medium text-foreground"><UiText namespace="novelVolumePayoffOverviewCard" messageKey="chapterChapterorderNumberChaptertitle" values={{chapterOrder: (chapter.chapterOrder), chapterTitle: (chapter.chapterTitle)}} /></div>
                    <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
                      {chapter.refs.map((ref) => (
                        <span
                          key={`${chapter.chapterId}-${ref}`}
                          className="rounded-full border border-border/70 px-2 py-1"
                        >
                          {ref}
                        </span>
                      ))}
                    </div>
                  </div>
                ))
              ) : (
                <div className="rounded-lg border border-dashed border-border/70 bg-background p-3 text-xs text-muted-foreground">{uiI18n.t("addChapterPayoffLinksToTrackWhichStoryPromises", {ns: "novelVolumePayoffOverviewCard"})}</div>
              )}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
