import { formatNumber } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";
import { characterAssetImageUrl, createCharacterAsset, deleteCharacterAsset, generateCharacterAssetImage, prepareCharacterAssetImage, listCharacterAssets, uploadCharacterAssetImage, type CharacterAssetType, type AssetImageData, type ComicCharacterAsset, type ComicCharacter } from "@/api/comic";
import { ImageGenerationConfirmDialog } from "@/components/image/ImageGenerationConfirmDialog";
import { useImageGenerationFlow } from "@/components/image/useImageGenerationFlow";
import { toast } from "@/components/ui/toast";
import { GeneratedImageCard } from "@/components/comic/GeneratedImageCard";

const ASSET_TYPE_LABELS: Record<CharacterAssetType, string> = {
  get costume(){return uiI18n.t("presentation.costume", {ns: "comicCharacters"});},
  get weapon(){return uiI18n.t("presentation.weapon", {ns: "comicCharacters"});},
  get item(){return uiI18n.t("presentation.item", {ns: "comicCharacters"});},
  get vehicle(){return uiI18n.t("presentation.vehicle", {ns: "comicCharacters"});},
  get ability(){return uiI18n.t("presentation.ability", {ns: "comicCharacters"});},
  get other(){return uiI18n.t("presentation.other", {ns: "comicCharacters"});},
};

const ASSET_TYPE_ORDER: CharacterAssetType[] = ["costume", "weapon", "item", "vehicle", "ability", "other"];

