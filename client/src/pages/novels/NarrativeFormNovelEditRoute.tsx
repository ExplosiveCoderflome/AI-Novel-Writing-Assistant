import { useQuery } from "@tanstack/react-query";
import { Navigate, useParams } from "react-router-dom";
import { getNovelDetail } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { resolveNovelEditTarget } from "@/components/layout/novelWorkspaceRailPolicy";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import NovelEdit from "./NovelEdit";

export default function NarrativeFormNovelEditRoute() {
  const { t } = useTranslation("novelSetup");
  const novelId = useParams<{ id: string }>().id ?? "";
  const query = useQuery({
    queryKey: queryKeys.novels.detail(novelId),
    queryFn: () => getNovelDetail(novelId),
    enabled: Boolean(novelId),
  });
  if (query.isLoading) {
    return <div className="py-16 text-center text-sm text-muted-foreground">{t("presentation.openingWork")}</div>;
  }
  const target = resolveNovelEditTarget(query.data?.data);
  if (target === "unavailable") {
    return (
      <div className="space-y-3 py-16 text-center text-sm text-muted-foreground">
        <p role="alert">{t("presentation.openWorkFailed")}</p>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {t("retry", { ns: "common" })}
        </Button>
      </div>
    );
  }
  if (target === "story") {
    return <Navigate to={`/novels/${novelId}/story`} replace />;
  }
  return <NovelEdit />;
}
