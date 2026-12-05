import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Input } from "@/components/ui/input";

interface ProviderRequestLimitFieldsProps {
  concurrencyLimit: string;
  requestIntervalMs: string;
  onChange: (value: {
    concurrencyLimit?: string;
    requestIntervalMs?: string;
  }) => void;
}

export default function ProviderRequestLimitFields({
  concurrencyLimit,
  requestIntervalMs,
  onChange,
}: ProviderRequestLimitFieldsProps) {
  useUiTranslation("settingsPages");
  return (
    <div className="grid gap-3 rounded-md border bg-muted/20 p-3 sm:grid-cols-2">
      <div className="space-y-1">
        <div className="text-xs text-muted-foreground">{uiI18n.t("concurrentRequestsPerModel", {ns: "settingsPages"})}</div>
        <Input
          type="number"
          min={0}
          step={1}
          value={concurrencyLimit}
          placeholder="0"
          onChange={(event) => onChange({ concurrencyLimit: event.target.value })}
        />
        <div className="break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">{uiI18n.t("useForNoLimitRequestsForTheSameProvider", {ns: "settingsPages"})}</div>
      </div>
      <div className="space-y-1">
        <div className="text-xs text-muted-foreground">{uiI18n.t("requestIntervalPerModelMilliseconds", {ns: "settingsPages"})}</div>
        <Input
          type="number"
          min={0}
          step={100}
          value={requestIntervalMs}
          placeholder="0"
          onChange={(event) => onChange({ requestIntervalMs: event.target.value })}
        />
        <div className="break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">{uiI18n.t("useForNoLimitControlsTheIntervalBetweenRequests", {ns: "settingsPages"})}</div>
      </div>
    </div>
  );
}

export function ProviderRequestLimitSummary({
  concurrencyLimit,
  requestIntervalMs,
}: {
  concurrencyLimit: number;
  requestIntervalMs: number;
}) {
  useUiTranslation("settingsPages");
  return (
    <div className="mb-2 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]"><UiText namespace="settingsPages" messageKey="requestLimitsConcurrencyInterval" values={{value1: (concurrencyLimit || uiI18n.t("unlimited", {ns: "settingsPages"})), value2: (requestIntervalMs ? `${requestIntervalMs}ms` : uiI18n.t("unlimited", {ns: "settingsPages"}))}} /></div>
  );
}
