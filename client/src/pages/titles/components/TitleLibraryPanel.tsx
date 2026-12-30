import { formatNumber, getLocale } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Check, Copy, Search, Sparkles, Trash2 } from "lucide-react";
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

function buildEntrySubtitle(description: string | null | undefined, keywords: string | null | undefined): string {
  const desc = (description ?? "").trim();
  const kw = (keywords ?? "").trim();
  if (!desc && !kw) return "";
  if (!desc) return truncateText(kw, 96);
  if (!kw) return truncateText(desc, 96);
  const normalizedDesc = desc.toLowerCase();
  const normalizedKw = kw.toLowerCase();
  if (normalizedDesc.includes(normalizedKw)) return truncateText(desc, 96);
  if (normalizedKw.includes(normalizedDesc)) return truncateText(kw, 96);
  return truncateText(`${desc} · ${kw}`, 110);
}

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
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid shrink-0 gap-2.5 sm:grid-cols-[minmax(0,1fr)_168px_140px]">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label={uiI18n.t("search", { ns: "titles" })}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={uiI18n.t("searchTitlesDescriptionsOrKeywords", { ns: "titles" })}
            className="h-9 bg-background pl-8"
          />
        </div>
        <SelectControl
          aria-label={uiI18n.t("typeFilterLabel", { ns: "titles" })}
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
        <SelectControl
          aria-label={uiI18n.t("sort", { ns: "titles" })}
          className={selectTriggerClassName}
          value={sort}
          onChange={(event) => setSort(event.target.value as "newest" | "hot" | "clickRate")}
        >
          <option value="newest">{uiI18n.t("recentlyAdded", { ns: "titles" })}</option>
          <option value="hot">{uiI18n.t("usageCount", { ns: "titles" })}</option>
          <option value="clickRate">{uiI18n.t("clickPotential", { ns: "titles" })}</option>
        </SelectControl>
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
        <div className="min-h-0 flex-1 divide-y divide-border/50 border-y border-border/50 lg:overflow-y-auto lg:pr-1">
          {rows.map((entry) => {
            const subtitle = buildEntrySubtitle(entry.description, entry.keywords);
            const score = typeof entry.clickRate === "number" ? entry.clickRate : null;
            const isMarkingUsed = markUsedMutation.isPending && markUsedMutation.variables === entry.id;
            const isDeleting = deleteMutation.isPending && deleteMutation.variables === entry.id;

            return (
              <article
                key={entry.id}
                className="group flex flex-col gap-2.5 px-2.5 py-3.5 transition-colors hover:bg-muted/[0.28] sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3.5">
                  <div
                    className="flex w-11 shrink-0 flex-col items-center justify-center rounded-md bg-muted/45 py-1.5 text-center"
                    title={uiI18n.t("potential", { ns: "titles", value1: score ?? "-" })}
                  >
                    <span className="text-sm font-semibold leading-none tabular-nums text-foreground">
                      {score ?? "—"}
                    </span>
                    <span className="mt-1 text-[10px] leading-none text-muted-foreground">
                      {uiI18n.t("estimate", { ns: "titles" })}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <h3 className="text-[15px] font-semibold leading-6 tracking-normal text-foreground">
                        {entry.title}
                      </h3>
                      {entry.genre?.name ? (
                        <span className="rounded bg-muted/60 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                          {entry.genre.name}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      {subtitle ? <span className="truncate max-w-xl">{subtitle}</span> : null}
                      {subtitle ? <span aria-hidden="true">·</span> : null}
                      <span className="shrink-0">
                        <UiText
                          namespace="titles"
                          messageKey="presentation.usageCount"
                          count={entry.usedCount}
                          values={{ quantity: formatNumber(entry.usedCount) }}
                        />
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="shrink-0 tabular-nums">
                        {new Date(entry.createdAt).toLocaleDateString(getLocale())}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-8 gap-1.5 px-2.5 text-xs font-medium text-foreground hover:bg-background"
                    onClick={() => void handleCopy(entry.title)}
                  >
                    <Copy className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    {uiI18n.t("copy", { ns: "titles" })}
                  </Button>
                  {onUseAsReference ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 gap-1.5 px-2.5 text-xs font-medium text-muted-foreground hover:bg-background hover:text-foreground"
                      onClick={() => onUseAsReference(entry.title)}
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      {uiI18n.t("useAsReference", { ns: "titles" })}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={isMarkingUsed ? uiI18n.t("updating", { ns: "titles" }) : uiI18n.t("use", { ns: "titles" })}
                    title={isMarkingUsed ? uiI18n.t("updating", { ns: "titles" }) : uiI18n.t("use", { ns: "titles" })}
                    className="h-8 w-8 p-0 text-muted-foreground hover:bg-background hover:text-foreground"
                    disabled={isMarkingUsed}
                    onClick={() => markUsedMutation.mutate(entry.id)}
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={isDeleting ? uiI18n.t("deleting", { ns: "titles" }) : uiI18n.t("delete", { ns: "titles" })}
                    title={isDeleting ? uiI18n.t("deleting", { ns: "titles" }) : uiI18n.t("delete", { ns: "titles" })}
                    className="h-8 w-8 p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    disabled={isDeleting}
                    onClick={() => {
                      const confirmed = window.confirm(
                        uiI18n.t("presentation.deleteTitleConfirmation", { ns: "titles", title: entry.title }),
                      );
                      if (confirmed) {
                        deleteMutation.mutate(entry.id);
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      {pagination && pagination.totalPages > 1 ? (
        <div className="flex shrink-0 items-center justify-between pt-2 text-sm">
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
