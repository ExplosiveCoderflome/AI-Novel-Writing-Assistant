import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type { Dispatch, SetStateAction } from "react";
import { Bot, ChevronDown, Image, KeyRound, Link2, SlidersHorizontal } from "lucide-react";
import type { APIKeyStatus } from "@/api/settings";
import type { ProviderAuthMode, ProviderRequestProtocol } from "@ai-novel/shared/types/llm";
import SearchableSelect from "@/components/common/SearchableSelect";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ErrorDiagnosticsGuidance } from "@/components/diagnostics";
import { formatProviderProtocolLabel, inferSuggestedProtocolFromBaseUrl } from "../models/providerPresentation";
import ProviderRequestLimitFields from "./ProviderRequestLimitFields";

export interface ProviderFormState {
  displayName: string;
  key: string;
  model: string;
  imageModel: string;
  baseURL: string;
  authMode: ProviderAuthMode;
  requestProtocol: ProviderRequestProtocol;
  concurrencyLimit: string;
  requestIntervalMs: string;
}

export interface ProviderConnectionFormProps {
  isCreatingCustomProvider: boolean;
  isCustomDialog: boolean;
  editingConfig?: APIKeyStatus;
  form: ProviderFormState;
  setForm: Dispatch<SetStateAction<ProviderFormState>>;
  selectableModels: string[];
  previewModelsResult: string;
  isPreviewingModels: boolean;
  onClearPreviewModels: () => void;
  onPreviewModels: () => void;
  testResult: string;
  testFailed?: boolean;
  testAttempt?: number;
  recommendedProtocol?: ProviderRequestProtocol | null;
  onApplyRecommendedProtocol?: (protocol: ProviderRequestProtocol) => void;
  requiresNewKeyForBaseUrlChange?: boolean;
  requiresCustomProviderBaseUrl?: boolean;
  saveError?: string;
  includeRequestLimits?: boolean;
}