const ASSET_TYPE_ACCENT: Record<CharacterAssetType, { chip: string; dot: string; soft: string }> = {
  costume: { chip: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-700/50 dark:bg-violet-900/20 dark:text-violet-300", dot: "bg-violet-500", soft: "hover:bg-violet-50 hover:border-violet-300 dark:hover:bg-violet-900/20" },
  weapon:  { chip: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-700/50 dark:bg-rose-900/20 dark:text-rose-300", dot: "bg-rose-500", soft: "hover:bg-rose-50 hover:border-rose-300 dark:hover:bg-rose-900/20" },
  item:    { chip: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-700/50 dark:bg-amber-900/20 dark:text-amber-300", dot: "bg-amber-500", soft: "hover:bg-amber-50 hover:border-amber-300 dark:hover:bg-amber-900/20" },
  vehicle: { chip: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-700/50 dark:bg-sky-900/20 dark:text-sky-300", dot: "bg-sky-500", soft: "hover:bg-sky-50 hover:border-sky-300 dark:hover:bg-sky-900/20" },
  ability: { chip: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-700/50 dark:bg-emerald-900/20 dark:text-emerald-300", dot: "bg-emerald-500", soft: "hover:bg-emerald-50 hover:border-emerald-300 dark:hover:bg-emerald-900/20" },
  other:   { chip: "border-border bg-muted text-muted-foreground", dot: "bg-muted-foreground/60", soft: "hover:bg-muted/60" },
};

const STATUS_DOT_STYLE: Record<string, string> = {
  idle: "bg-muted-foreground/30",
  generating: "bg-sky-500 animate-pulse",
  done: "bg-emerald-500",
  error: "bg-rose-500",
};

const STATUS_DOT_TITLE: Record<string, string> = {
  get idle(){return uiI18n.t("presentation.notGenerated", {ns: "comicCharacters"});},
  get generating(){return uiI18n.t("presentation.generating", {ns: "comicCharacters"});},
  get done(){return uiI18n.t("presentation.ready", {ns: "comicCharacters"});},
  get error(){return uiI18n.t("presentation.generationFailed", {ns: "comicCharacters"});},
};

function parseAssetImageData(raw: string | null): AssetImageData {
  if (!raw) return { status: "idle" };
  try { return JSON.parse(raw) as AssetImageData; } catch { return { status: "idle" }; }
}

function AssetCard({
  asset,
  provider,
  onDeleted,
  onUpdated,
}: {
  asset: ComicCharacterAsset;
  provider: string;
  onDeleted: () => void;
  onUpdated: () => void;
}) {
  useUiTranslation("comicCharacters");
  const imageData = parseAssetImageData(asset.imageData);
  const flow = useImageGenerationFlow();

  const triggerGen = () => {
    flow.start({
      prepare: () => prepareCharacterAssetImage(asset.id, provider || undefined),
      generate: (overrides) => generateCharacterAssetImage(asset.id, provider || undefined, overrides),
      onSuccess: onUpdated,
    });
  };

  const uploadMut = useMutation({
    mutationFn: (file: File) => uploadCharacterAssetImage(asset.id, file),
    onSuccess: onUpdated,
    onError: (e) => toast.error(String(e)),
  });

  const deleteMut = useMutation({
    mutationFn: () => deleteCharacterAsset(asset.id),
    onSuccess: onDeleted,
    onError: (e) => toast.error(String(e)),
  });

  const accent = ASSET_TYPE_ACCENT[asset.assetType as CharacterAssetType] ?? ASSET_TYPE_ACCENT.other;
  const status = (imageData.status ?? "idle") as "idle" | "generating" | "done" | "error";

  return (
    <>
      <ImageGenerationConfirmDialog {...flow.dialogProps} />
      <GeneratedImageCard
        status={status}
        imageUrl={status === "done" ? characterAssetImageUrl(asset.id, imageData.generatedAt) : undefined}
        errorMessage={imageData.error}
        title={asset.name}
        subtitle={asset.description ?? undefined}
        typeBadge={{ label: ASSET_TYPE_LABELS[asset.assetType as CharacterAssetType] ?? asset.assetType, className: accent.chip }}
        onGenerate={triggerGen}
        onUpload={(file) => uploadMut.mutate(file)}
        onDelete={() => deleteMut.mutate()}
        busy={uploadMut.isPending || deleteMut.isPending}
        confirmDeleteText={uiI18n.t("presentation.deleteAssetConfirmation", {ns:"comicCharacters",name:asset.name})}
      />
    </>
  );
}

function AssetTypeChip({
  type,
  active,
  onClick,
}: {
  type: CharacterAssetType;
  active: boolean;
  onClick: () => void;
}) {
  useUiTranslation("comicCharacters");
  const accent = ASSET_TYPE_ACCENT[type];
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all",
        active
          ? `${accent.chip} ring-2 ring-offset-1 ring-offset-background ring-current/40`
          : `border-border bg-background text-muted-foreground ${accent.soft}`,
      ].join(" ")}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${accent.dot}`} />
      {ASSET_TYPE_LABELS[type]}
    </button>
  );
}

function AssetAddRow({
  type,
  characterId,
  projectId,
  onCreated,
  onClose,
}: {
  type: CharacterAssetType;
  characterId: string;
  projectId: string;
  onCreated: () => void;
  onClose: () => void;
}) {
  useUiTranslation("comicCharacters");
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const createMut = useMutation({
    mutationFn: () =>
      createCharacterAsset({
        characterId,
        projectId,
        assetType: type,
        name: name.trim(),
        description: desc.trim() || undefined,
      }),
    onSuccess: () => {
      onCreated();
      setName("");
      setDesc("");
      setTimeout(() => inputRef.current?.focus(), 0);
    },
    onError: (e) => toast.error(String(e)),
  });

  const accent = ASSET_TYPE_ACCENT[type];
  const placeholderName = type === "costume" ? uiI18n.t("presentation.battleOutfit", {ns: "comicCharacters"}) : type === "weapon" ? uiI18n.t("presentation.moonlightSword", {ns: "comicCharacters"}) : type === "vehicle" ? uiI18n.t("presentation.snowTreadingHorse", {ns: "comicCharacters"}) : type === "ability" ? uiI18n.t("presentation.cloudBreakingSwordTechnique", {ns: "comicCharacters"}) : uiI18n.t("presentation.sectToken", {ns: "comicCharacters"});

  return (
    <div className="mb-3 rounded-lg border-2 border-dashed border-primary/30 bg-background px-3 py-2.5">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className={`h-1.5 w-1.5 rounded-full ${accent.dot}`} />
          <p className="text-[11px] font-semibold text-foreground"><UiText namespace="comicCharacters" messageKey="add" values={{value1: (ASSET_TYPE_LABELS[type])}} /></p>
          <span className="text-[10px] text-muted-foreground">{uiI18n.t("enterToAddEscToCloseAddMoreWithout", {ns: "comicCharacters"})}</span>
        </div>
        <button
          type="button"
          className="text-[11px] text-muted-foreground hover:text-foreground"
          onClick={onClose}
        >{uiI18n.t("done", {ns: "comicCharacters"})}</button>
      </div>
      <div className="flex gap-2">
        <input
          ref={inputRef}
          className="flex-1 rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none focus:border-primary focus:ring-1 focus:ring-primary/20"
          placeholder={uiI18n.t("nameEG", {ns: "comicCharacters", value1: uiTextValue((ASSET_TYPE_LABELS[type]), "template"), placeholderName: uiTextValue((placeholderName), "template")})}
          value={name}
          disabled={createMut.isPending}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && name.trim()) createMut.mutate();
            if (e.key === "Escape") onClose();
          }}
        />
        <input
          className="flex-[1.2] rounded-md border bg-background px-2.5 py-1.5 text-xs outline-none focus:border-primary focus:ring-1 focus:ring-primary/20"
          placeholder={uiI18n.t("appearanceDescriptionOptionalUsedInImageGeneration", {ns: "comicCharacters"})}
          value={desc}
          disabled={createMut.isPending}
          onChange={(e) => setDesc(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && name.trim()) createMut.mutate();
            if (e.key === "Escape") onClose();
          }}
        />
        <button
          type="button"
          disabled={!name.trim() || createMut.isPending}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
          onClick={() => createMut.mutate()}
        >
          {createMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : uiI18n.t("add2", {ns: "comicCharacters"})}
        </button>
      </div>
    </div>
  );
}

export function AssetSection({
  character,
  provider,
}: {
  character: ComicCharacter;
  provider: string;
}) {
  useUiTranslation("comicCharacters");
  const queryClient = useQueryClient();
  const [activeAddType, setActiveAddType] = useState<CharacterAssetType | null>(null);

  const assetsKey = ["comic", "character-assets", character.id];

  const { data: assets = [], isLoading } = useQuery({
    queryKey: assetsKey,
    queryFn: () => listCharacterAssets(character.id),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: assetsKey });

  const grouped = ASSET_TYPE_ORDER
    .map((type) => ({ type, items: assets.filter((a) => a.assetType === type) }))
    .filter((g) => g.items.length > 0);

  const isEmpty = !isLoading && assets.length === 0;

  return (
    <div className="border-t bg-muted/10 px-4 py-4">
      {/* 标题 */}
      <div className="mb-2.5 flex items-baseline gap-2">
        <p className="text-sm font-semibold">{uiI18n.t("characterAssetLibrary", {ns: "comicCharacters"})}</p>
        <span className="text-[11px] text-muted-foreground">
          {assets.length > 0
            ? uiI18n.t("presentation.assetsGrouped", {ns:"comicCharacters",count:assets.length,quantity:formatNumber(assets.length)})
            : uiI18n.t("savedCostumesWeaponsAndItemsAreAddedToReference", {ns: "comicCharacters"})}
        </span>
      </div>

      {/* 类型快捷条 = 主入口 */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] text-muted-foreground">{uiI18n.t("add3", {ns: "comicCharacters"})}</span>
        {ASSET_TYPE_ORDER.map((t) => (
          <AssetTypeChip
            key={t}
            type={t}
            active={activeAddType === t}
            onClick={() => setActiveAddType(activeAddType === t ? null : t)}
          />
        ))}
      </div>

      {activeAddType && (
        <AssetAddRow
          key={activeAddType}
          type={activeAddType}
          characterId={character.id}
          projectId={character.projectId}
          onCreated={refresh}
          onClose={() => setActiveAddType(null)}
        />
      )}

      {isLoading && (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {uiI18n.t("loading", {ns: "comicCharacters"})}</div>
      )}

      {isEmpty && !activeAddType && (
        <div className="rounded-lg border border-dashed bg-background/50 px-4 py-8 text-center">
          <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Plus className="h-5 w-5" />
          </div>
          <p className="text-xs font-semibold text-foreground">{uiI18n.t("noAssetsYet", {ns: "comicCharacters"})}</p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            {uiI18n.t("selectAnAssetTypeAboveToAddOne", {ns: "comicCharacters"})}<br />
            {uiI18n.t("matchingAssetsAreAddedToReferenceImagesToKeep", {ns: "comicCharacters"})}</p>
        </div>
      )}

      {grouped.length > 0 && (
        <div className="space-y-4">
          {grouped.map(({ type, items }) => {
            const accent = ASSET_TYPE_ACCENT[type];
            return (
              <div key={type}>
                <div className="mb-1.5 flex items-center gap-1.5">
                  <span className={`h-1.5 w-1.5 rounded-full ${accent.dot}`} />
                  <span className="text-[11px] font-semibold text-foreground">
                    {ASSET_TYPE_LABELS[type]}
                  </span>
                  <span className="text-[10px] text-muted-foreground">{formatNumber(items.length)}</span>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                  {items.map((asset) => (
                    <AssetCard
                      key={asset.id}
                      asset={asset}
                      provider={provider}
                      onDeleted={refresh}
                      onUpdated={refresh}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
