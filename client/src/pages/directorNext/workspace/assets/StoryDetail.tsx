import {assetFieldLabel} from "../presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type {DirectorWorkspaceMaterials} from "@ai-novel/shared/types/director/workspace";
import {AssetSection,SavedFields,SavedList} from "./sections";

export function StoryDetail({materials}: {materials: DirectorWorkspaceMaterials}) {
  useUiTranslation("directorNext");
  const {story} = materials;
  return <div className="divide-y divide-border/40">
    <section className="py-4"><SavedFields labelFor={assetFieldLabel} lead fields={[["assetsCoreAppeal",story.coreSellingPoint],["assetsStorySynopsis",materials.description],["discussionReaderPromise",story.readingPromise],["assetsProtagonistExperience",story.protagonistFantasy],["assetsOpeningDirection",story.first30ChapterPromise]]}/></section>
    <AssetSection title={uiI18n.t("stageExpectationsGrowthPath", {ns: "directorNext"})}><SavedFields labelFor={assetFieldLabel} fields={[["assetsPayoffsByChapter3",story.chapter3Payoff],["assetsPayoffsByChapter10",story.chapter10Payoff],["assetsPayoffsByChapter30",story.chapter30Payoff],["assetsHowConflictEscalates",story.escalationLadder],["assetsHowKeyRelationshipsDevelop",story.relationshipMainline]]}/></AssetSection>
    <AssetSection title={uiI18n.t("creationBoundaries", {ns: "directorNext"})}><SavedList label={uiI18n.t("mandatoryBoundaries", {ns: "directorNext"})} items={story.absoluteRedLines}/>{!story.absoluteRedLines?.length ? <p className="text-sm text-muted-foreground">{uiI18n.t("noCreationBoundaries", {ns: "directorNext"})}</p> : null}</AssetSection>
  </div>;
}
