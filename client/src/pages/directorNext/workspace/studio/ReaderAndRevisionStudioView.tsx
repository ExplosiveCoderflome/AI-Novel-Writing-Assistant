import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  BookMarked,
  BookOpenCheck,
  ChevronDown,
  ChevronUp,
  GitBranch,
  ShieldCheck,
  SlidersHorizontal,
  Wand2,
} from "lucide-react";
import type { BookGoalChangeImpactPreview } from "@ai-novel/shared/types/novel";
import { getNovelConfirmedUnderstanding, previewNovelGoalChangeImpact } from "@/api/novel";
import { toast } from "@/components/ui/toast";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { readableChapter, type WorkspaceBook } from "../model";
import type { DirectorEditorRevisionFocus, DirectorEditorRevisionQueueItem } from "../editing/DirectorChapterEditor";
import { WorkspaceSurface } from "../WorkspaceSurface";
import { BookConsensusBar } from "./BookConsensusBar";
import { ReaderCurveSection, type ReaderQuoteLocateRequest } from "./ReaderCurveSection";
import { SecondDraftSection } from "./SecondDraftSection";
import { AuthorPreferenceSection } from "./AuthorPreferenceSection";
import { StoryBranchingSection } from "./StoryBranchingSection";
import { ManuscriptReviewPanel } from "./ManuscriptReviewPanel";
import { BookLearningSection } from "./BookLearningSection";
import { loadStudioViewState, saveStudioViewState, type StudioTabKey } from "./studioLocalCache";

type StudioTab = StudioTabKey;

interface ReaderAndRevisionStudioViewProps {
  book: WorkspaceBook;
  preview?: boolean;
  onHandoffToBookEdit?: (prompt: string) => void;
  onLocateQuote?: (request: ReaderQuoteLocateRequest) => void;
  onInspectChapterInProse?: (
    chapterId: string,
    tab: "reader" | "second_draft",
    quote?: string,
    occurrenceIndex?: number,
  ) => void;
  onOpenChapterDeepEdit?: (
    chapterId: string,
    revisionFocus?: DirectorEditorRevisionFocus | null,
    queue?: DirectorEditorRevisionQueueItem[],
    queueIndex?: number,
  ) => void;
  onChapterContentUpdated?: () => Promise<void> | void;
  onOpenProductionFlow?: () => void;
  initialStudioRequest?: {
    tab: StudioTab;
    branchingPrefill?: {
      forkAfterChapterOrder: number;
      authorQuestion: string;
      nonce: number;
    };
    nonce: number;
  } | null;
  onConsumeStudioRequest?: (nonce: number) => void;
  onActiveTabChange?: (tab: StudioTab) => void;
}

