import { useMemo, useState } from "react";
import type { APIKeyStatus } from "@/api/settings";
import SearchableSelect from "@/components/common/SearchableSelect";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useTranslation } from "@/i18n";
import {
  getModelOptions,
  getPreferredModel,
  getProviderConfig,
  getProviderDisplayName,
} from "../../modelRoutes.utils";

interface DualModelRoutePanelProps {
  providerConfigs: APIKeyStatus[];
  providerOptions: string[];
  initialPrimary: { provider: string; model: string };
  initialLightweight: { provider: string; model: string };
  isSaving: boolean;
  onSaveDual: (input: {
    primaryProvider: string;
    primaryModel: string;
    lightweightProvider: string;
    lightweightModel: string;
  }) => void;
}

export function DualModelRoutePanel({
  providerConfigs,
  providerOptions,
  initialPrimary,
  initialLightweight,
  isSaving,
  onSaveDual,
}: DualModelRoutePanelProps) {
  const { t } = useTranslation("settingsPages");
  const [primaryDraft, setPrimaryDraft] = useState<{ provider: string; model: string } | null>(null);
  const [lightweightDraft, setLightweightDraft] = useState<{ provider: string; model: string } | null>(null);

  const primaryProvider = primaryDraft?.provider ?? initialPrimary.provider;
  const primaryModel = primaryDraft?.model ?? initialPrimary.model;
  const lightweightProvider = lightweightDraft?.provider ?? initialLightweight.provider;
  const lightweightModel = lightweightDraft?.model ?? initialLightweight.model;

  const primaryModelOptions = useMemo(
    () => getModelOptions(providerConfigs, primaryProvider, primaryModel),
    [providerConfigs, primaryProvider, primaryModel],
  );
  const lightweightModelOptions = useMemo(
    () => getModelOptions(providerConfigs, lightweightProvider, lightweightModel),
    [providerConfigs, lightweightProvider, lightweightModel],
  );

  const providerSelectOptions = useMemo(
    () => providerOptions.map((item) => ({
      value: item,
      label: getProviderDisplayName(providerConfigs, item),
    })),
    [providerConfigs, providerOptions],
  );

  const canSave = Boolean(
    primaryProvider.trim()
    && primaryModel.trim()
    && lightweightProvider.trim()
    && lightweightModel.trim(),
  );

  return (
    <section className="space-y-4 rounded-xl bg-muted/30 p-5" data-testid="dual-model-route-panel">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-foreground">
          {t("modelManagement.routeSetupMode.dualTitle")}
        </h2>
        <p className="max-w-2xl text-xs leading-5 text-muted-foreground">
          {t("modelManagement.routeSetupMode.dualDescription")}
        </p>
      </div>

      <div className="divide-y divide-border/60 rounded-xl border border-border/70 bg-background/80">
        {/* Row 1: Primary writing & planning model */}
        <div className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_180px_minmax(200px,260px)] lg:items-center">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {t("modelManagement.routeSetupMode.dualPrimaryTitle")}
            </p>
            <p className="text-xs leading-5 text-muted-foreground">
              {t("modelManagement.routeSetupMode.dualPrimaryHint")}
            </p>
          </div>
          <Select
            size="sm"
            value={primaryProvider}
            onValueChange={(nextProvider) => {
              const nextModel = getPreferredModel(getProviderConfig(providerConfigs, nextProvider));
              setPrimaryDraft({ provider: nextProvider, model: nextModel });
            }}
            options={providerSelectOptions}
          />
          <SearchableSelect
            value={primaryModel}
            onValueChange={(nextModel) => setPrimaryDraft({ provider: primaryProvider, model: nextModel })}
            options={primaryModelOptions.map((item) => ({ value: item }))}
            placeholder={t("selectModel")}
            searchPlaceholder={t("routesSearchModels")}
            emptyText={t("noModelsAvailableEmpty")}
          />
        </div>

        {/* Row 2: Lightweight helper model */}
        <div className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_180px_minmax(200px,260px)] lg:items-center">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {t("modelManagement.routeSetupMode.dualLightweightTitle")}
            </p>
            <p className="text-xs leading-5 text-muted-foreground">
              {t("modelManagement.routeSetupMode.dualLightweightHint")}
            </p>
          </div>
          <Select
            size="sm"
            value={lightweightProvider}
            onValueChange={(nextProvider) => {
              const nextModel = getPreferredModel(getProviderConfig(providerConfigs, nextProvider));
              setLightweightDraft({ provider: nextProvider, model: nextModel });
            }}
            options={providerSelectOptions}
          />
          <SearchableSelect
            value={lightweightModel}
            onValueChange={(nextModel) => setLightweightDraft({ provider: lightweightProvider, model: nextModel })}
            options={lightweightModelOptions.map((item) => ({ value: item }))}
            placeholder={t("selectModel")}
            searchPlaceholder={t("routesSearchModels")}
            emptyText={t("noModelsAvailableEmpty")}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          disabled={isSaving || !canSave}
          onClick={() => {
            onSaveDual({
              primaryProvider: primaryProvider.trim(),
              primaryModel: primaryModel.trim(),
              lightweightProvider: lightweightProvider.trim(),
              lightweightModel: lightweightModel.trim(),
            });
            setPrimaryDraft(null);
            setLightweightDraft(null);
          }}
        >
          {isSaving
            ? t("modelManagement.routeSetupMode.applyingButton")
            : t("modelManagement.routeSetupMode.dualApplyButton")}
        </Button>
      </div>
    </section>
  );
}
