import { toUiText as uiTextValue } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, presentErrorMessage, presentUiFeedback, useTranslation as useUiTranslation, type UiFeedback } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  KeyRound,
  Loader2,
  PlugZap,
  ServerCog,
  Sparkles,
} from "lucide-react";
import type {
  CompleteQuickSetupRequest,
  QuickSetupProviderOption,
  QuickSetupStatus,
} from "@ai-novel/shared/types/onboarding";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { completeQuickSetup } from "@/api/onboarding";
import {
  applyProviderPreview,
  previewRequestMatches,
  requiresApiKeyForBaseUrlChange,
} from "@/pages/settings/models/providerPresentation";
import { previewCustomProviderModels } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useLLMStore } from "@/store/llmStore";
import {
  shouldInitializeProviderSelection,
  shouldShowFirstNovelHandoff,
} from "./creationSetupState";

interface QuickSetupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  status: QuickSetupStatus | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  forceConfiguration?: boolean;
}

interface SetupForm {
  providerKind: "builtin" | "custom";
  provider: LLMProvider | "";
  customProviderName: string;
  apiKey: string;
  baseURL: string;
  model: string;
}

const EMPTY_FORM: SetupForm = {
  providerKind: "builtin",
  provider: "",
  customProviderName: "",
  apiKey: "",
  baseURL: "",
  model: "",
};

function providerDescription(provider: QuickSetupProviderOption): string {
  const t = uiI18n.getFixedT(null, "onboarding");
  if (provider.id === "deepseek") return t("completion.deepseekTip");
  if (provider.id === "ollama") return t("completion.ollamaTip");
  if (provider.id === "openai") return t("completion.openaiTip");
  return t(provider.configured ? "completion.configuredTip" : "completion.unconfiguredTip");
}

