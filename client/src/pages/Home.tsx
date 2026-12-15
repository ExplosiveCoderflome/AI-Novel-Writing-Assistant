import { i18n, useTranslation } from "@/i18n";
import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { getNovelHomeOverview, type NovelListResponse } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { getTaskOverview } from "@/api/tasks";
import { Button } from "@/components/ui/button";
import {
  buildHomeAssetHealthItems,
  buildHomeAttentionItems,
  buildHomeMetrics,
  buildHomeNextAction,
  HOME_NOVEL_FETCH_LIMIT,
  getHomeNovelActionHref,
  isHomeV2Novel,
  selectPrimaryNovel,
  type HomeNovelItem,
} from "./home/homeViewModel";
import { HomeAttentionQueue } from "./home/components/HomeAttentionQueue";
import { HomeAssetHealth } from "./home/components/HomeAssetHealth";
import { HomeNextActionPanel } from "./home/components/HomeNextActionPanel";
import { HomeStatusStrip } from "./home/components/HomeStatusStrip";
import CreationSetupNotice from "@/components/onboarding/CreationSetupNotice";
import FirstNovelJourneyStrip from "@/components/onboarding/FirstNovelJourneyStrip";

export default function Home() {
  useTranslation("home");
  const queryClient = useQueryClient();
  const taskQuery = useQuery({
    queryKey: queryKeys.tasks.overview,
    queryFn: getTaskOverview,
    staleTime: 30_000,
    refetchInterval: (query) => {
      const overview = query.state.data?.data;
      return (overview?.queuedCount ?? 0) > 0 || (overview?.runningCount ?? 0) > 0 ? 4000 : false;
    },
  });

  const homeOverviewQuery = useQuery({
    queryKey: queryKeys.novels.homeOverview,
    queryFn: getNovelHomeOverview,
    staleTime: 30_000,
    refetchInterval: (query) => (query.state.data?.data?.hasRunningWorkflow ? 4000 : false),
  });

  const overview = homeOverviewQuery.data?.data ?? null;
  const cachedListItems = !overview
    ? queryClient.getQueryData<ApiResponse<NovelListResponse>>(
      queryKeys.novels.list(1, HOME_NOVEL_FETCH_LIMIT),
    )?.data?.items
    : undefined;
  const fallbackNovels: HomeNovelItem[] = cachedListItems ?? [];
  const hasFallbackCache = cachedListItems !== undefined;

  const summary = overview?.summary ?? null;
  const primaryNovel = useMemo(
    () => (overview ? overview.primaryNovel : selectPrimaryNovel(fallbackNovels)),
    [overview, fallbackNovels],
  );
  const attentionNovels = overview ? overview.attentionNovels : fallbackNovels;
  const hasNovels = overview ? (summary?.totalNovels ?? 0) > 0 : fallbackNovels.length > 0;
  const isOverviewLoading = homeOverviewQuery.isPending && !hasFallbackCache;
  const taskOverview = taskQuery.data?.data ?? null;

  const nextAction = useMemo(() => buildHomeNextAction(primaryNovel), [primaryNovel, i18n.resolvedLanguage]);
  const metrics = useMemo(
    () => buildHomeMetrics({
      novels: overview ? (primaryNovel ? [primaryNovel, ...attentionNovels] : attentionNovels) : fallbackNovels,
      summary,
      taskOverview,
    }),
    [overview, primaryNovel, attentionNovels, fallbackNovels, summary, taskOverview, i18n.resolvedLanguage],
  );
  const assetHealthItems = useMemo(
    () => buildHomeAssetHealthItems(
      overview ? (primaryNovel ? [primaryNovel, ...attentionNovels] : attentionNovels) : fallbackNovels,
      summary,
    ),
    [overview, primaryNovel, attentionNovels, fallbackNovels, summary, i18n.resolvedLanguage],
  );
  const attentionItems = useMemo(
    () => buildHomeAttentionItems(attentionNovels, primaryNovel?.id),
    [attentionNovels, primaryNovel?.id, i18n.resolvedLanguage],
  );

  const renderNovelPrimaryAction = (
    novel: HomeNovelItem,
    options?: { size?: "default" | "sm" | "lg"; stopPropagation?: boolean },
  ) => {
    const href = getHomeNovelActionHref(novel);
    const size = options?.size ?? "sm";
    if (!href) {
      return <Button size={size} onClick={() => void homeOverviewQuery.refetch()}>{i18n.t("reloadEntry", {ns: "home"})}</Button>;
    }
    return (
      <Button asChild size={size}>
        <Link
          to={href}
          state={{ from: "home" }}
          onClick={options?.stopPropagation ? (event) => event.stopPropagation() : undefined}
        >
          {isHomeV2Novel(novel) ? i18n.t("openDirector", {ns: "home"}) : i18n.t("openWork", {ns: "home"})}
        </Link>
      </Button>
    );
  };

  return (
    <div className="home-workbench space-y-6">
      <CreationSetupNotice />
      <FirstNovelJourneyStrip />
      <HomeNextActionPanel
        action={nextAction}
        primaryNovel={primaryNovel}
        loading={isOverviewLoading}
        error={homeOverviewQuery.isError && !hasFallbackCache}
        onRetry={() => void homeOverviewQuery.refetch()}
        renderNovelPrimaryAction={renderNovelPrimaryAction}
      />

      {attentionItems.length > 0 ? (
        <HomeAttentionQueue items={attentionItems} onReload={() => void homeOverviewQuery.refetch()} />
      ) : null}

      <HomeStatusStrip
        metrics={metrics}
        pending={isOverviewLoading || taskQuery.isPending}
      />

      <HomeAssetHealth items={assetHealthItems} showStarterActions={hasNovels} />
    </div>
  );
}
