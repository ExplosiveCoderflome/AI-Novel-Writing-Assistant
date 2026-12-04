import {presentDirectorAutoExecutionPlanLabel} from "./presentation.ts";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type {
  DirectorAutoExecutionMode,
  DirectorAutoExecutionPlan,
  DirectorTakeoverExecutableRangeSnapshot,
  DirectorTakeoverStrategy,
} from "@ai-novel/shared/types/novelDirector";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";
import {buildDirectorAutoExecutionPlanFromDraft} from "./domain.ts";
import type {DirectorAutoExecutionDraftState,DirectorAutoExecutionPlanUsage} from "./domain.ts";

const NEW_BOOK_SCOPE_OPTIONS: Array<{
  value: DirectorAutoExecutionMode;
  label: string;
  description: string;
}> = [
  {
    value: "book",
    get label(){return uiI18n.t("presentation.scopeBook", {ns: "novelDirectorAutoExecutionPlanShared"});},
    get description(){return uiI18n.t("presentation.letAiPlanAndWriteTheFullBook", {ns: "novelDirectorAutoExecutionPlanShared"});},
  },
  {
    value: "chapter_range",
    get label(){return uiI18n.t("presentation.firstNChapters", {ns: "novelDirectorAutoExecutionPlanShared"});},
    get description(){return uiI18n.t("presentation.startWithOpeningChaptersDefaultsToChaptersAndCan", {ns: "novelDirectorAutoExecutionPlanShared"});},
  },
  {
    value: "volume",
    get label(){return uiI18n.t("presentation.firstVolume", {ns: "novelDirectorAutoExecutionPlanShared"});},
    get description(){return uiI18n.t("presentation.letAiPlanWriteReviewAndRepairTheFirst", {ns: "novelDirectorAutoExecutionPlanShared"});},
  },
];

const TAKEOVER_SCOPE_OPTIONS: Array<{
  value: DirectorAutoExecutionMode;
  label: string;
  description: string;
}> = [
  {
    value: "book",
    get label(){return uiI18n.t("presentation.scopeBook", {ns: "novelDirectorAutoExecutionPlanShared"});},
    get description(){return uiI18n.t("presentation.recheckTheBookPlanAndContinueAcrossTheFull", {ns: "novelDirectorAutoExecutionPlanShared"});},
  },
  {
    value: "chapter_range",
    get label(){return uiI18n.t("presentation.chapterRange", {ns: "novelDirectorAutoExecutionPlanShared"});},
    get description(){return uiI18n.t("presentation.letAiTakeOverAChapterRangeSuchAs", {ns: "novelDirectorAutoExecutionPlanShared"});},
  },
  {
    value: "volume",
    get label(){return uiI18n.t("presentation.volumeRange", {ns: "novelDirectorAutoExecutionPlanShared"});},
    get description(){return uiI18n.t("presentation.letAiTakeOverASelectedVolumeAndIts", {ns: "novelDirectorAutoExecutionPlanShared"});},
  },
];

interface DirectorAutoExecutionPlanFieldsProps {
  draft: DirectorAutoExecutionDraftState;
  onChange: (patch: Partial<DirectorAutoExecutionDraftState>) => void;
  usage?: DirectorAutoExecutionPlanUsage;
  maxChapterCount?: number | null;
}

