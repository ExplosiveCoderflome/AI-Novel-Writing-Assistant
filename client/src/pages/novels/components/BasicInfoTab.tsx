import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { BasicTabProps } from "./NovelEditView.types";
import NovelBasicInfoForm from "./NovelBasicInfoForm";
import NovelStyleRecommendationCard from "./NovelStyleRecommendationCard";
import { BookFramingQuickFillButton } from "./basicInfoForm/BookFramingQuickFillButton";
import NovelCreateTitleQuickFill from "./titleWorkshop/NovelCreateTitleQuickFill";
import DirectorTakeoverEntryPanel from "./DirectorTakeoverEntryPanel";
import { NovelCoverCard } from "./cover/NovelCoverCard";
import { DetailDisclosure, SectionBlock } from "./workspaceShell";
import DirectorVersionControl from "@/components/directorVersion/DirectorVersionControl";

export default function BasicInfoTab(props: BasicTabProps) {
  useUiTranslation("novelBasicInfoTab");
  return (
    <div className="space-y-5">
      <SectionBlock title={uiI18n.t("directorVersionFallback", {ns: "novelBasicInfoTab"})} description={uiI18n.t("chooseTheCreativeWorkflowForThisNovelEachVersion", {ns: "novelBasicInfoTab"})}><DirectorVersionControl novelId={props.novelId}/></SectionBlock>
      <DirectorTakeoverEntryPanel
        title={uiI18n.t("letAiTakeOverThisProject", {ns: "novelBasicInfoTab"})}
        description={uiI18n.t("whenTheBasicInformationIsReadyLetAiTake", {ns: "novelBasicInfoTab"})}
        entry={props.directorTakeoverEntry}
      />
      <SectionBlock
        title={uiI18n.t("novelPositioning", {ns: "novelBasicInfoTab"})}
        description={uiI18n.t("defineTheAudienceAppealAndEarlyPayoffsSoThe", {ns: "novelBasicInfoTab"})}
      >
        <NovelBasicInfoForm
          basicForm={props.basicForm}
          initialTitle={props.initialTitle}
          genreOptions={props.genreOptions}
          storyModeOptions={props.storyModeOptions}
          worldOptions={props.worldOptions}
          sourceNovelOptions={props.sourceNovelOptions}
          sourceKnowledgeOptions={props.sourceKnowledgeOptions}
          sourceNovelBookAnalysisOptions={props.sourceNovelBookAnalysisOptions}
          isLoadingSourceNovelBookAnalyses={props.isLoadingSourceNovelBookAnalyses}
          availableBookAnalysisSections={props.availableBookAnalysisSections}
          onFormChange={props.onFormChange}
          onSubmit={props.onSave}
          isSubmitting={props.isSaving}
          submitLabel={uiI18n.t("presentation.saveBasicInformation", {ns: "novelBasicInfoTab"})}
          titleQuickFill={(
            <NovelCreateTitleQuickFill
              basicForm={props.basicForm}
              onApplyTitle={(title) => props.onFormChange({ title })}
            />
          )}
          framingQuickFill={(
            <BookFramingQuickFillButton
              basicForm={props.basicForm}
              genreOptions={props.genreOptions}
              onApplySuggestion={props.onFormChange}
            />
          )}
          coverSection={(
            <NovelCoverCard
              novelId={props.novelId}
              basicForm={props.basicForm}
              genreOptions={props.genreOptions}
              storyModeOptions={props.storyModeOptions}
              worldOptions={props.worldOptions}
              worldSliceView={props.worldSliceView}
            />
          )}
          projectQuickStart={props.projectQuickStart}
        />
      </SectionBlock>

      <DetailDisclosure
        title={uiI18n.t("writingStyleSuggestions", {ns: "novelBasicInfoTab"})}
        description={uiI18n.t("chooseTheNarrativeVoiceDensityAndStyleReferencesTo", {ns: "novelBasicInfoTab"})}
        meta={uiI18n.t("presentation.writingStyleReference", {ns: "novelBasicInfoTab"})}
      >
        <NovelStyleRecommendationCard novelId={props.novelId} />
      </DetailDisclosure>

    </div>
  );
}
