import { formatNumber, getLocale } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Check, Copy, Sparkles, Trash2 } from "lucide-react";
import { buildTitleLibraryListKey, deleteTitleLibraryEntry, listTitleLibrary, markTitleLibraryUsed } from "@/api/title";
import { queryKeys } from "@/api/queryKeys";
import { AssetLibraryEmptyState } from "@/components/assetLibrary";
import SelectControl from "@/components/common/SelectControl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { truncateText } from "../titleStudio.shared";

interface TitleLibraryPanelProps {
  genreOptions: Array<{ id: string; label: string; path: string }>;
  onTotalChange?: (total: number) => void;
  onUseAsReference?: (title: string) => void;
}

const selectTriggerClassName = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export default function TitleLibraryPanel({
  genreOptions,
  onTotalChange,
  onUseAsReference,
}: TitleLibraryPanelProps) {
  useUiTranslation("titles");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [genreId, setGenreId] = useState("");
  const [sort, setSort] = useState<"newest" | "hot" | "clickRate">("newest");
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [genreId, search, sort]);

  const listParams = useMemo(
    () => ({
      page,
      pageSize: 18,
      search,
      genreId,
      sort,
    }),
    [genreId, page, search, sort],
  );
  const listKey = useMemo(() => buildTitleLibraryListKey(listParams), [listParams]);

  const libraryQuery = useQuery({
    queryKey: queryKeys.titles.list(listKey),
    queryFn: () => listTitleLibrary(listParams),
  });

  const rows = libraryQuery.data?.data?.items ?? [];
  const pagination = libraryQuery.data?.data;

  useEffect(() => {
    if (typeof pagination?.total === "number" && !search && !genreId) {
      onTotalChange?.(pagination.total);
    }
  }, [genreId, onTotalChange, pagination?.total, search]);

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteTitleLibraryEntry(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.titles.all });
      toast.success(uiI18n.t("presentation.titleDeleted", { ns: "titles" }));
    },
  });

  const markUsedMutation = useMutation({
    mutationFn: (id: string) => markTitleLibraryUsed(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.titles.all });
      toast.success(uiI18n.t("presentation.titleUsageCountUpdated", { ns: "titles" }));
    },
  });

  const handleCopy = async (title: string) => {
    await navigator.clipboard.writeText(title);
    toast.success(uiI18n.t("presentation.titleCopiedToTheClipboard", { ns: "titles" }));
  };

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_170px_145px]">
        <label className="space-y-1 text-xs">
          <span className="block font-medium text-muted-foreground">{uiI18n.t("search", { ns: "titles" })}</span>
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={uiI18n.t("searchTitlesDescriptionsOrKeywords", { ns: "titles" })}
            className="h-9 bg-background"
          />
        </label>
        <label className="space-y-1 text-xs">
          <span className="block font-medium text-muted-foreground">{uiI18n.t("typeFilterLabel", { ns: "titles" })}</span>
          <SelectControl
            className={selectTriggerClassName}
            value={genreId}
            onChange={(event) => setGenreId(event.target.value)}
          >
            <option value="">{uiI18n.t("allGenres", { ns: "titles" })}</option>
            {genreOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.path}
              </option>
            ))}
          </SelectControl>
        </label>
        <label className="space-y-1 text-xs">
          <span className="block font-medium text-muted-foreground">{uiI18n.t("sort", { ns: "titles" })}</span>
          <SelectControl
            className={selectTriggerClassName}
            value={sort}
            onChange={(event) => setSort(event.target.value as "newest" | "hot" | "clickRate")}
          >
            <option value="newest">{uiI18n.t("recentlyAdded", { ns: "titles" })}</option>
            <option value="hot">{uiI18n.t("usageCount", { ns: "titles" })}</option>
            <option value="clickRate">{uiI18n.t("clickPotential", { ns: "titles" })}</option>
          </SelectControl>
        </label>
      </div>

      {libraryQuery.isLoading ? (
        <div className="py-10 text-center text-sm text-muted-foreground">
          {uiI18n.t("loadingTheTitleLibrary", { ns: "titles" })}
        </div>
      ) : null}

      {!libraryQuery.isLoading && rows.length === 0 ? (
        <div className="flex flex-1 flex-col justify-center">
          <AssetLibraryEmptyState
            icon={Bookmark}
            title={uiI18n.t("yourTitleLibraryIsEmpty", { ns: "titles" })}
            description={uiI18n.t("generateCandidatesInTheTitleWorkshopThenSaveThe", { ns: "titles" })}
          />
        </div>
      ) : null}

      {rows.length > 0 ? (
        <div className="grid gap-3 xl:grid-cols-2 2xl:grid-cols-3">
          {rows.map((entry) => (
            <article
              key={entry.id}
              className="flex flex-col rounded-lg border border-border/60 bg-card p-4 transition-colors hover:border-border hover:bg-muted/[0.14]"
            >
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <div className="flex flex-wrap gap-x-2 gap-y-1">
                    {entry.genre?.name ? <span>{entry.genre.name}</span> : null}
                    <span>
                      <UiText
                        namespace="titles"
                        messageKey="presentation.usageCount"
                        count={entry.usedCount}
                        values={{ quantity: formatNumber(entry.usedCount) }}
                      />
                    </span>
                    <span>{new Date(entry.createdAt).toLocaleDateString(getLocale())}</span>
                  </div>
                  <span className="rounded-md bg-muted/60 px-2 py-0.5 font-medium tabular-nums text-foreground">
                    <UiText
                      namespace="titles"
                      messageKey="potential"
                      values={{ value1: typeof entry.clickRate === "number" ? entry.clickRate : "-" }}
                    />
                  </span>
                </div>
                <div className="pt-1 text-lg font-semibold leading-7 tracking-normal text-foreground">{entry.title}</div>
                {entry.description ? (
                  <div className="line-clamp-3 text-sm leading-6 text-muted-foreground">
                    {truncateText(entry.description, 180)}
                  </div>
                ) : null}
                {entry.keywords ? (
                  <div className="line-clamp-2 text-xs leading-5 text-muted-foreground">{truncateText(entry.keywords, 140)}</div>
                ) : null}
              </div>

              <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-4">
                <Button type="button" size="sm" className="gap-1.5" onClick={() => void handleCopy(entry.title)}>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  {uiI18n.t("copy", { ns: "titles" })}
                </Button>
                {onUseAsReference ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    onClick={() => onUseAsReference(entry.title)}
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {uiI18n.t("useAsReference", { ns: "titles" })}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  disabled={markUsedMutation.isPending && markUsedMutation.variables === entry.id}
                  onClick={() => markUsedMutation.mutate(entry.id)}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  {markUsedMutation.isPending && markUsedMutation.variables === entry.id
                    ? uiI18n.t("updating", { ns: "titles" })
                    : uiI18n.t("use", { ns: "titles" })}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="gap-1.5 text-muted-foreground hover:text-destructive"
                  disabled={deleteMutation.isPending && deleteMutation.variables === entry.id}
                  onClick={() => {
                    const confirmed = window.confirm(uiI18n.t("presentation.deleteTitleConfirmation", { ns: "titles", title: entry.title }));
                    if (confirmed) {
                      deleteMutation.mutate(entry.id);
                    }
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {deleteMutation.isPending && deleteMutation.variables === entry.id
                    ? uiI18n.t("deleting", { ns: "titles" })
                    : uiI18n.t("delete", { ns: "titles" })}
                </Button>
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {pagination && pagination.totalPages > 1 ? (
        <div className="flex items-center justify-between border-t border-border/60 pt-4 text-sm">
          <div className="text-muted-foreground">
            <UiText
              namespace="titles"
              messageKey="presentation.pageEntries"
              count={pagination.total}
              values={{
                page: formatNumber(pagination.page),
                pages: formatNumber(pagination.totalPages),
                quantity: formatNumber(pagination.total),
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((prev) => prev - 1)}>
              {uiI18n.t("previous", { ns: "titles" })}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page >= pagination.totalPages}
              onClick={() => setPage((prev) => prev + 1)}
            >
              {uiI18n.t("next", { ns: "titles" })}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
