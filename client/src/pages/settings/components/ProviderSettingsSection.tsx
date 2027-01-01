import { useMemo, useState } from "react";
import { PlugZap, ServerCog } from "lucide-react";
import type { LLMProvider, ProviderRequestProtocol } from "@ai-novel/shared/types/llm";
import type { EffectiveModelRoute } from "@ai-novel/shared/types/novel";
import type { APIKeyStatus, ProviderBalanceStatus } from "@/api/settings";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import {
  buildProviderRouteUsageMap,
  formatProviderRouteUsageLabel,
  resolveProviderBalancePresentation,
  resolveProviderHealth,
} from "../models/providerHealthPresentation";
import ProviderListView, {
  type BatchTestState,
  type EnrichedProviderRowModel,
} from "./ProviderListView";

export default function ProviderSettingsSection(props: {
  embedded?: boolean;
  providers: APIKeyStatus[];
  balances: ProviderBalanceStatus[];
  effectiveRoutes?: ReadonlyArray<Pick<EffectiveModelRoute, "taskType" | "provider">>;
  isBalanceLoading: boolean;
  testingProviders?: Set<string>;
  providerTestResults: Record<string, string>;
  providerTestFailures?: Record<string, boolean>;
  providerTestAttempts?: Record<string, number>;
  providerRecommendedProtocols?: Record<string, ProviderRequestProtocol | null>;
  switchingProtocolProvider?: string;
  refreshingBalanceProvider?: string;
  reasoningProvider?: string;
  batchTest?: BatchTestState | null;
  onDismissBatchTest?: () => void;
  onStartBatchTest?: () => void;
  onStopBatchTest?: () => void;
  onCreateCustomProvider: () => void;
  onOpenConfig: (provider: LLMProvider) => void;
  onTest: (provider: APIKeyStatus) => void;
  onApplyRecommendedProtocol?: (provider: LLMProvider, protocol: ProviderRequestProtocol) => void;
}) {
  useUiTranslation("settingsPages");
  const {
    embedded = false,
    providers,
    balances,
    effectiveRoutes = [],
    isBalanceLoading,
    testingProviders,
    providerTestResults,
    providerTestFailures,
    providerTestAttempts,
    providerRecommendedProtocols,
    switchingProtocolProvider,
    refreshingBalanceProvider,
    reasoningProvider,
    batchTest = null,
    onDismissBatchTest = () => {},
    onStartBatchTest = () => {},
    onStopBatchTest = () => {},
    onCreateCustomProvider,
    onOpenConfig,
    onTest,
    onApplyRecommendedProtocol,
  } = props;
  const [isAddProviderOpen, setIsAddProviderOpen] = useState(false);

  const routeUsageMap = useMemo(
    () => buildProviderRouteUsageMap(effectiveRoutes),
    [effectiveRoutes],
  );
  const balanceMap = useMemo(
    () => new Map(balances.map((item) => [item.provider, item])),
    [balances],
  );

  const visibleItems: EnrichedProviderRowModel[] = useMemo(
    () => providers
      .filter((provider) => provider.isConfigured && provider.isActive)
      .map((provider) => {
        const balance = balanceMap.get(provider.provider);
        const canRefreshBalance = Boolean(
          provider.kind === "builtin"
          && provider.isConfigured
          && (balance?.canRefresh ?? (provider.provider === "deepseek" || provider.provider === "siliconflow" || provider.provider === "kimi")),
        );
        const balanceDisplay = resolveProviderBalancePresentation({
          provider,
          balance,
          isBalanceLoading: isBalanceLoading && !balance,
        });
        const isTesting = Boolean(testingProviders?.has(provider.provider));
        const testResult = providerTestResults[provider.provider];
        const testFailed = Boolean(providerTestFailures?.[provider.provider]);
        const recommendedProtocol = providerRecommendedProtocols?.[provider.provider] ?? null;
        const health = resolveProviderHealth({
          provider,
          balanceDisplay,
          isTesting,
          testFailed,
          hasTestResult: Boolean(testResult),
          recommendedProtocol,
        });
        const usage = routeUsageMap.get(provider.provider);
        return {
          provider,
          balance,
          isBalanceLoading: isBalanceLoading && !balance,
          isBalanceRefreshing: refreshingBalanceProvider === provider.provider,
          canRefreshBalance,
          isReasoningUpdating: reasoningProvider === provider.provider,
          isTesting,
          testResult,
          testFailed,
          testAttempt: providerTestAttempts?.[provider.provider],
          recommendedProtocol,
          isSwitchingProtocol: switchingProtocolProvider === provider.provider,
          isInUse: Boolean(usage && usage.groupIds.length > 0),
          routeUsageLabel: formatProviderRouteUsageLabel(usage),
          balanceDisplay,
          health,
        };
      }),
    [
      balanceMap,
      isBalanceLoading,
      providerRecommendedProtocols,
      providerTestAttempts,
      providerTestFailures,
      providerTestResults,
      providers,
      reasoningProvider,
      refreshingBalanceProvider,
      routeUsageMap,
      switchingProtocolProvider,
      testingProviders,
    ],
  );

  const addableBuiltIns = useMemo(
    () => providers.filter((provider) => provider.kind === "builtin" && (!provider.isConfigured || !provider.isActive)),
    [providers],
  );

  return (
    <>
      <ProviderListView
        embedded={embedded}
        items={visibleItems}
        addableBuiltIns={addableBuiltIns}
        batchTest={batchTest}
        onDismissBatchTest={onDismissBatchTest}
        onStartBatchTest={onStartBatchTest}
        onStopBatchTest={onStopBatchTest}
        onOpenConfig={onOpenConfig}
        onOpenAddDialog={() => setIsAddProviderOpen(true)}
        onCreateCustomProvider={onCreateCustomProvider}
        onTest={onTest}
        onApplyRecommendedProtocol={onApplyRecommendedProtocol}
      />

      <Dialog open={isAddProviderOpen} onOpenChange={setIsAddProviderOpen}>
        <AppDialogContent
          title={uiI18n.t("addModelProvider", { ns: "settingsPages" })}
          description={uiI18n.t("chooseABuiltInProviderTemplateOrAddYour", { ns: "settingsPages" })}
          className="max-w-2xl"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {addableBuiltIns.map((provider) => (
              <button
                key={provider.provider}
                type="button"
                className="rounded-xl border bg-background p-4 text-left transition-all hover:-translate-y-0.5 hover:border-primary hover:bg-primary/5"
                onClick={() => {
                  setIsAddProviderOpen(false);
                  onOpenConfig(provider.provider);
                }}
              >
                <div className="flex items-center gap-2 font-medium">
                  <PlugZap className="h-4 w-4 text-primary" /> {provider.name}
                </div>
                <div className="mt-2 text-xs text-muted-foreground">
                  <UiText namespace="settingsPages" messageKey="recommendedModel" values={{ defaultModel: (provider.defaultModel) }} />
                </div>
              </button>
            ))}
            <button
              type="button"
              className="rounded-xl border border-dashed bg-background p-4 text-left transition-all hover:-translate-y-0.5 hover:border-primary hover:bg-primary/5"
              onClick={() => {
                setIsAddProviderOpen(false);
                onCreateCustomProvider();
              }}
            >
              <div className="flex items-center gap-2 font-medium">
                <ServerCog className="h-4 w-4 text-primary" /> {(" " + uiI18n.t("customProvider", { ns: "settingsPages" }))}
              </div>
              <div className="mt-2 text-xs text-muted-foreground">
                {uiI18n.t("connectToAnOpenaiCompatibleService", { ns: "settingsPages" })}
              </div>
            </button>
          </div>
          {!addableBuiltIns.length ? (
            <div className="mt-3 text-sm text-muted-foreground">
              {uiI18n.t("allBuiltInProvidersHaveBeenAddedYouCan", { ns: "settingsPages" })}
            </div>
          ) : null}
        </AppDialogContent>
      </Dialog>
    </>
  );
}
