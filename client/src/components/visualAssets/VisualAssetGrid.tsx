import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { VisualAssetCatalogItem } from "@ai-novel/shared/types/visualAsset";
import { Check, ImageOff, Info } from "lucide-react";
import { resolveImageAssetUrl } from "@/api/images";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatVisualAssetDate, getVisualAssetKindLabel } from "./visualAssetLibrary.labels";
import type { VisualAssetSelectionMode } from "./visualAssetLibrary.types";

interface VisualAssetGridProps {
  items: VisualAssetCatalogItem[];
  selectedIds: ReadonlySet<string>;
  selectionMode: VisualAssetSelectionMode;
  onSelect: (asset: VisualAssetCatalogItem) => void;
  onOpenDetails: (asset: VisualAssetCatalogItem) => void;
}

export function VisualAssetGrid({ items, selectedIds, selectionMode, onSelect, onOpenDetails }: VisualAssetGridProps) {
  useUiTranslation("visualAssets");
  return (
    <div className="columns-2 gap-3 sm:columns-3 xl:columns-4 2xl:columns-5" aria-label={uiI18n.t("visualAssetMasonryLabel", {ns: "visualAssets"})}>
      {items.map((asset) => {
        const isSelected = selectedIds.has(asset.assetId);
        const canSelect = selectionMode !== "browse" && Boolean(asset.url.trim());
        const sourceLabel = asset.source.label || getVisualAssetKindLabel(asset.kind);

        return (
          <div
            key={asset.assetId}
            className={cn(
              "group relative mb-3 min-w-0 break-inside-avoid overflow-hidden rounded-md border bg-background transition-colors",
              isSelected ? "border-primary ring-1 ring-primary/35" : "border-border/70 hover:border-foreground/35",
            )}
          >
            <button
              type="button"
              aria-pressed={selectionMode === "browse" ? undefined : isSelected}
              aria-label={canSelect ? uiI18n.t("selectSourceLabel", {ns: "visualAssets", sourceLabel: uiTextValue((sourceLabel), "template")}) : uiI18n.t("viewSourceLabel", {ns: "visualAssets", sourceLabel: uiTextValue((sourceLabel), "template")})}
              className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={() => onSelect(asset)}
            >
              <div className="relative overflow-hidden bg-muted">
                {asset.thumbnailUrl ? (
                  <img
                    src={resolveImageAssetUrl(asset.thumbnailUrl)}
                    alt={sourceLabel}
                    className="block h-auto w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex min-h-28 items-center justify-center text-muted-foreground">
                    <ImageOff className="h-5 w-5" aria-hidden="true" />
                  </div>
                )}
                {isSelected ? (
                  <span className="absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="sr-only">{uiI18n.t("selectedBadge", {ns: "visualAssets"})}</span>
                  </span>
                ) : null}
              </div>
              <div className="min-w-0 px-3 py-2.5">
                <div className="truncate text-sm font-medium text-foreground">{sourceLabel}</div>
                <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">{getVisualAssetKindLabel(asset.kind)}</span>
                  <span className="shrink-0">{formatVisualAssetDate(asset.createdAt)}</span>
                </div>
              </div>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute right-1.5 top-1.5 h-7 w-7 bg-background/80 opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
              aria-label={uiI18n.t("viewSourceLabelDetails", {ns: "visualAssets", sourceLabel: uiTextValue((sourceLabel), "template")})}
              onClick={() => onOpenDetails(asset)}
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        );
      })}
    </div>
  );
}
