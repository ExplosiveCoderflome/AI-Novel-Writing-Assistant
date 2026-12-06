import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { exportComicEpisode, downloadComicExport, type ComicEpisode } from "@/api/comic";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { createDownload } from "@/lib/download";
import UiText from "@/components/i18n/LocalizedText";
import SelectControl from "@/components/common/SelectControl";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

export function ExportPanel({ episodes }: { episodes: ComicEpisode[] }) {
  useUiTranslation("comic");
  const [selectedEpId, setSelectedEpId] = useState(episodes[0]?.id ?? "");
  const [format, setFormat] = useState<"long_image" | "sliced">("long_image");
  const [sliceMaxHeight, setSliceMaxHeight] = useState(16000);
  const episodeId = episodes.some(ep => ep.id === selectedEpId) ? selectedEpId : episodes[0]?.id ?? "";
  const validHeight = Number.isInteger(sliceMaxHeight) && sliceMaxHeight >= 400 && sliceMaxHeight <= 16000;
  const exportMut = useMutation({
    mutationFn: async (episodeId: string) => {
      const result = await exportComicEpisode(episodeId, { format,
        ...(format === "sliced" ? { spec: { sliceMaxHeight } } : {}) });
      const download = await downloadComicExport(result);
      createDownload(download.blob, download.fileName);
    },
    onSuccess: () => toast.success(uiI18n.t("exportDownloadStarted", { ns: "comic" })),
    onError: (e) => toast.error(String(e)),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-end">
        <div className="space-y-1">
          <label htmlFor="comic-export-episode" className="text-sm font-medium">{uiI18n.t("selectEpisode", {ns: "comic"})}</label>
          <SelectControl
            id="comic-export-episode"
            disabled={exportMut.isPending}
            className="rounded-md border bg-background px-3 py-2 text-sm"
            value={episodeId}
            onChange={(e) => setSelectedEpId(e.target.value)}
          >
            {episodes.map((ep) => (
              <option key={ep.id} value={ep.id}><UiText namespace="comic" messageKey="episodeOptionLabel" values={{order: (ep.order), value2: (ep.title ? `《${ep.title}》` : ""), value3: (ep._count?.panels ?? 0)}} /></option>
            ))}
          </SelectControl>
        </div>
        <div className="space-y-1">
          <label htmlFor="comic-export-format" className="text-sm font-medium">{uiI18n.t("exportFormat", { ns: "comic" })}</label>
          <SelectControl id="comic-export-format" value={format} disabled={exportMut.isPending}
            onChange={event => setFormat(event.target.value as typeof format)}>
            <option value="long_image">{uiI18n.t("exportLongImage", { ns: "comic" })}</option>
            <option value="sliced">{uiI18n.t("exportSliced", { ns: "comic" })}</option>
          </SelectControl>
        </div>
        {format === "sliced" && <div className="space-y-1">
          <label htmlFor="comic-export-height" className="text-sm font-medium">{uiI18n.t("exportSliceHeight", { ns: "comic" })}</label>
          <input id="comic-export-height" type="number" min={400} max={16000} step={1}
            value={sliceMaxHeight || ""} disabled={exportMut.isPending}
            aria-invalid={!validHeight} className="h-9 w-32 rounded-md border bg-background px-3 text-sm"
            onChange={event => setSliceMaxHeight(Number(event.target.value))} />
        </div>}
        <Button
          type="button"
          disabled={!episodeId || exportMut.isPending || (format === "sliced" && !validHeight)}
          onClick={() => exportMut.mutate(episodeId)}
        >
          <Download className="h-4 w-4" />
          {exportMut.isPending ? uiI18n.t("exportingStatus", {ns: "comic"}) : uiI18n.t("exportDownload", {ns: "comic"})}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{uiI18n.t("exportPrerequisiteHint", {ns: "comic"})}</p>
      <p className="text-xs text-muted-foreground">{uiI18n.t("exportDownloadHint", { ns: "comic" })}</p>
    </div>
  );
}
