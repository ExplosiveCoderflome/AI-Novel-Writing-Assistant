import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiResponse, UiMessage } from "@ai-novel/shared/types/api";
import type { LLMProvider, ProviderAuthMode, ProviderRequestProtocol, ReasoningEffort } from "@ai-novel/shared/types/llm";
import {
  type APIKeyStatus,
  createCustomProvider,
  deleteCustomProvider,
  getAPIKeySettings,
  getModelRoutes,
  getProviderBalances,
  previewCustomProviderModels,
  refreshProviderBalance,
  refreshProviderModelList,
  saveAPIKeySetting,
  testLLMConnection,
} from "@/api/settings";
import { feedbackFromResponse, presentUiFeedback, useTranslation, type UiFeedback } from "@/i18n";
import {
  applyProviderPreview,
  getRecommendedTestProtocol,
  isMissingCustomProviderBaseUrl,
  isProviderTestFailure,
  modelError,
  modelMessage,
  presentProviderTest,
  previewRequestMatches,
  requiresApiKeyForBaseUrlChange,
  type ProviderTestResult,
} from "./models/providerPresentation";
import {
  buildProviderRouteUsageMap,
  formatProviderRouteUsageLabel,
  resolveProviderBalancePresentation,
  resolveProviderHealth,
  runWithConcurrency,
} from "./models/providerHealthPresentation";
import { dependsOnAuditionSettings, queryKeys } from "@/api/queryKeys";
import type { ProviderFormState } from "./components/ProviderConfigDialog";
import ProviderDetailWorkspace from "./components/ProviderDetailWorkspace";
import type { BatchTestState } from "./components/ProviderListView";
import ProviderSettingsSection from "./components/ProviderSettingsSection";
import SettingsActionResult from "./SettingsActionResult";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";

const BATCH_TEST_CONCURRENCY = 3;

