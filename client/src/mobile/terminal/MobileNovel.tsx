import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { getNovelChapter, getNovelChapterCatalog } from "@/api/novel";
import { Button } from "@/components/ui/button";
import { MobileChapter } from "./MobileChapter";
import { MobileTaskPanel } from "./MobileTaskPanel";

export function MobileNovel({ novelId, chapterId }: { novelId: string; chapterId?: string }) {
  useUiTranslation("mobile");
  const navigate = useNavigate();
  const catalogQuery = useQuery({
    queryKey: ["mobileNovelCatalog", novelId],
    queryFn: () => getNovelChapterCatalog(novelId),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const catalog = catalogQuery.data?.data;
  const written = catalog ? catalog.chapters.filter((chapter) => chapter.hasContent) : [];
  const selectedMeta = catalog
    ? (chapterId
      ? catalog.chapters.find((chapter) => chapter.id === chapterId)
      : written[written.length - 1] ?? catalog.chapters[0])
    : undefined;
  const selectedIndex = catalog && selectedMeta
    ? catalog.chapters.findIndex((chapter) => chapter.id === selectedMeta.id)
    : -1;

  const chapterQuery = useQuery({
    queryKey: ["mobileChapter", novelId, selectedMeta?.id ?? ""],
    queryFn: () => getNovelChapter(novelId, selectedMeta!.id),
    enabled: Boolean(selectedMeta?.id),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  if (!catalog) {
    return (
      <section>
        {catalogQuery.isError ? (
          <>
            <p role="alert">{uiI18n.t("novelLoadFailed", { ns: "mobile" })}</p>
            <Button onClick={() => void catalogQuery.refetch()}>{uiI18n.t("reload", { ns: "mobile" })}</Button>
          </>
        ) : (
          <p role="status">{uiI18n.t("loadingNovel", { ns: "mobile" })}</p>
        )}
      </section>
    );
  }

  const chapter = chapterQuery.data?.data;
  const isRefreshing = catalogQuery.isFetching || (Boolean(selectedMeta) && chapterQuery.isFetching);
  const handleRefresh = () => {
    void catalogQuery.refetch();
    if (selectedMeta?.id) {
      void chapterQuery.refetch();
    }
  };
  const navigateToChapter = (nextChapterId: string | undefined) => {
    if (!nextChapterId) return;
    navigate(`/novels/${encodeURIComponent(novelId)}/chapters/${encodeURIComponent(nextChapterId)}`);
  };

  const chapterNavigation = (
    <nav aria-label={uiI18n.t("chapterNavigation", { ns: "mobile" })} className="flex items-center justify-between gap-3 border-y py-3">
      <Button variant="outline" size="sm" disabled={selectedIndex <= 0} onClick={() => navigateToChapter(catalog.chapters[selectedIndex - 1]?.id)}>
        {uiI18n.t("previousChapter", { ns: "mobile" })}
      </Button>
      <span className="text-xs text-muted-foreground" aria-live="polite">
        {selectedIndex >= 0 ? `${selectedIndex + 1} / ${catalog.chapters.length}` : ""}
      </span>
      <Button variant="outline" size="sm" disabled={selectedIndex < 0 || selectedIndex >= catalog.chapters.length - 1} onClick={() => navigateToChapter(catalog.chapters[selectedIndex + 1]?.id)}>
        {uiI18n.t("nextChapter", { ns: "mobile" })}
      </Button>
    </nav>
  );

  return (
    <section className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link to="/novels">{uiI18n.t("backToNovelList", { ns: "mobile" })}</Link>
        </Button>
        <Button variant="outline" size="sm" disabled={isRefreshing} onClick={handleRefresh}>
          {isRefreshing ? uiI18n.t("updating", { ns: "mobile" }) : uiI18n.t("refreshNovel", { ns: "mobile" })}
        </Button>
      </div>
      <header className="space-y-2">
        <h1 className="text-xl font-semibold">{catalog.title}</h1>
        <p className="text-sm text-muted-foreground">
          <UiText
            namespace="mobile"
            messageKey="writtenAndPlannedChapters"
            values={{
              length: catalog.writtenChapterCount,
              value2: catalog.estimatedChapterCount ?? catalog.chapters.length,
              length3: catalog.chapters.length,
            }}
          />
        </p>
      </header>
      {catalogQuery.isError || (chapterQuery.isError && Boolean(chapter)) ? (
        <p role="status" className="text-sm text-muted-foreground">{uiI18n.t("staleNovelNotice", { ns: "mobile" })}</p>
      ) : null}
      {!catalog.canEditChapters ? (
        <p className="text-sm text-muted-foreground">{uiI18n.t("revisionReadOnly", { ns: "mobile" })}</p>
      ) : catalog.directorVersion ? (
        <MobileTaskPanel novelId={novelId} version={catalog.directorVersion} />
      ) : null}
      <label className="block space-y-2 text-sm">
        <span>{uiI18n.t("chapterListAndStatus", { ns: "mobile" })}</span>
        <select
          className="w-full rounded-md border bg-background px-3 py-3 text-base"
          value={selectedMeta?.id ?? ""}
          onChange={(event) => navigateToChapter(event.target.value)}
        >
          {catalog.chapters.map((item) => (
            <option key={item.id} value={item.id}>
              <UiText
                namespace="mobile"
                messageKey="chapterOptionStatus"
                values={{
                  order: item.order,
                  title: item.title,
                  value3: item.hasContent ? uiI18n.t("readable", { ns: "mobile" }) : uiI18n.t("pendingGeneration", { ns: "mobile" }),
                }}
              />
            </option>
          ))}
        </select>
      </label>
      {chapterId && !selectedMeta ? <p role="alert">{uiI18n.t("chapterNotFound", { ns: "mobile" })}</p> : null}
      {selectedMeta ? (
        <>
          {chapterNavigation}
          {chapter ? (
            <MobileChapter key={chapter.id} novelId={novelId} chapter={chapter} canEdit={catalog.canEditChapters} />
          ) : chapterQuery.isError ? (
            <div role="alert" className="space-y-2 border-t pt-5">
              <p>{uiI18n.t("chapterLoadFailed", { ns: "mobile" })}</p>
              <Button variant="outline" size="sm" onClick={() => void chapterQuery.refetch()}>
                {uiI18n.t("reload", { ns: "mobile" })}
              </Button>
            </div>
          ) : (
            <p role="status" className="border-t pt-5 text-sm text-muted-foreground">
              {uiI18n.t("loadingChapter", { ns: "mobile" })}
            </p>
          )}
          {chapterNavigation}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{uiI18n.t("chapterPlanSavedHint", { ns: "mobile" })}</p>
      )}
    </section>
  );
}
