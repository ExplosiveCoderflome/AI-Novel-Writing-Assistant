import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import { preflightModelRoute, type ModelRoutePreflightResponse } from "@/api/settings";
import { Button } from "@/components/ui/button";
import { presentErrorMessage, useTranslation } from "@/i18n";
import type { RouteDraft } from "../../modelRoutes.utils";

interface ModelRoutePreflightBadgeProps {
  taskType: ModelRouteTaskType;
  draft: RouteDraft;
  disabled?: boolean;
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
}: ModelRoutePreflightBadgeProps) {
  const { t } = useTranslation("settingsPages");
  const [result, setResult] = useState<{
    signature: string;
    data: ModelRoutePreflightResponse;
  } | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const currentSignature = buildDraftSignature(draft);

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
        throw new Error(response.error || t("modelManagement.routePreflight.failed"));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setErrorText(null);
      setResult({ signature: currentSignature, data });
    },
    onError: (error) => {
      setErrorText(error instanceof Error ? presentErrorMessage(error) : t("modelManagement.routePreflight.failed"));
    },
  });

  const isStale = result != null && result.signature !== currentSignature;
  const summary = result?.data.effectiveSummary;
  const compatibility = result?.data.compatibility;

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
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || !draft.provider.trim() || !draft.model.trim() || preflightMutation.isPending}
        onClick={() => preflightMutation.mutate()}
      >
        {preflightMutation.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <ShieldCheck className="h-4 w-4" />
        )}
        <span>
          {preflightMutation.isPending
            ? t("modelManagement.routePreflight.checking")
            : t("modelManagement.routePreflight.button")}
        </span>
      </Button>

      {errorText ? (
        <p role="alert" className="text-xs text-destructive">
          {errorText}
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
            {t("modelManagement.routePreflight.summaryLine", {
              protocol: summary.requestProtocol,
              authMode: summary.authMode,
              maxTokens: summary.effectiveMaxTokens != null
                ? String(summary.effectiveMaxTokens)
                : t("modelManagement.routePreflight.maxTokensDefault"),
              budgetSource: t(`modelManagement.routePreflight.budgetSources.${summary.budgetSource}`),
              capabilitySource: t(`modelManagement.routePreflight.capabilitySources.${summary.capabilitySource}`),
              fallback: fallbackText,
            })}
          </p>

          {compatibility.blockingIssues.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4 text-destructive">
              {compatibility.blockingIssues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          ) : null}

          {compatibility.warnings.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4 text-amber-700 dark:text-amber-300">
              {compatibility.warnings.map((warning, idx) => (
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
