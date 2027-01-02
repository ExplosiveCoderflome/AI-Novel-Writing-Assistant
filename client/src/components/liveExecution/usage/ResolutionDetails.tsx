import type { LlmResolutionDiagnostics } from "@ai-novel/shared/types/llmUsage";
import { formatDateTime, useTranslation } from "@/i18n";

export function ResolutionDetails({ value }: { value: LlmResolutionDiagnostics }) {
  const { t } = useTranslation("settingsPages");
  const effort = value.reasoningEnabled
    ? value.reasoningEffort ?? t("modelManagement.resolution.defaultEffort")
    : t("modelManagement.resolution.off");
  return (
    <div className="space-y-1 break-words text-xs leading-5">
      <p>{t("modelManagement.resolution.connection", {
        host: value.host ?? "—", protocol: value.protocol, auth: value.authMode, effort,
      })}</p>
      <p className="text-muted-foreground">
        {t(`modelManagement.resolution.source.${value.source}`)}
        {value.cachedAt ? " · " + formatDateTime(value.cachedAt) : ""}
        {" · "}{t(`modelManagement.resolution.route.${value.route}`)}
      </p>
      {value.routeDegraded || value.fallbackUsed ? (
        <p className="font-medium">
          {t(value.fallbackUsed ? "modelManagement.resolution.fallback" : "modelManagement.resolution.degraded")}
        </p>
      ) : null}
      {value.failure ? (
        <p className="text-destructive" role="status">
          {t(`modelManagement.resolution.failure.${value.failure}`)}
          {value.httpStatus ? " · HTTP " + value.httpStatus : ""}
        </p>
      ) : null}
    </div>
  );
}
