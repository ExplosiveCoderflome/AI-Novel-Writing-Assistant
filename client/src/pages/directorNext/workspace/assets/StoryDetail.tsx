import {assetFieldLabel} from "../presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type {DirectorWorkspaceMaterials} from "@ai-novel/shared/types/director/workspace";
import { ShieldAlert } from "lucide-react";
import {AssetSection,SavedFields,SavedList} from "./sections";

export function StoryDetail({materials}: {materials: DirectorWorkspaceMaterials}) {
  useUiTranslation("directorNext");
  const {story} = materials;
  const milestones = [
    { key: "chapter3", badge: uiI18n.t("storyMilestoneCh3", {ns: "directorNext"}), label: assetFieldLabel("assetsPayoffsByChapter3"), value: story.chapter3Payoff },
    { key: "chapter10", badge: uiI18n.t("storyMilestoneCh10", {ns: "directorNext"}), label: assetFieldLabel("assetsPayoffsByChapter10"), value: story.chapter10Payoff },
    { key: "chapter30", badge: uiI18n.t("storyMilestoneCh30", {ns: "directorNext"}), label: assetFieldLabel("assetsPayoffsByChapter30"), value: story.chapter30Payoff },
  ].filter(item => item.value?.trim());
  const hasGrowthPath = Boolean(story.escalationLadder?.trim() || story.relationshipMainline?.trim());
  const hasRedLines = Boolean(story.absoluteRedLines?.some(item => item?.trim()));

  return <div className="space-y-5 pt-1">
    <section className="rounded-xl bg-muted/25 p-5">
      <SavedFields labelFor={assetFieldLabel} lead fields={[
        ["assetsCoreAppeal", story.coreSellingPoint],
        ["assetsStorySynopsis", materials.description],
        ["discussionReaderPromise", story.readingPromise],
        ["assetsProtagonistExperience", story.protagonistFantasy],
        ["assetsOpeningDirection", story.first30ChapterPromise],
      ]}/>
    </section>

    {milestones.length ? <section className="space-y-3" aria-label={uiI18n.t("storyMilestoneStripHeading", {ns: "directorNext"})}>
      <h3 className="text-sm font-semibold text-foreground">{uiI18n.t("storyMilestoneStripHeading", {ns: "directorNext"})}</h3>
      <div className="grid grid-cols-1 gap-3 [@container_(min-width:44rem)]:grid-cols-3">
        {milestones.map((item, index) => (
          <div key={item.key} className="flex flex-col gap-2 rounded-xl bg-muted/25 p-4">
            <div className="flex items-center gap-2">
              <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/12 text-[11px] font-semibold tabular-nums text-primary">{index + 1}</span>
              <span className="inline-flex items-center rounded-full bg-background/80 px-2 py-0.5 text-xs font-medium text-foreground/85">{item.badge}</span>
            </div>
            <p className="text-xs font-medium text-muted-foreground">{item.label}</p>
            <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground/90">{item.value}</p>
          </div>
        ))}
      </div>
    </section> : null}

    <div className="divide-y divide-border/40">
      <AssetSection title={uiI18n.t("stageExpectationsGrowthPath", {ns: "directorNext"})} open={hasGrowthPath}>
        <SavedFields labelFor={assetFieldLabel} fields={[
          ["assetsHowConflictEscalates", story.escalationLadder],
          ["assetsHowKeyRelationshipsDevelop", story.relationshipMainline],
        ]}/>
      </AssetSection>
      <AssetSection title={uiI18n.t("creationBoundaries", {ns: "directorNext"})} count={story.absoluteRedLines?.length} open={hasRedLines}>
        {hasRedLines ? (
          <div className="rounded-xl bg-warning/10 p-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-warning">
              <ShieldAlert aria-hidden="true" className="size-4 shrink-0" />
              <span>{uiI18n.t("mandatoryBoundaries", {ns: "directorNext"})}</span>
            </div>
            <ul className="list-disc space-y-1.5 pl-5 text-sm leading-7 text-foreground/90">
              {story.absoluteRedLines?.filter(item => item?.trim()).map((item, index) => <li key={index}>{item}</li>)}
            </ul>
          </div>
        ) : <p className="text-sm text-muted-foreground">{uiI18n.t("noCreationBoundaries", {ns: "directorNext"})}</p>}
      </AssetSection>
    </div>
  </div>;
}
