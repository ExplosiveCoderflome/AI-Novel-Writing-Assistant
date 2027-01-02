import type { ProviderRequestProtocol } from "@ai-novel/shared/types/llm";
import type { EffectiveModelRoute } from "@ai-novel/shared/types/novel";
import type { APIKeyStatus, ProviderBalanceStatus } from "@/api/settings";
import { i18n, localizeMessage } from "@/i18n";
import { formatBalanceAmount } from "../settingsFormatters";
import { FUNCTIONAL_ROUTE_GROUPS, type FunctionalRouteGroupId } from "./routes/routeGroups";

export interface ProviderRouteUsageSummary {
  provider: string;
  groupIds: FunctionalRouteGroupId[];
  allGroups: boolean;
}

export function buildProviderRouteUsageMap(
  effectiveRoutes: ReadonlyArray<Pick<EffectiveModelRoute, "taskType" | "provider">>,
): Map<string, ProviderRouteUsageSummary> {
  const map = new Map<string, Set<FunctionalRouteGroupId>>();
  for (const route of effectiveRoutes) {
    if (!route.provider) continue;
    for (const group of FUNCTIONAL_ROUTE_GROUPS) {
      if (group.taskTypes.includes(route.taskType)) {
        let bucket = map.get(route.provider);
        if (!bucket) {
          bucket = new Set<FunctionalRouteGroupId>();
          map.set(route.provider, bucket);
        }
        bucket.add(group.id);
      }
    }
  }
  const result = new Map<string, ProviderRouteUsageSummary>();
  for (const [provider, groupSet] of map.entries()) {
    const groupIds = FUNCTIONAL_ROUTE_GROUPS
      .map((group) => group.id)
      .filter((id) => groupSet.has(id));
    result.set(provider, {
      provider,
      groupIds,
      allGroups: groupIds.length === FUNCTIONAL_ROUTE_GROUPS.length,
    });
  }
  return result;
}

export function formatProviderRouteUsageLabel(usage: ProviderRouteUsageSummary | undefined): string {
  if (!usage || usage.groupIds.length === 0) return "";
  const t = i18n.getFixedT(null, "settingsPages");
  if (usage.allGroups) {
    return t("modelManagement.providerHub.inUseAllTasks");
  }
  const labels = usage.groupIds.map((id) => t(`functionalRouteGroups.${id}.title`));
  if (labels.length <= 2) {
    return t("modelManagement.providerHub.inUseTasks", { tasks: labels.join(" / ") });
  }
  return t("modelManagement.providerHub.inUseCount", { first: labels[0], count: labels.length });
}

export interface ProviderBalancePresentation {
  kind: "available" | "loading" | "error" | "unsupported" | "unavailable";
  shortText: string;
  detailText: string;
  rawDetail?: string;
  isAuthError: boolean;
  isIssue: boolean;
}

function tryExtractJsonErrorMessage(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const direct = typeof parsed.message === "string"
      ? parsed.message
      : typeof parsed.msg === "string"
        ? parsed.msg
        : typeof parsed.error === "string"
          ? parsed.error
          : parsed.error && typeof parsed.error === "object" && typeof (parsed.error as Record<string, unknown>).message === "string"
            ? String((parsed.error as Record<string, unknown>).message)
            : null;
    return direct ? direct.trim() : null;
  } catch {
    return null;
  }
}

function looksLikeAuthFailure(text: string): boolean {
  const lower = text.toLocaleLowerCase();
  return lower.includes("token is invalid")
    || lower.includes("invalid token")
    || lower.includes("invalid api key")
    || lower.includes("incorrect api key")
    || lower.includes("unauthorized")
    || lower.includes("authentication")
    || lower.includes("401")
    || lower.includes("30014")
    || lower.includes("密钥无效")
    || lower.includes("鉴权失败");
}

