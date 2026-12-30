import { useEffect, useState } from "react";
import { ArrowRight, BookOpenText, Check, CheckCircle2, Columns2, Feather, Loader2, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { BookEndingComparisonDialog } from "./BookEndingComparisonDialog";
import type {
  BookOpeningBrief,
  BookOpeningReferenceClosenessMode,
  BookOpeningRunMode,
  BookOpeningTrialPreference,
  BookOpeningWorldMode,
  LaunchBookOpeningInput,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import {
  formatBookEndingOptionStatement,
  nextBookGoalDraftOrigin,
  type BookEndingOption,
  type BookGoalDraftOrigin,
} from "@ai-novel/shared/types/director/bookGoal";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import {
  DIRECTOR_MAX_TARGET_CHAPTER_COUNT,
  DIRECTOR_MIN_TARGET_CHAPTER_COUNT,
} from "@ai-novel/shared/types/novelDirector";
import {
  BOOK_CHAPTER_LENGTH_PRESETS_EN,
  BOOK_CHAPTER_LENGTH_PRESETS_ZH,
  clampBookDefaultChapterLength,
  MAX_BOOK_DEFAULT_CHAPTER_LENGTH,
  MIN_BOOK_DEFAULT_CHAPTER_LENGTH,
  resolveLengthBudgetContract,
} from "@ai-novel/shared/types/chapterLengthControl";
import { getWritingLanguageScaleDefaults } from "@ai-novel/shared/types/writingLanguageDefaults";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

const CHAPTER_PRESETS = [DIRECTOR_MIN_TARGET_CHAPTER_COUNT, 30, 60, 80, 120, 200, 300, 500] as const;

function parseOpeningChapterLength(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return clampBookDefaultChapterLength(fallback);
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? clampBookDefaultChapterLength(parsed) : clampBookDefaultChapterLength(fallback);
}

function clampOpeningChapterCount(value: number): number {
  if (!Number.isFinite(value)) return 80;
  return Math.min(
    DIRECTOR_MAX_TARGET_CHAPTER_COUNT,
    Math.max(DIRECTOR_MIN_TARGET_CHAPTER_COUNT, Math.round(value)),
  );
}

function parseOpeningChapterCount(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return clampOpeningChapterCount(fallback);
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? clampOpeningChapterCount(parsed) : clampOpeningChapterCount(fallback);
}

export function formatAdoptedTrialShortStoryNote(
  preference: BookOpeningTrialPreference | null | undefined,
  writingLanguage: WritingLanguage = "zh-CN",
): string {
  if (!preference) return "";
  const isEn = writingLanguage === "en";
  const povLabel = isEn
    ? (preference.pov === "first_person" ? "First-person POV" : preference.pov === "third_omniscient" ? "Third-person omniscient POV" : "Close third-person limited POV")
    : (preference.pov === "first_person" ? "第一人称视角" : preference.pov === "third_omniscient" ? "第三人称全知视角" : "第三人称限知视角");
  const pacingLabel = isEn
    ? (preference.pacing === "fast_hook" ? "Fast hook-driven pacing" : preference.pacing === "slow_burn" ? "Slow-burn atmospheric pacing" : "Balanced pacing")
    : (preference.pacing === "fast_hook" ? "快节奏强钩子" : preference.pacing === "slow_burn" ? "慢热重氛围" : "稳健均衡节奏");
  const parts = [
    povLabel,
    pacingLabel,
    preference.toneNote.trim() || null,
    preference.directionNote.trim() || preference.voiceSummary.trim() || null,
  ].filter(Boolean);
  return isEn
    ? `Trial voice & pacing guide: ${parts.join("; ")}`
    : `开篇试写定调参考：${parts.join("；")}`;
}

export function buildShortStoryCreationHref(
  brief: BookOpeningBrief,
  title: string,
  authorNotes = "",
  adoptedTrialPreference?: BookOpeningTrialPreference | null,
): string {
  const trialNote = formatAdoptedTrialShortStoryNote(adoptedTrialPreference, brief.writingLanguage);
  const idea = [title, brief.logline, brief.positioning, brief.sellingPoint, brief.coreConflict,
    brief.protagonistPath, brief.endingDirection, brief.referenceCarryoverSummary, trialNote, authorNotes].filter(Boolean).join("\n").slice(0, 12000);
  const params = new URLSearchParams({form: "short_story", idea, writingLanguage: brief.writingLanguage});
  if (brief.referenceBookAnalysisId) {
    params.set("bookAnalysisId", brief.referenceBookAnalysisId);
    if (brief.referenceClosenessMode) params.set("referenceClosenessMode", brief.referenceClosenessMode);
  }
  return `/create?${params}`;
}

interface BookOpeningBriefPanelProps {
  brief: BookOpeningBrief | null;
  hasConversation?: boolean;
  otherSession?: { sessionId: string; title: string };
  activeReferenceTitle?: string;
  referenceClosenessMode?: BookOpeningReferenceClosenessMode | null;
  authorNotes?: string;
  readyToLaunch: boolean;
  missingNotes: string[];
  launchedNovelId: string | null;
  launchedTitle: string | null;
  trialCount?: number;
  adoptedTrialPreference?: BookOpeningTrialPreference | null;
  endingOptions?: BookEndingOption[];
  endingOptionsNote?: string | null;
  endingOptionsError?: string | null;
  isSuggestingEndings?: boolean;
  isBusy: boolean;
  isLaunching: boolean;
  onSuggestEndingOptions?: (input: {
    currentEndingIdea?: string;
    estimatedChapterCount?: number;
    writingLanguage?: WritingLanguage;
  }) => void;
  onOpenTrialDialog?: () => void;
  onClearAdoptedTrial?: () => void;
  onLaunch: (overrides: LaunchBookOpeningInput) => void;
}

export function BookOpeningBriefPanel({
  brief,
  hasConversation = false,
  otherSession,
  activeReferenceTitle = "",
  referenceClosenessMode = null,
  authorNotes,
  readyToLaunch,
  missingNotes,
  launchedNovelId,
  launchedTitle,
  trialCount = 0,
  adoptedTrialPreference = null,
  endingOptions = [],
  endingOptionsNote = null,
  endingOptionsError = null,
  isSuggestingEndings = false,
  isBusy,
  isLaunching,
  onSuggestEndingOptions,
  onOpenTrialDialog,
  onClearAdoptedTrial,
  onLaunch,
}: BookOpeningBriefPanelProps) {
  useUiTranslation("directorNext");
  const initialWritingLanguage: WritingLanguage = brief?.writingLanguage ?? "zh-CN";
  const initialChapterCount = clampOpeningChapterCount(brief?.estimatedChapterCount ?? 80);
  const initialChapterLength = clampBookDefaultChapterLength(
    brief?.defaultChapterLength ?? getWritingLanguageScaleDefaults(initialWritingLanguage).defaultChapterLength,
  );
  const [titleOverride, setTitleOverride] = useState(brief?.workingTitle ?? "");
  const [chapterCount, setChapterCount] = useState<number>(initialChapterCount);
  const [chapterCountInput, setChapterCountInput] = useState<string>(String(initialChapterCount));
  const [writingLanguage, setWritingLanguage] = useState<WritingLanguage>(initialWritingLanguage);
  const [chapterLength, setChapterLength] = useState<number>(initialChapterLength);
  const [chapterLengthInput, setChapterLengthInput] = useState<string>(String(initialChapterLength));
  const [worldSetupMode, setWorldSetupMode] = useState<BookOpeningWorldMode>(brief?.worldSetupMode ?? "auto_generate");
  const [runMode, setRunMode] = useState<BookOpeningRunMode>(brief?.runMode ?? "stage_review");
  const [polishChapterTitles, setPolishChapterTitles] = useState(false);
  const [endingDirectionDraft, setEndingDirectionDraft] = useState<string>(brief?.endingDirection ?? "");
  const [endingOrigin, setEndingOrigin] = useState<BookGoalDraftOrigin>(brief?.endingDirection?.trim() ? "ai" : "open");
  const [endingAuthorConfirmed, setEndingAuthorConfirmed] = useState(false);
  const [endingTouched, setEndingTouched] = useState(false);
  const [selectedEndingOptionId, setSelectedEndingOptionId] = useState<string | null>(null);
  const [compareEndingsOpen, setCompareEndingsOpen] = useState(false);

  useEffect(() => {
    if (!brief) return;
    const nextChapters = clampOpeningChapterCount(brief.estimatedChapterCount ?? 80);
    const nextLength = clampBookDefaultChapterLength(
      brief.defaultChapterLength ?? getWritingLanguageScaleDefaults(brief.writingLanguage).defaultChapterLength,
    );
    setTitleOverride(brief.workingTitle);
    setChapterCount(nextChapters);
    setChapterCountInput(String(nextChapters));
    setWritingLanguage(brief.writingLanguage);
    setChapterLength(nextLength);
    setChapterLengthInput(String(nextLength));
    setWorldSetupMode(brief.worldSetupMode);
    setRunMode(brief.runMode);
    if (!endingTouched) {
      setEndingDirectionDraft(brief.endingDirection);
      setEndingOrigin(brief.endingDirection.trim() ? "ai" : "open");
      setEndingAuthorConfirmed(false);
    }
  }, [
    brief?.workingTitle,
    brief?.estimatedChapterCount,
    brief?.defaultChapterLength,
    brief?.writingLanguage,
    brief?.worldSetupMode,
    brief?.runMode,
    brief?.endingDirection,
    endingTouched,
  ]);

  const chapterLengthPresets = writingLanguage === "en"
    ? BOOK_CHAPTER_LENGTH_PRESETS_EN
    : BOOK_CHAPTER_LENGTH_PRESETS_ZH;
  const chapterLengthBudget = resolveLengthBudgetContract(chapterLength);

  const effectiveTitle = (titleOverride || brief?.workingTitle || "").trim();
  const isShortStory = brief?.narrativeForm === "short_story";
  const canLaunch = Boolean(brief && effectiveTitle && brief.logline.trim()) && !isBusy && !isLaunching;

  if (!brief) {
    const blueprintSteps = [
      {
        num: "01",
        title: uiI18n.t("bookOpeningBlueprintStep1Title", { ns: "directorNext" }),
        desc: uiI18n.t("bookOpeningBlueprintStep1Desc", { ns: "directorNext" }),
      },
      {
        num: "02",
        title: uiI18n.t("bookOpeningBlueprintStep2Title", { ns: "directorNext" }),
        desc: uiI18n.t("bookOpeningBlueprintStep2Desc", { ns: "directorNext" }),
      },
      {
        num: "03",
        title: uiI18n.t("bookOpeningBlueprintStep3Title", { ns: "directorNext" }),
        desc: uiI18n.t("bookOpeningBlueprintStep3Desc", { ns: "directorNext" }),
      },
      {
        num: "04",
        title: uiI18n.t("bookOpeningBlueprintStep4Title", { ns: "directorNext" }),
        desc: uiI18n.t("bookOpeningBlueprintStep4Desc", { ns: "directorNext" }),
      },
    ];

    return (
      <aside className="flex h-full min-h-0 flex-col bg-muted/20 lg:border-l lg:border-border/60">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-medium text-foreground">
            <BookOpenText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span>{uiI18n.t("bookOpeningBriefTitle", { ns: "directorNext" })}</span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {uiI18n.t("bookOpeningStatusDrafting", { ns: "directorNext" })}
          </span>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {otherSession ? (
            <div className="rounded-lg border border-primary/25 bg-primary/[0.04] p-3.5 space-y-2">
              <p className="text-xs leading-5 text-muted-foreground">
                {uiI18n.t(hasConversation ? "bookOpeningBriefOtherSession" : "bookOpeningBriefEmpty", { ns: "directorNext" })}
              </p>
              <Link
                className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline"
                to={`/novels/opening-chat?sessionId=${encodeURIComponent(otherSession.sessionId)}`}
              >
                <span>{uiI18n.t("bookOpeningViewOtherSession", { ns: "directorNext", title: otherSession.title })}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          ) : null}

          {activeReferenceTitle ? (
            <div className="rounded-lg bg-background/85 p-3.5 ring-1 ring-border/60 space-y-1.5">
              <div className="text-[11px] font-medium text-muted-foreground">
                {uiI18n.t("bookOpeningActiveReferenceHint", { ns: "directorNext" })}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-medium text-foreground">{activeReferenceTitle}</span>
                {referenceClosenessMode ? (
                  <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                    {uiI18n.t(`bookOpeningRefCloseness_${referenceClosenessMode}`, { ns: "directorNext" })}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="space-y-3">
            <div className="text-xs font-medium text-foreground">
              {uiI18n.t("bookOpeningBlueprintTitle", { ns: "directorNext" })}
            </div>
            <ol className="divide-y divide-border/50 rounded-lg bg-background/70 px-3.5 ring-1 ring-border/50">
              {blueprintSteps.map((step) => (
                <li key={step.num} className="flex items-start gap-3 py-3">
                  <span className="mt-0.5 shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-muted-foreground">
                    {step.num}
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-medium text-foreground">{step.title}</div>
                    <p className="text-xs leading-5 text-muted-foreground">{step.desc}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          {hasConversation && !otherSession ? (
            <p className="text-xs leading-5 text-muted-foreground">
              {uiI18n.t("bookOpeningBriefPending", { ns: "directorNext" })}
            </p>
          ) : null}
        </div>

        <div className="shrink-0 border-t border-border/50 px-5 py-3.5 text-xs leading-5 text-muted-foreground">
          {uiI18n.t("bookOpeningBriefEmptyFooter", { ns: "directorNext" })}
        </div>
      </aside>
    );
  }

  return (
    <aside className="flex h-full min-h-0 flex-col bg-muted/20 lg:border-l lg:border-border/60">
      <div className="flex items-center justify-between gap-2 border-b border-border/50 px-5 py-3.5">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <BookOpenText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <span>{uiI18n.t("bookOpeningBriefTitle", { ns: "directorNext" })}</span>
        </div>
        {launchedNovelId ? (
          <span className="inline-flex items-center gap-1 rounded-md bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            {uiI18n.t("bookOpeningStatusLaunched", { ns: "directorNext" })}
          </span>
        ) : readyToLaunch ? (
          <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            {uiI18n.t("bookOpeningStatusReady", { ns: "directorNext" })}
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            {uiI18n.t("bookOpeningStatusDrafting", { ns: "directorNext" })}
          </span>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
        <div className="space-y-2">
          <label className="block text-xs font-medium text-muted-foreground">
            {uiI18n.t("bookOpeningFieldTitle", { ns: "directorNext" })}
          </label>
          <Input
            value={titleOverride}
            onChange={event => setTitleOverride(event.target.value)}
            disabled={Boolean(launchedNovelId) || isLaunching}
            placeholder={uiI18n.t("bookOpeningFieldTitlePlaceholder", { ns: "directorNext" })}
            className="h-9 bg-background text-sm font-medium"
          />
          {brief.alternateTitles.length > 0 && !launchedNovelId ? (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {brief.alternateTitles.map(option => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setTitleOverride(option)}
                  className="rounded-md bg-background/80 px-2 py-0.5 text-xs text-muted-foreground transition hover:bg-background hover:text-foreground"
                >
                  {option}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {(brief.genreName || brief.primaryStoryModeName || brief.toneKeywords.length > 0) ? (
          <div className="flex flex-wrap gap-1.5">
            {brief.genreName ? (
              <span className="rounded-md bg-background/85 px-2 py-0.5 text-xs font-medium text-foreground">
                {brief.genreName}
              </span>
            ) : null}
            {brief.primaryStoryModeName ? (
              <span className="rounded-md bg-background/85 px-2 py-0.5 text-xs text-foreground">
                {brief.primaryStoryModeName}
              </span>
            ) : null}
            {brief.toneKeywords.map(tag => (
              <span
                key={tag}
                className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"
              >
                {tag}
              </span>
            ))}
          </div>
        ) : null}

        <div className="space-y-3.5 border-t border-border/50 pt-4">
          {brief.referenceBookTitle ? (
            <div className="space-y-1.5 rounded-lg bg-primary/[0.06] px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-[11px] font-medium text-primary">
                  {uiI18n.t("bookOpeningFieldReferenceBook", { ns: "directorNext" })}
                </span>
                {brief.referenceClosenessMode ? (
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary">
                    {uiI18n.t(`bookOpeningRefCloseness_${brief.referenceClosenessMode}`, { ns: "directorNext" })}
                  </span>
                ) : null}
              </div>
              <div className="text-xs font-medium text-foreground">《{brief.referenceBookTitle}》</div>
              {brief.referenceCarryoverSummary ? (
                <div className="text-xs leading-5 text-muted-foreground">{brief.referenceCarryoverSummary}</div>
              ) : null}
            </div>
          ) : null}
          {brief.logline ? (
            <BriefRow label={uiI18n.t("bookOpeningFieldLogline", { ns: "directorNext" })} value={brief.logline} />
          ) : null}
          {brief.sellingPoint ? (
            <BriefRow label={uiI18n.t("bookOpeningFieldSellingPoint", { ns: "directorNext" })} value={brief.sellingPoint} />
          ) : null}
          {brief.coreConflict ? (
            <BriefRow label={uiI18n.t("bookOpeningFieldCoreConflict", { ns: "directorNext" })} value={brief.coreConflict} />
          ) : null}
          {brief.protagonistPath ? (
            <BriefRow label={uiI18n.t("bookOpeningFieldProtagonist", { ns: "directorNext" })} value={brief.protagonistPath} />
          ) : null}
          {brief.hookStrategy ? (
            <BriefRow label={uiI18n.t("bookOpeningFieldHook", { ns: "directorNext" })} value={brief.hookStrategy} />
          ) : null}
          {!isShortStory && brief.first30ChapterPromise ? (
            <BriefRow label={uiI18n.t("bookOpeningFieldPromise", { ns: "directorNext" })} value={brief.first30ChapterPromise} />
          ) : null}
          {launchedNovelId && !isShortStory && brief.endingDirection ? (
            <BriefRow label={uiI18n.t("bookOpeningEndingSectionTitle", { ns: "directorNext" })} value={brief.endingDirection} />
          ) : null}
          {!launchedNovelId && adoptedTrialPreference ? (
            <div className="space-y-1.5 rounded-lg bg-emerald-500/[0.08] px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  {uiI18n.t("bookOpeningTrialAdoptedBannerTitle", { ns: "directorNext" })}
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  {onOpenTrialDialog ? (
                    <button
                      type="button"
                      onClick={onOpenTrialDialog}
                      className="text-primary hover:underline"
                    >
                      {uiI18n.t("bookOpeningTrialViewOrChange", { ns: "directorNext" })}
                    </button>
                  ) : null}
                  {onClearAdoptedTrial ? (
                    <button
                      type="button"
                      onClick={onClearAdoptedTrial}
                      className="text-muted-foreground hover:text-foreground hover:underline"
                    >
                      {uiI18n.t("bookOpeningTrialUnadoptCta", { ns: "directorNext" })}
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-wrap gap-1 text-[11px] text-foreground/85">
                <span className="rounded bg-background/85 px-1.5 py-0.5">
                  {uiI18n.t(`bookOpeningTrialPov_${adoptedTrialPreference.pov}`, { ns: "directorNext" })}
                </span>
                <span className="rounded bg-background/85 px-1.5 py-0.5">
                  {uiI18n.t(`bookOpeningTrialPacing_${adoptedTrialPreference.pacing}`, { ns: "directorNext" })}
                </span>
                {adoptedTrialPreference.toneNote ? (
                  <span className="rounded bg-background/85 px-1.5 py-0.5">
                    {adoptedTrialPreference.toneNote}
                  </span>
                ) : null}
              </div>
              {(adoptedTrialPreference.directionNote || adoptedTrialPreference.voiceSummary) ? (
                <p className="text-xs leading-5 text-muted-foreground">
                  {adoptedTrialPreference.directionNote || adoptedTrialPreference.voiceSummary}
                </p>
              ) : null}
              <p className="text-[11px] leading-4 text-muted-foreground">
                {uiI18n.t("bookOpeningTrialAdoptedBannerHint", { ns: "directorNext" })}
              </p>
            </div>
          ) : null}
        </div>

        {!launchedNovelId && !isShortStory ? (
          <div className="space-y-3 border-t border-border/50 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <label className="text-xs font-medium text-foreground">
                {uiI18n.t("bookOpeningEndingSectionTitle", { ns: "directorNext" })}
              </label>
              <span className={
                endingAuthorConfirmed && endingDirectionDraft.trim()
                  ? "rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-medium text-primary"
                  : "rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
              }>
                {endingAuthorConfirmed && endingDirectionDraft.trim()
                  ? uiI18n.t("bookOpeningEndingBadgeAuthor", { ns: "directorNext" })
                  : endingDirectionDraft.trim()
                    ? uiI18n.t("bookOpeningEndingBadgeAi", { ns: "directorNext" })
                    : uiI18n.t("bookOpeningEndingBadgeOpen", { ns: "directorNext" })}
              </span>
            </div>
            <textarea
              rows={3}
              value={endingDirectionDraft}
              disabled={isLaunching}
              onChange={event => {
                const nextValue = event.target.value;
                const next = nextBookGoalDraftOrigin(endingOrigin, nextValue);
                setEndingTouched(true);
                setSelectedEndingOptionId(null);
                setEndingOrigin(next.origin);
                setEndingDirectionDraft(nextValue);
                setEndingAuthorConfirmed(next.authorConfirmed);
              }}
              placeholder={uiI18n.t("bookOpeningEndingPlaceholder", { ns: "directorNext" })}
              className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-2 text-xs leading-5 text-foreground placeholder:text-muted-foreground"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              {onSuggestEndingOptions ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  disabled={isBusy || isLaunching || isSuggestingEndings || !canLaunch}
                  onClick={() => onSuggestEndingOptions({
                    currentEndingIdea: endingDirectionDraft.trim(),
                    estimatedChapterCount: parseOpeningChapterCount(chapterCountInput, chapterCount),
                    writingLanguage,
                  })}
                >
                  {isSuggestingEndings ? (
                    <Loader2 className="mr-1.5 size-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="mr-1.5 size-3" aria-hidden="true" />
                  )}
                  {isSuggestingEndings
                    ? uiI18n.t("bookOpeningEndingSuggesting", { ns: "directorNext" })
                    : uiI18n.t("bookOpeningEndingSuggestCta", { ns: "directorNext" })}
                </Button>
              ) : <span />}
              {endingDirectionDraft.trim() ? (
                <button
                  type="button"
                  disabled={isLaunching}
                  onClick={() => {
                    setEndingTouched(true);
                    setSelectedEndingOptionId(null);
                    setEndingOrigin("open");
                    setEndingDirectionDraft("");
                    setEndingAuthorConfirmed(false);
                  }}
                  className="text-[11px] text-muted-foreground transition hover:text-foreground hover:underline"
                >
                  {uiI18n.t("bookOpeningEndingLeaveOpenCta", { ns: "directorNext" })}
                </button>
              ) : null}
            </div>
            {endingOptionsError ? (
              <p role="alert" className="text-[11px] leading-4 text-destructive">
                {endingOptionsError}
              </p>
            ) : null}
            {endingOptions.length > 0 ? (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    {endingOptionsNote || uiI18n.t("bookOpeningEndingOptionsHint", { ns: "directorNext" })}
                  </p>
                  {endingOptions.length >= 2 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-[11px] text-primary hover:bg-primary/10"
                      disabled={isLaunching}
                      onClick={() => setCompareEndingsOpen(true)}
                    >
                      <Columns2 className="mr-1 size-3" aria-hidden="true" />
                      {uiI18n.t("bookOpeningEndingCompareCta", {
                        ns: "directorNext",
                        count: endingOptions.length,
                      })}
                    </Button>
                  ) : null}
                </div>
                <div className="divide-y divide-border/50 rounded-lg bg-background/75">
                  {endingOptions.map(option => {
                    const selected = selectedEndingOptionId === option.id;
                    const stageChain = (option.stageRoadmapPreview ?? [])
                      .map((stage) => stage.stageName)
                      .filter(Boolean)
                      .join(" → ");
                    return (
                      <button
                        key={option.id}
                        type="button"
                        disabled={isLaunching}
                        onClick={() => {
                          setEndingTouched(true);
                          setSelectedEndingOptionId(option.id);
                          setEndingOrigin("ai");
                          setEndingDirectionDraft(formatBookEndingOptionStatement(option, writingLanguage));
                          setEndingAuthorConfirmed(false);
                        }}
                        className={`block w-full px-3 py-2.5 text-left transition ${
                          selected ? "bg-primary/[0.06]" : "hover:bg-muted/40"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-medium text-foreground">{option.title}</span>
                            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              {option.scaleLabel}
                            </span>
                          </div>
                          <span className={`inline-flex items-center gap-0.5 text-[11px] font-medium ${selected ? "text-primary" : "text-muted-foreground"}`}>
                            {selected ? <Check className="size-3" aria-hidden="true" /> : null}
                            {selected
                              ? uiI18n.t("bookOpeningEndingOptionSelected", { ns: "directorNext" })
                              : uiI18n.t("bookOpeningEndingOptionApply", { ns: "directorNext" })}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] leading-4 text-foreground/85">{option.summary}</p>
                        {stageChain ? (
                          <p className="mt-1 text-[10.5px] leading-4 text-primary/90">
                            {stageChain}
                          </p>
                        ) : null}
                        <p className="mt-1 text-[10px] leading-4 text-muted-foreground">
                          {option.whyItFits}
                          {option.pacingFitNote ? ` · ${option.pacingFitNote}` : ""}
                        </p>
                      </button>
                    );
                  })}
                </div>
                {endingOptions.length >= 2 ? (
                  <BookEndingComparisonDialog
                    open={compareEndingsOpen}
                    onOpenChange={setCompareEndingsOpen}
                    options={endingOptions}
                    selectedOptionId={selectedEndingOptionId}
                    note={endingOptionsNote}
                    disabled={isLaunching}
                    onSelectOption={(option) => {
                      setEndingTouched(true);
                      setSelectedEndingOptionId(option.id);
                      setEndingOrigin("ai");
                      setEndingDirectionDraft(formatBookEndingOptionStatement(option, writingLanguage));
                      setEndingAuthorConfirmed(false);
                    }}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {!launchedNovelId && !isShortStory ? (
          <div className="space-y-3.5 border-t border-border/50 pt-4">
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">
                {uiI18n.t("bookOpeningFieldChapters", { ns: "directorNext" })}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CHAPTER_PRESETS.map(count => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => {
                      setChapterCount(count);
                      setChapterCountInput(String(count));
                    }}
                    className={chapterCount === count
                      ? "rounded-md border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                      : "rounded-md bg-background/80 px-2.5 py-1 text-xs text-muted-foreground transition hover:bg-background hover:text-foreground"}
                  >
                    {uiI18n.t("bookOpeningChapterPreset", { ns: "directorNext", count })}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 pt-0.5">
                <span className="text-xs text-muted-foreground">
                  {uiI18n.t("bookOpeningChapterCustomLabel", { ns: "directorNext" })}
                </span>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={DIRECTOR_MIN_TARGET_CHAPTER_COUNT}
                  max={DIRECTOR_MAX_TARGET_CHAPTER_COUNT}
                  step={10}
                  value={chapterCountInput}
                  aria-label={uiI18n.t("bookOpeningFieldChapters", { ns: "directorNext" })}
                  onChange={event => {
                    const nextRaw = event.target.value;
                    setChapterCountInput(nextRaw);
                    const parsed = Number(nextRaw);
                    if (nextRaw.trim() && Number.isFinite(parsed)) {
                      setChapterCount(clampOpeningChapterCount(parsed));
                    }
                  }}
                  onBlur={() => {
                    const normalized = parseOpeningChapterCount(chapterCountInput, chapterCount);
                    setChapterCount(normalized);
                    setChapterCountInput(String(normalized));
                  }}
                  className="h-8 w-24 bg-background text-xs tabular-nums"
                />
                <span className="text-[11px] text-muted-foreground">
                  {uiI18n.t("bookOpeningChapterCustomUnit", {
                    ns: "directorNext",
                    min: DIRECTOR_MIN_TARGET_CHAPTER_COUNT,
                    max: DIRECTOR_MAX_TARGET_CHAPTER_COUNT,
                  })}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">
                {uiI18n.t("bookOpeningFieldChapterLength", { ns: "directorNext" })}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {chapterLengthPresets.map(preset => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setChapterLength(preset);
                      setChapterLengthInput(String(preset));
                    }}
                    className={chapterLength === preset
                      ? "rounded-md border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                      : "rounded-md bg-background/80 px-2.5 py-1 text-xs text-muted-foreground transition hover:bg-background hover:text-foreground"}
                  >
                    {uiI18n.t("bookOpeningChapterLengthPreset", { ns: "directorNext", length: formatNumber(preset) })}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 pt-0.5">
                <span className="text-xs text-muted-foreground">
                  {uiI18n.t("bookOpeningChapterCustomLabel", { ns: "directorNext" })}
                </span>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={MIN_BOOK_DEFAULT_CHAPTER_LENGTH}
                  max={MAX_BOOK_DEFAULT_CHAPTER_LENGTH}
                  step={200}
                  value={chapterLengthInput}
                  aria-label={uiI18n.t("bookOpeningFieldChapterLength", { ns: "directorNext" })}
                  onChange={event => {
                    const nextRaw = event.target.value;
                    setChapterLengthInput(nextRaw);
                    const parsed = Number(nextRaw);
                    if (nextRaw.trim() && Number.isFinite(parsed)) {
                      setChapterLength(clampBookDefaultChapterLength(parsed));
                    }
                  }}
                  onBlur={() => {
                    const normalized = parseOpeningChapterLength(chapterLengthInput, chapterLength);
                    setChapterLength(normalized);
                    setChapterLengthInput(String(normalized));
                  }}
                  className="h-8 w-24 bg-background text-xs tabular-nums"
                />
                <span className="text-[11px] text-muted-foreground">
                  {uiI18n.t("bookOpeningChapterLengthCustomUnit", {
                    ns: "directorNext",
                    min: MIN_BOOK_DEFAULT_CHAPTER_LENGTH,
                    max: MAX_BOOK_DEFAULT_CHAPTER_LENGTH,
                  })}
                </span>
              </div>
              {chapterLengthBudget ? (
                <p className="text-[11px] leading-4 text-muted-foreground">
                  {uiI18n.t("bookOpeningChapterLengthRangeHint", {
                    ns: "directorNext",
                    min: formatNumber(chapterLengthBudget.softMinWordCount),
                    max: formatNumber(chapterLengthBudget.softMaxWordCount),
                  })}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">
                {uiI18n.t("bookOpeningFieldRunMode", { ns: "directorNext" })}
              </div>
              <div className="grid gap-1.5">
                {(["stage_review", "auto_to_execution", "full_book_autopilot"] as const).map(mode => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setRunMode(mode)}
                    className={runMode === mode
                      ? "rounded-md border border-primary bg-primary/5 px-3 py-2 text-left text-xs"
                      : "rounded-md bg-background/70 px-3 py-2 text-left text-xs transition hover:bg-background"}
                  >
                    <div className="font-medium text-foreground">
                      {uiI18n.t(`bookOpeningRunMode_${mode}`, { ns: "directorNext" })}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {uiI18n.t(`bookOpeningRunModeDesc_${mode}`, { ns: "directorNext" })}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  {uiI18n.t("bookOpeningFieldLanguage", { ns: "directorNext" })}
                </span>
                <select
                  value={writingLanguage}
                  onChange={event => {
                    const nextLang = event.target.value as WritingLanguage;
                    const prevDefault = getWritingLanguageScaleDefaults(writingLanguage).defaultChapterLength;
                    const nextDefault = getWritingLanguageScaleDefaults(nextLang).defaultChapterLength;
                    setWritingLanguage(nextLang);
                    if (chapterLength === prevDefault) {
                      setChapterLength(nextDefault);
                      setChapterLengthInput(String(nextDefault));
                    }
                  }}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                >
                  <option value="zh-CN">{uiI18n.t("bookOpeningLangZh", { ns: "directorNext" })}</option>
                  <option value="en">{uiI18n.t("bookOpeningLangEn", { ns: "directorNext" })}</option>
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">
                  {uiI18n.t("bookOpeningFieldWorld", { ns: "directorNext" })}
                </span>
                <select
                  value={worldSetupMode}
                  onChange={event => setWorldSetupMode(event.target.value as BookOpeningWorldMode)}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                >
                  <option value="auto_generate">{uiI18n.t("bookOpeningWorldAuto", { ns: "directorNext" })}</option>
                  <option value="skip">{uiI18n.t("bookOpeningWorldSkip", { ns: "directorNext" })}</option>
                </select>
              </label>
            </div>

            <label className="flex cursor-pointer items-start justify-between gap-3 pt-1">
              <span className="space-y-0.5">
                <span className="block text-xs font-medium text-foreground">
                  {uiI18n.t("bookOpeningPolishChapterTitles", { ns: "directorNext" })}
                </span>
                <span className="block text-[11px] leading-4 text-muted-foreground">
                  {uiI18n.t("bookOpeningPolishChapterTitlesHint", { ns: "directorNext" })}
                </span>
              </span>
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-primary"
                checked={polishChapterTitles}
                onChange={event => setPolishChapterTitles(event.target.checked)}
              />
            </label>
          </div>
        ) : null}

        {!launchedNovelId && !readyToLaunch && missingNotes.length > 0 ? (
          <div className="border-t border-border/50 pt-3">
            <div className="text-xs font-medium text-muted-foreground">
              {uiI18n.t("bookOpeningCanRefineMore", { ns: "directorNext" })}
            </div>
            <ul className="mt-1.5 space-y-1 text-xs leading-5 text-muted-foreground">
              {missingNotes.map(note => (
                <li key={note}>· {note}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <div className="border-t border-border/60 bg-background/70 px-5 py-4">
        {launchedNovelId ? (
          <Button asChild className="w-full" size="default">
            <Link to={`/lab/director/${encodeURIComponent(launchedNovelId)}`}>
              {uiI18n.t("bookOpeningEnterDirector", {
                ns: "directorNext",
                title: launchedTitle || effectiveTitle,
              })}
              <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        ) : isShortStory ? (
          <div className="space-y-2">
            {onOpenTrialDialog && canLaunch ? (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={isBusy}
                onClick={onOpenTrialDialog}
              >
                <Feather className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {trialCount > 0
                  ? uiI18n.t("bookOpeningTrialOpenButtonWithCount", { ns: "directorNext", count: trialCount })
                  : uiI18n.t("bookOpeningTrialOpenButton", { ns: "directorNext" })}
              </Button>
            ) : null}
            <Button asChild className="w-full">
              <Link to={buildShortStoryCreationHref(brief, effectiveTitle, authorNotes, adoptedTrialPreference)} aria-disabled={isBusy}
                onClick={event => { if (isBusy) event.preventDefault(); }}>
                {uiI18n.t("bookOpeningShortStoryCta", { ns: "directorNext" })}
                <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
            <p className="text-[11px] leading-4 text-muted-foreground">{uiI18n.t("bookOpeningShortStoryFootnote", { ns: "directorNext" })}</p>
          </div>
        ) : (
          <div className="space-y-2">
            {onOpenTrialDialog ? (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={!canLaunch}
                onClick={onOpenTrialDialog}
              >
                <Feather className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {trialCount > 0
                  ? uiI18n.t("bookOpeningTrialOpenButtonWithCount", { ns: "directorNext", count: trialCount })
                  : uiI18n.t("bookOpeningTrialOpenButton", { ns: "directorNext" })}
              </Button>
            ) : null}
            <Button
              type="button"
              className="w-full"
              disabled={!canLaunch}
              onClick={() => {
                const effectiveChapterCount = parseOpeningChapterCount(chapterCountInput, chapterCount);
                const effectiveChapterLength = parseOpeningChapterLength(chapterLengthInput, chapterLength);
                setChapterCount(effectiveChapterCount);
                setChapterCountInput(String(effectiveChapterCount));
                setChapterLength(effectiveChapterLength);
                setChapterLengthInput(String(effectiveChapterLength));
                onLaunch({
                  workingTitle: effectiveTitle,
                  estimatedChapterCount: effectiveChapterCount,
                  defaultChapterLength: effectiveChapterLength,
                  writingLanguage,
                  worldSetupMode,
                  runMode,
                  ...(polishChapterTitles ? { polishChapterTitles: true } : {}),
                  adoptedTrialId: adoptedTrialPreference?.trialId ?? null,
                  endingDirection: endingDirectionDraft.trim(),
                  endingDirectionAuthorConfirmed: endingAuthorConfirmed && Boolean(endingDirectionDraft.trim()),
                });
              }}
            >
              {isLaunching ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                  {uiI18n.t("bookOpeningLaunching", { ns: "directorNext" })}
                </>
              ) : (
                <>
                  {uiI18n.t("bookOpeningLaunchCta", { ns: "directorNext" })}
                  <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
                </>
              )}
            </Button>
            <p className="text-[11px] leading-4 text-muted-foreground">
              {uiI18n.t("bookOpeningLaunchFootnote", { ns: "directorNext" })}
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}

function BriefRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <div className="text-xs leading-5 text-foreground">{value}</div>
    </div>
  );
}