export function ProviderConnectionForm({
  isCreatingCustomProvider,
  isCustomDialog,
  editingConfig,
  form,
  setForm,
  selectableModels,
  previewModelsResult,
  isPreviewingModels,
  onClearPreviewModels,
  onPreviewModels,
  testResult,
  testFailed,
  testAttempt,
  recommendedProtocol,
  onApplyRecommendedProtocol,
  requiresNewKeyForBaseUrlChange = false,
  requiresCustomProviderBaseUrl = false,
  saveError = "",
  includeRequestLimits = true,
}: ProviderConnectionFormProps) {
  const { t } = useUiTranslation("settingsPages");
  const primaryModelLabel = t(isCreatingCustomProvider ? "completion.defaultModelOptional" : isCustomDialog ? "completion.defaultModel" : "completion.modelName");
  const canSelectListedModels = selectableModels.length > 0;
  const imageModelOptions = editingConfig?.imageModels ?? [];
  const canSelectImageModels = imageModelOptions.length > 0;
  const supportsProtocolSelection = isCustomDialog
    || (editingConfig?.provider !== "anthropic" && editingConfig?.provider !== "ollama");
  const showImageSectionDirectly = Boolean(editingConfig?.supportsImageGeneration || form.imageModel.trim());
  const modelGuidance = editingConfig?.provider === "deepseek"
    ? t("completion.deepseekTip")
    : isCreatingCustomProvider
      ? t("completion.customModelTip")
      : editingConfig?.kind === "custom" && !canSelectListedModels
        ? t("completion.refreshModelTip")
        : t("completion.manualModelTip");

  const imageModelFields = (
    <div className="space-y-3">
      <div className="text-xs text-muted-foreground">
        {uiI18n.t("setAnImageModelToUseThisProviderFor", { ns: "settingsPages" })}
      </div>
      {canSelectImageModels ? (
        <SearchableSelect
          value={form.imageModel}
          onValueChange={(value) => setForm((prev) => ({ ...prev, imageModel: value }))}
          options={imageModelOptions.map((model) => ({ value: model }))}
          placeholder={uiI18n.t("selectImageModel", { ns: "settingsPages" })}
          searchPlaceholder={t("completion.searchImageModels")}
          emptyText={uiI18n.t("noImageModelsAvailable", { ns: "settingsPages" })}
        />
      ) : null}
      <Input
        value={form.imageModel}
        placeholder={editingConfig?.defaultImageModel ?? uiI18n.t("enterImageModelName", { ns: "settingsPages" })}
        onChange={(event) => setForm((prev) => ({ ...prev, imageModel: event.target.value }))}
      />
      <div className="text-xs text-muted-foreground">
        {uiI18n.t("imageGenerationUsesThisProviderSOpenaiCompatibleImage", { ns: "settingsPages" })}
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      {isCustomDialog ? (
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("providerName", { ns: "settingsPages" })}</div>
          <Input
            value={form.displayName}
            placeholder={uiI18n.t("providerNamePlaceholder", { ns: "settingsPages" })}
            onChange={(event) => setForm((prev) => ({ ...prev, displayName: event.target.value }))}
          />
        </div>
      ) : null}

      {(isCustomDialog || editingConfig?.requiresApiKey === false) ? (
        <div className="rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-xs text-foreground">
          {uiI18n.t("theApiKeyIsOptionalEnterAnApiUrl", { ns: "settingsPages" })}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <KeyRound className="h-3.5 w-3.5" /> API Key
          </div>
          <Input
            type="password"
            value={form.key}
            placeholder={editingConfig?.isConfigured && !requiresNewKeyForBaseUrlChange
              ? uiI18n.t("leaveBlankToKeepTheSavedApiKey", { ns: "settingsPages" })
              : uiI18n.t("enterApiKey", { ns: "settingsPages" })}
            onChange={(event) => {
              setForm((prev) => ({ ...prev, key: event.target.value }));
              if (isCreatingCustomProvider) {
                onClearPreviewModels();
              }
            }}
          />
          {requiresNewKeyForBaseUrlChange ? (
            <p role="alert" className="text-xs text-destructive">
              {t("modelManagement.baseUrlChangeRequiresKey")}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Link2 className="h-3.5 w-3.5" /> {(" " + uiI18n.t("apiUrl", { ns: "settingsPages" }))}
          </div>
          <Input
            value={form.baseURL}
            placeholder={editingConfig?.defaultBaseURL ?? "https://api.example.com/v1"}
            onChange={(event) => {
              const nextBaseURL = event.target.value;
              const suggestedProtocol = supportsProtocolSelection ? inferSuggestedProtocolFromBaseUrl(nextBaseURL) : null;
              setForm((prev) => ({
                ...prev,
                baseURL: nextBaseURL,
                model: isCreatingCustomProvider ? "" : prev.model,
                ...(suggestedProtocol && prev.requestProtocol === "openai_compatible"
                  ? { requestProtocol: suggestedProtocol }
                  : {}),
              }));
              if (isCreatingCustomProvider) {
                onClearPreviewModels();
              }
            }}
          />
          <div className="text-xs text-muted-foreground">
            {isCustomDialog
              ? uiI18n.t("enterAnOpenaiCompatibleApiUrlUsuallyEndingIn", { ns: "settingsPages" })
              : uiI18n.t("leaveBlankToUseTheDefaultUrlACommon", { ns: "settingsPages" })}
          </div>
          {requiresCustomProviderBaseUrl ? (
            <p role="alert" className="text-xs text-destructive">
              {t("modelManagement.apiUrlRequired")}
            </p>
          ) : null}
        </div>
      </div>

      {(isCustomDialog || supportsProtocolSelection) ? (
        <div className="grid gap-4 md:grid-cols-2">
          {isCustomDialog ? (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("authenticationMethod", { ns: "settingsPages" })}</div>
              <SearchableSelect
                value={form.authMode}
                onValueChange={(value) => setForm((prev) => ({
                  ...prev,
                  authMode: value as ProviderAuthMode,
                }))}
                options={[
                  { value: "bearer", label: "Authorization: Bearer" },
                  { value: "x-api-key", label: "x-api-key" },
                  { value: "none", label: t("completion.noAuthentication") },
                ]}
                placeholder={uiI18n.t("selectAuthenticationMethod", { ns: "settingsPages" })}
              />
              <div className="text-xs text-muted-foreground">
                {uiI18n.t("followYourProviderSApiDocumentationMostOpenaiCompatible", { ns: "settingsPages" })}
              </div>
            </div>
          ) : null}

          {supportsProtocolSelection ? (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("requestProtocol", { ns: "settingsPages" })}</div>
              <SearchableSelect
                value={form.requestProtocol}
                onValueChange={(value) => {
                  setForm((prev) => ({
                    ...prev,
                    requestProtocol: value as ProviderRequestProtocol,
                  }));
                  if (isCreatingCustomProvider) {
                    onClearPreviewModels();
                  }
                }}
                options={[
                  { value: "openai_compatible", label: t("requestProtocolOpenaiCompatibleOption") },
                  { value: "openai_responses", label: t("requestProtocolOpenaiResponsesOption") },
                  { value: "anthropic", label: t("requestProtocolAnthropicOption") },
                ]}
                placeholder={uiI18n.t("requestProtocol", { ns: "settingsPages" })}
              />
              <div className="text-xs text-muted-foreground">{t("requestProtocolHelp")}</div>
              {inferSuggestedProtocolFromBaseUrl(form.baseURL) === "anthropic" && form.requestProtocol !== "anthropic" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-xs text-foreground">
                  <span>{t("modelManagement.anthropicUrlProtocolHint")}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setForm((prev) => ({ ...prev, requestProtocol: "anthropic" }));
                      if (isCreatingCustomProvider) {
                        onClearPreviewModels();
                      }
                    }}
                  >
                    {t("modelManagement.switchProtocolAction", {
                      protocol: formatProviderProtocolLabel("anthropic"),
                    })}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {isCreatingCustomProvider ? (
        <div className="space-y-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="w-full sm:w-auto"
            onClick={onPreviewModels}
            disabled={isPreviewingModels || !form.baseURL.trim()}
          >
            {isPreviewingModels ? uiI18n.t("fetching", { ns: "settingsPages" }) : uiI18n.t("fetchModelList", { ns: "settingsPages" })}
          </Button>
          {previewModelsResult ? (
            <div className="break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {previewModelsResult}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-3 rounded-xl bg-muted/25 p-4">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Bot className="h-3.5 w-3.5 text-primary" /> {primaryModelLabel}
          </div>
          <div className="text-xs text-muted-foreground">{modelGuidance}</div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {canSelectListedModels ? (
            <div className="space-y-1">
              <div className="text-[11px] text-muted-foreground">{uiI18n.t("availableModels", { ns: "settingsPages" })}</div>
              <SearchableSelect
                value={form.model}
                onValueChange={(value) => setForm((prev) => ({ ...prev, model: value }))}
                options={selectableModels.map((model) => ({ value: model }))}
                placeholder={uiI18n.t("selectModel", { ns: "settingsPages" })}
                searchPlaceholder={t("routesSearchModels")}
                emptyText={uiI18n.t("noModelsAvailableEmpty", { ns: "settingsPages" })}
              />
            </div>
          ) : null}
          <div className="space-y-1">
            {canSelectListedModels ? (
              <div className="text-[11px] text-muted-foreground">{uiI18n.t("youCanAlsoEnterAModelNameDirectly", { ns: "settingsPages" })}</div>
            ) : null}
            <Input
              value={form.model}
              placeholder={uiI18n.t("youCanAlsoEnterAModelNameDirectly", { ns: "settingsPages" })}
              onChange={(event) => setForm((prev) => ({ ...prev, model: event.target.value }))}
            />
          </div>
        </div>
      </div>

      {showImageSectionDirectly ? (
        <div className="space-y-2.5 rounded-xl bg-muted/20 p-4">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Image className="h-3.5 w-3.5 text-primary" /> {(" " + uiI18n.t("imageModelOptional", { ns: "settingsPages" }))}
          </div>
          {imageModelFields}
        </div>
      ) : (
        <details className="group rounded-xl border border-border/60 bg-muted/15">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-xs font-medium text-muted-foreground select-none hover:text-foreground">
            <span className="flex items-center gap-1.5">
              <Image className="h-3.5 w-3.5" aria-hidden="true" />
              {t("modelManagement.providerHub.optionalImageModelSummary")}
            </span>
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="border-t border-border/50 px-4 py-3">
            {imageModelFields}
          </div>
        </details>
      )}

      {includeRequestLimits ? (
        <div className="rounded-xl border border-dashed border-border/70 bg-muted/10 p-4">
          <div className="mb-3 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <SlidersHorizontal className="h-3.5 w-3.5" /> {(" " + uiI18n.t("requestLimits", { ns: "settingsPages" }))}
          </div>
          <ProviderRequestLimitFields
            concurrencyLimit={form.concurrencyLimit}
            requestIntervalMs={form.requestIntervalMs}
            onChange={(value) => setForm((prev) => ({ ...prev, ...value }))}
          />
        </div>
      ) : null}

      {saveError ? (
        <p role="alert" className="break-words text-sm text-destructive [overflow-wrap:anywhere]">
          {saveError}
        </p>
      ) : null}

      {testResult ? (
        <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3 break-words text-sm text-muted-foreground [overflow-wrap:anywhere]">
          <div>{testResult}</div>
          {recommendedProtocol && recommendedProtocol !== form.requestProtocol && onApplyRecommendedProtocol ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/50 pt-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onApplyRecommendedProtocol(recommendedProtocol)}
              >
                {t("modelManagement.switchProtocolAction", {
                  protocol: formatProviderProtocolLabel(recommendedProtocol),
                })}
              </Button>
            </div>
          ) : null}
          {testFailed ? (
            <ErrorDiagnosticsGuidance
              compact
              source="provider_dialog_test"
              resetKey={`${testAttempt ?? 0}:${testResult}`}
              context={{
                provider: editingConfig?.provider || "custom_preview",
                model: form.model.trim() || null,
                requestProtocol: form.requestProtocol,
                operation: "llm.test",
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface ProviderConfigDialogProps extends ProviderConnectionFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  submitDisabled: boolean;
  submitLabel: string;
  onTest: () => void;
  testDisabled: boolean;
  onDeleteCustomProvider: () => void;
  deleteDisabled: boolean;
  deleteLabel: string;
}

export default function ProviderConfigDialog({
  open,
  onOpenChange,
  isCreatingCustomProvider,
  isCustomDialog,
  editingConfig,
  onSubmit,
  submitDisabled,
  submitLabel,
  onTest,
  testDisabled,
  onDeleteCustomProvider,
  deleteDisabled,
  deleteLabel,
  ...formProps
}: ProviderConfigDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AppDialogContent
        className="max-w-lg"
        title={isCreatingCustomProvider
          ? uiI18n.t("addCustomProvider", { ns: "settingsPages" })
          : isCustomDialog
            ? uiI18n.t("editCustomProvider", { ns: "settingsPages" })
            : uiI18n.t("configureModelProvider", { ns: "settingsPages" })}
        footer={(
          <>
            <Button className="w-full sm:w-auto" onClick={onSubmit} disabled={submitDisabled}>
              {submitLabel}
            </Button>

            <Button
              variant="secondary"
              className="w-full sm:w-auto"
              onClick={onTest}
              disabled={testDisabled}
            >
              {uiI18n.t("testConnection", { ns: "settingsPages" })}
            </Button>

            {editingConfig?.kind === "custom" ? (
              <Button
                variant="destructive"
                className="w-full sm:w-auto"
                onClick={onDeleteCustomProvider}
                disabled={deleteDisabled}
              >
                {deleteLabel}
              </Button>
            ) : null}
          </>
        )}
        footerClassName="gap-2"
      >
        <ProviderConnectionForm
          isCreatingCustomProvider={isCreatingCustomProvider}
          isCustomDialog={isCustomDialog}
          editingConfig={editingConfig}
          {...formProps}
        />
      </AppDialogContent>
    </Dialog>
  );
}