export default function SettingsPage({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation("settingsPages");
  const queryClient = useQueryClient();
  const [editingProvider, setEditingProvider] = useState("");
  const [isCreatingCustomProvider, setIsCreatingCustomProvider] = useState(false);
  const [form, setForm] = useState<ProviderFormState>({
    displayName: "",
    key: "",
    model: "",
    imageModel: "",
    baseURL: "",
    authMode: "bearer",
    requestProtocol: "openai_compatible",
    concurrencyLimit: "0",
    requestIntervalMs: "0",
  });
  const [dialogTestResult, setDialogTestResult] = useState<ProviderTestResult>(null);
  const [dialogSaveError, setDialogSaveError] = useState<UiFeedback>("");
  const [dialogTestAttempt, setDialogTestAttempt] = useState(0);
  const [providerTestResults, setProviderTestResults] = useState<Record<string, ProviderTestResult>>({});
  const [providerTestAttempts, setProviderTestAttempts] = useState<Record<string, number>>({});
  const [testingProviders, setTestingProviders] = useState<Set<string>>(() => new Set());
  const [batchTest, setBatchTest] = useState<BatchTestState | null>(null);
  const [actionResult, setResult] = useState<UiFeedback>("");
  const [refreshWarning, setRefreshWarning] = useState(false);
  const setActionResult = (feedback: UiFeedback) => {
    setRefreshWarning(false);
    setResult(feedback);
  };
  const [previewModels, setPreviewModels] = useState<string[]>([]);
  const [previewModelsResult, setPreviewModelsResult] = useState<UiFeedback>("");
  const formRef = useRef(form);
  formRef.current = form;
  const previewRequestToken = useRef(0);
  const detailTestTokenRef = useRef(0);
  const providerTestTokenRef = useRef<Record<string, number>>({});

  const finishProviderTest = (provider: LLMProvider) => {
    setTestingProviders((prev) => {
      const next = new Set(prev);
      next.delete(provider);
      return next;
    });
  };

  const clearProviderTestResult = (provider: LLMProvider) => {
    finishProviderTest(provider);
    if (provider === editingProvider) {
      detailTestTokenRef.current += 1;
      setDialogTestResult(null);
    }
    handleStopBatchTest();
    providerTestTokenRef.current[provider] = (providerTestTokenRef.current[provider] ?? 0) + 1;
    setProviderTestResults((prev) => {
      if (!(provider in prev) || prev[provider] === null) {
        return prev;
      }
      return {
        ...prev,
        [provider]: null,
      };
    });
  };
  const batchRunTokenRef = useRef(0);

  useEffect(() => () => {
    batchRunTokenRef.current += 1;
  }, []);

  const apiKeySettingsQuery = useQuery({
    queryKey: queryKeys.settings.apiKeys,
    queryFn: getAPIKeySettings,
  });

  const providerBalancesQuery = useQuery({
    queryKey: queryKeys.settings.apiKeyBalances,
    queryFn: getProviderBalances,
  });

  const modelRoutesQuery = useQuery({
    queryKey: queryKeys.settings.modelRoutes,
    queryFn: getModelRoutes,
  });

  const providerConfigs = useMemo(
    () => (Array.isArray(apiKeySettingsQuery.data?.data) ? apiKeySettingsQuery.data.data : []),
    [apiKeySettingsQuery.data?.data],
  );
  const balances = useMemo(
    () => (Array.isArray(providerBalancesQuery.data?.data) ? providerBalancesQuery.data.data : []),
    [providerBalancesQuery.data?.data],
  );
  const effectiveRoutes = useMemo(
    () => (Array.isArray(modelRoutesQuery.data?.data?.effectiveRoutes) ? modelRoutesQuery.data.data.effectiveRoutes : []),
    [modelRoutesQuery.data?.data?.effectiveRoutes],
  );
  const configuredProviders = useMemo(
    () => providerConfigs.filter((item) => item.isConfigured && item.isActive),
    [providerConfigs],
  );
  const editingConfig = useMemo(
    () => providerConfigs.find((item) => item.provider === editingProvider),
    [editingProvider, providerConfigs],
  );
  const isDetailOpen = isCreatingCustomProvider || Boolean(editingProvider);
  const isCustomDialog = isCreatingCustomProvider || editingConfig?.kind === "custom";
  const modelOptions = editingConfig?.models ?? [];
  const selectableModels = isCreatingCustomProvider ? previewModels : modelOptions;

  const routeUsageMap = useMemo(
    () => buildProviderRouteUsageMap(effectiveRoutes),
    [effectiveRoutes],
  );

  const resetDetailState = () => {
    setEditingProvider("");
    setIsCreatingCustomProvider(false);
    setForm({
      displayName: "",
      key: "",
      model: "",
      imageModel: "",
      baseURL: "",
      authMode: "bearer",
      requestProtocol: "openai_compatible",
      concurrencyLimit: "0",
      requestIntervalMs: "0",
    });
    detailTestTokenRef.current += 1;
    setDialogTestResult(null);
    setDialogSaveError("");
    setDialogTestAttempt((prev) => prev + 1);
    previewRequestToken.current += 1;
    setPreviewModels([]);
    setPreviewModelsResult("");
  };

  const invalidateProviderQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.apiKeys }),
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.apiKeyBalances }),
      queryClient.invalidateQueries({ queryKey: queryKeys.llm.providers }),
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRoutes }),
      queryClient.invalidateQueries({ predicate: dependsOnAuditionSettings }),
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.quickSetup }),
      queryClient.invalidateQueries({ queryKey: queryKeys.onboarding.firstNovel }),
    ]);
  };

  const updateProviderModelsInCache = (provider: string, models: string[], currentModel: string, resolvedBaseURL?: string) => {
    queryClient.setQueryData<ApiResponse<APIKeyStatus[]>>(queryKeys.settings.apiKeys, (previous) => {
      if (!previous?.data) {
        return previous;
      }
      return {
        ...previous,
        data: previous.data.map((item) => item.provider === provider
          ? {
            ...item,
            models,
            currentModel,
            currentBaseURL: resolvedBaseURL ?? item.currentBaseURL,
          }
          : item),
      };
    });
  };

  const invalidateProviderAuxiliaryQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ predicate: dependsOnAuditionSettings }),
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.apiKeyBalances }),
      queryClient.invalidateQueries({ queryKey: queryKeys.llm.providers }),
    ]);
  };

  const saveMutation = useMutation({
    mutationFn: (payload: {
      provider: LLMProvider;
      displayName?: string;
      key?: string;
      model?: string;
      imageModel?: string;
      baseURL?: string;
      authMode?: ProviderAuthMode;
      requestProtocol?: ProviderRequestProtocol;
      concurrencyLimit?: number;
      requestIntervalMs?: number;
    }) =>
      saveAPIKeySetting(payload.provider, {
        isActive: true,
        displayName: payload.displayName,
        key: payload.key,
        model: payload.model,
        imageModel: payload.imageModel,
        baseURL: payload.baseURL,
        authMode: payload.authMode,
        requestProtocol: payload.requestProtocol,
        concurrencyLimit: payload.concurrencyLimit,
        requestIntervalMs: payload.requestIntervalMs,
      }),
    onSuccess: async (response, variables) => {
      resetDetailState();
      clearProviderTestResult(variables.provider);
      setActionResult(feedbackFromResponse(response, modelMessage("saved")));
      setRefreshWarning(Boolean(response.warnings?.length));
      await invalidateProviderQueries();
    },
    onError: (error) => {
      const feedback = modelError(error, "saveFailed");
      setDialogSaveError(feedback);
      setActionResult(feedback);
    },
  });

  const setDefaultModelMutation = useMutation({
    mutationFn: (payload: { provider: LLMProvider; model: string }) =>
      saveAPIKeySetting(payload.provider, { model: payload.model }),
    onSuccess: async (_response, variables) => {
      const providerName = providerConfigs.find((item) => item.provider === variables.provider)?.name ?? variables.provider;
      clearProviderTestResult(variables.provider);
      setForm((prev) => ({ ...prev, model: variables.model }));
      setActionResult({
        key: "settingsPages:modelManagement.providerHub.defaultModelUpdated",
        params: { provider: providerName, model: variables.model },
      });
      await invalidateProviderQueries();
    },
    onError: (error) => {
      setActionResult(modelError(error, "updateFailed"));
    },
  });

  const createCustomProviderMutation = useMutation({
    mutationFn: (payload: {
      name: string;
      key?: string;
      model?: string;
      imageModel?: string;
      baseURL: string;
      authMode?: ProviderAuthMode;
      requestProtocol?: ProviderRequestProtocol;
      concurrencyLimit?: number;
      requestIntervalMs?: number;
    }) => createCustomProvider(payload),
    onSuccess: async (response) => {
      resetDetailState();
      setActionResult(feedbackFromResponse(response, modelMessage("created")));
      await invalidateProviderQueries();
    },
    onError: (error) => {
      const feedback = modelError(error, "createFailed");
      setDialogSaveError(feedback);
      setActionResult(feedback);
    },
  });

  const isCurrentPreviewRequest = (requested: {
    requestToken: number;
    baseURL: string;
    key?: string;
    authMode?: ProviderAuthMode;
    requestProtocol?: ProviderRequestProtocol;
  }) => requested.requestToken === previewRequestToken.current
    && previewRequestMatches({
      baseURL: formRef.current.baseURL,
      key: formRef.current.key,
      authMode: formRef.current.authMode,
      requestProtocol: formRef.current.requestProtocol,
    }, requested);

  const previewCustomProviderModelsMutation = useMutation({
    mutationFn: ({ requestToken: _requestToken, ...payload }: {
      key?: string;
      baseURL: string;
      authMode?: ProviderAuthMode;
      requestProtocol?: ProviderRequestProtocol;
      requestToken: number;
    }) => previewCustomProviderModels(payload),
    onSuccess: (response, requested) => {
      if (!isCurrentPreviewRequest(requested)) return;
      const models = response.data?.models ?? [];
      setPreviewModels(models);
      setPreviewModelsResult(feedbackFromResponse(response, modelMessage("previewModels", { count: models.length })));
      setForm((prev) => applyProviderPreview(prev, requested.baseURL, response.data));
    },
    onError: (error, requested) => {
      if (!isCurrentPreviewRequest(requested)) return;
      setPreviewModels([]);
      setPreviewModelsResult(modelError(error, "previewFailed"));
    },
  });

  const removeProviderMutation = useMutation({
    mutationFn: async (provider: APIKeyStatus) => {
      if (provider.kind === "custom") {
        return deleteCustomProvider(provider.provider);
      }
      return saveAPIKeySetting(provider.provider, { isActive: false });
    },
    onSuccess: async (response, provider) => {
      clearProviderTestResult(provider.provider);
      resetDetailState();
      setActionResult(feedbackFromResponse(response, modelMessage(provider.kind === "builtin" ? "removed" : "deleted")));
      await invalidateProviderQueries();
    },
    onError: (error) => {
      setActionResult(modelError(error, "removeFailed"));
    },
  });

  const testMutation = useMutation({
    mutationFn: testLLMConnection,
  });

  const refreshModelsMutation = useMutation({
    mutationFn: (provider: LLMProvider) => refreshProviderModelList(provider),
    onSuccess: async (response, provider) => {
      const count = response.data?.models?.length ?? 0;
      const providerName = providerConfigs.find((item) => item.provider === provider)?.name ?? provider;
      if (response.data) {
        updateProviderModelsInCache(response.data.provider, response.data.models, response.data.currentModel, response.data.resolvedBaseURL);
      }
      setActionResult(modelMessage("modelsRefreshed", { provider: providerName, count }));
      await invalidateProviderAuxiliaryQueries();
    },
    onError: (error) => {
      setActionResult(modelError(error, "refreshModelsFailed"));
    },
  });

  const switchProtocolMutation = useMutation({
    mutationFn: (payload: { provider: LLMProvider; requestProtocol: ProviderRequestProtocol }) =>
      saveAPIKeySetting(payload.provider, { requestProtocol: payload.requestProtocol }),
    onSuccess: async (_response, variables) => {
      const providerName = providerConfigs.find((item) => item.provider === variables.provider)?.name ?? variables.provider;
      clearProviderTestResult(variables.provider);
      const switchedMessageKey = variables.requestProtocol === "anthropic"
        ? "protocolSwitchedAnthropic"
        : variables.requestProtocol === "openai_responses"
          ? "protocolSwitchedOpenaiResponses"
          : "protocolSwitchedOpenaiCompatible";
      setActionResult(modelMessage(switchedMessageKey, {
        provider: providerName,
      }));
      await invalidateProviderQueries();
    },
    onError: (error) => {
      setActionResult(modelError(error, "protocolSwitchFailed"));
    },
  });

  const modelControlsMutation = useMutation({
    mutationFn: (payload: {
      provider: LLMProvider;
      reasoningEnabled?: boolean;
      reasoningEffort?: ReasoningEffort | null;
      hiddenModels?: string[];
      message: UiMessage;
    }) => saveAPIKeySetting(payload.provider, {
      reasoningEnabled: payload.reasoningEnabled,
      reasoningEffort: payload.reasoningEffort,
      hiddenModels: payload.hiddenModels,
    }),
    onSuccess: async (_response, variables) => {
      const providerName = providerConfigs.find((item) => item.provider === variables.provider)?.name ?? variables.provider;
      if (variables.reasoningEnabled !== undefined || variables.reasoningEffort !== undefined) {
        clearProviderTestResult(variables.provider);
      }
      setActionResult({ ...variables.message, params: { ...variables.message.params, provider: providerName } });
      await invalidateProviderQueries();
    },
    onError: (error) => {
      setActionResult(modelError(error, "updateFailed"));
    },
  });

  const refreshBalanceMutation = useMutation({
    mutationFn: (provider: LLMProvider) => refreshProviderBalance(provider),
    onSuccess: async (response, provider) => {
      const providerName = providerConfigs.find((item) => item.provider === provider)?.name ?? provider;
      setActionResult(feedbackFromResponse(response, modelMessage("providerBalanceRefreshed", { provider: providerName })));
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings.apiKeyBalances });
    },
    onError: (error) => {
      setActionResult(modelError(error, "refreshBalanceFailed"));
    },
  });

  const openProviderDetail = (provider: LLMProvider) => {
    const config = providerConfigs.find((item) => item.provider === provider);
    if (!config) {
      return;
    }
    previewRequestToken.current += 1;
    setIsCreatingCustomProvider(false);
    setEditingProvider(provider);
    setForm({
      displayName: config.displayName ?? config.name,
      key: "",
      model: config.currentModel,
      imageModel: config.currentImageModel ?? config.defaultImageModel ?? "",
      baseURL: config.currentBaseURL,
      authMode: config.currentAuthMode,
      requestProtocol: config.requestProtocol,
      concurrencyLimit: String(config.concurrencyLimit ?? 0),
      requestIntervalMs: String(config.requestIntervalMs ?? 0),
    });
    detailTestTokenRef.current += 1;
    setDialogTestResult(null);
    setDialogSaveError("");
    setDialogTestAttempt((prev) => prev + 1);
    setActionResult("");
    setPreviewModels([]);
    setPreviewModelsResult("");
  };

  const openCreateCustomWorkspace = () => {
    previewRequestToken.current += 1;
    setEditingProvider("");
    setIsCreatingCustomProvider(true);
    setForm({
      displayName: "",
      key: "",
      model: "",
      imageModel: "",
      baseURL: "",
      authMode: "bearer",
      requestProtocol: "openai_compatible",
      concurrencyLimit: "0",
      requestIntervalMs: "0",
    });
    detailTestTokenRef.current += 1;
    setDialogTestResult(null);
    setDialogSaveError("");
    setDialogTestAttempt((prev) => prev + 1);
    setActionResult("");
    setPreviewModels([]);
    setPreviewModelsResult("");
  };

  const clearPreviewModels = () => {
    previewRequestToken.current += 1;
    setPreviewModels([]);
    setPreviewModelsResult("");
  };

  const handlePreviewCustomModels = () => {
    setPreviewModelsResult("");
    previewRequestToken.current += 1;
    previewCustomProviderModelsMutation.mutate({
      key: form.key.trim() ? form.key : undefined,
      baseURL: form.baseURL.trim(),
      authMode: form.authMode,
      requestProtocol: form.requestProtocol,
      requestToken: previewRequestToken.current,
    });
  };

  const handleDetailFormChange: Dispatch<SetStateAction<ProviderFormState>> = (value) => {
    setDialogSaveError("");
    const prev = formRef.current;
    const next = typeof value === "function" ? value(prev) : value;
    if (
      next.requestProtocol !== prev.requestProtocol
      || next.baseURL !== prev.baseURL
      || next.model !== prev.model
      || next.authMode !== prev.authMode
      || next.key !== prev.key
    ) {
      detailTestTokenRef.current += 1;
      setDialogTestResult(null);
    }
    setForm(next);
  };

  const handleSubmitProviderDetail = () => {
    setDialogSaveError("");
    if (isCreatingCustomProvider) {
      createCustomProviderMutation.mutate({
        name: form.displayName.trim(),
        key: form.key.trim() ? form.key : undefined,
        model: form.model.trim() || undefined,
        imageModel: form.imageModel.trim(),
        baseURL: form.baseURL.trim(),
        authMode: form.authMode,
        requestProtocol: form.requestProtocol,
        concurrencyLimit: Number.parseInt(form.concurrencyLimit, 10) || 0,
        requestIntervalMs: Number.parseInt(form.requestIntervalMs, 10) || 0,
      });
      return;
    }
    if (!editingProvider) {
      return;
    }
    const supportsProtocolSelection = isCustomDialog
      || (editingProvider !== "anthropic" && editingProvider !== "ollama");
    saveMutation.mutate({
      provider: editingProvider,
      displayName: isCustomDialog ? form.displayName.trim() || undefined : undefined,
      key: form.key.trim() ? form.key : undefined,
      model: form.model.trim() || undefined,
      imageModel: form.imageModel.trim(),
      baseURL: form.baseURL,
      authMode: isCustomDialog ? form.authMode : undefined,
      requestProtocol: supportsProtocolSelection ? form.requestProtocol : undefined,
      concurrencyLimit: Number.parseInt(form.concurrencyLimit, 10) || 0,
      requestIntervalMs: Number.parseInt(form.requestIntervalMs, 10) || 0,
    });
  };

  const runSingleProviderTest = async (provider: APIKeyStatus): Promise<boolean | undefined> => {
    const requestToken = (providerTestTokenRef.current[provider.provider] ?? 0) + 1;
    providerTestTokenRef.current[provider.provider] = requestToken;
    setTestingProviders((prev) => new Set(prev).add(provider.provider));
    setProviderTestResults((prev) => ({
      ...prev,
      [provider.provider]: null,
    }));
    setProviderTestAttempts((prev) => ({
      ...prev,
      [provider.provider]: (prev[provider.provider] ?? 0) + 1,
    }));
    try {
      const response = await testLLMConnection({
        provider: provider.provider,
        model: provider.currentModel || undefined,
        baseURL: provider.currentBaseURL || undefined,
        requestProtocol: provider.requestProtocol,
        reasoningEffort: provider.reasoningEnabled ? provider.reasoningEffort : undefined,
      });
      if (providerTestTokenRef.current[provider.provider] !== requestToken) return;
      const result: ProviderTestResult = { response };
      setProviderTestResults((prev) => ({
        ...prev,
        [provider.provider]: result,
      }));
      return !isProviderTestFailure(result);
    } catch (error) {
      if (providerTestTokenRef.current[provider.provider] !== requestToken) return;
      setProviderTestResults((prev) => ({
        ...prev,
        [provider.provider]: { error },
      }));
      return false;
    } finally {
      if (providerTestTokenRef.current[provider.provider] === requestToken) finishProviderTest(provider.provider);
    }
  };

  const handleProviderRowTest = (provider: APIKeyStatus) => {
    void runSingleProviderTest(provider);
  };

  const handleStartBatchTest = () => {
    const targets = configuredProviders.filter((item) => item.isConfigured);
    if (targets.length === 0) return;
    const runToken = batchRunTokenRef.current + 1;
    batchRunTokenRef.current = runToken;
    let passed = 0;
    let failed = 0;
    let completed = 0;
    setBatchTest({
      running: true,
      stopped: false,
      completed: 0,
      total: targets.length,
      passed: 0,
      failed: 0,
    });
    void runWithConcurrency(
      targets,
      BATCH_TEST_CONCURRENCY,
      async (provider) => {
        const ok = await runSingleProviderTest(provider);
        if (batchRunTokenRef.current !== runToken || ok === undefined) return;
        completed += 1;
        if (ok) passed += 1;
        else failed += 1;
        setBatchTest({
          running: true,
          stopped: false,
          completed,
          total: targets.length,
          passed,
          failed,
        });
      },
      () => batchRunTokenRef.current !== runToken,
    ).then(() => {
      if (batchRunTokenRef.current !== runToken) return;
      setBatchTest({
        running: false,
        stopped: false,
        completed,
        total: targets.length,
        passed,
        failed,
      });
    });
  };

  const handleStopBatchTest = () => {
    batchRunTokenRef.current += 1;
    setBatchTest((prev) => (prev?.running ? { ...prev, running: false, stopped: true } : prev));
  };

  const handleTestProviderDetail = () => {
    detailTestTokenRef.current += 1;
    setDialogTestResult(null);
    setDialogTestAttempt((prev) => prev + 1);
    const supportsProtocolSelection = isCustomDialog
      || (editingProvider !== "anthropic" && editingProvider !== "ollama");
    const effectiveProtocol = supportsProtocolSelection ? form.requestProtocol : editingConfig?.requestProtocol;
    const token = detailTestTokenRef.current;
    testMutation.mutate(
      {
        provider: editingProvider || "custom_preview",
        apiKey: form.key.trim() ? form.key : undefined,
        model: form.model.trim() || undefined,
        baseURL: form.baseURL.trim() ? form.baseURL : undefined,
        authMode: isCustomDialog ? form.authMode : undefined,
        requestProtocol: supportsProtocolSelection ? form.requestProtocol : undefined,
        reasoningEffort: editingConfig?.reasoningEnabled && effectiveProtocol !== "anthropic"
          ? editingConfig.reasoningEffort
          : undefined,
        probeMode: "both",
      },
      {
        onSuccess: (response) => {
          if (token === detailTestTokenRef.current) setDialogTestResult({ response });
        },
        onError: (error) => {
          if (token === detailTestTokenRef.current) setDialogTestResult({ error });
        },
      },
    );
  };

  const handleRemoveEditingProvider = () => {
    if (!editingConfig) {
      return;
    }
    const prompt = editingConfig.kind === "builtin" ? "modelManagement.confirmRemove" : "modelManagement.confirmDelete";
    if (!window.confirm(t(prompt, { provider: editingConfig.name }))) {
      return;
    }
    removeProviderMutation.mutate(editingConfig);
  };

  const needsKeyForBaseUrlChange = requiresApiKeyForBaseUrlChange({
    isCreating: isCreatingCustomProvider,
    hasApiKey: editingConfig?.hasApiKey,
    isConfigured: editingConfig?.isConfigured,
    requiresApiKey: editingConfig?.requiresApiKey,
    currentBaseURL: editingConfig?.currentBaseURL,
    defaultBaseURL: editingConfig?.defaultBaseURL,
    draftBaseURL: form.baseURL,
    draftKey: form.key,
  });
  const missingCustomProviderBaseUrl = isMissingCustomProviderBaseUrl({
    isCustom: isCustomDialog,
    draftBaseURL: form.baseURL,
  });
  const isSavingProvider = saveMutation.isPending || createCustomProviderMutation.isPending;
  const providerSubmitDisabled = isSavingProvider
    || previewCustomProviderModelsMutation.isPending
    || needsKeyForBaseUrlChange
    || (!isCreatingCustomProvider && !form.model.trim())
    || (isCustomDialog && !form.displayName.trim())
    || missingCustomProviderBaseUrl
    || (!isCustomDialog && editingConfig?.requiresApiKey !== false && !form.key.trim() && !editingConfig?.isConfigured);
  const providerSubmitLabel = isSavingProvider
    ? t("savingEllipsis")
    : isCreatingCustomProvider
      ? t("modelManagement.createProvider")
      : t("saveButton");

  const editingBalance = useMemo(
    () => (editingConfig ? balances.find((item) => item.provider === editingConfig.provider) : undefined),
    [balances, editingConfig],
  );
  const editingBalanceDisplay = useMemo(
    () => (editingConfig
      ? resolveProviderBalancePresentation({
        provider: editingConfig,
        balance: editingBalance,
        isBalanceLoading: providerBalancesQuery.isLoading && !editingBalance,
      })
      : undefined),
    [editingBalance, editingConfig, providerBalancesQuery.isLoading],
  );
  const editingHealth = useMemo(
    () => (editingConfig && editingBalanceDisplay
      ? resolveProviderHealth({
        provider: editingConfig,
        balanceDisplay: editingBalanceDisplay,
        isTesting: testMutation.isPending || testingProviders.has(editingConfig.provider),
        testFailed: isProviderTestFailure(dialogTestResult ?? providerTestResults[editingConfig.provider] ?? null),
        hasTestResult: Boolean(dialogTestResult ?? providerTestResults[editingConfig.provider]),
        recommendedProtocol: getRecommendedTestProtocol(dialogTestResult ?? providerTestResults[editingConfig.provider] ?? null),
      })
      : undefined),
    [dialogTestResult, editingBalanceDisplay, editingConfig, providerTestResults, testMutation.isPending, testingProviders],
  );
  const editingCanRefreshBalance = Boolean(
    editingConfig
    && editingConfig.kind === "builtin"
    && editingConfig.isConfigured
    && (editingBalance?.canRefresh ?? (editingConfig.provider === "deepseek" || editingConfig.provider === "siliconflow" || editingConfig.provider === "kimi")),
  );

  return (
    <div className={AUTO_DIRECTOR_MOBILE_CLASSES.settingsPageRoot}>
      <div className="space-y-4">
        {isDetailOpen ? (
          <ProviderDetailWorkspace
            isCreatingCustomProvider={isCreatingCustomProvider}
            isCustomDialog={isCustomDialog}
            editingConfig={editingConfig}
            configuredProviders={configuredProviders}
            balance={editingBalance}
            balanceDisplay={editingBalanceDisplay}
            health={editingHealth}
            routeUsageLabel={editingConfig ? formatProviderRouteUsageLabel(routeUsageMap.get(editingConfig.provider)) : ""}
            canRefreshBalance={editingCanRefreshBalance}
            isBalanceRefreshing={editingConfig ? refreshBalanceMutation.isPending && refreshBalanceMutation.variables === editingConfig.provider : false}
            isRefreshingModels={editingConfig ? refreshModelsMutation.isPending && refreshModelsMutation.variables === editingConfig.provider : false}
            isReasoningUpdating={editingConfig ? modelControlsMutation.isPending && modelControlsMutation.variables?.provider === editingConfig.provider : false}
            isRemoving={removeProviderMutation.isPending}
            isSwitchingModel={setDefaultModelMutation.isPending}
            onBack={resetDetailState}
            onQuickSwitchProvider={openProviderDetail}
            form={form}
            setForm={handleDetailFormChange}
            selectableModels={selectableModels}
            previewModelsResult={presentUiFeedback(previewModelsResult)}
            isPreviewingModels={previewCustomProviderModelsMutation.isPending}
            onClearPreviewModels={clearPreviewModels}
            onPreviewModels={handlePreviewCustomModels}
            onSubmit={handleSubmitProviderDetail}
            submitDisabled={providerSubmitDisabled}
            submitLabel={providerSubmitLabel}
            onTest={handleTestProviderDetail}
            testDisabled={testMutation.isPending || needsKeyForBaseUrlChange || !form.model.trim() || !form.baseURL.trim()}
            isTesting={testMutation.isPending}
            testResult={presentProviderTest(dialogTestResult)}
            testFailed={isProviderTestFailure(dialogTestResult)}
            testAttempt={dialogTestAttempt}
            recommendedProtocol={getRecommendedTestProtocol(dialogTestResult)}
            onApplyRecommendedProtocol={(requestProtocol) => {
              detailTestTokenRef.current += 1;
              setDialogTestResult(null);
              setDialogSaveError("");
              setForm((prev) => ({ ...prev, requestProtocol }));
            }}
            requiresNewKeyForBaseUrlChange={needsKeyForBaseUrlChange}
            requiresCustomProviderBaseUrl={missingCustomProviderBaseUrl}
            saveError={presentUiFeedback(dialogSaveError)}
            onRefreshModels={(provider) => {
              setActionResult("");
              refreshModelsMutation.mutate(provider);
            }}
            onRefreshBalance={(provider) => {
              setActionResult("");
              refreshBalanceMutation.mutate(provider);
            }}
            onSetReasoning={(provider, reasoningEnabled, reasoningEffort) => {
              setActionResult("");
              const effortMessages = {
                low: "reasoningLow",
                medium: "reasoningMedium",
                high: "reasoningHigh",
                max: "reasoningMax",
              } as const;
              const messageKey = !reasoningEnabled
                ? "reasoningOff"
                : reasoningEffort === null
                  ? "reasoningDefault"
                  : reasoningEffort
                    ? effortMessages[reasoningEffort]
                    : "reasoningOn";
              modelControlsMutation.mutate({
                provider,
                reasoningEnabled,
                reasoningEffort,
                message: modelMessage(messageKey),
              });
            }}
            onSetHiddenModels={(provider, hiddenModels, message) => {
              setActionResult("");
              modelControlsMutation.mutate({ provider, hiddenModels, message });
            }}
            onSetDefaultModel={(provider, model) => {
              setActionResult("");
              setDefaultModelMutation.mutate({ provider, model });
            }}
            onDeleteOrRemove={handleRemoveEditingProvider}
          />
        ) : (
          <ProviderSettingsSection
            embedded={embedded}
            providers={providerConfigs}
            balances={balances}
            effectiveRoutes={effectiveRoutes}
            isBalanceLoading={providerBalancesQuery.isLoading}
            testingProviders={testingProviders}
            providerTestResults={Object.fromEntries(Object.entries(providerTestResults).map(([provider, result]) => [provider, presentProviderTest(result)]))}
            providerTestFailures={Object.fromEntries(Object.entries(providerTestResults).map(([provider, result]) => [provider, isProviderTestFailure(result)]))}
            providerTestAttempts={providerTestAttempts}
            providerRecommendedProtocols={Object.fromEntries(Object.entries(providerTestResults).map(([provider, result]) => [provider, getRecommendedTestProtocol(result)]))}
            switchingProtocolProvider={switchProtocolMutation.isPending ? switchProtocolMutation.variables?.provider : undefined}
            refreshingBalanceProvider={refreshBalanceMutation.isPending ? refreshBalanceMutation.variables : undefined}
            reasoningProvider={modelControlsMutation.isPending ? modelControlsMutation.variables?.provider : undefined}
            batchTest={batchTest}
            onDismissBatchTest={() => setBatchTest(null)}
            onStartBatchTest={handleStartBatchTest}
            onStopBatchTest={handleStopBatchTest}
            onCreateCustomProvider={openCreateCustomWorkspace}
            onOpenConfig={openProviderDetail}
            onTest={handleProviderRowTest}
            onApplyRecommendedProtocol={(provider, requestProtocol) => {
              setActionResult("");
              switchProtocolMutation.mutate({ provider, requestProtocol });
            }}
          />
        )}
      </div>

      <SettingsActionResult message={presentUiFeedback(actionResult)} />
      {refreshWarning && (
        <p role="status" className="text-sm text-muted-foreground">
          {presentUiFeedback(modelMessage("refreshModelsFailed"))}
        </p>
      )}
    </div>
  );
}