export default function QuickSetupDialog(props: QuickSetupDialogProps) {
  useUiTranslation(["onboarding", "settingsPages"]);
  const { t } = useUiTranslation("onboarding");
  const { pathname } = useLocation();
  const queryClient = useQueryClient();
  const llmStore = useLLMStore();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [form, setForm] = useState<SetupForm>(EMPTY_FORM);
  const [customModels, setCustomModels] = useState<string[]>([]);
  const [customModelsMessage, setCustomModelsMessage] = useState<UiFeedback>("");
  const [showAllProviderChoices, setShowAllProviderChoices] = useState(false);
  const formRef = useRef(form);
  formRef.current = form;
  const previewRequestToken = useRef(0);

  useEffect(() => {
    if (props.open && props.forceConfiguration) {
      setStep(1);
    }
  }, [props.forceConfiguration, props.open]);

  const selectedProvider = useMemo(
    () => props.status?.providers.find((provider) => provider.id === form.provider) ?? null,
    [form.provider, props.status?.providers],
  );
  const recommendedProvider = useMemo(
    () => props.status?.providers.find((provider) => provider.id === props.status?.selectedProvider)
      ?? props.status?.providers.find((provider) => provider.id === "deepseek")
      ?? props.status?.providers[0]
      ?? null,
    [props.status?.providers, props.status?.selectedProvider],
  );
  const preferredProvider = selectedProvider ?? recommendedProvider;
  const providerChoices: QuickSetupProviderOption[] = showAllProviderChoices
    ? props.status?.providers ?? []
    : preferredProvider ? [preferredProvider] : [];
  const modelOptions = form.providerKind === "custom"
    ? customModels
    : selectedProvider?.models ?? [];

  useEffect(() => {
    if (!shouldInitializeProviderSelection({
      open: props.open,
      statusAvailable: Boolean(props.status),
      providerKind: form.providerKind,
      provider: form.provider,
    })) {
      return;
    }
    if (!props.status) return;
    const preferred = props.status.providers.find(
      (provider) => provider.id === props.status?.selectedProvider,
    ) ?? props.status.providers.find((provider) => provider.id === "deepseek")
      ?? props.status.providers[0];
    if (!preferred) return;
    setForm({
      providerKind: preferred.kind,
      provider: preferred.id,
      customProviderName: preferred.kind === "custom" ? preferred.name : "",
      apiKey: "",
      baseURL: preferred.currentBaseURL || preferred.defaultBaseURL,
      model: preferred.currentModel || preferred.defaultModel,
    });
  }, [form.provider, form.providerKind, props.open, props.status]);

  const completeMutation = useMutation({
    mutationFn: (payload: CompleteQuickSetupRequest) => completeQuickSetup(payload),
    onSuccess: async (response) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.quickSetup }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.apiKeys }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.llmSelection }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRoutes }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRouteConnectivity }),
        queryClient.invalidateQueries({ queryKey: queryKeys.onboarding.firstNovel }),
      ]);
      if (response.data) {
        const nextSelection = response.data.activeSelection
          ?? (response.data.status?.selectedProvider && response.data.status?.selectedModel
            ? {
              provider: response.data.status.selectedProvider,
              model: response.data.status.selectedModel,
            }
            : {
              provider: response.data.provider,
              model: response.data.model,
            });
        llmStore.setSelection(nextSelection);
      }
    },
  });

  const isCurrentPreviewRequest = (requested: { requestToken: number; baseURL: string; key?: string }) =>
    requested.requestToken === previewRequestToken.current
    && formRef.current.providerKind === "custom"
    && previewRequestMatches({ baseURL: formRef.current.baseURL, key: formRef.current.apiKey }, requested);

  const previewMutation = useMutation({
    mutationFn: ({ requestToken: _requestToken, ...payload }: { key?: string; baseURL: string; requestToken: number }) =>
      previewCustomProviderModels(payload),
    onSuccess: (response, requested) => {
      if (!isCurrentPreviewRequest(requested)) return;
      const models = response.data?.models ?? [];
      setCustomModels(models);
      setCustomModelsMessage(models.length > 0
        ? { key: "onboarding:completion.modelsFound", params: { count: models.length } }
        : { key: "onboarding:completion.noModelsReturned" });
      setForm((current) => applyProviderPreview(current, requested.baseURL, response.data));
    },
    onError: (error, requested) => {
      if (!isCurrentPreviewRequest(requested)) return;
      setCustomModels([]);
      setCustomModelsMessage(error instanceof Error ? error : { key: "onboarding:completion.fetchFailed" });
    },
  });

  const chooseProvider = (provider: QuickSetupProviderOption) => {
    previewRequestToken.current += 1;
    setForm({
      providerKind: provider.kind,
      provider: provider.id,
      customProviderName: provider.kind === "custom" ? provider.name : "",
      apiKey: "",
      baseURL: provider.currentBaseURL || provider.defaultBaseURL,
      model: provider.currentModel || provider.defaultModel,
    });
    setCustomModels([]);
    setCustomModelsMessage("");
  };

  const chooseCustom = (continueToConnection = false) => {
    previewRequestToken.current += 1;
    setForm({
      providerKind: "custom",
      provider: "",
      customProviderName: "",
      apiKey: "",
      baseURL: "",
      model: "",
    });
    setCustomModels([]);
    setCustomModelsMessage("");
    setShowAllProviderChoices(false);
    if (continueToConnection) {
      setStep(2);
    }
  };

  const canContinueProvider = form.providerKind === "custom" || Boolean(form.provider);
  const requiresApiKey = form.providerKind === "builtin" && selectedProvider?.requiresApiKey !== false;
  const hasSavedKey = selectedProvider?.configured === true;
  const needsKeyForBaseUrlChange = Boolean(selectedProvider && requiresApiKeyForBaseUrlChange({
    isCreating: form.providerKind === "custom" && !form.provider,
    hasApiKey: selectedProvider.hasApiKey,
    isConfigured: selectedProvider.configured,
    requiresApiKey: selectedProvider.requiresApiKey,
    currentBaseURL: selectedProvider.currentBaseURL,
    defaultBaseURL: selectedProvider.defaultBaseURL,
    draftBaseURL: form.baseURL,
    draftKey: form.apiKey,
  }));
  const canSubmit = Boolean(
    form.model.trim()
    && form.baseURL.trim()
    && !needsKeyForBaseUrlChange
    && (form.providerKind === "builtin" ? form.provider : form.customProviderName.trim())
    && (!requiresApiKey || form.apiKey.trim() || hasSavedKey),
  );
  const showFirstNovelHandoff = shouldShowFirstNovelHandoff({
    configurationSucceeded: completeMutation.isSuccess,
    forceConfiguration: props.forceConfiguration === true,
  });
  const continueHere = pathname === "/create" || pathname.startsWith("/novels/");

  const submit = () => {
    setStep(3);
    completeMutation.mutate({
      providerKind: form.providerKind,
      ...(form.provider ? { provider: form.provider } : {}),
      ...(form.providerKind === "custom" ? { customProviderName: form.customProviderName.trim() } : {}),
      ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
      baseURL: form.baseURL.trim(),
      model: form.model.trim(),
    });
  };

  const close = () => props.onOpenChange(false);
  const showSavedStatus = props.status?.readyForCreation && !props.forceConfiguration && step !== 3;
  const footer = step !== 3 && (props.loading || props.error || showSavedStatus)
    ? null
    : step === 1
      ? (
          <Button onClick={() => setStep(2)} disabled={!canContinueProvider}>
            {(uiI18n.t("enterConnectionInfo", {ns: "onboarding"}) + " ")}<ArrowRight className="h-4 w-4" />
          </Button>
        )
      : step === 2
        ? (
            <>
              <Button variant="ghost" onClick={() => setStep(1)}><ArrowLeft className="h-4 w-4" /> {(" " + uiI18n.t("backToSelection", {ns: "onboarding"}))}</Button>
              <Button onClick={submit} disabled={!canSubmit}>{(uiI18n.t("testAndFinishSetup", {ns: "onboarding"}) + " ")}<PlugZap className="h-4 w-4" /></Button>
            </>
          )
        : completeMutation.isSuccess
          ? (
              showFirstNovelHandoff
                ? (
                    <>
                      <Button variant="outline" asChild><Link to="/help" onClick={close}>{uiI18n.t("viewCreationGuide", {ns: "onboarding"})}</Link></Button>
                      {continueHere ? <Button onClick={close}>{(uiI18n.t("continueCurrentWork", {ns: "onboarding"}) + " ")}<ArrowRight className="h-4 w-4" /></Button>
                        : <Button asChild><Link to="/novels/auto-director" onClick={close}>{(uiI18n.t("startFirstNovelOneLine", {ns: "onboarding"}) + " ")}<ArrowRight className="h-4 w-4" /></Link></Button>}
                    </>
                  )
                : (
                    <>
                      <Button variant="outline" asChild><Link to="/settings" onClick={close}>{uiI18n.t("viewAdvancedSettings", {ns: "onboarding"})}</Link></Button>
                      <Button onClick={close}>{(uiI18n.t("continueCreating", {ns: "onboarding"}) + " ")}<Sparkles className="h-4 w-4" /></Button>
                    </>
                  )
            )
          : completeMutation.isError
            ? (
                <Button variant="outline" onClick={() => setStep(2)}><ArrowLeft className="h-4 w-4" /> {(" " + uiI18n.t("editConfiguration", {ns: "onboarding"}))}</Button>
              )
            : null;

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <AppDialogContent
        className="max-w-3xl"
        title={uiI18n.t("connectWritingModel", {ns: "onboarding"})}
        description={uiI18n.t("writingModelPurpose", {ns: "onboarding"})}
        footer={footer}
        footerClassName="gap-2"
      >
        {step === 1 && <Button variant="secondary" asChild className="mb-4 h-auto min-h-10 w-full whitespace-normal text-left">
          <Link to="/settings/models#local-agents" onClick={close}>
            <PlugZap className="size-4 shrink-0" aria-hidden />
            {uiI18n.t("localAgents.shortcut", { ns: "settingsPages" })}
            <ArrowRight className="size-4 shrink-0" aria-hidden />
          </Link>
        </Button>}
        <div className="mb-6 grid grid-cols-3 gap-2">
          {[
            { index: 1, label: t("completion.chooseProvider") },
            { index: 2, label: t("completion.connectModel") },
            { index: 3, label: t("completion.testConnection") },
          ].map((item) => (
            <div key={item.index} className={cn(
              "rounded-lg border px-3 py-2 text-xs",
              step === item.index ? "border-primary bg-primary/5 text-primary" : step > item.index ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "text-muted-foreground",
            )}>
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full border text-[11px]">
                  {step > item.index ? <Check className="h-3 w-3" /> : item.index}
                </span>
                {item.label}
              </div>
            </div>
          ))}
        </div>

        {step !== 3 && props.loading ? (
          <div className="flex min-h-56 items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> {(" " + uiI18n.t("checkingCreationEnvironment", {ns: "onboarding"}))}</div>
        ) : step !== 3 && props.error ? (
          <div className="flex min-h-56 flex-col items-center justify-center gap-4 text-center">
            <CircleAlert className="h-9 w-9 text-amber-600" />
            <div>
              <div className="font-semibold">{uiI18n.t("cannotReadModelConfig", {ns: "onboarding"})}</div>
              <div className="mt-1 text-sm text-muted-foreground">{uiI18n.t("reloadToCheckReadiness", {ns: "onboarding"})}</div>
            </div>
            <Button variant="outline" onClick={props.onRetry}>{uiI18n.t("reload", {ns: "onboarding"})}</Button>
          </div>
        ) : props.status && showSavedStatus ? (
          <div className="flex min-h-56 flex-col items-center justify-center gap-4 text-center">
            <CheckCircle2 className="h-10 w-10 text-emerald-600" />
            <div>
              <div className="text-lg font-semibold">{uiI18n.t("modelConfigured", {ns: "onboarding"})}</div>
              <div className="mt-2 text-sm text-muted-foreground">
                {props.status.selectedProvider} · {props.status.selectedModel}
              </div>
            </div>
            <Button onClick={() => props.onOpenChange(false)}>{uiI18n.t("continueCreating", {ns: "onboarding"})}</Button>
          </div>
        ) : step === 1 ? (
          <div className="space-y-4">
            <div>
              <h3 className="font-semibold">{showAllProviderChoices ? uiI18n.t("selectBuiltinProvider", {ns: "onboarding"}) : uiI18n.t("startFromRecommended", {ns: "onboarding"})}</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {showAllProviderChoices
                  ? uiI18n.t("selectProviderThenConnect", {ns: "onboarding"})
                  : uiI18n.t("configureOneModelToStart", {ns: "onboarding"})}
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {providerChoices.map((provider) => (
                <button
                  key={provider.id}
                  type="button"
                  className={cn(
                    "rounded-xl border p-4 text-left transition hover:border-primary/50 hover:bg-primary/5",
                    form.provider === provider.id && "border-primary bg-primary/5 ring-1 ring-primary/20",
                  )}
                  onClick={() => chooseProvider(provider)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold">{provider.name}</div>
                      <div className="mt-1 text-xs leading-5 text-muted-foreground">{providerDescription(provider)}</div>
                    </div>
                    {form.provider === provider.id
                      ? <Badge>{uiI18n.t("selected", {ns: "onboarding"})}</Badge>
                      : provider.configured ? <Badge variant="outline">{uiI18n.t("alreadyConfigured", {ns: "onboarding"})}</Badge> : null}
                  </div>
                <div className="mt-3 text-xs text-muted-foreground"><UiText namespace="onboarding" messageKey="recommendedModel" values={{value1: (provider.currentModel || provider.defaultModel)}} /></div>
              </button>
              ))}
              {!showAllProviderChoices ? (
                <button
                  type="button"
                  className="rounded-xl border border-dashed p-4 text-left transition hover:border-primary/50 hover:bg-primary/5"
                  onClick={() => setShowAllProviderChoices(true)}
                >
                  <div className="flex items-center gap-2 font-semibold"><PlugZap className="h-4 w-4" /> {(" " + uiI18n.t("viewAllBuiltinProviders", {ns: "onboarding"}))}</div>
                  <div className="mt-2 text-xs leading-5 text-muted-foreground">{uiI18n.t("chooseProviderYouHave", {ns: "onboarding"})}</div>
                </button>
              ) : null}
              <button
                type="button"
                className={cn(
                  "rounded-xl border border-dashed p-4 text-left transition hover:border-primary/50 hover:bg-primary/5",
                  form.providerKind === "custom" && !form.provider && "border-primary bg-primary/5 ring-1 ring-primary/20",
                )}
                onClick={() => chooseCustom(true)}
              >
                <div className="flex items-center gap-2 font-semibold"><ServerCog className="h-4 w-4" /> {(" " + uiI18n.t("addThirdPartyProvider", {ns: "onboarding"}) + " ")}<ArrowRight className="h-4 w-4" /></div>
                <div className="mt-2 text-xs leading-5 text-muted-foreground">{uiI18n.t("addIndependentProviderConfig", {ns: "onboarding"})}</div>
              </button>
            </div>
            {showAllProviderChoices ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowAllProviderChoices(false)}>
                <ArrowLeft className="h-4 w-4" /> {(" " + uiI18n.t("backToRecommended", {ns: "onboarding"}))}</Button>
            ) : null}
          </div>
        ) : step === 2 ? (
          <div className="space-y-5">
            <div>
              <h3 className="font-semibold">{form.providerKind === "custom" ? t("addThirdPartyProvider") : t("connectProvider", { value1: selectedProvider?.name ?? t("modelProviderLabel") })}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{uiI18n.t("apiKeyStorageNote", {ns: "onboarding"})}</p>
              {form.providerKind === "custom" ? (
                <p className="mt-1 text-xs text-muted-foreground">{uiI18n.t("customProviderSavedSeparately", {ns: "onboarding"})}</p>
              ) : null}
            </div>
            {form.providerKind === "custom" ? (
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{uiI18n.t("providerName", {ns: "onboarding"})}</span>
                <Input value={form.customProviderName} placeholder={uiI18n.t("providerNamePlaceholder", {ns: "onboarding"})} onChange={(event) => setForm((current) => ({ ...current, customProviderName: event.target.value }))} />
              </label>
            ) : null}
            <label className="block space-y-1.5">
              <span className="flex items-center gap-2 text-sm font-medium"><KeyRound className="h-4 w-4" /> API Key {requiresApiKey ? "" : uiI18n.t("optional", {ns: "onboarding"})}</span>
              <Input
                type="password"
                autoComplete="off"
                value={form.apiKey}
                placeholder={hasSavedKey && !needsKeyForBaseUrlChange ? uiI18n.t("leaveBlankKeepSavedKey", {ns: "onboarding"}) : requiresApiKey ? uiI18n.t("enterApiKey", {ns: "onboarding"}) : uiI18n.t("localEndpointCanBeBlank", {ns: "onboarding"})}
                onChange={(event) => setForm((current) => ({ ...current, apiKey: event.target.value }))}
              />
              {needsKeyForBaseUrlChange ? (
                <p role="alert" className="text-xs text-destructive">
                  {uiI18n.t("modelManagement.baseUrlChangeRequiresKey", { ns: "settingsPages" })}
                </p>
              ) : null}
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">{uiI18n.t("apiUrl", {ns: "onboarding"})}</span>
              <Input value={form.baseURL} placeholder="https://api.example.com/v1" onChange={(event) => setForm((current) => ({ ...current, baseURL: event.target.value }))} />
            </label>
            {form.providerKind === "custom" ? (
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" size="sm" onClick={() => {
                  previewRequestToken.current += 1;
                  previewMutation.mutate({
                    key: form.apiKey.trim() || undefined,
                    baseURL: form.baseURL.trim(),
                    requestToken: previewRequestToken.current,
                  });
                }} disabled={!form.baseURL.trim() || previewMutation.isPending}>
                  {previewMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ServerCog className="h-4 w-4" />}
                  {uiI18n.t("fetchModelList", {ns: "onboarding"})}</Button>
                {customModelsMessage ? <span className="text-xs text-muted-foreground">{presentUiFeedback(customModelsMessage)}</span> : null}
              </div>
            ) : null}
            {modelOptions.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {modelOptions.slice(0, 8).map((model) => (
                  <button
                    key={model}
                    type="button"
                    className={cn("rounded-full border px-3 py-1.5 text-xs", form.model === model && "border-primary bg-primary/10 text-primary")}
                    onClick={() => setForm((current) => ({ ...current, model }))}
                  >
                    {model}
                  </button>
                ))}
              </div>
            ) : null}
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">{uiI18n.t("textModel", {ns: "onboarding"})}</span>
              <Input value={form.model} placeholder={uiI18n.t("modelNamePlaceholder", {ns: "onboarding"})} onChange={(event) => setForm((current) => ({ ...current, model: event.target.value }))} />
            </label>
            <div className="rounded-lg border bg-muted/20 p-3 text-xs leading-5 text-muted-foreground">{uiI18n.t("connectionCheckCost", {ns: "onboarding"})}</div>
          </div>
        ) : (
          <div className="flex min-h-64 flex-col items-center justify-center gap-4 text-center">
            {completeMutation.isPending ? (
              <>
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
                  <Loader2 className="h-7 w-7 animate-spin text-primary" />
                </div>
                <div>
                  <div className="text-lg font-semibold">{uiI18n.t("testingTextAndStructuredOutput", {ns: "onboarding"})}</div>
                  <div className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">{uiI18n.t("autoPrepareCoreTasks", {ns: "onboarding"})}</div>
                </div>
              </>
            ) : completeMutation.isSuccess ? (
              <>
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100">
                  <CheckCircle2 className="h-8 w-8 text-emerald-700" />
                </div>
                <div>
                  <div className="text-lg font-semibold">{uiI18n.t("creationEnvironmentSetupComplete", {ns: "onboarding"})}</div>
                  <div className="mt-2 text-sm text-muted-foreground"><UiText namespace="onboarding" messageKey="modelChecksPassed" values={{model: (completeMutation.data.data?.model)}} /></div>
                </div>
                {showFirstNovelHandoff && !continueHere ? (
                  <div className="w-full max-w-xl rounded-2xl bg-muted/40 p-5 text-left">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm font-semibold text-primary">{uiI18n.t("startFirstNovel", {ns: "onboarding"})}</div>
                      <Link to="/settings" onClick={close} className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">{uiI18n.t("configureMoreModels", {ns: "onboarding"})}</Link>
                    </div>
                    <h3 className="mt-2 text-xl font-semibold tracking-tight">{uiI18n.t("startFromStoryIdea", {ns: "onboarding"})}</h3>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{uiI18n.t("aiSuggestsDirections", {ns: "onboarding"})}</p>
                    <div className="mt-4 grid gap-2 sm:grid-cols-3">
                      {(["completion.shareIdea", "completion.chooseDirection", "completion.readFirstChapter"] as const).map((key, index) => (
                        <div key={key} className="rounded-xl border bg-background/80 px-3 py-2.5 text-sm font-medium">
                          <span className="mr-2 text-primary">{index + 1}</span>{t(key)}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-100">
                  <CircleAlert className="h-8 w-8 text-amber-700" />
                </div>
                <div>
                  <div className="text-lg font-semibold">{uiI18n.t("modelCheckFailed", {ns: "onboarding"})}</div>
                  <div className="mt-2 max-w-lg text-sm leading-6 text-destructive">
                    {completeMutation.error instanceof Error ? presentErrorMessage(completeMutation.error) : uiI18n.t("checkApiSettingsRetry", {ns: "onboarding"})}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </AppDialogContent>
    </Dialog>
  );
}
