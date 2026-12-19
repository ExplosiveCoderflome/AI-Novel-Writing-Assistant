import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { listImageAssets, resolveImageAssetUrl } from "@/api/images";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import type { NovelBasicFormState } from "../../novelBasicInfo.shared";
import type { StoryWorldSliceView } from "@ai-novel/shared/types/storyWorldSlice";
import { copyCoverLocalPath, normalizeCoverLocalPath } from "./coverPathClipboard";
import { NovelCoverDialog } from "./NovelCoverDialog";

interface GenreOption {
  id: string;
  label: string;
  path: string;
}

interface StoryModeOption {
  id: string;
  name: string;
  label: string;
  path: string;
}

interface WorldOption {
  id: string;
  name: string;
}

interface NovelCoverCardProps {
  novelId: string;
  basicForm: NovelBasicFormState;
  genreOptions: GenreOption[];
  storyModeOptions: StoryModeOption[];
  worldOptions: WorldOption[];
  worldSliceView?: StoryWorldSliceView | null;
}

export function NovelCoverCard(props: NovelCoverCardProps) {
  useUiTranslation("novelCover");
  const [open, setOpen] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const copyResetTimerRef = useRef<number | null>(null);

  const assetsQuery = useQuery({
    queryKey: queryKeys.images.assets("novel_cover", props.novelId),
    queryFn: () => listImageAssets({
      sceneType: "novel_cover",
      sceneId: props.novelId,
    }),
    staleTime: 30_000,
  });

  const assets = assetsQuery.data?.data ?? [];
  const primaryAsset = useMemo(
    () => assets.find((item) => item.isPrimary) ?? assets[0] ?? null,
    [assets],
  );
  const primaryLocalPath = normalizeCoverLocalPath(primaryAsset?.localPath);

  useEffect(() => {
    setCopiedPath(false);
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = null;
    }
  }, [primaryLocalPath]);

  useEffect(() => () => {
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
  }, []);

  const handleCopyPrimaryPath = async () => {
    if (!primaryLocalPath) {
      return;
    }
    const copied = await copyCoverLocalPath(primaryLocalPath);
    if (!copied) {
      toast.error(uiI18n.t("presentation.couldNotCopyCoverPath", { ns: "novelCover" }));
      return;
    }
    setCopiedPath(true);
    toast.success(uiI18n.t("presentation.coverPathCopied", { ns: "novelCover" }));
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = window.setTimeout(() => {
      setCopiedPath(false);
      copyResetTimerRef.current = null;
    }, 1600);
  };

  return (
    <>
      <section className="space-y-4 border-t border-border/60 pt-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1">
            <div className="text-sm font-semibold text-foreground">{uiI18n.t("novelCoverArtwork", {ns: "novelCover"})}</div>
            <div className="text-sm leading-6 text-muted-foreground">{uiI18n.t("generateTheCoverArtworkFirstThenRefineTitleTypography", {ns: "novelCover"})}</div>
          </div>
          <Button type="button" variant="outline" className="shrink-0" onClick={() => setOpen(true)}>
            {assets.length > 0 ? uiI18n.t("manageCoverGallery", {ns: "novelCover"}) : uiI18n.t("generateCoverArtwork", {ns: "novelCover"})}
          </Button>
        </div>

        {assetsQuery.isLoading ? (
          <div className="py-5 text-sm text-muted-foreground">{uiI18n.t("loadingTheCoverGallery", {ns: "novelCover"})}</div>
        ) : null}

        {!assetsQuery.isLoading && !primaryAsset ? (
          <div className="py-5 text-sm leading-6 text-muted-foreground">{uiI18n.t("chooseGenerateCoverArtworkToPrepareACoverBrief", {ns: "novelCover"})}</div>
        ) : null}

        {primaryAsset ? (
          <div className="grid gap-4 lg:grid-cols-[220px,1fr]">
            <div className="overflow-hidden rounded-lg bg-muted/20">
              <div className="aspect-[2/3] w-full">
                <img
                  src={resolveImageAssetUrl(primaryAsset.url)}
                  alt={uiI18n.t("currentCoverFor", {ns: "novelCover", value1: uiTextValue((props.basicForm.title || uiI18n.t("contextNovel", {ns: "novelCover"})), "template")})}
                  className="h-full w-full object-cover"
                  loading="lazy"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">{uiI18n.t("currentMainCover", {ns: "novelCover"})}</span>
                <span className="text-xs text-muted-foreground"><UiText namespace="novelCover" messageKey="coverCandidates" values={{length: (assets.length)}} /></span>
              </div>

              <div className="text-sm leading-6 text-muted-foreground">{uiI18n.t("chooseAGeneratedImageAsTheMainCoverYou", {ns: "novelCover"})}</div>

              {primaryLocalPath ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/35 px-3 py-2">
                  <div className="min-w-0 flex-1 break-all text-xs leading-5 text-muted-foreground">
                    <UiText namespace="novelCover" messageKey="localPathValue" values={{ localPath: primaryLocalPath }} />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    onClick={() => {
                      void handleCopyPrimaryPath();
                    }}
                  >
                    {copiedPath ? <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />}
                    {copiedPath ? uiI18n.t("copiedPath", { ns: "novelCover" }) : uiI18n.t("copyPath", { ns: "novelCover" })}
                  </Button>
                </div>
              ) : null}

              {assets.length > 1 ? (
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-5 lg:grid-cols-6">
                  {assets.slice(0, 6).map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      className="overflow-hidden rounded-lg bg-muted/15 opacity-80 transition hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      onClick={() => setOpen(true)}
                      title={uiI18n.t("openCoverGallery", {ns: "novelCover"})}
                    >
                      <div className="aspect-[2/3] w-full">
                        <img
                          src={resolveImageAssetUrl(asset.url)}
                          alt={uiI18n.t("coverCandidateFor", {ns: "novelCover", value1: uiTextValue((props.basicForm.title || uiI18n.t("contextNovel", {ns: "novelCover"})), "template")})}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      </div>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      <NovelCoverDialog
        open={open}
        novelId={props.novelId}
        basicForm={props.basicForm}
        genreOptions={props.genreOptions}
        storyModeOptions={props.storyModeOptions}
        worldOptions={props.worldOptions}
        worldSliceView={props.worldSliceView}
        onOpenChange={setOpen}
      />
    </>
  );
}