export function resolveProviderBalancePresentation(input: {
  provider: APIKeyStatus;
  balance?: ProviderBalanceStatus;
  isBalanceLoading: boolean;
}): ProviderBalancePresentation {
  const t = i18n.getFixedT(null, "settingsPages");
  const { provider, balance, isBalanceLoading } = input;
  if (provider.kind === "custom") {
    return {
      kind: "unsupported",
      shortText: "",
      detailText: t("balanceQueriesAreUnavailableForCustomOpenaiCompatibleProviders"),
      isAuthError: false,
      isIssue: false,
    };
  }
  if (isBalanceLoading) {
    return {
      kind: "loading",
      shortText: t("modelManagement.providerHub.balanceCheckingShort"),
      detailText: t("modelManagement.balanceLoading"),
      isAuthError: false,
      isIssue: false,
    };
  }
  if (balance?.status === "available") {
    const amount = formatBalanceAmount(balance.availableBalance, balance.currency);
    return {
      kind: "available",
      shortText: amount,
      detailText: t("modelManagement.balanceAmount", { amount }),
      isAuthError: false,
      isIssue: false,
    };
  }
  if (balance?.errorUiMessage) {
    const localized = localizeMessage(balance.errorUiMessage, balance.error ?? undefined);
    const isAuthError = looksLikeAuthFailure(localized);
    return {
      kind: "error",
      shortText: isAuthError
        ? t("modelManagement.providerHub.balanceInvalidKeyShort")
        : t("modelManagement.providerHub.balanceErrorShort"),
      detailText: localized,
      isAuthError,
      isIssue: balance.status === "error" || isAuthError,
    };
  }
  if (balance?.error) {
    const extracted = tryExtractJsonErrorMessage(balance.error);
    if (extracted) {
      const isAuthError = looksLikeAuthFailure(extracted) || looksLikeAuthFailure(balance.error);
      return {
        kind: "error",
        shortText: isAuthError
          ? t("modelManagement.providerHub.balanceInvalidKeyShort")
          : t("modelManagement.providerHub.balanceErrorShort"),
        detailText: isAuthError
          ? t("modelManagement.providerHub.balanceAuthErrorDetail", { reason: extracted })
          : t("modelManagement.providerHub.balanceGenericErrorDetail", { reason: extracted }),
        rawDetail: balance.error,
        isAuthError,
        isIssue: true,
      };
    }
    const isAuthError = looksLikeAuthFailure(balance.error);
    return {
      kind: "error",
      shortText: isAuthError
        ? t("modelManagement.providerHub.balanceInvalidKeyShort")
        : t("modelManagement.providerHub.balanceErrorShort"),
      detailText: balance.error,
      isAuthError,
      isIssue: balance.status === "error" || isAuthError,
    };
  }
  if (balance) {
    const localized = localizeMessage(balance.uiMessage, balance.message);
    return {
      kind: balance.status === "error" ? "error" : "unavailable",
      shortText: balance.status === "error" ? t("modelManagement.providerHub.balanceErrorShort") : "",
      detailText: localized,
      isAuthError: false,
      isIssue: balance.status === "error",
    };
  }
  return {
    kind: "unavailable",
    shortText: "",
    detailText: t(provider.isConfigured ? "balanceInformationIsUnavailable" : "configureAnApiKeyFirst"),
    isAuthError: false,
    isIssue: false,
  };
}

export type ProviderHealthLevel = "testing" | "error" | "warning" | "healthy" | "unconfigured";

export interface ProviderHealthState {
  level: ProviderHealthLevel;
  label: string;
  needsAttention: boolean;
}

export function resolveProviderHealth(input: {
  provider: APIKeyStatus;
  balanceDisplay: ProviderBalancePresentation;
  isTesting: boolean;
  testFailed: boolean;
  hasTestResult: boolean;
  recommendedProtocol: ProviderRequestProtocol | null;
}): ProviderHealthState {
  const t = i18n.getFixedT(null, "settingsPages");
  const { provider, balanceDisplay, isTesting, testFailed, hasTestResult, recommendedProtocol } = input;
  if (isTesting) {
    return {
      level: "testing",
      label: t("testingEllipsis"),
      needsAttention: false,
    };
  }
  if (!provider.isConfigured || !provider.isActive) {
    return {
      level: "unconfigured",
      label: t("notConfigured"),
      needsAttention: false,
    };
  }
  if (testFailed) {
    return {
      level: "error",
      label: t("modelManagement.providerHub.statusTestFailed"),
      needsAttention: true,
    };
  }
  if (recommendedProtocol && recommendedProtocol !== provider.requestProtocol) {
    return {
      level: "warning",
      label: t("modelManagement.providerHub.statusProtocolMismatch"),
      needsAttention: true,
    };
  }
  if (!provider.currentModel) {
    return {
      level: "warning",
      label: t("modelManagement.providerHub.statusMissingModel"),
      needsAttention: true,
    };
  }
  if (balanceDisplay.isAuthError) {
    return {
      level: "error",
      label: t("modelManagement.providerHub.balanceInvalidKeyShort"),
      needsAttention: true,
    };
  }
  if (balanceDisplay.isIssue) {
    return {
      level: "warning",
      label: t("modelManagement.providerHub.balanceErrorShort"),
      needsAttention: true,
    };
  }
  if (hasTestResult) {
    return {
      level: "healthy",
      label: t("modelManagement.providerHub.statusVerified"),
      needsAttention: false,
    };
  }
  return {
    level: "healthy",
    label: t("available"),
    needsAttention: false,
  };
}

export async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  isCancelled: () => boolean,
): Promise<void> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  let cursor = 0;
  const runWorker = async () => {
    while (!isCancelled()) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) {
        return;
      }
      await worker(items[index]);
    }
  };
  await Promise.all(Array.from({ length: limit }, () => runWorker()));
}
