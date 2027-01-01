import { useEffect, useMemo, useRef } from "react";
import { FlaskConical } from "lucide-react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getChapterEditorWorkspace, getNovelDetail } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { useTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import { stripLegacyTaskUrlParams } from "@/lib/legacyTaskUrlParams";
import ChapterEditorShell from "./components/chapterEditor/ChapterEditorShell";

function PageStateCard(props: { message: string }) {
  return (
    <div className="rounded-3xl border border-border/70 bg-background p-10 text-center text-sm text-muted-foreground shadow-sm">
      {props.message}
    </div>
  );
}

export default function NovelChapterEdit() {
  const { t } = useTranslation(["chapterEditor", "promptWorkbench"]);
  const { id = "", chapterId = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const cleaned = stripLegacyTaskUrlParams(searchParams);
    if (cleaned.toString() !== searchParams.toString()) {
      navigate({
        pathname: location.pathname,
        search: `?${cleaned.toString()}`,
        hash: location.hash,
      }, { replace: true, state: location.state });
    }
  }, [location.hash, location.pathname, location.search, location.state, navigate]);

  const novelDetailQuery = useQuery({
    queryKey: queryKeys.novels.detail(id),
    queryFn: () => getNovelDetail(id),
    enabled: Boolean(id),
  });
  const forceRefreshNextRef = useRef(false);
  const chapterEditorWorkspaceQuery = useQuery({
    queryKey: queryKeys.novels.chapterEditorWorkspace(id, chapterId || "none"),
    queryFn: () => {
      const forceRefresh = forceRefreshNextRef.current;
      forceRefreshNextRef.current = false;
      return getChapterEditorWorkspace(id, chapterId, forceRefresh ? { forceRefresh: true } : undefined);
    },
    enabled: Boolean(id && chapterId),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const detail = novelDetailQuery.data?.data;
  const chapter = useMemo(
    () => detail?.chapters.find((item) => item.id === chapterId),
    [chapterId, detail?.chapters],
  );

  if (novelDetailQuery.isLoading && !detail) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-4">
        <PageStateCard message={t("loadingEditor")} />
      </div>
    );
  }

  if (novelDetailQuery.isError) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-4">
        <PageStateCard message={t("loadChapterFailed")} />
      </div>
    );
  }

  if (!chapter) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-4">
        <PageStateCard message={t("chapterNotFound")} />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <ChapterEditorShell
        key={chapter.id}
        headerExtra={(
          <Button asChild size="sm" variant="outline">
            <Link to={`/prompt-workbench?experience=writing&novelId=${encodeURIComponent(id)}&chapterId=${encodeURIComponent(chapterId)}`}>
              <FlaskConical className="mr-2 h-4 w-4" />
              {t("presentation.proseWritingLab", { ns: "promptWorkbench" })}
            </Link>
          </Button>
        )}
        novelId={id}
        chapter={chapter}
        hasDownstreamChapters={Boolean(detail?.chapters.some((item) => item.order > chapter.order))}
        onHandoffToBookEdit={(prompt) => navigate(`/lab/director/${id}`, { state: { bookEditPrefillPrompt: prompt } })}
        onHandoffToStoryBranching={(request) => navigate(`/lab/director/${id}`, { state: { openStudioBranching: request } })}
        workspace={chapterEditorWorkspaceQuery.data?.data ?? null}
        workspaceStatus={chapterEditorWorkspaceQuery.isLoading
          ? "loading"
          : chapterEditorWorkspaceQuery.isError
            ? "error"
            : "ready"}
        onBack={() => navigate(`/novels/${id}/edit`)}
        onOpenVersionHistory={() => navigate(`/novels/${id}/edit`)}
        onRefreshWorkspace={() => {
          forceRefreshNextRef.current = true;
          void chapterEditorWorkspaceQuery.refetch();
        }}
        isRefreshingWorkspace={chapterEditorWorkspaceQuery.isFetching}
      />
    </div>
  );
}
