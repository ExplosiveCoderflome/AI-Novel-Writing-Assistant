import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  DIRECTOR_CREATE_LINK,
  MANUAL_CREATE_LINK,
  getPrimaryCreateLabel,
  getReferenceCreateLabel,
  REFERENCE_CREATE_LINK,
  SHORT_STORY_CREATE_LINK,
} from "./novelListViewModel";

export function NovelListEmptyState(props: {
  hasAnyNovel: boolean;
}) {
  useUiTranslation("novelList");
  return (
    <section className="py-12 text-center">
      <h2 className="text-xl font-semibold tracking-normal">
        {props.hasAnyNovel ? uiI18n.t("noNovelsMatchTheseFilters", {ns: "novelList"}) : uiI18n.t("noNovelProjectsYet", {ns: "novelList"})}
      </h2>
      <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-muted-foreground">
        {props.hasAnyNovel
          ? uiI18n.t("changeTheFiltersAboveOrCreateANewNovel", {ns: "novelList"})
          : uiI18n.t("forYourFirstProjectLetAiAutoDirectorPrepare", {ns: "novelList"})}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Button asChild>
          <Link to={DIRECTOR_CREATE_LINK}>{getPrimaryCreateLabel()}</Link>
        </Button>
        <Button asChild variant="secondary">
          <Link to={REFERENCE_CREATE_LINK}>{getReferenceCreateLabel()}</Link>
        </Button>
        {SHORT_STORY_CREATE_LINK ? (
          <Button asChild variant="outline">
            <Link to={SHORT_STORY_CREATE_LINK}>{uiI18n.t("createAShortStory", {ns: "novelList"})}</Link>
          </Button>
        ) : null}
        <Button asChild variant="outline">
          <Link to={MANUAL_CREATE_LINK}>{uiI18n.t("createANovelManually", {ns: "novelList"})}</Link>
        </Button>
      </div>
    </section>
  );
}
