import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { parseChapterScenePlan } from "@ai-novel/shared/types/chapterLengthControl";
import { getBaseCharacterList } from "@/api/character";
import { importBaseCharacterToNovel } from "@/api/novel/characters";
import { queryKeys } from "@/api/queryKeys";
import { formatNumber, i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { Button } from "@/components/ui/button";
import { assetFieldLabel } from "./presentation";
import { VolumeSummaryText } from "./reading/VolumeSummaryEmphasis";
import type { SavedReview } from "./review";
import { readableChapter, type WorkspaceBook } from "./model";
import { ReadingDisplaySettings, readingTextStyle, type ReadingDisplayPreferences } from "./reading";
import { OutlinePreparationReview } from "./OutlinePreparationReview";
import { BookPeakMapSection } from "./assets/BookPeakMapSection";
import { AssetSection, SavedFields } from "./assets/sections";

function Field({ label, value }: { label: string; value?: string | number | null }) {
  useUiTranslation("directorNext");
  return value != null && value !== "" ? (
    <section className="py-2">
      <h3 className="mb-1 text-xs font-medium text-muted-foreground">{label}</h3>
      <p className="whitespace-pre-wrap break-words text-sm leading-7 text-foreground/85">{value}</p>
    </section>
  ) : null;
}

function splitGuardrailItems(text?: string | null): string[] {
  const trimmed = text?.trim();
  if (!trimmed) return [];
  const lines = trimmed
    .split(/\r?\n/g)
    .flatMap((line) => line.split(/[；;]+/g))
    .map((item) => item.replace(/^\s*(?:[•·\-*]+|\d+[.、)）])\s*/, "").trim())
    .filter(Boolean);
  return lines.length > 1 ? lines : [trimmed];
}

