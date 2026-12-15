import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, AlertTriangle } from "lucide-react";
import type {
  ProductionFlowChapterOption,
  ProductionFlowNodeState,
} from "@ai-novel/shared/types/director/productionFlow";
import { parseChapterScenePlan } from "@ai-novel/shared/types/chapterLengthControl";
import { hasChapterProse, isChapterContentUnloaded } from "@ai-novel/shared/types/director/workspaceStatus";
import { getDirectorWorkspaceChapter } from "@/api/directorNext";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import type { Selection, WorkspaceBook } from "../../model";

function PreviewBlock({ label, value }: { label: string; value?: string | null }) {
  if (!value?.trim()) return null;
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground/90">{value}</p>
    </div>
  );
}

export function ProductionFlowOutputTab({
  stepId,
  book,
  nodeState,
  selectedChapter,
  onSelectAsset,
  onEditChapter,
}: {
  stepId: string;
  book: WorkspaceBook;
  nodeState: ProductionFlowNodeState;
  selectedChapter: ProductionFlowChapterOption | null;
  onSelectAsset: (selection: Selection) => void;
  onEditChapter?: (chapterId: string) => void;
}) {
  useUiTranslation("directorNext");
  const { materials, planning } = book;
  const chapter = selectedChapter?.chapterId
    ? book.chapters.find(row => row.id === selectedChapter.chapterId) ?? null
    : null;
  const chapterNeedsProse = Boolean(
    chapter
    && isChapterContentUnloaded(chapter)
    && book.novel.id
    && book.novel.id !== "preview",
  );
  const chapterProseQuery = useQuery({
    queryKey: ["director-workspace-chapter-prose", book.novel.id, chapter?.id ?? ""],
    queryFn: ({ signal }) => getDirectorWorkspaceChapter(book.novel.id, chapter!.id, signal),
    enabled: chapterNeedsProse,
    retry: false,
  });
  const plan = selectedChapter
    ? planning?.volumes.flatMap(vol => vol.chapters).find(item =>
      (selectedChapter.planId && item.id === selectedChapter.planId) || item.chapterOrder === selectedChapter.order,
    ) ?? null
    : null;
  const executionFromWorkspace = chapter
    ? book.executionPlans?.find(item => item.id === chapter.id) ?? null
    : null;
  const execution = executionFromWorkspace ?? (chapter && chapterProseQuery.data?.data?.executionPlan
    ? {
      id: chapter.id,
      order: chapter.order,
      title: chapter.title,
      ...chapterProseQuery.data.data.executionPlan,
    }
    : null);

  // Stage 1: Opening
  if (["idea", "inspiration", "directions", "new-directions", "candidates", "titles", "discuss", "retitle", "choose"].includes(stepId)) {
    return (
      <div className="space-y-4">
        <PreviewBlock label={uiI18n.t("productionFlowBookTitle", { ns: "directorNext" })} value={book.novel.title} />
        <PreviewBlock label={uiI18n.t("assetsStorySynopsis", { ns: "directorNext" })} value={materials.description || book.continuationStoryInput} />
        <PreviewBlock label={uiI18n.t("assetsCoreAppeal", { ns: "directorNext" })} value={materials.story.coreSellingPoint} />
        <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "story" })}>
          {uiI18n.t("productionFlowOpenStoryAsset", { ns: "directorNext" })}
          <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  // Stage 2: Story & Contract
  if (stepId === "story" || stepId === "contract") {
    const { story } = materials;
    const hasContent = Boolean(story.coreSellingPoint || story.readingPromise || story.escalationLadder || story.absoluteRedLines?.length);
    if (!hasContent) {
      return <p className="text-sm text-muted-foreground">{uiI18n.t("productionFlowNoOutputYet", { ns: "directorNext" })}</p>;
    }
    return (
      <div className="space-y-4">
        <PreviewBlock label={uiI18n.t("assetsCoreAppeal", { ns: "directorNext" })} value={story.coreSellingPoint} />
        <PreviewBlock label={uiI18n.t("discussionReaderPromise", { ns: "directorNext" })} value={story.readingPromise} />
        <PreviewBlock label={uiI18n.t("assetsHowConflictEscalates", { ns: "directorNext" })} value={story.escalationLadder} />
        {story.absoluteRedLines?.length ? (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">{uiI18n.t("creationBoundaries", { ns: "directorNext" })}</p>
            <ul className="list-disc space-y-1 pl-4 text-sm leading-6 text-foreground/90">
              {story.absoluteRedLines.slice(0, 5).map((item, idx) => <li key={idx}>{item}</li>)}
            </ul>
          </div>
        ) : null}
        <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "story" })}>
          {uiI18n.t("productionFlowOpenStoryAsset", { ns: "directorNext" })}
          <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  // Stage 2: World
  if (stepId === "world" || stepId === "reuse-world") {
    const world = materials.world;
    if (!world) {
      return <p className="text-sm text-muted-foreground">{nodeState.statusReason || uiI18n.t("noWorldSettings", { ns: "directorNext" })}</p>;
    }
    const rulesCount = world.structure?.rules.axioms.length ?? 0;
    const forcesCount = world.structure?.forces.length ?? 0;
    const locationsCount = world.structure?.locations.length ?? 0;
    return (
      <div className="space-y-4">
        <PreviewBlock label={uiI18n.t("storyWorldSetting", { ns: "directorNext" })} value={world.name} />
        <PreviewBlock label={uiI18n.t("assetsWorldOverview", { ns: "directorNext" })} value={world.summary} />
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg bg-muted/40 px-2.5 py-2">
            <p className="text-[11px] text-muted-foreground">{uiI18n.t("worldMetricRules", { ns: "directorNext" })}</p>
            <p className="mt-0.5 text-base font-semibold tabular-nums">{rulesCount}</p>
          </div>
          <div className="rounded-lg bg-muted/40 px-2.5 py-2">
            <p className="text-[11px] text-muted-foreground">{uiI18n.t("worldMetricForces", { ns: "directorNext" })}</p>
            <p className="mt-0.5 text-base font-semibold tabular-nums">{forcesCount}</p>
          </div>
          <div className="rounded-lg bg-muted/40 px-2.5 py-2">
            <p className="text-[11px] text-muted-foreground">{uiI18n.t("worldMetricLocations", { ns: "directorNext" })}</p>
            <p className="mt-0.5 text-base font-semibold tabular-nums">{locationsCount}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "world" })}>
            {uiI18n.t("productionFlowOpenWorldAsset", { ns: "directorNext" })}
            <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onSelectAsset({ kind: "world_map" })}>
            {uiI18n.t("worldMap", { ns: "directorNext" })}
          </Button>
        </div>
      </div>
    );
  }

  // Stage 2: Cast
  if (stepId === "cast" || stepId === "cast-discussion") {
    if (!materials.characters.length) {
      return <p className="text-sm text-muted-foreground">{uiI18n.t("productionFlowNoOutputYet", { ns: "directorNext" })}</p>;
    }
    return (
      <div className="space-y-4">
        <div className="space-y-2">
          {materials.characters.slice(0, 8).map(person => (
            <button
              key={person.id}
              type="button"
              onClick={() => onSelectAsset({ kind: "character", id: person.id })}
              className="flex w-full items-start justify-between gap-2 rounded-lg bg-muted/35 px-3 py-2 text-left transition-colors hover:bg-muted/65"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{person.name}</p>
                {person.storyFunction || person.role ? (
                  <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                    {person.storyFunction || person.role}
                  </p>
                ) : null}
              </div>
              <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "characters" })}>
            {uiI18n.t("productionFlowOpenCastAsset", { ns: "directorNext" })}
            <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onSelectAsset({ kind: "character_graph" })}>
            {uiI18n.t("characterGraph", { ns: "directorNext" })}
          </Button>
        </div>
      </div>
    );
  }

  // Stage 3: Volumes & Beats & Chapter List
  if (["strategy", "critique", "skeleton", "volume-discussion", "beats", "chapter-list"].includes(stepId)) {
    const volumes = planning?.volumes ?? [];
    if (!volumes.length) {
      return <p className="text-sm text-muted-foreground">{uiI18n.t("productionFlowNoOutputYet", { ns: "directorNext" })}</p>;
    }
    if (stepId === "beats") {
      const allBeats = planning?.beatSheets.flatMap(sheet =>
        sheet.beats.map(beat => ({ volumeId: sheet.volumeId, beat })),
      ) ?? [];
      return (
        <div className="space-y-3">
          {allBeats.length ? allBeats.slice(0, 8).map(({ volumeId, beat }) => (
            <button
              key={`${volumeId}:${beat.key}`}
              type="button"
              onClick={() => onSelectAsset({ kind: "beat", id: beat.key, volumeId })}
              className="flex w-full items-start justify-between gap-2 rounded-lg bg-muted/35 px-3 py-2 text-left transition-colors hover:bg-muted/65"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{beat.title || beat.label}</p>
                {beat.summary ? <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{beat.summary}</p> : null}
              </div>
              <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          )) : <p className="text-sm text-muted-foreground">{uiI18n.t("beatsPendingPlanning", { ns: "directorNext" })}</p>}
          <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "volumes" })}>
            {uiI18n.t("productionFlowOpenVolumesAsset", { ns: "directorNext" })}
            <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
          </Button>
        </div>
      );
    }
    if (stepId === "chapter-list") {
      const plans = volumes.flatMap(vol => vol.chapters);
      return (
        <div className="space-y-3">
          {plans.length ? (
            <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {plans.slice(0, 20).map(item => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectAsset({ kind: "plan", id: item.id })}
                  className="flex w-full items-center justify-between gap-2 rounded-lg bg-muted/30 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted/65"
                >
                  <span className="truncate font-medium text-foreground">
                    {uiI18n.t("chapterPlanHeading", { ns: "directorNext", chapterOrder: item.chapterOrder, title: item.title })}
                  </span>
                  <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : <p className="text-sm text-muted-foreground">{uiI18n.t("noChapterPlans", { ns: "directorNext" })}</p>}
          <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "volumes" })}>
            {uiI18n.t("productionFlowOpenVolumesAsset", { ns: "directorNext" })}
            <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
          </Button>
        </div>
      );
    }
    return (
      <div className="space-y-3">
        {volumes.map(volume => (
          <button
            key={volume.id}
            type="button"
            onClick={() => onSelectAsset({ kind: "volume", id: volume.id })}
            className="flex w-full flex-col gap-1 rounded-lg bg-muted/35 px-3 py-2.5 text-left transition-colors hover:bg-muted/65"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-medium text-foreground">{volume.title}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {uiI18n.t("navigationChapters8f2af5", { ns: "directorNext", count: volume.chapters.length })}
              </span>
            </div>
            {volume.summary ? <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">{volume.summary}</p> : null}
          </button>
        ))}
        <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "volumes" })}>
          {uiI18n.t("productionFlowOpenVolumesAsset", { ns: "directorNext" })}
          <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  // Stage 4: Chapter Preparation
  if (["mission", "check-mission", "chapter-discussion", "sync", "materials"].includes(stepId)) {
    const taskSheet = execution?.taskSheet || plan?.taskSheet;
    const rawScenes = execution?.sceneCards || plan?.sceneCards;
    const targetWords = execution?.targetWordCount ?? plan?.targetWordCount;
    const parsedScenes = rawScenes ? parseChapterScenePlan(rawScenes, { targetWordCount: targetWords }) : null;
    if (!plan && !execution) {
      return <p className="text-sm text-muted-foreground">{uiI18n.t("productionFlowNoOutputYet", { ns: "directorNext" })}</p>;
    }
    return (
      <div className="space-y-4">
        {selectedChapter ? (
          <p className="text-xs font-medium text-muted-foreground">
            {uiI18n.t("chapterPlanHeading", { ns: "directorNext", chapterOrder: selectedChapter.order, title: selectedChapter.title })}
          </p>
        ) : null}
        <PreviewBlock label={uiI18n.t("chapterTaskLabel", { ns: "directorNext" })} value={taskSheet} />
        <PreviewBlock label={uiI18n.t("avoidLabel", { ns: "directorNext" })} value={execution?.mustAvoid || plan?.mustAvoid} />
        {parsedScenes?.scenes.length ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">
              {uiI18n.t("sceneArrangementCount", { ns: "directorNext", length: parsedScenes.scenes.length })}
            </p>
            <div className="space-y-1.5">
              {parsedScenes.scenes.map((scene, idx) => (
                <div key={scene.key} className="rounded-lg bg-muted/35 px-3 py-2 text-xs">
                  <p className="font-medium text-foreground">{idx + 1}. {scene.title}</p>
                  {scene.purpose ? <p className="mt-0.5 text-muted-foreground">{scene.purpose}</p> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {chapter ? (
            <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "chapter", id: chapter.id })}>
              {uiI18n.t("productionFlowOpenChapterReader", { ns: "directorNext" })}
              <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
            </Button>
          ) : plan ? (
            <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "plan", id: plan.id })}>
              {uiI18n.t("productionFlowOpenChapterPlan", { ns: "directorNext" })}
              <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  // Stage 5: Writing & Final
  if (stepId === "finish" || stepId === "final-inspection") {
    const writtenCount = book.chapters.filter(hasChapterProse).length;
    return (
      <div className="space-y-4">
        <div className="rounded-lg bg-muted/35 px-3.5 py-3 text-sm">
          <p className="font-medium text-foreground">
            {nodeState.outputSummary || uiI18n.t("navigationChapters8f2af5", { ns: "directorNext", count: writtenCount })}
          </p>
        </div>
        {chapter ? (
          <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "chapter", id: chapter.id })}>
            {uiI18n.t("productionFlowOpenChapterReader", { ns: "directorNext" })}
            <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    );
  }

  // Chapter prose & quality steps
  if (!chapter || !hasChapterProse(chapter)) {
    return <p className="text-sm text-muted-foreground">{uiI18n.t("productionFlowNoChapterProseYet", { ns: "directorNext" })}</p>;
  }
  const resolvedContent = chapter.content ?? chapterProseQuery.data?.data?.content ?? null;
  const trimmedContent = resolvedContent?.trim() ?? "";
  const snippet = trimmedContent.slice(0, 420);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate font-medium text-foreground">
          {uiI18n.t("chapterHeading", { ns: "directorNext", order: chapter.order, title: chapter.title })}
        </span>
        <span className="shrink-0 tabular-nums">{chapter.wordCount}</span>
      </div>
      {chapter.qualityDebt ? (
        <div className="flex items-start gap-2 rounded-lg bg-warning/12 px-3 py-2.5 text-xs text-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <p className="font-medium">{uiI18n.t("manuscriptSavedPendingReview", { ns: "directorNext" })}</p>
            <p className="text-muted-foreground">{chapter.qualityDebt.reason}</p>
          </div>
        </div>
      ) : null}
      <div className="rounded-lg bg-muted/30 px-3.5 py-3">
        <p className="whitespace-pre-wrap break-words text-sm leading-7 text-foreground/90">
          {trimmedContent
            ? `${snippet}${trimmedContent.length > 420 ? "…" : ""}`
            : uiI18n.t("editorSession.loadingChapterProse", { ns: "directorNext" })}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => onSelectAsset({ kind: "chapter", id: chapter.id })}>
          {uiI18n.t("productionFlowOpenChapterReader", { ns: "directorNext" })}
          <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
        </Button>
        {onEditChapter ? (
          <Button size="sm" variant="ghost" onClick={() => onEditChapter(chapter.id)}>
            {uiI18n.t("chapterAiReviewAction", { ns: "directorNext" })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
