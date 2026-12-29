import { useMemo, useState } from "react";
import { Bookmark, Check, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import type { APIKeyStatus } from "@/api/settings";
import type { ModelRoutePreset } from "@ai-novel/shared/types/novel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDateTime, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { getProviderDisplayName } from "../../modelRoutes.utils";

interface RoutePresetsSectionProps {
  presets: ModelRoutePreset[];
  isLoading: boolean;
  isError: boolean;
  providerConfigs: APIKeyStatus[];
  isSavingPreset: boolean;
  applyingPresetId: string | null;
  deletingPresetId: string | null;
  canSaveCurrent: boolean;
  onSavePreset: (input: { id?: string; name: string; description?: string }) => Promise<void>;
  onApplyPreset: (preset: ModelRoutePreset) => Promise<void>;
  onDeletePreset: (preset: ModelRoutePreset) => Promise<void>;
  onRetryLoad: () => void;
}

function summarizePreset(preset: ModelRoutePreset, providerConfigs: APIKeyStatus[]): string {
  const providers = Array.from(new Set(preset.routes.map((item) => item.provider)));
  const models = Array.from(new Set(preset.routes.map((item) => item.model)));
  const providerLabels = providers.slice(0, 2).map((item) => getProviderDisplayName(providerConfigs, item));
  const providerSummary = providers.length > 2
    ? `${providerLabels.join(" / ")} +${providers.length - 2}`
    : providerLabels.join(" / ");
  const modelSummary = models.length === 1
    ? models[0]
    : uiI18n.t("routePresets.modelCountSummary", { ns: "settingsPages", count: models.length });
  return `${providerSummary} · ${modelSummary}`;
}

export function RoutePresetsSection({
  presets,
  isLoading,
  isError,
  providerConfigs,
  isSavingPreset,
  applyingPresetId,
  deletingPresetId,
  canSaveCurrent,
  onSavePreset,
  onApplyPreset,
  onDeletePreset,
  onRetryLoad,
}: RoutePresetsSectionProps) {
  const { i18n } = useUiTranslation("settingsPages");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [activePresetId, setActivePresetId] = useState<string | null>(null);

  const isBusy = isSavingPreset || Boolean(applyingPresetId) || Boolean(deletingPresetId);
  const presetSummaries = useMemo(
    () => new Map(presets.map((preset) => [preset.id, summarizePreset(preset, providerConfigs)])),
    [presets, providerConfigs, i18n.language],
  );

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed || !canSaveCurrent) return;
    try {
      await onSavePreset({
        name: trimmed,
        ...(description.trim() ? { description: description.trim() } : {}),
      });
      setName("");
      setDescription("");
      setShowCreateForm(false);
    } catch {
      // Error feedback is handled by the parent mutation.
    }
  };

  return (
    <section
      aria-label={uiI18n.t("routePresets.title", { ns: "settingsPages" })}
      className="space-y-3 rounded-xl bg-muted/30 px-4 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Bookmark className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <h2>{uiI18n.t("routePresets.title", { ns: "settingsPages" })}</h2>
            {presets.length > 0 ? (
              <Badge variant="secondary" className="tabular-nums">
                {presets.length}
              </Badge>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {presets.length === 0 && !isLoading && !isError
              ? uiI18n.t("routePresets.emptyHint", { ns: "settingsPages" })
              : uiI18n.t("routePresets.description", { ns: "settingsPages" })}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isError ? (
            <Button type="button" size="sm" variant="outline" onClick={onRetryLoad}>
              <RefreshCw className="h-3.5 w-3.5" />
              {uiI18n.t("reload", { ns: "settingsPages" })}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant={showCreateForm ? "secondary" : "outline"}
            disabled={!canSaveCurrent || isBusy}
            onClick={() => setShowCreateForm((prev) => !prev)}
          >
            <Plus className="h-3.5 w-3.5" />
            {uiI18n.t("routePresets.saveCurrentButton", { ns: "settingsPages" })}
          </Button>
        </div>
      </div>

      {showCreateForm ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background p-3 sm:flex-row sm:items-center">
          <Input
            value={name}
            maxLength={60}
            disabled={isSavingPreset}
            aria-label={uiI18n.t("routePresets.nameLabel", { ns: "settingsPages" })}
            placeholder={uiI18n.t("routePresets.namePlaceholder", { ns: "settingsPages" })}
            className="sm:w-56"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void handleCreate();
              }
            }}
          />
          <Input
            value={description}
            maxLength={200}
            disabled={isSavingPreset}
            aria-label={uiI18n.t("routePresets.noteLabel", { ns: "settingsPages" })}
            placeholder={uiI18n.t("routePresets.notePlaceholder", { ns: "settingsPages" })}
            className="flex-1"
            onChange={(event) => setDescription(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void handleCreate();
              }
            }}
          />
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              disabled={!name.trim() || !canSaveCurrent || isSavingPreset}
              onClick={() => void handleCreate()}
            >
              {isSavingPreset ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {uiI18n.t("routePresets.confirmSaveButton", { ns: "settingsPages" })}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isSavingPreset}
              onClick={() => setShowCreateForm(false)}
            >
              {uiI18n.t("routePresets.cancelButton", { ns: "settingsPages" })}
            </Button>
          </div>
        </div>
      ) : null}

      {isLoading ? (
        <p role="status" className="text-xs text-muted-foreground">
          {uiI18n.t("routePresets.loading", { ns: "settingsPages" })}
        </p>
      ) : isError ? (
        <p role="alert" className="text-xs text-destructive">
          {uiI18n.t("routePresets.loadFailed", { ns: "settingsPages" })}
        </p>
      ) : presets.length === 0 ? null : (
        <div className="divide-y divide-border/50 rounded-lg border border-border/60 bg-background">
          {presets.map((preset) => {
            const isApplying = applyingPresetId === preset.id;
            const isDeleting = deletingPresetId === preset.id;
            const isRecentlyApplied = activePresetId === preset.id;
            return (
              <div
                key={preset.id}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">{preset.name}</span>
                    {isRecentlyApplied ? (
                      <Badge variant="secondary" className="text-[11px]">
                        {uiI18n.t("routePresets.justAppliedBadge", { ns: "settingsPages" })}
                      </Badge>
                    ) : null}
                    <span className="text-xs text-muted-foreground">
                      {presetSummaries.get(preset.id)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>
                      {uiI18n.t("routePresets.routeCountLabel", {
                        ns: "settingsPages",
                        count: preset.routes.length,
                      })}
                    </span>
                    {preset.structuredFallback ? (
                      <span>· {uiI18n.t("routePresets.includesFallback", { ns: "settingsPages" })}</span>
                    ) : null}
                    {preset.description ? <span className="truncate">· {preset.description}</span> : null}
                    <span className="tabular-nums">· {formatDateTime(preset.updatedAt)}</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    disabled={isBusy}
                    onClick={async () => {
                      try {
                        await onApplyPreset(preset);
                        setActivePresetId(preset.id);
                      } catch {
                        // Error feedback is handled by the parent mutation.
                      }
                    }}
                  >
                    {isApplying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    {uiI18n.t("routePresets.applyButton", { ns: "settingsPages" })}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isBusy || !canSaveCurrent}
                    title={uiI18n.t("routePresets.overwriteHint", { ns: "settingsPages" })}
                    onClick={async () => {
                      try {
                        await onSavePreset({
                          id: preset.id,
                          name: preset.name,
                          description: preset.description,
                        });
                      } catch {
                        // Error feedback is handled by the parent mutation.
                      }
                    }}
                  >
                    {uiI18n.t("routePresets.overwriteButton", { ns: "settingsPages" })}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={isBusy}
                    aria-label={uiI18n.t("routePresets.deleteAria", { ns: "settingsPages", name: preset.name })}
                    onClick={async () => {
                      try {
                        await onDeletePreset(preset);
                      } catch {
                        // Error feedback is handled by the parent mutation.
                      }
                    }}
                  >
                    {isDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