export function ReaderAndRevisionStudioView({
  book,
  preview = false,
  onHandoffToBookEdit,
  onLocateQuote,
  onInspectChapterInProse,
  onOpenChapterDeepEdit,
  onChapterContentUpdated,
  onOpenProductionFlow,
  initialStudioRequest = null,
  onConsumeStudioRequest,
  onActiveTabChange,
}: ReaderAndRevisionStudioViewProps) {
  const { t } = useTranslation("directorNext");
  const savedViewState = useMemo(
    () => (preview ? null : loadStudioViewState(book.novel.id)),
    [book.novel.id, preview],
  );
  const initialTab: StudioTab = initialStudioRequest?.tab ?? savedViewState?.activeTab ?? "reader";
  const [activeTab, setActiveTab] = useState<StudioTab>(initialTab);
  const SECONDARY_TABS = new Set<StudioTab>(["focused_review", "learning", "preferences", "branching"]);
  const [showSecondaryTabs, setShowSecondaryTabs] = useState<boolean>(() => SECONDARY_TABS.has(initialTab));
  // Latest tab the author chose; one-off external jumps never overwrite it.
  const persistedTabRef = useRef<StudioTab>(savedViewState?.activeTab ?? "reader");
  useEffect(() => {
    onActiveTabChange?.(activeTab);
    if (SECONDARY_TABS.has(activeTab)) {
      setShowSecondaryTabs(true);
    }
  }, [activeTab, onActiveTabChange]);
  const [visitedTabs, setVisitedTabs] = useState<Set<StudioTab>>(() => new Set([initialTab]));
  const [branchingPrefill, setBranchingPrefill] = useState<{
    forkAfterChapterOrder: number;
    authorQuestion: string;
    nonce: number;
  } | null>(() => initialStudioRequest?.branchingPrefill ?? null);
  const [readerRangePrefill, setReaderRangePrefill] = useState<{
    fromChapterOrder: number;
    toChapterOrder: number;
    nonce: number;
  } | null>(null);

  useEffect(() => {
    if (!initialStudioRequest) return;
    setActiveTab(initialStudioRequest.tab);
    setVisitedTabs((prev) => {
      if (prev.has(initialStudioRequest.tab)) return prev;
      const next = new Set(prev);
      next.add(initialStudioRequest.tab);
      return next;
    });
    setBranchingPrefill(initialStudioRequest.branchingPrefill ?? null);
    onConsumeStudioRequest?.(initialStudioRequest.nonce);
  }, [initialStudioRequest?.nonce]);

  const selectTab = (tab: StudioTab) => {
    setActiveTab(tab);
    setVisitedTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
    persistedTabRef.current = tab;
    if (!preview && book.novel.id) {
      saveStudioViewState({
        novelId: book.novel.id,
        activeTab: tab,
        asOfChapter,
      });
    }
  };

  const readableChapters = useMemo(
    () => book.chapters.filter((chapter) => readableChapter(chapter)).sort((a, b) => a.order - b.order),
    [book.chapters],
  );
  const maxReadableChapterOrder = useMemo(() => {
    let maxOrder = 0;
    for (const ch of readableChapters) {
      if (ch.order > maxOrder) {
        maxOrder = ch.order;
      }
    }
    return maxOrder;
  }, [readableChapters]);

  const [asOfChapter, setAsOfChapter] = useState<number | "latest">(
    () => savedViewState?.asOfChapter ?? "latest",
  );
  const handleAsOfChapterChange = (next: number | "latest") => {
    setAsOfChapter(next);
    if (!preview && book.novel.id) {
      saveStudioViewState({
        novelId: book.novel.id,
        activeTab: persistedTabRef.current,
        asOfChapter: next,
      });
    }
  };
  const [goalEnding, setGoalEnding] = useState("");
  const [goalConflict, setGoalConflict] = useState("");
  const [goalStyle, setGoalStyle] = useState("");
  const [goalForbidden, setGoalForbidden] = useState("");
  const [goalTouched, setGoalTouched] = useState({
    ending: false,
    conflict: false,
    style: false,
    forbidden: false,
  });
  const [goalPreview, setGoalPreview] = useState<BookGoalChangeImpactPreview | null>(null);

  const understandingQuery = useQuery({
    queryKey: ["novel-v1-understanding", book.novel.id, asOfChapter],
    queryFn: async () => {
      const response = await getNovelConfirmedUnderstanding(
        book.novel.id,
        asOfChapter === "latest" ? undefined : { asOfChapter },
      );
      return response.data ?? null;
    },
    enabled: Boolean(book.novel.id) && !preview,
  });

  const understanding = understandingQuery.data;

  const goalPreviewMutation = useMutation({
    mutationFn: async () => {
      const nextForbiddenDirections = goalForbidden
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean);
      const payload = {
        ...(goalTouched.ending ? { nextEndingDirection: goalEnding.trim() } : {}),
        ...(goalTouched.conflict ? { nextCoreConflict: goalConflict.trim() } : {}),
        ...(goalTouched.style ? { nextStyleTone: goalStyle.trim() } : {}),
        ...(goalTouched.forbidden ? { nextForbiddenDirections } : {}),
      };
      if (Object.keys(payload).length === 0) {
        throw new Error(t("readerStudio.goalPreviewNeedInput"));
      }
      const response = await previewNovelGoalChangeImpact(book.novel.id, payload);
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.goalPreviewError"));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setGoalPreview(data);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.goalPreviewError"));
    },
  });

  const primaryTabs = [
    { key: "reader", label: t("readerStudio.tabs.reader"), Icon: BookOpenCheck },
    { key: "second_draft", label: t("readerStudio.tabs.secondDraft"), Icon: Wand2 },
  ] as const;

  const secondaryTabs = [
    { key: "focused_review", label: t("readerStudio.tabs.focusedReview"), Icon: ShieldCheck },
    { key: "preferences", label: t("readerStudio.tabs.preferences"), Icon: SlidersHorizontal },
    { key: "branching", label: t("readerStudio.tabs.branching"), Icon: GitBranch },
    { key: "learning", label: t("readerStudio.tabs.learning"), Icon: BookMarked },
  ] as const;

  const visibleTabs = showSecondaryTabs
    ? [...primaryTabs, ...secondaryTabs]
    : [...primaryTabs];

  return (
    <WorkspaceSurface mode="fluid" className="space-y-4">
      <BookConsensusBar
        preview={preview}
        understanding={understanding}
        readableChapters={readableChapters}
        asOfChapter={asOfChapter}
        onAsOfChapterChange={handleAsOfChapterChange}
        goalEnding={goalEnding}
        goalConflict={goalConflict}
        goalStyle={goalStyle}
        goalForbidden={goalForbidden}
        onGoalEndingChange={setGoalEnding}
        onGoalConflictChange={setGoalConflict}
        onGoalStyleChange={setGoalStyle}
        onGoalForbiddenChange={setGoalForbidden}
        onMarkGoalTouched={(field) => setGoalTouched((prev) => ({ ...prev, [field]: true }))}
        goalPreview={goalPreview}
        goalPreviewPending={goalPreviewMutation.isPending}
        onRunGoalPreview={() => goalPreviewMutation.mutate()}
      />

      <div
        role="tablist"
        aria-label={t("readerStudio.title")}
        className="flex items-center gap-1 overflow-x-auto border-b border-border/60"
      >
        {visibleTabs.map(({ key, label, Icon }) => {
          const selected = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => selectTab(key)}
              className={`relative inline-flex shrink-0 items-center gap-1.5 px-3.5 py-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${
                selected
                  ? "font-semibold text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary"
                  : "font-medium text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon
                className={`size-4 shrink-0 ${selected ? "text-primary" : "text-muted-foreground/80"}`}
                aria-hidden="true"
              />
              <span>{label}</span>
            </button>
          );
        })}
        <button
          type="button"
          aria-expanded={showSecondaryTabs}
          onClick={() => setShowSecondaryTabs((prev) => !prev)}
          className="ml-auto inline-flex shrink-0 items-center gap-1 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <span>{showSecondaryTabs ? t("readerStudio.tabs.moreToolsHide") : t("readerStudio.tabs.moreToolsShow")}</span>
          {showSecondaryTabs
            ? <ChevronUp className="size-3.5" aria-hidden="true" />
            : <ChevronDown className="size-3.5" aria-hidden="true" />}
        </button>
      </div>

      <div className="pt-1">
        {visitedTabs.has("reader") ? (
          <div role="tabpanel" hidden={activeTab !== "reader"} className={activeTab === "reader" ? undefined : "hidden"}>
            <ReaderCurveSection
              novelId={book.novel.id}
              maxReadableChapterOrder={maxReadableChapterOrder}
              preview={preview}
              onHandoffToBookEdit={onHandoffToBookEdit}
              rangePrefill={readerRangePrefill}
              onLocateQuote={onLocateQuote}
              onInspectChapterInProse={onInspectChapterInProse}
              onOpenChapterDeepEdit={onOpenChapterDeepEdit}
              onOpenSecondDraftTab={() => selectTab("second_draft")}
              onOpenProductionFlow={onOpenProductionFlow}
              onOpenPreferences={() => selectTab("preferences")}
            />
          </div>
        ) : null}
        {visitedTabs.has("second_draft") ? (
          <div role="tabpanel" hidden={activeTab !== "second_draft"} className={activeTab === "second_draft" ? undefined : "hidden"}>
            <SecondDraftSection
              novelId={book.novel.id}
              chapters={book.chapters}
              maxReadableChapterOrder={maxReadableChapterOrder}
              preview={preview}
              onApplied={onChapterContentUpdated}
              onInspectChapterInProse={onInspectChapterInProse}
              onOpenChapterDeepEdit={onOpenChapterDeepEdit}
              onHandoffToBookEdit={onHandoffToBookEdit}
              onOpenProductionFlow={onOpenProductionFlow}
              onOpenPreferences={() => selectTab("preferences")}
              onJumpToReader={(range) => {
                const nonce = Date.now();
                setReaderRangePrefill({ ...range, nonce });
                selectTab("reader");
              }}
            />
          </div>
        ) : null}
        {visitedTabs.has("focused_review") ? (
          <div role="tabpanel" hidden={activeTab !== "focused_review"} className={activeTab === "focused_review" ? undefined : "hidden"}>
            <ManuscriptReviewPanel
              novelId={book.novel.id}
              sourcePage="studio"
              preview={preview}
              onHandoffToBookEdit={onHandoffToBookEdit}
            />
          </div>
        ) : null}
        {visitedTabs.has("learning") ? (
          <div role="tabpanel" hidden={activeTab !== "learning"} className={activeTab === "learning" ? undefined : "hidden"}>
            <BookLearningSection
              novelId={book.novel.id}
              maxReadableChapterOrder={maxReadableChapterOrder}
              preview={preview}
            />
          </div>
        ) : null}
        {visitedTabs.has("branching") ? (
          <div role="tabpanel" hidden={activeTab !== "branching"} className={activeTab === "branching" ? undefined : "hidden"}>
            <StoryBranchingSection
              key={book.novel.id}
              onApplied={onChapterContentUpdated}
              novelId={book.novel.id}
              chapters={book.chapters}
              preview={preview}
              initialPrefill={branchingPrefill}
              clueThrough={asOfChapter}
              onOpenProductionFlow={onOpenProductionFlow}
              onOpenPreferences={() => selectTab("preferences")}
            />
          </div>
        ) : null}
        {visitedTabs.has("preferences") ? (
          <div role="tabpanel" hidden={activeTab !== "preferences"} className={activeTab === "preferences" ? undefined : "hidden"}>
            <AuthorPreferenceSection novelId={book.novel.id} preview={preview} />
          </div>
        ) : null}
      </div>
    </WorkspaceSurface>
  );
}
