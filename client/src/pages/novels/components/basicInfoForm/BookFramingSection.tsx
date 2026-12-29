import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { BASIC_INFO_FIELD_HINTS, type NovelBasicFormState } from "../../novelBasicInfo.shared";
import { FieldLabel } from "./BasicInfoFormPrimitives";

interface BookFramingSectionProps {
  basicForm: NovelBasicFormState;
  onFormChange: (patch: Partial<NovelBasicFormState>) => void;
  quickFill?: ReactNode;
}

export function BookFramingSection(props: BookFramingSectionProps) {
  useUiTranslation("novelBasicInfoForm");
  const { basicForm, onFormChange, quickFill } = props;
  const controlClassName = "rounded-xl border-0 bg-background/85 ring-1 ring-border/50 transition-colors hover:bg-background focus-visible:ring-primary/30";

  return (
    <div className="space-y-5">
      <div className="flex min-h-16 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{uiI18n.t("readersAndReasonsToKeepReading", {ns: "novelBasicInfoForm"})}</h3>
          <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("describeWhoWillEnjoyTheStoryWhatTheyMost", {ns: "novelBasicInfoForm"})}</div>
        </div>
        {quickFill ? <div className="shrink-0">{quickFill}</div> : null}
      </div>

      <div className="grid gap-x-4 gap-y-5 md:grid-cols-2">
        <div className="space-y-2">
          <FieldLabel htmlFor="basic-pen-name" hint={BASIC_INFO_FIELD_HINTS.penName}>{uiI18n.t("authorPenName", {ns: "novelBasicInfoForm"})}</FieldLabel>
          <Input
            id="basic-pen-name"
            aria-invalid={basicForm.penName.trim().length > 40}
            aria-describedby="pen-name-limit"
            className={controlClassName}
            value={basicForm.penName}
            placeholder={uiI18n.t("eGNightWalkerLeaveBlankToShowOnly", {ns: "novelBasicInfoForm"})}
            onChange={(event) => onFormChange({ penName: event.target.value })}
          />
          <p id="pen-name-limit" className={basicForm.penName.trim().length > 40 ? "text-sm text-destructive" : "text-xs text-muted-foreground"}>
            {uiI18n.t("penNameLimit", {ns: "novelBasicInfoForm"})} {basicForm.penName.trim().length}/40
          </p>
        </div>

        <div className="space-y-2">
          <FieldLabel htmlFor="basic-target-audience" hint={BASIC_INFO_FIELD_HINTS.targetAudience}>{uiI18n.t("targetAudience", {ns: "novelBasicInfoForm"})}</FieldLabel>
          <Input
            id="basic-target-audience"
            className={controlClassName}
            value={basicForm.targetAudience}
            placeholder={uiI18n.t("eGReadersWhoEnjoyHighPressureUrbanComebacks", {ns: "novelBasicInfoForm"})}
            onChange={(event) => onFormChange({ targetAudience: event.target.value })}
          />
        </div>

        <div className="space-y-2">
          <FieldLabel htmlFor="basic-commercial-tags" hint={BASIC_INFO_FIELD_HINTS.commercialTagsText}>{uiI18n.t("coreCommercialTags", {ns: "novelBasicInfoForm"})}</FieldLabel>
          <Input
            id="basic-commercial-tags"
            className={controlClassName}
            value={basicForm.commercialTagsText}
            placeholder={uiI18n.t("eGComebackIntenseConflictSuspenseWorkplaceRivalry", {ns: "novelBasicInfoForm"})}
            onChange={(event) => onFormChange({ commercialTagsText: event.target.value })}
          />
        </div>

        <div className="space-y-2">
          <FieldLabel htmlFor="basic-competing-feel" hint={BASIC_INFO_FIELD_HINTS.competingFeel}>{uiI18n.t("comparableReadingExperience", {ns: "novelBasicInfoForm"})}</FieldLabel>
          <Input
            id="basic-competing-feel"
            className={controlClassName}
            value={basicForm.competingFeel}
            placeholder={uiI18n.t("eGRealisticWorkplacePressureWithDryHumorAnd", {ns: "novelBasicInfoForm"})}
            onChange={(event) => onFormChange({ competingFeel: event.target.value })}
          />
        </div>

        <div className="space-y-2">
          <FieldLabel htmlFor="basic-book-selling-point" hint={BASIC_INFO_FIELD_HINTS.bookSellingPoint}>{uiI18n.t("coreSellingPoint", {ns: "novelBasicInfoForm"})}</FieldLabel>
          <textarea
            id="basic-book-selling-point"
            rows={3}
            className={`${controlClassName} min-h-[104px] w-full resize-y px-3 py-2.5 text-sm leading-6 outline-none`}
            value={basicForm.bookSellingPoint}
            placeholder={uiI18n.t("eGEachPracticalVictoryDrawsTheProtagonistInto", {ns: "novelBasicInfoForm"})}
            onChange={(event) => onFormChange({ bookSellingPoint: event.target.value })}
          />
        </div>
      </div>

      <div className="space-y-2">
        <FieldLabel htmlFor="basic-first30-promise" hint={BASIC_INFO_FIELD_HINTS.first30ChapterPromise}>{uiI18n.t("first30ChapterPromise", {ns: "novelBasicInfoForm"})}</FieldLabel>
        <textarea
          id="basic-first30-promise"
          rows={4}
          className={`${controlClassName} min-h-[120px] w-full resize-y px-3 py-2.5 text-sm leading-6 outline-none`}
          value={basicForm.first30ChapterPromise}
          placeholder={uiI18n.t("eGInTheFirstChaptersEstablishTheProtagonist", {ns: "novelBasicInfoForm"})}
          onChange={(event) => onFormChange({ first30ChapterPromise: event.target.value })}
        />
      </div>
    </div>
  );
}
