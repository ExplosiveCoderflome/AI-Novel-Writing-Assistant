import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Badge } from "@/components/ui/badge";
import { formatNumber } from "@/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { OutlineTabViewProps } from "../NovelEditView.types";

type OutlineCharacterResource = NonNullable<OutlineTabViewProps["characterResources"]>[number];

function getResourceStatusLabel(status: OutlineCharacterResource["status"]): string {
  const labels: Record<OutlineCharacterResource["status"], string> = {
    available: uiI18n.t("presentation.available", {ns: "novelOutline"}),
    hidden: uiI18n.t("presentation.hidden", {ns: "novelOutline"}),
    borrowed: uiI18n.t("presentation.borrowed", {ns: "novelOutline"}),
    transferred: uiI18n.t("presentation.transferred", {ns: "novelOutline"}),
    lost: uiI18n.t("presentation.lost", {ns: "novelOutline"}),
    consumed: uiI18n.t("presentation.consumed", {ns: "novelOutline"}),
    damaged: uiI18n.t("presentation.damaged", {ns: "novelOutline"}),
    destroyed: uiI18n.t("presentation.destroyed", {ns: "novelOutline"}),
    stale: uiI18n.t("presentation.fadedOut", {ns: "novelOutline"}),
  };
  return labels[status] ?? status;
}

function getVolumeResourceWindow(resource: OutlineCharacterResource): string {
  if (resource.expectedUseStartChapterOrder || resource.expectedUseEndChapterOrder) {
    return uiI18n.t("presentation.expectedUseWindow", {ns: "novelOutline",
      start: resource.expectedUseStartChapterOrder == null ? "?" : formatNumber(resource.expectedUseStartChapterOrder),
      end: resource.expectedUseEndChapterOrder == null ? "?" : formatNumber(resource.expectedUseEndChapterOrder),
    });
  }
  if (resource.lastTouchedChapterOrder) {
    return uiI18n.t("presentation.lastTouchedChapter", {ns: "novelOutline", order: resource.lastTouchedChapterOrder});
  }
  return uiI18n.t("presentation.availableForLaterChapters", {ns: "novelOutline"});
}

function isResourceRelevantToVolume(
  resource: OutlineCharacterResource,
  selectedVolume: OutlineTabViewProps["volumes"][number] | undefined,
): boolean {
  if (!selectedVolume || selectedVolume.chapters.length === 0) {
    return resource.expectedUseEndChapterOrder != null
      || resource.narrativeFunction === "promise"
      || resource.narrativeFunction === "hidden_card";
  }
  const orders = selectedVolume.chapters.map((chapter) => chapter.chapterOrder);
  const start = Math.min(...orders);
  const end = Math.max(...orders);
  const resourceStart = resource.expectedUseStartChapterOrder ?? resource.lastTouchedChapterOrder ?? start;
  const resourceEnd = resource.expectedUseEndChapterOrder ?? resourceStart;
  const overlapsVolume = resourceStart <= end && resourceEnd >= start;
  return overlapsVolume
    || resource.narrativeFunction === "promise"
    || resource.narrativeFunction === "hidden_card";
}

export default function OutlineResourceCommitments(props: {
  selectedVolume: OutlineTabViewProps["volumes"][number] | undefined;
  resources: OutlineCharacterResource[];
}) {
  useUiTranslation("novelOutline");
  const relevantResources = props.resources
    .filter((resource) => isResourceRelevantToVolume(resource, props.selectedVolume))
    .slice(0, 6);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{uiI18n.t("keyResourceCommitments", {ns: "novelOutline"})}</CardTitle>
        <div className="text-sm text-muted-foreground">{uiI18n.t("resourcesThatAffectThisVolumeSActionsSetupOr", {ns: "novelOutline"})}</div>
      </CardHeader>
      <CardContent className="space-y-3">
        {relevantResources.length > 0 ? (
          relevantResources.map((resource) => (
            <div key={resource.id} className="rounded-xl border border-border/70 bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1 text-sm font-medium text-foreground">{resource.name}</div>
                <Badge variant={resource.status === "available" || resource.status === "borrowed" ? "outline" : "secondary"}>
                  {getResourceStatusLabel(resource.status)}
                </Badge>
              </div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{resource.summary}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {resource.holderCharacterName ? <Badge variant="outline">{resource.holderCharacterName}</Badge> : null}
                <Badge variant="outline">{getVolumeResourceWindow(resource)}</Badge>
              </div>
            </div>
          ))
        ) : (
          <div className="rounded-xl border border-dashed px-4 py-5 text-sm text-muted-foreground">{uiI18n.t("noCharacterResourceCommitmentsNeedSpecialAttentionInThis", {ns: "novelOutline"})}</div>
        )}
      </CardContent>
    </Card>
  );
}