export function DirectorAutoExecutionPlanFields({
  draft,
  onChange,
  usage = "new_book",
  maxChapterCount,
}: DirectorAutoExecutionPlanFieldsProps) {
  useUiTranslation("novelDirectorAutoExecutionPlanShared");
  const plan = buildDirectorAutoExecutionPlanFromDraft(draft, { usage, maxChapterCount });
  const scopeLabel = presentDirectorAutoExecutionPlanLabel(plan);
  const scopeOptions = usage === "takeover" ? TAKEOVER_SCOPE_OPTIONS : NEW_BOOK_SCOPE_OPTIONS;
  const canEditChapterCount = usage === "new_book" && draft.mode === "chapter_range";
  const canEditChapterRange = usage === "takeover" && draft.mode === "chapter_range";
  const canEditVolumeOrder = usage === "takeover" && draft.mode === "volume";
  const reviewLabel = draft.autoReview
    ? draft.autoRepair
      ? uiI18n.t("presentation.reviewAndRepairAutomaticallyAfterWriting", {ns: "novelDirectorAutoExecutionPlanShared"})
      : uiI18n.t("presentation.reviewAutomaticallyAfterWritingWithoutAutomaticRepair", {ns: "novelDirectorAutoExecutionPlanShared"})
    : uiI18n.t("presentation.noAutomaticReviewOrRepairAfterWriting", {ns: "novelDirectorAutoExecutionPlanShared"});

  return (
    <div className="mt-3 min-w-0 rounded-md border border-primary/15 bg-primary/5 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium text-foreground">{uiI18n.t("automaticExecutionScope", {ns: "novelDirectorAutoExecutionPlanShared"})}</div>
        <div className={`text-xs text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}><UiText namespace="novelDirectorAutoExecutionPlanShared" messageKey="executionScopeScopelabel" values={{scopeLabel: (scopeLabel)}} /></div>
      </div>

      <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-3">
        {scopeOptions.map((option) => {
          const active = option.value === draft.mode;
          return (
            <button
              key={option.value}
              type="button"
              className={`rounded-xl border px-3 py-3 text-left transition ${
                active
                  ? "border-primary bg-primary/10 shadow-sm"
                  : "border-border bg-background hover:border-primary/40"
              }`}
              onClick={() => onChange({ mode: option.value })}
            >
              <div className="text-sm font-medium text-foreground">{option.label}</div>
              <div className={`mt-1 text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{option.description}</div>
            </button>
          );
        })}
      </div>

      {canEditChapterCount ? (
        <div className="mt-4 max-w-xs">
          <div className="text-xs font-medium text-foreground">{uiI18n.t("chapterCount", {ns: "novelDirectorAutoExecutionPlanShared"})}</div>
          <Input
            className="mt-2"
            type="number"
            min={1}
            max={maxChapterCount ?? undefined}
            value={draft.endOrder}
            onChange={(event) => onChange({ endOrder: event.target.value })}
            placeholder={uiI18n.t("forExample", {ns: "novelDirectorAutoExecutionPlanShared"})}
          />
          {maxChapterCount ? (
            <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="novelDirectorAutoExecutionPlanShared" messageKey="upToMaxchaptercountNumberChaptersPlannedForTheBook" values={{maxChapterCount: (maxChapterCount)}} /></div>
          ) : null}
        </div>
      ) : null}

      {canEditChapterRange ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <div className="text-xs font-medium text-foreground">{uiI18n.t("startingChapter", {ns: "novelDirectorAutoExecutionPlanShared"})}</div>
            <Input
              className="mt-2"
              type="number"
              min={1}
              max={maxChapterCount ?? undefined}
              value={draft.startOrder}
              onChange={(event) => onChange({ startOrder: event.target.value })}
              placeholder={uiI18n.t("forExample_50cbd8", {ns: "novelDirectorAutoExecutionPlanShared"})}
            />
          </div>
          <div>
            <div className="text-xs font-medium text-foreground">{uiI18n.t("endingChapter", {ns: "novelDirectorAutoExecutionPlanShared"})}</div>
            <Input
              className="mt-2"
              type="number"
              min={1}
              max={maxChapterCount ?? undefined}
              value={draft.endOrder}
              onChange={(event) => onChange({ endOrder: event.target.value })}
              placeholder={uiI18n.t("forExample_38e06c", {ns: "novelDirectorAutoExecutionPlanShared"})}
            />
          </div>
        </div>
      ) : null}

      {canEditVolumeOrder ? (
        <div className="mt-4 max-w-xs">
          <div className="text-xs font-medium text-foreground">{uiI18n.t("volumeNumber", {ns: "novelDirectorAutoExecutionPlanShared"})}</div>
          <Input
            className="mt-2"
            type="number"
            min={1}
            value={draft.volumeOrder}
            onChange={(event) => onChange({ volumeOrder: event.target.value })}
            placeholder={uiI18n.t("forExample_637c51", {ns: "novelDirectorAutoExecutionPlanShared"})}
          />
        </div>
      ) : null}

      <div className="mt-4 rounded-xl border bg-background/80 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="text-sm font-medium text-foreground">{uiI18n.t("reviewAutomaticallyAfterWriting", {ns: "novelDirectorAutoExecutionPlanShared"})}</div>
            <div className={`text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("whenDisabledEachChapterFinishesAfterWritingYouCan", {ns: "novelDirectorAutoExecutionPlanShared"})}</div>
          </div>
          <Switch
            checked={draft.autoReview}
            onCheckedChange={(checked) => onChange({
              autoReview: checked,
              autoRepair: checked ? draft.autoRepair : false,
            })}
            aria-label={uiI18n.t("toggleAutomaticReviewAfterWriting", {ns: "novelDirectorAutoExecutionPlanShared"})}
          />
        </div>

        <div className="mt-4 flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="text-sm font-medium text-foreground">{uiI18n.t("repairAutomaticallyWhenReviewFails", {ns: "novelDirectorAutoExecutionPlanShared"})}</div>
            <div className={`text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("requiresAutomaticReviewWhenDisabledIssuesAreKeptFor", {ns: "novelDirectorAutoExecutionPlanShared"})}</div>
          </div>
          <Switch
            checked={draft.autoReview && draft.autoRepair}
            disabled={!draft.autoReview}
            onCheckedChange={(checked) => onChange({ autoRepair: checked })}
            aria-label={uiI18n.t("toggleAutomaticRepairAfterReview", {ns: "novelDirectorAutoExecutionPlanShared"})}
          />
        </div>
      </div>

      <div className={`mt-3 text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}><UiText namespace="novelDirectorAutoExecutionPlanShared" messageKey="aiPreparesPacingChapterPlansAndExecutionResourcesFor" values={{reviewLabel: (reviewLabel)}} /></div>
    </div>
  );
}
