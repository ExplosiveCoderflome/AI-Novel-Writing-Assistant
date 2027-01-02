import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useInRouterContext } from "react-router-dom";
import { Compass, ExternalLink, Loader2, Pencil, Sparkles } from "lucide-react";
import { normalizePromptConstraintMode, type NarrativePov, type PromptConstraintMode, type WritingLanguage } from "@ai-novel/shared/types/novel";
import { filterGenreTreeForLanguage, flattenGenreTreeOptions, getGenreTree } from "@/api/genre";
import { updateNovel } from "@/api/novel";
import {
  filterStoryModeTreeForLanguage,
  flattenStoryModeTreeOptions,
  getStoryModeTree,
} from "@/api/storyMode";
import { getEffectiveAntiAiRules, getStyleBindings } from "@/api/styleEngine";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { hasChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import type { Selection, WorkspaceBook } from "../model";
import type { StudioTabKey } from "../studio/studioLocalCache";
import { BeginnerAuthorFocusStrip } from "./BeginnerAuthorFocusStrip";
import {
  BOOK_OVERVIEW_CHAPTER_COUNT_BOUNDS,
  BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS,
  computeEstimatedTotalWords,
  formatEstimatedTotalWords,
  formatChapterTarget,
  resolveBookOverviewIntegerPatch,
  resolveCurrentRoadmapStageIndex,
} from "./bookOverviewSummary";
import { BookGoalSection } from "./BookGoalSection";
import { BookPeakMapSection } from "./BookPeakMapSection";
import { BookPlanningConsistencyPanel } from "./BookPlanningConsistencyPanel";

interface BookOverviewDetailProps {
  book: WorkspaceBook;
  preview?: boolean;
  onSelect?: (selection: Selection) => void;
  onSelectStudioTab?: (tab: StudioTabKey) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
}

export function BookOverviewDetail({
  book,
  preview = false,
  onSelect,
  onSelectStudioTab,
  onHandoffToBookEdit,
}: BookOverviewDetailProps) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const locale = uiI18n.resolvedLanguage === "en" ? "en" : "zh-CN";
  const { novel, materials } = book;

  const [editing, setEditing] = useState(false);
  const [genreId, setGenreId] = useState<string>(novel.genreId ?? "");
  const [primaryStoryModeId, setPrimaryStoryModeId] = useState<string>(novel.primaryStoryModeId ?? "");
  const [secondaryStoryModeId, setSecondaryStoryModeId] = useState<string>(novel.secondaryStoryModeId ?? "");
  const [targetAudience, setTargetAudience] = useState<string>(novel.targetAudience ?? "");
  const [estimatedChaptersInput, setEstimatedChaptersInput] = useState<string>(
    novel.estimatedChapterCount ? String(novel.estimatedChapterCount) : "",
  );
  const [chapterLengthInput, setChapterLengthInput] = useState<string>(
    novel.defaultChapterLength ? String(novel.defaultChapterLength) : "",
  );
  const [narrativePov, setNarrativePov] = useState<NarrativePov | "">(novel.narrativePov ?? "");
  const [promptConstraintMode, setPromptConstraintMode] = useState<PromptConstraintMode>(
    normalizePromptConstraintMode(novel.promptConstraintMode),
  );
  const [writingLanguage, setWritingLanguage] = useState<WritingLanguage>(novel.writingLanguage ?? "zh-CN");
  const [description, setDescription] = useState<string>(materials.description ?? "");
  const [sellingPoint, setSellingPoint] = useState<string>(novel.bookSellingPoint ?? "");

  useEffect(() => {
    if (editing) return;
    setGenreId(novel.genreId ?? "");
    setPrimaryStoryModeId(novel.primaryStoryModeId ?? "");
    setSecondaryStoryModeId(novel.secondaryStoryModeId ?? "");
    setTargetAudience(novel.targetAudience ?? "");
    setEstimatedChaptersInput(novel.estimatedChapterCount ? String(novel.estimatedChapterCount) : "");
    setChapterLengthInput(novel.defaultChapterLength ? String(novel.defaultChapterLength) : "");
    setNarrativePov(novel.narrativePov ?? "");
    setPromptConstraintMode(normalizePromptConstraintMode(novel.promptConstraintMode));
    setWritingLanguage(novel.writingLanguage ?? "zh-CN");
    setDescription(materials.description ?? "");
    setSellingPoint(novel.bookSellingPoint ?? "");
  }, [
    editing,
    novel.genreId,
    novel.primaryStoryModeId,
    novel.secondaryStoryModeId,
    novel.targetAudience,
    novel.estimatedChapterCount,
    novel.defaultChapterLength,
    novel.narrativePov,
    novel.promptConstraintMode,
    novel.writingLanguage,
    novel.bookSellingPoint,
    materials.description,
  ]);

  const genresQuery = useQuery({
    queryKey: ["genres", "tree"],
    queryFn: getGenreTree,
    enabled: editing && !preview,
    staleTime: 5 * 60_000,
  });
  const storyModesQuery = useQuery({
    queryKey: ["storyModes", "tree"],
    queryFn: getStoryModeTree,
    enabled: editing && !preview,
    staleTime: 5 * 60_000,
  });
  const styleBindingsQuery = useQuery({
    queryKey: ["styleBindings", "novel", novel.id],
    queryFn: () => getStyleBindings({ targetType: "novel", targetId: novel.id }),
    enabled: !preview && Boolean(novel.id),
    staleTime: 60_000,
  });
  const effectiveAntiAiQuery = useQuery({
    queryKey: ["antiAiRules", "effective", novel.id, novel.writingLanguage ?? "zh-CN"],
    queryFn: () => getEffectiveAntiAiRules({
      novelId: novel.id,
      writingLanguage: novel.writingLanguage ?? "zh-CN",
    }),
    enabled: !preview && Boolean(novel.id),
    staleTime: 60_000,
  });

  const activeStyleBindings = useMemo(
    () => (styleBindingsQuery.data?.data ?? []).filter((item) => item.enabled),
    [styleBindingsQuery.data?.data],
  );
  const effectiveAntiAi = effectiveAntiAiQuery.data?.data ?? null;

  const genreOptions = useMemo(() => {
    const tree = genresQuery.data?.data ?? [];
    return flattenGenreTreeOptions(filterGenreTreeForLanguage(tree, writingLanguage, [genreId]));
  }, [genresQuery.data?.data, writingLanguage, genreId]);

  const storyModeOptions = useMemo(() => {
    const tree = storyModesQuery.data?.data ?? [];
    return flattenStoryModeTreeOptions(filterStoryModeTreeForLanguage(tree, writingLanguage, [
      primaryStoryModeId,
      secondaryStoryModeId,
    ]));
  }, [storyModesQuery.data?.data, writingLanguage, primaryStoryModeId, secondaryStoryModeId]);

  const saveMutation = useMutation({
    mutationFn: async (patch: {
      estimatedChapterCount: number | null | undefined;
      defaultChapterLength: number | null | undefined;
    }) => {
      const response = await updateNovel(novel.id, {
        genreId: genreId || null,
        primaryStoryModeId: primaryStoryModeId || null,
        secondaryStoryModeId: secondaryStoryModeId && secondaryStoryModeId !== primaryStoryModeId
          ? secondaryStoryModeId
          : null,
        targetAudience: targetAudience.trim() || null,
        ...(patch.estimatedChapterCount !== undefined ? { estimatedChapterCount: patch.estimatedChapterCount } : {}),
        ...(patch.defaultChapterLength !== undefined ? { defaultChapterLength: patch.defaultChapterLength } : {}),
        narrativePov: narrativePov || null,
        promptConstraintMode,
        writingLanguage,
        description: description.trim(),
        bookSellingPoint: sellingPoint.trim() || null,
      });
      if (!response.success) {
        throw new Error(response.error || uiI18n.t("bookOverview.saveFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: async () => {
      setEditing(false);
      toast.success(uiI18n.t("bookOverview.saveSuccess", { ns: "directorNext" }));
      await queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novel.id] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("bookOverview.saveFailed", { ns: "directorNext" }));
    },
  });

  const writtenChapterCount = useMemo(
    () => book.chapters.filter(hasChapterProse).length,
    [book.chapters],
  );
  const volumeCount = novel.volumeCount ?? materials.volumeCount ?? book.planning?.volumes.length ?? 0;
  const totalWords = computeEstimatedTotalWords(novel.estimatedChapterCount, novel.defaultChapterLength);
  const totalWordsText = formatEstimatedTotalWords(totalWords, locale, novel.writingLanguage);
  const roadmap = materials.roadmap ?? null;
  const currentStageIndex = resolveCurrentRoadmapStageIndex(roadmap, {
    writtenChapterCount,
    estimatedChapterCount: novel.estimatedChapterCount,
  });
  const bookSellingPoint = novel.bookSellingPoint?.trim() || "";
  const contractSellingPoint = materials.story.coreSellingPoint?.trim() || "";
  const showContractSellingPoint = Boolean(contractSellingPoint) && contractSellingPoint !== bookSellingPoint;

  function draftError(field: "chapters" | "length", reason: "invalid" | "out_of_range") {
    if (reason === "invalid") return uiI18n.t("bookOverview.invalidInteger", { ns: "directorNext" });
    const bounds = field === "chapters" ? BOOK_OVERVIEW_CHAPTER_COUNT_BOUNDS : BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS;
    return uiI18n.t(field === "chapters" ? "bookOverview.chapterCountRange" : "bookOverview.chapterLengthRange", {
      ns: "directorNext",
      min: bounds.min,
      max: bounds.max,
    });
  }

  function saveBasicInfo() {
    const chapters = resolveBookOverviewIntegerPatch(
      estimatedChaptersInput,
      novel.estimatedChapterCount,
      BOOK_OVERVIEW_CHAPTER_COUNT_BOUNDS,
    );
    const length = resolveBookOverviewIntegerPatch(
      chapterLengthInput,
      novel.defaultChapterLength,
      BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS,
    );
    if (!chapters.ok) {
      toast.error(draftError("chapters", chapters.reason));
      return;
    }
    if (!length.ok) {
      toast.error(draftError("length", length.reason));
      return;
    }
    saveMutation.mutate({
      estimatedChapterCount: chapters.value,
      defaultChapterLength: length.value,
    });
  }

  const povDisplay = novel.narrativePov
    ? uiI18n.t(`bookOverview.pov_${novel.narrativePov}`, { ns: "directorNext" })
    : uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" });
  const languageDisplay = novel.writingLanguage === "en"
    ? uiI18n.t("bookOverview.lang_en", { ns: "directorNext" })
    : uiI18n.t("bookOverview.lang_zh_cn", { ns: "directorNext" });
  const promptConstraintModeDisplay = normalizePromptConstraintMode(novel.promptConstraintMode) === "free"
    ? uiI18n.t("bookOverview.promptMode_free", { ns: "directorNext" })
    : uiI18n.t("bookOverview.promptMode_strict", { ns: "directorNext" });

  const hasScopeEditDiff = editing && (
    (estimatedChaptersInput.trim() !== (novel.estimatedChapterCount ? String(novel.estimatedChapterCount) : ""))
    || (genreId !== (novel.genreId ?? ""))
    || (primaryStoryModeId !== (novel.primaryStoryModeId ?? ""))
    || (secondaryStoryModeId !== (novel.secondaryStoryModeId ?? ""))
  );

  return (
    <div className="space-y-8">
      <BeginnerAuthorFocusStrip
        book={book}
        preview={preview}
        onSelect={onSelect}
        onSelectStudioTab={onSelectStudioTab}
        onHandoffToBookEdit={onHandoffToBookEdit}
      />

      {/* Section 1: Basic Book Info */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">
            {uiI18n.t("bookOverview.sectionBasicInfo", { ns: "directorNext" })}
          </h3>
          {!preview ? (
            editing ? (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={saveMutation.isPending}
                  onClick={() => setEditing(false)}
                >
                  {uiI18n.t("bookOverview.cancelEdit", { ns: "directorNext" })}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={saveMutation.isPending}
                  onClick={saveBasicInfo}
                >
                  {saveMutation.isPending ? (
                    <>
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
                      {uiI18n.t("bookOverview.savingBasicInfo", { ns: "directorNext" })}
                    </>
                  ) : (
                    uiI18n.t("bookOverview.saveBasicInfo", { ns: "directorNext" })
                  )}
                </Button>
              </div>
            ) : (
              <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
                <Pencil className="mr-1.5 size-3.5" aria-hidden="true" />
                {uiI18n.t("bookOverview.editBasicInfo", { ns: "directorNext" })}
              </Button>
            )
          ) : null}
        </div>

        {editing ? (
          <div className="space-y-4 rounded-xl bg-muted/25 p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldGenre", { ns: "directorNext" })}
                </span>
                <Select
                  size="md"
                  aria-label={uiI18n.t("bookOverview.fieldGenre", { ns: "directorNext" })}
                  value={genreId}
                  onValueChange={setGenreId}
                  options={[
                    { value: "", label: uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" }) },
                    ...genreOptions.map((option) => ({ value: option.id, label: option.path || option.name })),
                  ]}
                />
              </div>

              <div className="space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldPrimaryStoryMode", { ns: "directorNext" })}
                </span>
                <Select
                  size="md"
                  aria-label={uiI18n.t("bookOverview.fieldPrimaryStoryMode", { ns: "directorNext" })}
                  value={primaryStoryModeId}
                  onValueChange={setPrimaryStoryModeId}
                  options={[
                    { value: "", label: uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" }) },
                    ...storyModeOptions.map((option) => ({ value: option.id, label: option.path || option.name })),
                  ]}
                />
              </div>

              <div className="space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldSecondaryStoryMode", { ns: "directorNext" })}
                </span>
                <Select
                  size="md"
                  aria-label={uiI18n.t("bookOverview.fieldSecondaryStoryMode", { ns: "directorNext" })}
                  value={secondaryStoryModeId}
                  onValueChange={setSecondaryStoryModeId}
                  options={[
                    { value: "", label: uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" }) },
                    ...storyModeOptions
                      .filter((option) => option.id !== primaryStoryModeId)
                      .map((option) => ({ value: option.id, label: option.path || option.name })),
                  ]}
                />
              </div>

              <label className="space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldEstimatedChapters", { ns: "directorNext" })}
                </span>
                <Input
                  type="number"
                  min={BOOK_OVERVIEW_CHAPTER_COUNT_BOUNDS.min}
                  max={BOOK_OVERVIEW_CHAPTER_COUNT_BOUNDS.max}
                  value={estimatedChaptersInput}
                  onChange={(event) => setEstimatedChaptersInput(event.target.value)}
                  className="h-9 bg-background text-sm tabular-nums"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldChapterLength", { ns: "directorNext" })}
                </span>
                <Input
                  type="number"
                  min={BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS.min}
                  max={BOOK_OVERVIEW_CHAPTER_LENGTH_BOUNDS.max}
                  step={100}
                  value={chapterLengthInput}
                  onChange={(event) => setChapterLengthInput(event.target.value)}
                  className="h-9 bg-background text-sm tabular-nums"
                />
              </label>

              <div className="space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldNarrativePov", { ns: "directorNext" })}
                </span>
                <Select
                  size="md"
                  aria-label={uiI18n.t("bookOverview.fieldNarrativePov", { ns: "directorNext" })}
                  value={narrativePov}
                  onValueChange={(next) => setNarrativePov(next as NarrativePov | "")}
                  options={[
                    { value: "", label: uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" }) },
                    { value: "first_person", label: uiI18n.t("bookOverview.pov_first_person", { ns: "directorNext" }) },
                    { value: "third_person", label: uiI18n.t("bookOverview.pov_third_person", { ns: "directorNext" }) },
                    { value: "mixed", label: uiI18n.t("bookOverview.pov_mixed", { ns: "directorNext" }) },
                  ]}
                />
              </div>

              <div className="space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldWritingLanguage", { ns: "directorNext" })}
                </span>
                <Select
                  size="md"
                  aria-label={uiI18n.t("bookOverview.fieldWritingLanguage", { ns: "directorNext" })}
                  value={writingLanguage}
                  onValueChange={(next) => setWritingLanguage(next as WritingLanguage)}
                  options={[
                    { value: "zh-CN", label: uiI18n.t("bookOverview.lang_zh_cn", { ns: "directorNext" }) },
                    { value: "en", label: uiI18n.t("bookOverview.lang_en", { ns: "directorNext" }) },
                  ]}
                />
              </div>

              <div className="space-y-1 text-xs sm:col-span-2">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldPromptConstraintMode", { ns: "directorNext" })}
                </span>
                <Select
                  size="md"
                  aria-label={uiI18n.t("bookOverview.fieldPromptConstraintMode", { ns: "directorNext" })}
                  value={promptConstraintMode}
                  onValueChange={(next) => setPromptConstraintMode(normalizePromptConstraintMode(next))}
                  options={[
                    { value: "strict", label: uiI18n.t("bookOverview.promptMode_strict", { ns: "directorNext" }) },
                    { value: "free", label: uiI18n.t("bookOverview.promptMode_free", { ns: "directorNext" }) },
                  ]}
                />
                <p className="text-[11px] leading-5 text-muted-foreground">
                  {uiI18n.t("bookOverview.promptConstraintModeHint", { ns: "directorNext" })}
                </p>
              </div>

              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldTargetAudience", { ns: "directorNext" })}
                </span>
                <Input
                  value={targetAudience}
                  onChange={(event) => setTargetAudience(event.target.value)}
                  className="h-9 bg-background text-sm"
                />
              </label>
            </div>

            <div className="space-y-3">
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldDescription", { ns: "directorNext" })}
                </span>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm leading-6 text-foreground outline-none focus:ring-2 focus:ring-primary/25"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldSellingPoint", { ns: "directorNext" })}
                </span>
                <textarea
                  rows={2}
                  value={sellingPoint}
                  onChange={(event) => setSellingPoint(event.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm leading-6 text-foreground outline-none focus:ring-2 focus:ring-primary/25"
                />
              </label>
            </div>

            {volumeCount > 0 && hasScopeEditDiff ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning/[0.08] px-3 py-2.5 text-xs text-foreground">
                <span>{uiI18n.t("bookOverview.planningScopeNotice", { ns: "directorNext" })}</span>
                {onHandoffToBookEdit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs text-primary"
                    onClick={() => onHandoffToBookEdit(uiI18n.t("bookOverview.adjustScopePrompt", { ns: "directorNext" }))}
                  >
                    {uiI18n.t("bookOverview.adjustWithBookEditCta", { ns: "directorNext" })}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-5">
            <dl className="grid gap-x-6 gap-y-4 rounded-xl bg-muted/20 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetaCell
                label={uiI18n.t("bookOverview.fieldGenre", { ns: "directorNext" })}
                value={novel.genreName || uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" })}
              />
              <MetaCell
                label={uiI18n.t("bookOverview.fieldPrimaryStoryMode", { ns: "directorNext" })}
                value={novel.primaryStoryModeName || uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" })}
              />
              <MetaCell
                label={uiI18n.t("bookOverview.fieldSecondaryStoryMode", { ns: "directorNext" })}
                value={novel.secondaryStoryModeName || uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" })}
              />
              <MetaCell
                label={uiI18n.t("bookOverview.fieldNarrativePov", { ns: "directorNext" })}
                value={povDisplay}
              />
              <MetaCell
                label={uiI18n.t("bookOverview.fieldEstimatedChapters", { ns: "directorNext" })}
                value={novel.estimatedChapterCount
                  ? uiI18n.t("lengthSummary.chapters", { ns: "directorNext", count: novel.estimatedChapterCount })
                  : uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" })}
              />
              <MetaCell
                label={uiI18n.t("bookOverview.fieldChapterLength", { ns: "directorNext" })}
                value={novel.defaultChapterLength
                  ? formatChapterTarget(novel.defaultChapterLength, locale, novel.writingLanguage)
                  : uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" })}
              />
              <MetaCell
                label={uiI18n.t("lengthSummary.total", { ns: "directorNext" })}
                value={totalWordsText || uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" })}
              />
              <MetaCell
                label={uiI18n.t("bookOverview.fieldVolumeCount", { ns: "directorNext" })}
                value={volumeCount > 0
                  ? uiI18n.t("bookOverview.volumesUnit", { ns: "directorNext", count: volumeCount })
                  : uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" })}
              />
              <MetaCell
                label={uiI18n.t("bookOverview.fieldWritingLanguage", { ns: "directorNext" })}
                value={languageDisplay}
              />
              <MetaCell
                label={uiI18n.t("bookOverview.fieldPromptConstraintMode", { ns: "directorNext" })}
                value={promptConstraintModeDisplay}
              />
              <MetaCell
                label={uiI18n.t("bookOverview.fieldTargetAudience", { ns: "directorNext" })}
                value={novel.targetAudience || uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" })}
                className="sm:col-span-2 lg:col-span-2"
              />
            </dl>

            {!preview ? (
              <div className="grid gap-4 rounded-xl bg-muted/20 p-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {uiI18n.t("bookOverview.styleAndRules.styleProfilesLabel", { ns: "directorNext" })}
                    </span>
                    <RouterSafeLink
                      to="/style-engine"
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      {uiI18n.t("bookOverview.styleAndRules.manageStyleCta", { ns: "directorNext" })}
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </RouterSafeLink>
                  </div>
                  {activeStyleBindings.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {activeStyleBindings.map((binding) => (
                        <span
                          key={binding.id}
                          className="rounded-md bg-background/85 px-2 py-0.5 text-xs font-medium text-foreground"
                        >
                          {binding.styleProfile?.name || binding.styleProfileId}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {uiI18n.t("bookOverview.styleAndRules.styleProfilesEmpty", { ns: "directorNext" })}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {uiI18n.t("bookOverview.styleAndRules.antiAiRulesLabel", { ns: "directorNext" })}
                    </span>
                    <RouterSafeLink
                      to="/anti-ai-rules"
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      {uiI18n.t("bookOverview.styleAndRules.manageAntiAiCta", { ns: "directorNext" })}
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </RouterSafeLink>
                  </div>
                  {effectiveAntiAi && effectiveAntiAi.effectiveRules.length > 0 ? (
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-foreground">
                        {uiI18n.t("bookOverview.styleAndRules.antiAiRulesCount", {
                          ns: "directorNext",
                          total: effectiveAntiAi.effectiveRules.length,
                          global: effectiveAntiAi.globalBaselineRules.length,
                          style: effectiveAntiAi.styleSpecificRules.length,
                        })}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {effectiveAntiAi.effectiveRules.slice(0, 4).map((item) => (
                          <span
                            key={item.rule.id}
                            className="rounded-md bg-background/85 px-2 py-0.5 text-xs text-muted-foreground"
                          >
                            {item.rule.name}
                          </span>
                        ))}
                        {effectiveAntiAi.effectiveRules.length > 4 ? (
                          <span className="px-1 py-0.5 text-xs text-muted-foreground">
                            {uiI18n.t("bookOverview.styleAndRules.antiAiRulesMore", {
                              ns: "directorNext",
                              count: effectiveAntiAi.effectiveRules.length - 4,
                            })}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {uiI18n.t("bookOverview.styleAndRules.antiAiRulesEmpty", { ns: "directorNext" })}
                    </p>
                  )}
                </div>
              </div>
            ) : null}

            <div className="space-y-4">
              {materials.description ? (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("bookOverview.fieldDescription", { ns: "directorNext" })}
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-7 text-foreground">
                    {materials.description}
                  </p>
                </div>
              ) : null}
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.fieldSellingPoint", { ns: "directorNext" })}
                </div>
                <p className="whitespace-pre-wrap text-sm leading-7 text-foreground">
                  {bookSellingPoint || uiI18n.t("bookOverview.unsetOption", { ns: "directorNext" })}
                </p>
              </div>
              {showContractSellingPoint ? (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("bookOverview.contractSellingPointLabel", { ns: "directorNext" })}
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-7 text-foreground">
                    {contractSellingPoint}
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        )}
      </section>

      {/* Section 2: Whole-Book Goal & Ending */}
      <BookGoalSection
        novelId={novel.id}
        writingLanguage={novel.writingLanguage ?? "zh-CN"}
        bookGoal={materials.bookGoal ?? null}
        endingFlavor={materials.endingFlavor ?? null}
        preview={preview}
        onHandoffToBookEdit={onHandoffToBookEdit}
      />

      {/* Section 3: Whole-Book Volume Peak & Climax Map */}
      <BookPeakMapSection
        novelId={novel.id}
        strategyPlan={book.planning?.strategyPlan ?? null}
        volumes={book.planning?.volumes}
        preview={preview}
      />

      {/* Section 4: Read-Only Whole-Book Roadmap */}
      <section className="space-y-4 border-t border-border/50 pt-6">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Compass className="size-4 text-muted-foreground" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-foreground">
              {uiI18n.t("bookOverview.sectionRoadmap", { ns: "directorNext" })}
            </h3>
            {roadmap ? (
              <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary">
                {uiI18n.t(`bookOverview.roadmapScopeMode_${roadmap.stageScopeMode}`, { ns: "directorNext" })}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {uiI18n.t("bookOverview.roadmapReadonlyHint", { ns: "directorNext" })}
          </p>
        </div>

        <BookPlanningConsistencyPanel
          key={novel.id}
          revision={book.revision}
          novelId={novel.id}
          hasVolumes={volumeCount > 0}
          preview={preview}
          onHandoffToBookEdit={onHandoffToBookEdit}
        />

        {!roadmap ? (
          <p className="rounded-xl bg-muted/20 p-4 text-xs leading-6 text-muted-foreground">
            {uiI18n.t("bookOverview.roadmapEmpty", { ns: "directorNext" })}
          </p>
        ) : (
          <div className="space-y-5">
            <dl className="grid gap-4 rounded-xl bg-muted/20 p-4 sm:grid-cols-2">
              {roadmap.bookBounds ? (
                <MetaCell
                  label={uiI18n.t("bookOverview.roadmapBookBounds", { ns: "directorNext" })}
                  value={roadmap.bookBounds}
                />
              ) : null}
              {roadmap.openingScope ? (
                <MetaCell
                  label={uiI18n.t("bookOverview.roadmapOpeningScope", { ns: "directorNext" })}
                  value={roadmap.openingScope}
                />
              ) : null}
              {roadmap.futurePossibilities.length > 0 ? (
                <div className="space-y-1">
                  <dt className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("bookOverview.roadmapFuturePossibilities", { ns: "directorNext" })}
                  </dt>
                  <dd className="flex flex-wrap gap-1.5 pt-0.5">
                    {roadmap.futurePossibilities.map((item) => (
                      <span key={item} className="rounded-md bg-background/85 px-2 py-0.5 text-xs text-foreground">
                        {item}
                      </span>
                    ))}
                  </dd>
                </div>
              ) : null}
              {roadmap.changeAxes.length > 0 ? (
                <div className="space-y-1">
                  <dt className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("bookOverview.roadmapChangeAxes", { ns: "directorNext" })}
                  </dt>
                  <dd className="flex flex-wrap gap-1.5 pt-0.5">
                    {roadmap.changeAxes.map((axis) => (
                      <span key={axis} className="rounded-md bg-background/85 px-2 py-0.5 text-xs text-muted-foreground">
                        {axis}
                      </span>
                    ))}
                  </dd>
                </div>
              ) : null}
            </dl>

            <ol className="divide-y divide-border/50">
              {roadmap.stages.map((stage, index) => {
                const isCurrent = currentStageIndex === index;
                return (
                  <li
                    key={stage.stageId || `${stage.name}-${index}`}
                    className={`py-4 ${isCurrent ? "rounded-xl bg-primary/[0.04] px-4" : ""}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium tabular-nums text-muted-foreground">
                        {uiI18n.t("bookOverview.roadmapStageBadge", { ns: "directorNext", index: index + 1 })}
                      </span>
                      <h4 className="text-sm font-semibold text-foreground">{stage.name}</h4>
                      {isCurrent ? (
                        <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                          {uiI18n.t("bookOverview.roadmapCurrentStageBadge", { ns: "directorNext" })}
                        </span>
                      ) : null}
                    </div>
                    <dl className="mt-2.5 grid gap-x-6 gap-y-2 text-xs leading-6 sm:grid-cols-2">
                      {stage.stageScope ? (
                        <div>
                          <dt className="font-medium text-muted-foreground">
                            {uiI18n.t("bookOverview.roadmapStageScope", { ns: "directorNext" })}
                          </dt>
                          <dd className="text-foreground">{stage.stageScope}</dd>
                        </div>
                      ) : null}
                      {stage.changeFocus ? (
                        <div>
                          <dt className="font-medium text-muted-foreground">
                            {uiI18n.t("bookOverview.roadmapChangeFocus", { ns: "directorNext" })}
                          </dt>
                          <dd className="text-foreground">{stage.changeFocus}</dd>
                        </div>
                      ) : null}
                      {stage.triggerAndDecision ? (
                        <div>
                          <dt className="font-medium text-muted-foreground">
                            {uiI18n.t("bookOverview.roadmapTriggerAndDecision", { ns: "directorNext" })}
                          </dt>
                          <dd className="text-foreground/90">{stage.triggerAndDecision}</dd>
                        </div>
                      ) : null}
                      {stage.costAndConsequence ? (
                        <div>
                          <dt className="font-medium text-muted-foreground">
                            {uiI18n.t("bookOverview.roadmapCostAndConsequence", { ns: "directorNext" })}
                          </dt>
                          <dd className="text-foreground/90">{stage.costAndConsequence}</dd>
                        </div>
                      ) : null}
                      {stage.exitEvidence ? (
                        <div className="sm:col-span-2">
                          <dt className="font-medium text-muted-foreground">
                            {uiI18n.t("bookOverview.roadmapExitEvidence", { ns: "directorNext" })}
                          </dt>
                          <dd className="text-foreground/90">{stage.exitEvidence}</dd>
                        </div>
                      ) : null}
                    </dl>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </section>
    </div>
  );
}

function RouterSafeLink({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: React.ReactNode;
}) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <Link to={to} className={className}>{children}</Link>;
  }
  return <a href={to} className={className}>{children}</a>;
}

function MetaCell({
  label,
  value,
  className = "",
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={`space-y-1 ${className}`}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium text-foreground">{value}</dd>
    </div>
  );
}
