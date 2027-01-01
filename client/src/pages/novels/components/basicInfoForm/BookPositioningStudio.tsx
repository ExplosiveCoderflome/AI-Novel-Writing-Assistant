import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { NOVEL_TITLE_MAX_LENGTH } from "@ai-novel/shared/types/novel";
import { Input } from "@/components/ui/input";
import WorkflowProgressBar from "@/components/workflow/WorkflowProgressBar";
import type { NovelBasicFormState } from "../../novelBasicInfo.shared";
import { StatusRail } from "../workspaceShell";
import { BookFramingSection } from "./BookFramingSection";
import { FieldLabel } from "./BasicInfoFormPrimitives";

interface BookPositioningStudioProps {
  basicForm: NovelBasicFormState;
  onFormChange: (patch: Partial<NovelBasicFormState>) => void;
  titleQuickFill?: ReactNode;
  framingQuickFill?: ReactNode;
  projectQuickStart?: ReactNode;
}

const POSITIONING_FIELDS = [
  { key: "title", get label(){return uiI18n.t("presentation.title", {ns: "novelBasicInfoForm"});} },
  { key: "description", get label(){return uiI18n.t("presentation.premise", {ns: "novelBasicInfoForm"});} },
  { key: "targetAudience", get label(){return uiI18n.t("presentation.readers", {ns: "novelBasicInfoForm"});} },
  { key: "bookSellingPoint", get label(){return uiI18n.t("presentation.sellingPoint", {ns: "novelBasicInfoForm"});} },
  { key: "first30ChapterPromise", get label(){return uiI18n.t("presentation.firstChapters", {ns: "novelBasicInfoForm"});} },
] satisfies Array<{ key: keyof NovelBasicFormState; label: string }>;

function hasText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function createPreview(value: string, fallback: string): string {
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) {
    return fallback;
  }
  return normalized.length > 44 ? `${normalized.slice(0, 44)}...` : normalized;
}

