import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import type { EffectiveModelRoute, ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import { preflightModelRoute, type APIKeyStatus, type ModelRoutePreflightResponse } from "@/api/settings";
import { Button } from "@/components/ui/button";
import { localizeMessage, presentUiFeedback, useTranslation, type UiFeedback } from "@/i18n";
import type { RouteDraft } from "../../modelRoutes.utils";
import {
  formatPreflightAuthModeLabel,
  formatPreflightProtocolLabel,
  localizePreflightItems,
  resolveRouteMissingConfigHints,
} from "./presentation/preflightPresentation";

interface ModelRoutePreflightBadgeProps {
  taskType: ModelRouteTaskType;
  draft: RouteDraft;
  disabled?: boolean;
  providerConfig?: APIKeyStatus;
  providerName?: string;
  effectiveRoute?: EffectiveModelRoute;
  compact?: boolean;
  leadingSlot?: React.ReactNode;
}

function buildDraftSignature(draft: RouteDraft): string {
  return [
    draft.provider.trim(),
    draft.model.trim(),
    draft.requestProtocol,
    draft.structuredResponseFormat,
    draft.maxTokens.trim(),
    draft.temperature.trim(),
  ].join("|");
}

export function ModelRoutePreflightBadge({
  taskType,
  draft,
  disabled = false,
  providerConfig,
  providerName,
  effectiveRoute,
  compact = false,
  leadingSlot,
}: ModelRoutePreflightBadgeProps) {
  const { t } = useTranslation("settingsPages");
  const [result, setResult] = useState<{
    signature: string;
    data: ModelRoutePreflightResponse;
  } | null>(null);
  const [errorFeedback, setErrorFeedback] = useState<UiFeedback>("");

  const currentSignature = buildDraftSignature(draft);
  const missingHints = resolveRouteMissingConfigHints({
    provider: draft.provider,
    model: draft.model,
    providerConfig,
    providerName,
    effectiveRoute,
  });

  const preflightMutation = useMutation({
    mutationFn: async () => {
      const parsedMaxTokens = draft.maxTokens.trim() ? Number(draft.maxTokens.trim()) : null;
      const parsedTemperature = draft.temperature.trim() ? Number(draft.temperature.trim()) : null;
      const response = await preflightModelRoute({
        taskType,
        provider: draft.provider,
        model: draft.model.trim(),
        requestProtocol: draft.requestProtocol,
        structuredResponseFormat: draft.structuredResponseFormat,
        maxTokens: parsedMaxTokens != null && Number.isFinite(parsedMaxTokens) && parsedMaxTokens > 0
          ? Math.floor(parsedMaxTokens)
          : null,
        temperature: parsedTemperature != null && Number.isFinite(parsedTemperature)
          ? parsedTemperature
          : null,
      });
      if (!response.success || !response.data) {
        const failedFeedback: UiFeedback = response.error
          ? response.error
          : { key: "settingsPages:modelManagement.routePreflight.failed" };
        throw Object.assign(new Error(response.error ?? ""), { uiFeedback: failedFeedback });
      }
      return response.data;
    },
    onSuccess: (data) => {
      setErrorFeedback("");
      setResult({ signature: currentSignature, data });
    },
    onError: (error) => {
      const tagged = error as Error & { uiFeedback?: UiFeedback };
      if (tagged?.uiFeedback) {
        setErrorFeedback(tagged.uiFeedback);
        return;
      }
      setErrorFeedback(error instanceof Error ? error : { key: "settingsPages:modelManagement.routePreflight.failed" });
    },
  });

  const isStale = result != null && result.signature !== currentSignature;
  const summary = result?.data.effectiveSummary;
  const compatibility = result?.data.compatibility;
  const blockingIssues = compatibility
    ? localizePreflightItems(compatibility.blockingIssueUiMessages, compatibility.blockingIssues)
    : [];
  const warnings = compatibility
    ? localizePreflightItems(compatibility.warningUiMessages, compatibility.warnings)
    : [];

  const fallbackText = summary
    ? summary.fallbackEnabled
      ? summary.fallbackTarget
        ? t("modelManagement.routePreflight.fallbackOn", {
            target: `${summary.fallbackTarget.provider}/${summary.fallbackTarget.model}`,
          })
        : t("modelManagement.routePreflight.fallbackOnGeneric")
      : t("modelManagement.routePreflight.fallbackOff")
    : "";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {leadingSlot}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {missingHints.blockingReason ? (
            <span role="status" className="text-xs text-muted-foreground">
              {localizeMessage(missingHints.blockingReason)}
            </span>
          ) : null}
          <Button
            type="button"
            variant={compact ? "ghost" : "outline"}
            size="sm"
            className={compact ? "h-7 px-2 text-xs text-muted-foreground hover:text-foreground" : undefined}
            disabled={disabled || Boolean(missingHints.blockingReason) || preflightMutation.isPending}
            onClick={() => preflightMutation.mutate()}
          >
            {preflightMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            <span>
              {preflightMutation.isPending
                ? t("modelManagement.routePreflight.checking")
                : t("modelManagement.routePreflight.button")}
            </span>
          </Button>
        </div>
      </div>

      {missingHints.providerWarning ? (
        <p
          role="status"
          className="flex items-start gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{localizeMessage(missingHints.providerWarning)}</span>
        </p>
      ) : null}

      {errorFeedback ? (
        <p role="alert" className="text-xs text-destructive">
          {presentUiFeedback(errorFeedback)}
        </p>
      ) : null}

      {result && summary && compatibility ? (
        <div
          className={`space-y-1.5 rounded-md p-3 text-xs leading-5 ${
            compatibility.compatible
              ? "bg-muted/40 text-foreground"
              : "border border-destructive/40 bg-destructive/5 text-foreground"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 font-medium">
            {compatibility.compatible ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 text-destructive" />
            )}
            <span>
              {compatibility.compatible
                ? t("modelManagement.routePreflight.compatibleBadge")
                : t("modelManagement.routePreflight.incompatibleBadge")}
            </span>
          </div>

          <p className="text-muted-foreground">
            {summary.contextWindow != null || summary.maxOutputTokens != null
              ? t("modelManagement.routePreflight.summaryLineWithContext", {
                  protocol: formatPreflightProtocolLabel(summary.requestProtocol),
                  authMode: formatPreflightAuthModeLabel(summary.authMode),
                  contextWindow: summary.contextWindow != null
                    ? summary.contextWindow.toLocaleString()
                    : t("modelManagement.routePreflight.contextWindowUnknown"),
                  modelMaxOutput: summary.maxOutputTokens != null
                    ? summary.maxOutputTokens.toLocaleString()
                    : t("modelManagement.routePreflight.modelMaxOutputUnknown"),
                  maxTokens: summary.effectiveMaxTokens != null
                    ? String(summary.effectiveMaxTokens)
                    : t("modelManagement.routePreflight.maxTokensDefault"),
                  budgetSource: t(`modelManagement.routePreflight.budgetSources.${summary.budgetSource}`),
                  capabilitySource: t(`modelManagement.routePreflight.capabilitySources.${summary.capabilitySource}`),
                  fallback: fallbackText,
                })
              : t("modelManagement.routePreflight.summaryLine", {
                  protocol: formatPreflightProtocolLabel(summary.requestProtocol),
                  authMode: formatPreflightAuthModeLabel(summary.authMode),
                  maxTokens: summary.effectiveMaxTokens != null
                    ? String(summary.effectiveMaxTokens)
                    : t("modelManagement.routePreflight.maxTokensDefault"),
                  budgetSource: t(`modelManagement.routePreflight.budgetSources.${summary.budgetSource}`),
                  capabilitySource: t(`modelManagement.routePreflight.capabilitySources.${summary.capabilitySource}`),
                  fallback: fallbackText,
                })}
          </p>

          {summary.providerDefaultLimitNote === "provider_omitted_limit"
            || summary.providerDefaultLimitNote === "anthropic_requires_numeric_limit" ? (
            <p className="text-muted-foreground">
              {t(`modelManagement.routePreflight.providerDefaultNotes.${summary.providerDefaultLimitNote}`)}
            </p>
          ) : null}

          {blockingIssues.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4 text-destructive">
              {blockingIssues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          ) : null}

          {warnings.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4 text-amber-700 dark:text-amber-300">
              {warnings.map((warning, idx) => (
                <li key={idx}>{warning}</li>
              ))}
            </ul>
          ) : null}

          {isStale ? (
            <p className="text-muted-foreground">{t("modelManagement.routePreflight.staleHint")}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
