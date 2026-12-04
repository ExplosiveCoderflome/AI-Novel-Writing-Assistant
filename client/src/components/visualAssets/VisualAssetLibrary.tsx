import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { VisualAssetCatalogItem, VisualAssetSelection, VisualAssetSourceDomain } from "@ai-novel/shared/types/visualAsset";
import { Check, LoaderCircle, Search, SlidersHorizontal, X } from "lucide-react";
import { getVisualAsset, getVisualAssetFacets, listVisualAssets, visualAssetQueryKeys } from "@/api/visualAssets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { VisualAssetDetails } from "./VisualAssetDetails";
import { VisualAssetGrid } from "./VisualAssetGrid";
import { getVisualAssetKindLabel, getVisualAssetSourceLabel } from "./visualAssetLibrary.labels";
import type { VisualAssetLibraryProps } from "./visualAssetLibrary.types";

const PAGE_SIZE = 30;

function useDebouncedValue(value: string, delay = 300) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebouncedValue(value), delay);
    return () => window.clearTimeout(timeoutId);
  }, [delay, value]);

  return debouncedValue;
}

function asSelection(asset: VisualAssetCatalogItem): VisualAssetSelection | null {
  return asset.url.trim() ? asset : null;
}

function createSelectionMap(selection: readonly VisualAssetSelection[] | undefined) {
  return new Map((selection ?? []).filter((asset) => asset.url.trim()).map((asset) => [asset.assetId, asset]));
}