function Scenes({
  value,
  targetWordCount,
}: {
  value?: string | null;
  targetWordCount?: number | null;
}) {
  useUiTranslation("directorNext");
  const [openSceneKeys, setOpenSceneKeys] = useState<Record<string, boolean>>({});
  const plan = parseChapterScenePlan(value, { targetWordCount });
  if (!plan) {
    return <Field label={uiI18n.t("sceneArrangement", { ns: "directorNext" })} value={value} />;
  }

  const sceneExtraGroups = plan.scenes.map((scene) => {
    const items: Array<{ label: string; value: string }> = [
      { label: uiI18n.t("preserveContent", { ns: "directorNext" }), value: scene.mustPreserve.join("\n") },
      { label: uiI18n.t("resistanceLabel", { ns: "directorNext" }), value: scene.resistance },
      { label: uiI18n.t("turnLabel", { ns: "directorNext" }), value: scene.turn },
      { label: uiI18n.t("emotionalShift", { ns: "directorNext" }), value: scene.emotionalShift },
      { label: uiI18n.t("readerTakeaway", { ns: "directorNext" }), value: scene.readerValue },
      { label: uiI18n.t("avoidExpansion", { ns: "directorNext" }), value: scene.forbiddenExpansion.join("\n") },
    ].filter((item) => Boolean(item.value?.trim()));
    return items;
  });
  const extraSceneKeys = plan.scenes
    .filter((_, index) => (sceneExtraGroups[index]?.length ?? 0) > 0)
    .map((scene) => scene.key);
  const hasAnyExtraDetails = extraSceneKeys.length > 0;
  const allDetailsOpen = hasAnyExtraDetails && extraSceneKeys.every((key) => Boolean(openSceneKeys[key]));

  return (
    <section className="space-y-3 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">
          <UiText namespace="directorNext" messageKey="sceneArrangementCount" values={{ length: plan.scenes.length }} />
        </h3>
        {hasAnyExtraDetails ? (
          <button
            type="button"
            onClick={() => {
              const nextOpen = !allDetailsOpen;
              const nextState: Record<string, boolean> = {};
              for (const key of extraSceneKeys) {
                nextState[key] = nextOpen;
              }
              setOpenSceneKeys(nextState);
            }}
            className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {uiI18n.t(allDetailsOpen ? "reviewCollapseAllScenes" : "reviewExpandAllScenes", { ns: "directorNext" })}
          </button>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-3 [@container_(min-width:52rem)]:grid-cols-2">
        {plan.scenes.map((scene, index) => {
          const extraItems = sceneExtraGroups[index] ?? [];
          const hasStateShift = Boolean(scene.entryState?.trim() || scene.exitState?.trim());
          return (
            <section
              key={scene.key}
              className="flex min-w-0 flex-col gap-3 rounded-xl bg-muted/25 p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                  <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 px-1.5 text-xs font-semibold tabular-nums text-primary">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <h4 title={scene.title} className="min-w-0 break-words text-sm font-semibold leading-6 text-foreground">
                    {scene.title}
                  </h4>
                </div>
                {scene.targetWordCount ? (
                  <span className="shrink-0 rounded-full bg-background/80 px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                    {uiI18n.t("reviewSceneWordCount", {
                      ns: "directorNext",
                      value: formatNumber(scene.targetWordCount),
                    })}
                  </span>
                ) : null}
              </div>

              {scene.purpose ? (
                <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground/90">
                  {scene.purpose}
                </p>
              ) : null}

              {scene.mustAdvance.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    {uiI18n.t("mustAdvance", { ns: "directorNext" })}
                  </div>
                  <ul className="space-y-1 text-xs leading-5 text-foreground/85">
                    {scene.mustAdvance.map((item, itemIndex) => (
                      <li key={itemIndex} className="flex items-start gap-2">
                        <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                        <span className="min-w-0 break-words">{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {hasStateShift ? (
                <div className="grid grid-cols-1 gap-2 rounded-lg bg-background/70 px-3 py-2.5 text-xs leading-5 sm:grid-cols-2">
                  {scene.entryState ? (
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-muted-foreground">
                        {uiI18n.t("entryStateLabel", { ns: "directorNext" })}
                      </div>
                      <p className="mt-0.5 break-words text-foreground/85">{scene.entryState}</p>
                    </div>
                  ) : null}
                  {scene.exitState ? (
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-muted-foreground">
                        {uiI18n.t("exitStateLabel", { ns: "directorNext" })}
                      </div>
                      <p className="mt-0.5 break-words text-foreground/85">{scene.exitState}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {extraItems.length > 0 ? (
                <details
                  open={Boolean(openSceneKeys[scene.key])}
                  onToggle={(event) => {
                    const isOpen = event.currentTarget.open;
                    setOpenSceneKeys((prev) => (prev[scene.key] === isOpen ? prev : { ...prev, [scene.key]: isOpen }));
                  }}
                  className="group/scene mt-auto border-t border-border/35 pt-2.5"
                >
                  <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
                    <ChevronRight
                      aria-hidden="true"
                      className="size-3.5 shrink-0 transition-transform duration-150 group-open/scene:rotate-90"
                    />
                    <span>
                      {uiI18n.t("reviewSceneDetailsToggle", {
                        ns: "directorNext",
                        count: extraItems.length,
                      })}
                    </span>
                  </summary>
                  <dl className="mt-2.5 space-y-2 text-xs leading-5">
                    {extraItems.map((item) => (
                      <div key={item.label} className="min-w-0">
                        <dt className="font-medium text-muted-foreground">{item.label}</dt>
                        <dd className="mt-0.5 whitespace-pre-wrap break-words text-foreground/85">{item.value}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              ) : null}
            </section>
          );
        })}
      </div>
    </section>
  );
}

function ChapterTaskReviewBlock({
  heading,
  open,
  onToggle,
  purpose,
  summary,
  exclusiveEvent,
  endingState,
  taskSheet,
  targetWordCount,
  mustAvoid,
  sceneCards,
  styleContract,
}: {
  heading: ReactNode;
  open: boolean;
  onToggle: (nextOpen: boolean) => void;
  purpose?: string | null;
  summary?: string | null;
  exclusiveEvent?: string | null;
  endingState?: string | null;
  taskSheet?: string | null;
  targetWordCount?: number | null;
  mustAvoid?: string | null;
  sceneCards?: string | null;
  styleContract?: string | null;
}) {
  useUiTranslation("directorNext");
  const parsedScenes = parseChapterScenePlan(sceneCards, { targetWordCount });
  const sceneCount = parsedScenes?.scenes.length ?? 0;
  const avoidItems = splitGuardrailItems(mustAvoid);
  const hasGoalBlock = Boolean(purpose?.trim() || summary?.trim() || exclusiveEvent?.trim() || endingState?.trim());
  const hasRightRail = avoidItems.length > 0 || Boolean(styleContract?.trim());

  return (
    <details
      open={open}
      onToggle={(event) => {
        const nextOpen = event.currentTarget.open;
        if (nextOpen !== open) {
          onToggle(nextOpen);
        }
      }}
      className="group border-t border-border/45 py-4 first:border-t-0 first:pt-1"
    >
      <summary className="flex -mx-2 cursor-pointer list-none flex-wrap items-center gap-2 rounded-lg px-2 py-2 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-90"
        />
        <span className="text-lg font-semibold text-foreground">{heading}</span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {targetWordCount ? (
            <span className="inline-flex items-center rounded-full bg-muted/65 px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              {uiI18n.t("reviewTargetWordCountBadge", {
                ns: "directorNext",
                value: formatNumber(targetWordCount),
              })}
            </span>
          ) : null}
          {sceneCount > 0 ? (
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium tabular-nums text-primary">
              {uiI18n.t("reviewSceneCountBadge", {
                ns: "directorNext",
                value: formatNumber(sceneCount),
              })}
            </span>
          ) : null}
        </div>
      </summary>

      <div className="mt-4 space-y-5">
        {hasGoalBlock ? (
          <SavedFields
            labelFor={assetFieldLabel}
            lead
            fields={[
              ["plotGoal", purpose],
              ["chapterSummary", summary],
              ["coreEvent", exclusiveEvent],
              ["endingStateLabel", endingState],
            ]}
          />
        ) : null}

        {taskSheet?.trim() || hasRightRail ? (
          <div
            className={
              taskSheet?.trim() && hasRightRail
                ? "grid grid-cols-1 gap-3 [@container_(min-width:48rem)]:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]"
                : "space-y-3"
            }
          >
            {taskSheet?.trim() ? (
              <section className="min-w-0 rounded-xl bg-muted/25 p-4">
                <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">
                  {uiI18n.t("chapterTaskLabel", { ns: "directorNext" })}
                </h3>
                <p className="whitespace-pre-wrap break-words text-sm leading-7 text-foreground/90">
                  {taskSheet}
                </p>
              </section>
            ) : null}

            {hasRightRail ? (
              <div className="min-w-0 space-y-3">
                {avoidItems.length > 0 ? (
                  <section className="rounded-xl bg-amber-500/[0.08] p-4">
                    <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
                      <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{uiI18n.t("avoidLabel", { ns: "directorNext" })}</span>
                    </h3>
                    {avoidItems.length > 1 ? (
                      <ul className="space-y-1.5 text-sm leading-6 text-foreground/85">
                        {avoidItems.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500/75" aria-hidden="true" />
                            <span className="min-w-0 break-words">{item}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground/85">
                        {avoidItems[0]}
                      </p>
                    )}
                  </section>
                ) : null}

                {styleContract?.trim() ? (
                  <section className="rounded-xl bg-muted/20 p-4">
                    <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">
                      {uiI18n.t("writingConventions", { ns: "directorNext" })}
                    </h3>
                    <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground/85">
                      {styleContract}
                    </p>
                  </section>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <Scenes value={sceneCards} targetWordCount={targetWordCount} />
      </div>
    </details>
  );
}

function BaseCharacterImportStrip({ book }: { book: WorkspaceBook }) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const [importingId, setImportingId] = useState<string | null>(null);
  const baseCharactersQuery = useQuery({
    queryKey: queryKeys.baseCharacters.all,
    queryFn: () => getBaseCharacterList(),
  });
  const baseCharacters = baseCharactersQuery.data?.data ?? [];
  const importMutation = useMutation({
    mutationFn: async (baseCharacterId: string) => {
      setImportingId(baseCharacterId);
      return importBaseCharacterToNovel(book.novel.id, { baseCharacterId, mode: "prototype", overrides: {} });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", book.novel.id] });
    },
    onSettled: () => {
      setImportingId(null);
    },
  });

  if (baseCharactersQuery.isLoading || baseCharacters.length === 0) {
    return null;
  }
  const importedBaseIds = new Set(
    book.materials.characters
      .map((person) => person.baseCharacterId)
      .filter((id): id is string => Boolean(id)),
  );

  return (
    <section className="mt-5 space-y-3 border-t border-border/45 pt-5">
      <div>
        <h3 className="text-sm font-semibold text-foreground">
          {uiI18n.t("importBaseCharacterSectionTitle", { ns: "directorNext" })}
        </h3>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {uiI18n.t("importBaseCharacterSectionHint", { ns: "directorNext" })}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-2.5 [@container_(min-width:52rem)]:grid-cols-2">
        {baseCharacters.map((item) => {
          const alreadyInBook = importedBaseIds.has(item.id);
          const isImporting = importingId === item.id && importMutation.isPending;
          return (
            <div key={item.id} className="flex items-start justify-between gap-3 rounded-xl bg-muted/20 p-3.5">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-foreground">{item.name}</span>
                  {item.role ? (
                    <span className="rounded-full bg-background/80 px-2 py-0.5 text-[11px] text-muted-foreground">
                      {item.role}
                    </span>
                  ) : null}
                </div>
                {item.personality ? (
                  <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">{item.personality}</p>
                ) : null}
              </div>
              {alreadyInBook ? (
                <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                  {uiI18n.t("baseCharacterAlreadyInBook", { ns: "directorNext" })}
                </span>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={importMutation.isPending}
                  onClick={() => importMutation.mutate(item.id)}
                >
                  {isImporting
                    ? uiI18n.t("importingBaseCharacter", { ns: "directorNext" })
                    : uiI18n.t("importBaseCharacterAction", { ns: "directorNext" })}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {importMutation.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {importMutation.error instanceof Error ? importMutation.error.message : String(importMutation.error)}
        </p>
      ) : null}
    </section>
  );
}

export function ReviewDetail({
  book,
  review,
  readingDisplay,
  onReadingDisplayChange,
  onOpenChapter,
  onEditChapter,
  onOpenStageSummary,
  onOpenBookEdit,
}: {
  book: WorkspaceBook;
  review: SavedReview;
  readingDisplay: ReadingDisplayPreferences;
  onReadingDisplayChange: (next: ReadingDisplayPreferences) => void;
  onOpenChapter?: (chapterId: string) => void;
  onEditChapter?: (chapterId: string) => void;
  onOpenStageSummary?: () => void;
  onOpenBookEdit?: () => void;
}) {
  useUiTranslation("directorNext");
  const reviewPlans = review.plans ?? (review.plan ? [review.plan] : []);
  const reviewChapterBlockIds = [
    ...reviewPlans.map((chapter) => chapter.id),
    ...(review.executions ?? []).map((execution) => execution.id),
  ];
  const [collapsedChapterIds, setCollapsedChapterIds] = useState<Record<string, boolean>>({});
  const allChaptersOpen = reviewChapterBlockIds.length > 0
    && reviewChapterBlockIds.every((id) => !collapsedChapterIds[id]);
  const latest = onOpenChapter && !review.chapters?.length
    ? book.chapters.filter(readableChapter).sort((a, b) => b.order - a.order)[0]
    : undefined;
  const isProseReview = Boolean(review.chapters?.length);

  return (
    <article
      className={
        isProseReview
          ? "mx-auto max-w-[48rem] px-2 pb-10 sm:px-6"
          : "min-w-0 px-2 pb-10 [container-type:inline-size] sm:px-6"
      }
      aria-label={uiI18n.t("stageCreationResult", { ns: "directorNext" })}
    >
      <p className="mb-2 text-xs text-muted-foreground">
        {uiI18n.t("viewStageResults", { ns: "directorNext" })}
      </p>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold">{localizeMessage(review.labelUiMessage, review.label)}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {reviewChapterBlockIds.length > 1 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                if (allChaptersOpen) {
                  const next: Record<string, boolean> = {};
                  for (const id of reviewChapterBlockIds) {
                    next[id] = true;
                  }
                  setCollapsedChapterIds(next);
                } else {
                  setCollapsedChapterIds({});
                }
              }}
            >
              {uiI18n.t(allChaptersOpen ? "reviewCollapseAllChapters" : "reviewExpandAllChapters", { ns: "directorNext" })}
            </Button>
          ) : null}
          {latest ? (
            <Button size="sm" variant="outline" onClick={() => onOpenChapter?.(latest.id)}>
              <UiText namespace="directorNext" messageKey="assetsReadTheLatestManuscriptChapter" values={{ order: latest.order }} />
            </Button>
          ) : null}
        </div>
        {review.chapters?.length ? (
          <div className="flex flex-wrap items-center gap-2">
            {onOpenStageSummary ? (
              <Button size="sm" variant="ghost" onClick={onOpenStageSummary}>
                {uiI18n.t("batchStageSummary.headerButton", { ns: "directorNext" })}
              </Button>
            ) : null}
            {onOpenBookEdit ? (
              <Button size="sm" variant="ghost" onClick={onOpenBookEdit}>
                {uiI18n.t("bookEditAgentButton", { ns: "directorNext" })}
              </Button>
            ) : null}
            <ReadingDisplaySettings
              preferences={readingDisplay}
              onChange={onReadingDisplayChange}
              previewText={review.chapters[0].content}
            />
          </div>
        ) : null}
      </div>

      {review.chapters && review.chapters.length > 1 ? (
        <nav
          aria-label={uiI18n.t("reviewBatchChapterJumpNav", { ns: "directorNext" })}
          className="mb-4 flex flex-wrap items-center gap-2"
        >
          {review.chapters.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => {
                document.getElementById(`review-batch-chapter-${row.id}`)?.scrollIntoView({
                  behavior: "smooth",
                  block: "start",
                });
              }}
              className="rounded-full bg-muted/50 px-3 py-1 text-xs font-medium text-foreground/85 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <UiText namespace="directorNext" messageKey="chapterHeading" values={{ order: row.order, title: row.title }} />
            </button>
          ))}
        </nav>
      ) : null}

      {review.error ? (
        <p role="alert" className="text-sm text-destructive">
          {localizeMessage(review.errorUiMessage, review.error)}
        </p>
      ) : review.notice ? (
        <p role="status" className="text-sm leading-6 text-muted-foreground">
          {localizeMessage(review.noticeUiMessage, review.notice)}
        </p>
      ) : (
        <>
          <OutlinePreparationReview book={book} review={review} />

          {reviewPlans.map((chapter) => (
            <ChapterTaskReviewBlock
              key={chapter.id}
              open={!collapsedChapterIds[chapter.id]}
              onToggle={(nextOpen) => setCollapsedChapterIds((prev) => ({ ...prev, [chapter.id]: !nextOpen }))}
              heading={
                <UiText
                  namespace="directorNext"
                  messageKey="chapterPlanHeading"
                  values={{ chapterOrder: chapter.chapterOrder, title: chapter.title }}
                />
              }
              purpose={chapter.purpose}
              summary={chapter.summary}
              exclusiveEvent={chapter.exclusiveEvent}
              endingState={chapter.endingState}
              taskSheet={chapter.taskSheet}
              targetWordCount={chapter.targetWordCount}
              mustAvoid={chapter.mustAvoid}
              sceneCards={chapter.sceneCards}
              styleContract={chapter.styleContract}
            />
          ))}

          {review.executions?.map((execution) => (
            <ChapterTaskReviewBlock
              key={execution.id}
              open={!collapsedChapterIds[execution.id]}
              onToggle={(nextOpen) => setCollapsedChapterIds((prev) => ({ ...prev, [execution.id]: !nextOpen }))}
              heading={
                <UiText
                  namespace="directorNext"
                  messageKey="chapterHeading"
                  values={{ order: execution.order, title: execution.title }}
                />
              }
              taskSheet={execution.taskSheet}
              targetWordCount={execution.targetWordCount}
              mustAvoid={execution.mustAvoid}
              sceneCards={execution.sceneCards}
            />
          ))}

          {review.type === "character_cast" ? (
            <>
              <div className="grid grid-cols-1 gap-3 [@container_(min-width:52rem)]:grid-cols-2">
                {book.materials.characters.map((person) => (
                  <section key={person.id} className="rounded-xl bg-muted/25 p-4">
                    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-base font-semibold text-foreground">{person.name}</h3>
                      {person.role ? (
                        <span className="rounded-full bg-background/80 px-2.5 py-0.5 text-xs text-muted-foreground">
                          {person.role}
                        </span>
                      ) : null}
                    </div>
                    <Field label={uiI18n.t("personalityTraits", { ns: "directorNext" })} value={person.personality} />
                    <Field label={uiI18n.t("storyFunctionLabel", { ns: "directorNext" })} value={person.storyFunction} />
                    <Field label={uiI18n.t("actionGoals", { ns: "directorNext" })} value={person.currentGoal} />
                  </section>
                ))}
              </div>
              <BaseCharacterImportStrip book={book} />
            </>
          ) : null}

          {review.type === "volume_strategy" ? (
            <>
              {book.planning?.strategyPlan ? (
                <AssetSection title={uiI18n.t("assetsBookProgression", { ns: "directorNext" })} open={!book.planning.volumes.length}>
                  <SavedFields
                    labelFor={assetFieldLabel}
                    fields={[
                      ["readerPayoffProgression", book.planning.strategyPlan.readerRewardLadder],
                      ["conflictProgression", book.planning.strategyPlan.escalationLadder],
                      ["midSectionChanges", book.planning.strategyPlan.midpointShift],
                      ["planningNotes", book.planning.strategyPlan.notes],
                    ]}
                  />
                </AssetSection>
              ) : null}
              {book.planning?.strategyPlan || book.planning?.volumes.length ? (
                <BookPeakMapSection
                  novelId={book.novel.id}
                  strategyPlan={book.planning?.strategyPlan ?? null}
                  volumes={book.planning?.volumes}
                  compact
                />
              ) : null}
              {book.planning?.volumes.map((volume) => (
                <section key={volume.id} className="border-t border-border/40 py-4">
                  <h3 className="mb-3 text-xl font-semibold">{volume.title}</h3>
                  <SavedFields
                    labelFor={assetFieldLabel}
                    lead
                    fields={[
                      ["discussionVolumeSummary", volume.summary, <VolumeSummaryText id={volume.id} text={volume.summary} />],
                      ["discussionReaderPromise", volume.mainPromise],
                      ["primaryPressure", volume.primaryPressureSource],
                    ]}
                  />
                  <AssetSection title={uiI18n.t("assetsVolumeProgressionAndResolution", { ns: "directorNext" })}>
                    <SavedFields
                      labelFor={assetFieldLabel}
                      fields={[
                        ["openingHook", volume.openingHook],
                        ["volumeHighlights", volume.coreSellingPoint],
                        ["progressionMethod", volume.escalationMode],
                        ["protagonistChange", volume.protagonistChange],
                        ["midSectionRisks", volume.midVolumeRisk],
                        ["discussionVolumeClimax", volume.climax],
                        ["volumePayoff", volume.payoffType],
                        ["discussionNextVolumeHook", volume.nextVolumeHook],
                        ["freshStart", volume.resetPoint],
                        ["pendingPayoffs", volume.openPayoffs?.join("\n")],
                      ]}
                    />
                  </AssetSection>
                </section>
              ))}
            </>
          ) : null}

          {review.chapters?.map((row) => (
            <section
              key={row.id}
              id={`review-batch-chapter-${row.id}`}
              className="scroll-mt-4 border-t border-border/40 py-5"
            >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-lg font-medium">
                  <UiText namespace="directorNext" messageKey="chapterHeading" values={{ order: row.order, title: row.title }} />
                </h3>
                {onEditChapter ? (
                  <Button size="sm" variant="outline" onClick={() => onEditChapter(row.id)}>
                    {uiI18n.t("editManuscript", { ns: "directorNext" })}
                  </Button>
                ) : null}
              </div>
              <p
                className="whitespace-pre-wrap break-words leading-[2.15] tracking-wide text-foreground/90"
                style={readingTextStyle(readingDisplay)}
              >
                {row.content}
              </p>
            </section>
          ))}
        </>
      )}
    </article>
  );
}