export default function BookPositioningStudio(props: BookPositioningStudioProps) {
  useUiTranslation("novelBasicInfoForm");
  const { basicForm, onFormChange, titleQuickFill, framingQuickFill, projectQuickStart } = props;
  const completedCount = POSITIONING_FIELDS.filter((field) => hasText(basicForm[field.key])).length;
  const readinessPercent = Math.round((completedCount / POSITIONING_FIELDS.length) * 100);
  const readinessItems = [
    {
      label: uiI18n.t("presentation.targetAudience", {ns: "novelBasicInfoForm"}),
      value: createPreview(basicForm.targetAudience, uiI18n.t("presentation.describeWhoWillKeepReading", {ns: "novelBasicInfoForm"})),
      description: hasText(basicForm.targetAudience) ? uiI18n.t("presentation.ready", {ns: "novelBasicInfoForm"}) : uiI18n.t("presentation.needsDetails", {ns: "novelBasicInfoForm"}),
      tone: hasText(basicForm.targetAudience) ? "success" as const : "neutral" as const,
    },
    {
      label: uiI18n.t("presentation.coreSellingPoint", {ns: "novelBasicInfoForm"}),
      value: createPreview(basicForm.bookSellingPoint, uiI18n.t("presentation.defineTheStrongestPayoffOrMystery", {ns: "novelBasicInfoForm"})),
      description: hasText(basicForm.bookSellingPoint) ? uiI18n.t("presentation.ready", {ns: "novelBasicInfoForm"}) : uiI18n.t("presentation.needsDetails", {ns: "novelBasicInfoForm"}),
      tone: hasText(basicForm.bookSellingPoint) ? "success" as const : "neutral" as const,
    },
    {
      label: uiI18n.t("presentation.firstChaptersAppeal", {ns: "novelBasicInfoForm"}),
      value: createPreview(basicForm.first30ChapterPromise, uiI18n.t("presentation.tellAiWhatTheEarlyStoryMustDeliver", {ns: "novelBasicInfoForm"})),
      description: hasText(basicForm.first30ChapterPromise) ? uiI18n.t("presentation.ready", {ns: "novelBasicInfoForm"}) : uiI18n.t("presentation.needsDetails", {ns: "novelBasicInfoForm"}),
      tone: hasText(basicForm.first30ChapterPromise) ? "success" as const : "neutral" as const,
    },
  ];

  return (
    <section className="space-y-6 rounded-2xl bg-muted/15 p-4 sm:p-5 lg:p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="border-primary/20 bg-primary/5 text-primary">{uiI18n.t("novelPositioning", {ns: "novelBasicInfoForm"})}</Badge>
            <span className="text-xs font-medium text-muted-foreground">{uiI18n.t("titleSellingPointAndEarlyRewards", {ns: "novelBasicInfoForm"})}</span>
          </div>
          <h2 className="mt-3 text-lg font-semibold leading-7 text-foreground">{uiI18n.t("defineYourPromiseToReaders", {ns: "novelBasicInfoForm"})}</h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{uiI18n.t("describeWhoWillKeepReadingWhyAndWhatThe", {ns: "novelBasicInfoForm"})}</p>
        </div>
        {projectQuickStart ? <div className="shrink-0">{projectQuickStart}</div> : null}
      </div>

      <div className="grid gap-5 rounded-xl bg-background/70 px-4 py-4 xl:grid-cols-[14rem_minmax(0,1fr)] xl:items-center">
        <div className="space-y-3">
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("positioningProgress", {ns: "novelBasicInfoForm"})}</div>
              <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="novelBasicInfoForm" messageKey="ready" values={{completedCount: (completedCount), length: (POSITIONING_FIELDS.length)}} /></div>
            </div>
            <div className="text-2xl font-semibold tracking-tight text-foreground">{readinessPercent}%</div>
          </div>
          <WorkflowProgressBar progress={readinessPercent} className="h-2" />
        </div>
        <StatusRail items={readinessItems} />
      </div>

      <div className="grid items-start gap-x-8 gap-y-6 xl:grid-cols-[minmax(18rem,0.8fr)_minmax(0,1.2fr)]">
        <div className="space-y-5">
          <div className="flex min-h-16 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-foreground">{uiI18n.t("titleAndStoryEntryPoint", {ns: "novelBasicInfoForm"})}</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("introduceTheProtagonistDilemmaAndCompellingTurnInA", {ns: "novelBasicInfoForm"})}</p>
            </div>
            {titleQuickFill ? <div className="shrink-0">{titleQuickFill}</div> : null}
          </div>

          <div className="space-y-2">
            <FieldLabel htmlFor="basic-title">{uiI18n.t("novelTitle", {ns: "novelBasicInfoForm"})}</FieldLabel>
            <Input
              id="basic-title"
              aria-invalid={basicForm.title.trim().length > NOVEL_TITLE_MAX_LENGTH}
              aria-describedby="basic-title-limit"
              value={basicForm.title}
              placeholder={uiI18n.t("eGTheFogHarborTribunal", {ns: "novelBasicInfoForm"})}
              onChange={(event) => onFormChange({ title: event.target.value })}
              className="h-12 rounded-xl border-0 bg-background/85 text-base font-semibold ring-1 ring-border/50 transition-colors hover:bg-background focus-visible:ring-primary/30"
            />
            <p
              id="basic-title-limit"
              className={basicForm.title.trim().length > NOVEL_TITLE_MAX_LENGTH ? "text-sm text-destructive" : "text-xs text-muted-foreground"}
            >
              {uiI18n.t("titleLimit", { ns: "novelBasicInfoForm", max: NOVEL_TITLE_MAX_LENGTH })} {basicForm.title.trim().length}/{NOVEL_TITLE_MAX_LENGTH}
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel htmlFor="basic-description">{uiI18n.t("oneLinePremise", {ns: "novelBasicInfoForm"})}</FieldLabel>
              <span className="text-xs text-muted-foreground">{uiI18n.t("protagonistGoalObstacle", {ns: "novelBasicInfoForm"})}</span>
            </div>
            <textarea
              id="basic-description"
              rows={7}
              className="min-h-[184px] w-full resize-y rounded-xl border-0 bg-background/85 px-4 py-3 text-sm leading-7 outline-none ring-1 ring-border/50 transition-colors placeholder:text-muted-foreground/70 hover:bg-background focus-visible:ring-2 focus-visible:ring-primary/30"
              value={basicForm.description}
              placeholder={uiI18n.t("useSentencesToIntroduceTheProtagonistCentralConflictAnd", {ns: "novelBasicInfoForm"})}
              onChange={(event) => onFormChange({ description: event.target.value })}
            />
          </div>
        </div>

        <div className="xl:border-l xl:border-border/50 xl:pl-8">
          <BookFramingSection
            basicForm={basicForm}
            onFormChange={onFormChange}
            quickFill={framingQuickFill}
          />
        </div>
      </div>
    </section>
  );
}