export function VisualAssetLibrary({
  scope,
  allowedKinds,
  selectionMode = "browse",
  initialSelection,
  onSelect,
  className,
}: VisualAssetLibraryProps) {
  useUiTranslation("visualAssets");
  const [searchInput, setSearchInput] = useState("");
  const [selectedKind, setSelectedKind] = useState<VisualAssetCatalogItem["kind"] | undefined>();
  const [selectedSource, setSelectedSource] = useState<VisualAssetSourceDomain | undefined>();
  const [selectedById, setSelectedById] = useState(() => createSelectionMap(initialSelection));
  const [detailAssetId, setDetailAssetId] = useState<string | null>(null);
  const debouncedQuery = useDebouncedValue(searchInput);
  const initialSelectionKey = initialSelection?.map((asset) => `${asset.assetId}:${asset.url}`).join("|") ?? "";
  const scopeKey = `${scope?.kind ?? "all"}:${scope?.id ?? "all"}`;
  const normalizedAllowedKinds = useMemo(
    () => Array.from(new Set(allowedKinds ?? [])).sort(),
    [allowedKinds],
  );

  useEffect(() => {
    setSelectedById(createSelectionMap(initialSelection));
    setDetailAssetId(null);
  }, [initialSelectionKey, scopeKey]);

  useEffect(() => {
    if (selectedKind && normalizedAllowedKinds.length && !normalizedAllowedKinds.includes(selectedKind)) {
      setSelectedKind(undefined);
    }
  }, [normalizedAllowedKinds, selectedKind]);

  const catalogRequest = useMemo(
    () => ({
      scope,
      allowedKinds: normalizedAllowedKinds.length ? normalizedAllowedKinds : undefined,
      kind: selectedKind,
      source: selectedSource,
      query: debouncedQuery,
      limit: PAGE_SIZE,
    }),
    [debouncedQuery, normalizedAllowedKinds, scope, selectedKind, selectedSource],
  );
  const facetRequest = useMemo(
    () => ({
      scope,
      allowedKinds: normalizedAllowedKinds.length ? normalizedAllowedKinds : undefined,
      query: debouncedQuery,
    }),
    [debouncedQuery, normalizedAllowedKinds, scope],
  );
  const catalogQuery = useInfiniteQuery({
    queryKey: visualAssetQueryKeys.catalog(catalogRequest),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => listVisualAssets({ ...catalogRequest, cursor: pageParam ?? undefined }),
    getNextPageParam: (lastPage) => lastPage.data?.nextCursor ?? undefined,
  });
  const facetsQuery = useQuery({
    queryKey: visualAssetQueryKeys.facets(facetRequest),
    queryFn: () => getVisualAssetFacets(facetRequest),
  });
  const detailQuery = useQuery({
    queryKey: visualAssetQueryKeys.detail(detailAssetId ?? ""),
    queryFn: () => getVisualAsset(detailAssetId!),
    enabled: Boolean(detailAssetId),
  });

  const items = useMemo(
    () => catalogQuery.data?.pages.flatMap((page) => page.data?.items ?? []) ?? [],
    [catalogQuery.data?.pages],
  );
  const itemsById = useMemo(() => new Map(items.map((asset) => [asset.assetId, asset])), [items]);
  const selectedIds = useMemo(() => new Set(selectedById.keys()), [selectedById]);
  const selectedItems = useMemo(() => Array.from(selectedById.values()), [selectedById]);
  const detailFallback = detailAssetId ? (itemsById.get(detailAssetId) ?? selectedById.get(detailAssetId) ?? null) : null;
  const detailAsset = detailQuery.data?.data ?? detailFallback;
  const kindFacets = facetsQuery.data?.data?.kinds ?? [];
  const sourceFacets = facetsQuery.data?.data?.sources ?? [];
  const total = catalogQuery.data?.pages[0]?.data?.total;
  const hasActiveFilters = Boolean(searchInput.trim() || selectedKind || selectedSource);

  const updateSelection = (asset: VisualAssetCatalogItem) => {
    setDetailAssetId(asset.assetId);
    if (selectionMode === "browse") {
      return;
    }

    const selection = asSelection(asset);
    if (!selection) {
      return;
    }
    setSelectedById((current) => {
      const next = new Map(current);
      if (selectionMode === "single") {
        if (next.has(asset.assetId)) {
          next.clear();
        } else {
          next.clear();
          next.set(asset.assetId, selection);
        }
      } else if (next.has(asset.assetId)) {
        next.delete(asset.assetId);
      } else {
        next.set(asset.assetId, selection);
      }
      return next;
    });
  };

  const openDetails = (asset: VisualAssetCatalogItem) => setDetailAssetId(asset.assetId);
  const clearFilters = () => {
    setSearchInput("");
    setSelectedKind(undefined);
    setSelectedSource(undefined);
  };

  return (
    <section className={cn("flex h-full min-h-0 flex-col bg-background", className)} aria-label={uiI18n.t("visualAssetLibraryLabel", {ns: "visualAssets"})}>
      <div className="shrink-0 border-b px-5 py-3.5">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
          <label className="relative block min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={uiI18n.t("searchAssetsPlaceholder", {ns: "visualAssets"})}
              className="h-10 bg-background pl-9"
              aria-label={uiI18n.t("searchVisualAssetsLabel", {ns: "visualAssets"})}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <FilterGroup label={uiI18n.t("typeFilterLabel", {ns: "visualAssets"})} icon={<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />}>
              <FilterButton active={!selectedKind} onClick={() => setSelectedKind(undefined)}>{uiI18n.t("allFilterOption", {ns: "visualAssets"})}</FilterButton>
              {kindFacets.map((facet) => (
                <FilterButton key={facet.value} active={selectedKind === facet.value} onClick={() => setSelectedKind(facet.value)}>
                  {getVisualAssetKindLabel(facet.value)} <span className="text-muted-foreground">{facet.count}</span>
                </FilterButton>
              ))}
            </FilterGroup>
            <FilterGroup label={uiI18n.t("sourceLabel", {ns: "visualAssets"})}>
              <FilterButton active={!selectedSource} onClick={() => setSelectedSource(undefined)}>{uiI18n.t("allFilterOption", {ns: "visualAssets"})}</FilterButton>
              {sourceFacets.map((facet) => (
                <FilterButton key={facet.value} active={selectedSource === facet.value} onClick={() => setSelectedSource(facet.value)}>
                  {getVisualAssetSourceLabel(facet.value)} <span className="text-muted-foreground">{facet.count}</span>
                </FilterButton>
              ))}
            </FilterGroup>
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="flex items-center justify-between gap-3 px-5 py-3 text-sm text-muted-foreground">
            <span>{typeof total === "number" ? uiI18n.t("assetsFoundCount", {ns: "visualAssets", total: uiTextValue((total), "template")}) : uiI18n.t("preparingAssets", {ns: "visualAssets"})}</span>
            {hasActiveFilters ? (
              <Button type="button" variant="ghost" size="sm" className="h-8 px-2" onClick={clearFilters}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                {uiI18n.t("clearFiltersButton", {ns: "visualAssets"})}</Button>
            ) : null}
          </div>
          <div className="px-5 pb-5">
            {catalogQuery.isLoading ? <VisualAssetGridLoading /> : null}
            {catalogQuery.isError ? (
              <InlineState
                title={uiI18n.t("visualAssetsLoadFailedTitle", {ns: "visualAssets"})}
                description={uiI18n.t("checkConnectionAndReload", {ns: "visualAssets"})}
                actionLabel="重新加载"
                onAction={() => void catalogQuery.refetch()}
              />
            ) : null}
            {!catalogQuery.isLoading && !catalogQuery.isError && items.length === 0 ? (
              <InlineState
                title={uiI18n.t("noMatchingVisualAssetsTitle", {ns: "visualAssets"})}
                description={hasActiveFilters ? uiI18n.t("adjustFiltersHint", {ns: "visualAssets"}) : uiI18n.t("assetsAppearAfterCreation", {ns: "visualAssets"})}
                actionLabel={hasActiveFilters ? "清除筛选" : undefined}
                onAction={hasActiveFilters ? clearFilters : undefined}
              />
            ) : null}
            {items.length ? (
              <>
                <VisualAssetGrid
                  items={items}
                  selectedIds={selectedIds}
                  selectionMode={selectionMode}
                  onSelect={updateSelection}
                  onOpenDetails={openDetails}
                />
                {catalogQuery.hasNextPage ? (
                  <div className="flex justify-center pt-5">
                    <Button type="button" variant="outline" disabled={catalogQuery.isFetchingNextPage} onClick={() => void catalogQuery.fetchNextPage()}>
                      {catalogQuery.isFetchingNextPage ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                      {catalogQuery.isFetchingNextPage ? uiI18n.t("loadingMoreState", {ns: "visualAssets"}) : uiI18n.t("loadMoreButton", {ns: "visualAssets"})}
                    </Button>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
        {detailAssetId ? (
          <VisualAssetDetails
            asset={detailAsset}
            isLoading={detailQuery.isLoading}
            isError={detailQuery.isError}
            onClose={() => setDetailAssetId(null)}
            onRetry={() => void detailQuery.refetch()}
          />
        ) : null}
      </div>

      {selectionMode !== "browse" ? (
        <div className="flex shrink-0 flex-col gap-3 border-t bg-background px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm text-muted-foreground">
            {(uiI18n.t("selectedBadge", {ns: "visualAssets"}) + " ")}<span className="font-medium text-foreground">{selectedItems.length}</span> {(" " + uiI18n.t("assetsUnitLabel", {ns: "visualAssets"}))}</div>
          <div className="flex items-center justify-end gap-2">
            {selectedItems.length ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedById(new Map())}>{uiI18n.t("clearSelectionButton", {ns: "visualAssets"})}</Button>
            ) : null}
            <Button type="button" disabled={!selectedItems.length || !onSelect} onClick={() => onSelect?.(selectedItems)}>
              <Check className="h-4 w-4" aria-hidden="true" />
              {uiI18n.t("useSelectedAssetsButton", {ns: "visualAssets"})}</Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function FilterGroup({ label, icon, children }: { label: string; icon?: React.ReactNode; children: React.ReactNode }) {
  useUiTranslation("visualAssets");
  return (
    <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-md border bg-muted/[0.18] p-1" aria-label={uiI18n.t("labelFilterAria", {ns: "visualAssets", label: uiTextValue((label), "template")})}>
      <span className="inline-flex shrink-0 items-center gap-1 px-2 text-xs text-muted-foreground">{icon}{label}</span>
      {children}
    </div>
  );
}

function FilterButton({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  useUiTranslation("visualAssets");
  return (
    <button
      type="button"
      className={cn("shrink-0 rounded px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
      onClick={onClick}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}

function VisualAssetGridLoading() {
  useUiTranslation("visualAssets");
  return (
    <div className="columns-2 gap-3 sm:columns-3 xl:columns-4 2xl:columns-5" aria-label={uiI18n.t("loadingVisualAssetsLabel", {ns: "visualAssets"})}>
      {Array.from({ length: 10 }, (_, index) => (
        <div key={index} className="mb-3 break-inside-avoid overflow-hidden rounded-md border">
          <div className="h-40 animate-pulse bg-muted" />
          <div className="space-y-2 p-3"><div className="h-4 w-3/4 animate-pulse rounded bg-muted" /><div className="h-3 w-1/2 animate-pulse rounded bg-muted" /></div>
        </div>
      ))}
    </div>
  );
}

function InlineState({ title, description, actionLabel, onAction }: { title: string; description: string; actionLabel?: string; onAction?: () => void }) {
  useUiTranslation("visualAssets");
  return (
    <div className="py-20 text-center">
      <div className="text-sm font-medium text-foreground">{title}</div>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      {actionLabel && onAction ? <Button type="button" size="sm" variant="outline" className="mt-4" onClick={onAction}>{actionLabel}</Button> : null}
    </div>
  );
}
