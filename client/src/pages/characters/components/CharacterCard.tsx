import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState, type ReactNode } from "react";
import type { ImageAsset } from "@ai-novel/shared/types/image";
import { resolveImageAssetUrl } from "@/api/images";
import type { BaseCharacter } from "@ai-novel/shared/types/novel";
import { MessageCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";

interface CharacterCardProps {
  character: BaseCharacter;
  assets: ImageAsset[];
  assetsLoading?: boolean;
  imagesEnabled?: boolean;
  onGenerateImage: () => void;
  onSetPrimary: (assetId: string) => void;
  onDeleteAsset: (asset: ImageAsset) => Promise<void>;
  onEdit: () => void;
  onDelete: () => void;
  onConversation: () => void;
  settingPrimary?: boolean;
  deletingAssetId?: string | null;
  deleting?: boolean;
  extraActions?: ReactNode;
}

export function CharacterCard({
  character,
  assets,
  assetsLoading,
  imagesEnabled = true,
  onGenerateImage,
  onSetPrimary,
  onDeleteAsset,
  onEdit,
  onDelete,
  onConversation,
  settingPrimary,
  deletingAssetId,
  deleting,
  extraActions,
}: CharacterCardProps) {
  useUiTranslation("characters");
  const [previewAsset, setPreviewAsset] = useState<ImageAsset | null>(null);

  const handleDeleteAsset = async (asset: ImageAsset) => {
    const confirmed = window.confirm(uiI18n.t("deleteImage", { ns: "interaction" }));
    if (!confirmed) {
      return;
    }
    try {
      await onDeleteAsset(asset);
      setPreviewAsset((current) => (current?.id === asset.id ? null : current));
    } catch (error) {
      window.alert(error instanceof Error ? error.message : uiI18n.t("deleteImageError", { ns: "interaction" }));
    }
  };

  return (
    <article className="overflow-hidden rounded-md border border-border/80 bg-background">
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-foreground">{character.name}</h3>
            <Badge variant="secondary">{character.role || uiI18n.t("roleNotSet", {ns: "characters"})}</Badge>
            {character.category && character.category !== character.role ? (
              <Badge variant="outline">{character.category}</Badge>
            ) : null}
          </div>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
            {character.personality || uiI18n.t("noPersonalityYet", {ns: "characters"})}
          </p>
        </div>
        <div className="mobile-full-actions flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
          {extraActions}
          <Button size="sm" variant="outline" onClick={onConversation}>
            <MessageCircle className="mr-1.5 h-3.5 w-3.5" />{uiI18n.t("talkToCharacter", {ns: "characters"})}</Button>
          {imagesEnabled ? <Button size="sm" variant="outline" onClick={onGenerateImage}>{uiI18n.t("generatePortrait", {ns: "characters"})}</Button> : null}
          <Button size="sm" variant="outline" onClick={onEdit}>{uiI18n.t("edit", {ns: "characters"})}</Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={onDelete}
            disabled={deleting}
          >
            {deleting ? uiI18n.t("deleting", {ns: "characters"}) : uiI18n.t("delete", {ns: "characters"})}
          </Button>
        </div>
      </div>

      <div className="grid gap-px border-y border-border/70 bg-border/70 sm:grid-cols-2 xl:grid-cols-3">
        <CharacterFact label={uiI18n.t("backgroundAndOrigin", {ns: "characters"})} value={character.background} />
        <CharacterFact label={uiI18n.t("growthDirection", {ns: "characters"})} value={character.development} />
        <CharacterFact label={uiI18n.t("weaknessesAndCosts", {ns: "characters"})} value={character.weaknesses} />
        <CharacterFact label={uiI18n.t("appearanceAndBuild", {ns: "characters"})} value={character.appearance} />
        <CharacterFact label={uiI18n.t("habitsAndTalents", {ns: "characters"})} value={character.interests} />
        <CharacterFact label={uiI18n.t("keyExperiences", {ns: "characters"})} value={character.keyEvents} />
      </div>

      {imagesEnabled ? <div className="space-y-3 px-4 py-4">
        <div>
          <div className="text-sm font-semibold text-foreground">{uiI18n.t("characterPortrait", {ns: "characters"})}</div>
          <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("savePrimaryForConsistency", {ns: "characters"})}</div>
        </div>
        {assetsLoading ? <div className="text-xs text-muted-foreground">{uiI18n.t("loading", {ns: "characters"})}</div> : null}
        {!assetsLoading && assets.length === 0 ? (
          <div className="text-xs text-muted-foreground">{uiI18n.t("noImageGenerateHint", {ns: "characters"})}</div>
        ) : null}
        {assets.length > 0 ? (
          <div className="grid justify-items-start gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {assets.map((asset) => (
              <div key={asset.id} className="w-full max-w-[300px] space-y-2 rounded-md border border-border/80 p-2">
                <button
                  type="button"
                  className="block aspect-square w-full overflow-hidden rounded-md bg-muted"
                  onClick={() => setPreviewAsset(asset)}
                  title={uiI18n.t("clickToPreview", {ns: "characters"})}
                >
                  <img
                    src={resolveImageAssetUrl(asset.url)}
                    alt={uiI18n.t("namePortrait", {ns: "characters", name: uiTextValue((character.name), "template")})}
                    className="h-full w-full object-cover transition-transform duration-200 hover:scale-[1.02]"
                    loading="lazy"
                  />
                </button>
                <details className="text-[11px] leading-4 text-muted-foreground">
                  <summary className="cursor-pointer select-none">{uiI18n.t("fileDetails", {ns: "characters"})}</summary>
                  <div className="mt-1 break-all"><UiText namespace="characters" messageKey="assetLocalPathSummary" values={{value1: (asset.localPath ?? uiI18n.t("noLocalFile", {ns: "characters"}))}} /></div>
                </details>
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs text-muted-foreground">{asset.isPrimary ? uiI18n.t("primaryImage", {ns: "characters"}) : uiI18n.t("candidateImage", {ns: "characters"})}</div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={asset.isPrimary || settingPrimary || deletingAssetId === asset.id}
                      onClick={() => onSetPrimary(asset.id)}
                    >{uiI18n.t("setAsPrimary", {ns: "characters"})}</Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      disabled={deletingAssetId === asset.id}
                      onClick={() => void handleDeleteAsset(asset)}
                    >
                      {deletingAssetId === asset.id ? uiI18n.t("deleting", {ns: "characters"}) : uiI18n.t("delete", {ns: "characters"})}
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div> : null}

      <Dialog
        open={Boolean(previewAsset)}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewAsset(null);
          }
        }}
      >
        <AppDialogContent
          className="max-w-[1000px]"
          title={previewAsset ? uiI18n.t("nameImagePreview", {ns: "characters", name: uiTextValue((character.name), "template")}) : uiI18n.t("imagePreview", {ns: "characters"})}
          bodyClassName="space-y-3"
          footer={previewAsset ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={previewAsset.isPrimary || settingPrimary || deletingAssetId === previewAsset.id}
                onClick={() => onSetPrimary(previewAsset.id)}
              >{uiI18n.t("setAsPrimary", {ns: "characters"})}</Button>
              <Button
                type="button"
                variant="destructive"
                disabled={deletingAssetId === previewAsset.id}
                onClick={() => void handleDeleteAsset(previewAsset)}
              >
                {deletingAssetId === previewAsset.id ? uiI18n.t("deleting", {ns: "characters"}) : uiI18n.t("deleteImage", {ns: "characters"})}
              </Button>
            </>
          ) : null}
          footerClassName="gap-2"
        >
          {previewAsset ? (
            <>
              <div className="flex max-h-[70vh] items-center justify-center overflow-auto rounded-md bg-muted/30 p-2">
                <img
                  src={resolveImageAssetUrl(previewAsset.url)}
                  alt={uiI18n.t("namePreviewImage", {ns: "characters", name: uiTextValue((character.name), "template")})}
                  className="max-h-[66vh] w-auto max-w-full rounded-md object-contain"
                />
              </div>
              {previewAsset.localPath ? (
                <div className="text-xs text-muted-foreground break-all"><UiText namespace="characters" messageKey="localPathValue" values={{localPath: (previewAsset.localPath)}} /></div>
              ) : null}
            </>
          ) : null}
        </AppDialogContent>
      </Dialog>
    </article>
  );
}

function CharacterFact(props: { label: string; value?: string | null }) {
  useUiTranslation("characters");
  return (
    <div className="min-w-0 bg-background px-4 py-3">
      <div className="text-xs font-medium text-muted-foreground">{props.label}</div>
      <div className="mt-1 line-clamp-3 text-sm leading-6 text-foreground">
        {props.value?.trim() || uiI18n.t("toBeFilled", {ns: "characters"})}
      </div>
    </div>
  );
}
