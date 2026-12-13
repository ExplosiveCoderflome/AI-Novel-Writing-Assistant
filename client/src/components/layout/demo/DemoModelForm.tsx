import { presentUiFeedback, localizeMessage, type UiFeedback } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DEMO_MODEL_PRESETS, formatDemoTokenBudget, matchDemoModelPreset, type DemoHostedSummary, type DemoModelMode, type DemoModelPreset } from "@/lib/demo";
import { DemoTurnstileWidget } from "./DemoTurnstileWidget";
import { useDemoSession } from "./DemoRuntime";
import { useDemoModel } from "./useDemoModelConnection";

const DESKTOP_RELEASES_URL = "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest";
const GATEWAY_SOURCE_URL = "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/blob/beta/demo/src/models/gateway.cjs";
const DEFAULT_REPORT_URL = "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues/new?labels=abuse-report&title=%5BDemo+%E8%BF%9D%E8%A7%84%E5%86%85%E5%AE%B9%E4%B8%BE%E6%8A%A5%5D";

export function DemoModelForm({ onSaved }: { onSaved?: () => void }) {
  useUiTranslation("demo");
  const connection = useDemoModel();
  if (!connection) return null;
  const showHostedTab = Boolean(connection.hosted?.configured);
  const initialTab: DemoModelMode = showHostedTab
    && (connection.mode === "hosted" || (!connection.mode && connection.hosted?.available))
    ? "hosted"
    : "byok";
  return (
    <DemoModelFormContent
      key={`${connection.mode ?? "none"}:${JSON.stringify(connection.profile)}`}
      connection={connection}
      showHostedTab={showHostedTab}
      initialTab={initialTab}
      onSaved={onSaved}
    />
  );
}

function DemoModelFormContent({
  connection,
  showHostedTab,
  initialTab,
  onSaved,
}: {
  connection: NonNullable<ReturnType<typeof useDemoModel>>;
  showHostedTab: boolean;
  initialTab: DemoModelMode;
  onSaved?: () => void;
}) {
  useUiTranslation("demo");
  const [activeTab, setActiveTab] = useState<DemoModelMode>(initialTab);
  const hosted = connection.hosted;

  return (
    <div className="space-y-5">
      {showHostedTab ? (
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted/50 p-1" role="tablist">
          <Button
            type="button"
            role="tab"
            aria-selected={activeTab === "hosted"}
            size="sm"
            variant={activeTab === "hosted" ? "default" : "ghost"}
            className="w-full"
            onClick={() => setActiveTab("hosted")}
          >
            {uiI18n.t("hostedTabLabel", { ns: "demo" })}
          </Button>
          <Button
            type="button"
            role="tab"
            aria-selected={activeTab === "byok"}
            size="sm"
            variant={activeTab === "byok" ? "default" : "ghost"}
            className="w-full"
            onClick={() => setActiveTab("byok")}
          >
            {uiI18n.t("byokTabLabel", { ns: "demo" })}
          </Button>
        </div>
      ) : null}

      {showHostedTab && activeTab === "hosted" && hosted ? (
        <HostedTrialPanel
          connection={connection}
          hosted={hosted}
          onSwitchToByok={() => setActiveTab("byok")}
          onSaved={onSaved}
        />
      ) : (
        <ModelFields connection={connection} onSaved={onSaved} />
      )}
    </div>
  );
}

function hostedExhaustedMessage(reason: string | null): string {
  switch (reason) {
    case "hourly_limit":
      return uiI18n.t("hostedExhaustedHourly", { ns: "demo" });
    case "disabled":
      return uiI18n.t("hostedExhaustedDisabled", { ns: "demo" });
    case "network_daily_limit":
      return uiI18n.t("hostedExhaustedNetwork", { ns: "demo" });
    case "pool_daily_limit":
      return uiI18n.t("hostedExhaustedPool", { ns: "demo" });
    default:
      return uiI18n.t("hostedExhaustedVisitor", { ns: "demo" });
  }
}

function HostedTrialPanel({
  connection,
  hosted,
  onSwitchToByok,
  onSaved,
}: {
  connection: NonNullable<ReturnType<typeof useDemoModel>>;
  hosted: DemoHostedSummary;
  onSwitchToByok: () => void;
  onSaved?: () => void;
}) {
  useUiTranslation("demo");
  const { saving } = connection;
  const [turnstileToken, setTurnstileToken] = useState("");
  const [error, setError] = useState<UiFeedback>("");
  const isCurrentHosted = connection.mode === "hosted" && connection.phase === "ready";
  const needsTurnstile = hosted.available && hosted.turnstileRequired && Boolean(hosted.turnstileSiteKey);

  async function enableHosted() {
    setError("");
    try {
      await connection.activateHosted(turnstileToken || undefined);
      onSaved?.();
    } catch (activateError) {
      setError(activateError instanceof Error ? activateError : { key: "demo:saveFailed" });
    }
  }

  async function disconnectHosted() {
    setError("");
    try {
      await connection.update(null);
      onSaved?.();
    } catch (disconnectError) {
      setError(disconnectError instanceof Error ? disconnectError : { key: "demo:disconnectFailed" });
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2.5 rounded-xl bg-muted/40 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-sm font-medium">{uiI18n.t("hostedSummaryTitle", { ns: "demo" })}</div>
          <span className="text-xs text-muted-foreground">
            {uiI18n.t("hostedRemainingQuota", {
              ns: "demo",
              remaining: hosted.visitorRemainingRequests,
              total: hosted.visitorDailyRequests,
              remainingTokens: formatDemoTokenBudget(hosted.visitorRemainingTokens, uiI18n.language),
              totalTokens: formatDemoTokenBudget(hosted.visitorDailyTokens, uiI18n.language),
            })}
          </span>
        </div>
        {hosted.providerLabel || hosted.model ? (
          <p className="break-all text-xs text-muted-foreground">
            {[hosted.providerLabel, hosted.model].filter(Boolean).join(" · ")}
          </p>
        ) : null}
        <p className="text-xs leading-5 text-muted-foreground">
          {uiI18n.t("hostedQuotaHint", { ns: "demo" })}
        </p>
        <p className="text-xs leading-5 text-muted-foreground">
          {uiI18n.t("compliancePointProhibited", { ns: "demo" })}
        </p>
      </div>

      {hosted.available ? (
        <div className="space-y-4">
          {needsTurnstile && hosted.turnstileSiteKey ? (
            <DemoTurnstileWidget siteKey={hosted.turnstileSiteKey} onToken={setTurnstileToken} />
          ) : null}

          {connection.feedback?.lastFailure ? (
            <p role="alert" className="text-sm leading-6 text-destructive">
              {localizeMessage(connection.feedback.lastFailure.uiMessage, connection.feedback.lastFailure.message)}
            </p>
          ) : null}
          {error ? <p role="alert" className="text-sm leading-6 text-destructive">{presentUiFeedback(error)}</p> : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={saving || (needsTurnstile && !turnstileToken)}
              onClick={() => void enableHosted()}
            >
              {saving
                ? uiI18n.t("updating", { ns: "demo" })
                : isCurrentHosted
                  ? uiI18n.t("hostedContinueAction", { ns: "demo" })
                  : uiI18n.t("hostedEnableAction", { ns: "demo" })}
            </Button>
            <Button type="button" variant="outline" disabled={saving} onClick={onSwitchToByok}>
              {uiI18n.t("switchToByokAction", { ns: "demo" })}
            </Button>
            {isCurrentHosted && onSaved ? (
              <Button type="button" variant="ghost" disabled={saving} onClick={() => void disconnectHosted()}>
                {uiI18n.t("hostedDisconnectAction", { ns: "demo" })}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <p role="alert" className="text-sm leading-6 text-amber-700 dark:text-amber-400">
            {hostedExhaustedMessage(hosted.exhaustedReason)}
          </p>
          <p className="text-xs leading-5 text-muted-foreground">
            {uiI18n.t("hostedFallbackPrivacyHint", { ns: "demo" })}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={onSwitchToByok}>
              {uiI18n.t("switchToByokAction", { ns: "demo" })}
            </Button>
            <Button asChild variant="outline">
              <a href={DESKTOP_RELEASES_URL} target="_blank" rel="noreferrer">
                {uiI18n.t("downloadDesktop", { ns: "demo" })}
              </a>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function ApiKeyPrivacyNotice() {
  useUiTranslation("demo");
  const session = useDemoSession();
  const reportUrl = session?.compliance?.reportUrl || DEFAULT_REPORT_URL;
  return (
    <div className="space-y-3 rounded-xl bg-muted/35 p-3.5 text-xs leading-5 text-muted-foreground">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-foreground">{uiI18n.t("privacyTitle", { ns: "demo" })}</span>
          <a
            href={GATEWAY_SOURCE_URL}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            {uiI18n.t("privacySourceLink", { ns: "demo" })}
          </a>
        </div>
        <ul className="list-disc space-y-1 pl-4">
          <li>{uiI18n.t("privacyPointTabOnly", { ns: "demo" })}</li>
          <li>{uiI18n.t("privacyPointNoServerStore", { ns: "demo" })}</li>
          <li>{uiI18n.t("privacyPointRevokeAnytime", { ns: "demo" })}</li>
        </ul>
      </div>
      <div className="space-y-1.5 border-t border-border/50 pt-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-foreground">{uiI18n.t("complianceNoticeTitle", { ns: "demo" })}</span>
          <a
            href={reportUrl}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            {uiI18n.t("reportAbuseAction", { ns: "demo" })}
          </a>
        </div>
        <ul className="list-disc space-y-1 pl-4">
          <li>{uiI18n.t("compliancePointProhibited", { ns: "demo" })}</li>
          <li>{uiI18n.t("compliancePointWipe", { ns: "demo" })}</li>
        </ul>
      </div>
    </div>
  );
}

function ModelFields({ connection, onSaved }: {
  connection: NonNullable<ReturnType<typeof useDemoModel>>;
  onSaved?: () => void;
}) {
  useUiTranslation("demo");
  const { profile, canReuseKey, saving } = connection;
  const helpId = useId();
  const [presetId, setPresetId] = useState<DemoModelPreset["id"]>(() => matchDemoModelPreset(profile.baseURL));
  const initialPreset = DEMO_MODEL_PRESETS.find((preset) => preset.id === matchDemoModelPreset(profile.baseURL)) ?? DEMO_MODEL_PRESETS[0];
  const [baseURL, setBaseURL] = useState(initialPreset.profile.baseURL);
  const [model, setModel] = useState(profile.baseURL.toLowerCase().replace(/\/+$/, "") === initialPreset.profile.baseURL.toLowerCase() ? profile.model : initialPreset.profile.model);
  const [contextSize, setContextSize] = useState(String(profile.contextWindow));
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<UiFeedback>("");
  const [testing, setTesting] = useState(false);
  const [testNotice, setTestNotice] = useState<{ ok: boolean; text: UiFeedback } | null>(null);
  const reuse = canReuseKey && profile.baseURL === baseURL.trim().replace(/\/+$/, "") && profile.model === model.trim();

  function applyPreset(preset: DemoModelPreset) {
    setPresetId(preset.id);
    setTestNotice(null);
    setError("");
    setBaseURL(preset.profile.baseURL);
    setModel(preset.profile.model);
    setContextSize(String(preset.profile.contextWindow));
  }

  async function runConnectionTest() {
    setError("");
    setTestNotice(null);
    setTesting(true);
    try {
      const result = await connection.testConnection(
        { baseURL, model, contextWindow: Number(contextSize) },
        apiKey,
      );
      if (result.ok) {
        setTestNotice({
          ok: true,
          text: uiI18n.t("testSuccess", { ns: "demo", latencyMs: result.latencyMs ?? 1 }),
        });
      } else {
        setTestNotice({
          ok: false,
          text: result.error || { key: "demo:testFailed" },
        });
      }
    } catch (testError) {
      setTestNotice({
        ok: false,
        text: testError instanceof Error ? testError : { key: "demo:testFailed" },
      });
    } finally {
      setTesting(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await connection.update({ baseURL, model, contextWindow: Number(contextSize) }, apiKey);
      setApiKey("");
      onSaved?.();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError : {key: "demo:saveFailed"});
    }
  }
  async function disconnect() {
    setError("");
    setTestNotice(null);
    try {
      await connection.update(null);
      setApiKey("");
      onSaved?.();
    } catch (disconnectError) {
      setError(disconnectError instanceof Error ? disconnectError : {key: "demo:disconnectFailed"});
    }
  }
  return <form onSubmit={submit} className="space-y-5">
    <ApiKeyPrivacyNotice />
    <div className="space-y-2">
      <div className="text-sm font-medium">{uiI18n.t("providerPreset", {ns: "demo"})}</div>
      <div className="flex flex-wrap gap-2">
        {DEMO_MODEL_PRESETS.map((preset) => (
          <Button
            key={preset.id}
            type="button"
            size="sm"
            variant={presetId === preset.id ? "default" : "outline"}
            onClick={() => applyPreset(preset)}
          >
            {preset.label}
          </Button>
        ))}
      </div>
    </div>
    <div className="space-y-2">
      <label className="block space-y-2 text-sm font-medium">
        <span>{uiI18n.t("apiKey", {ns: "demo"})}</span>
        <Input type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
          aria-describedby={helpId}
          required={!reuse} value={apiKey} onChange={event => { setApiKey(event.target.value); setTestNotice(null); }}
          placeholder={reuse ? uiI18n.t("reuseKey", {ns: "demo"}) : uiI18n.t("enterKey", {ns: "demo"})} />
      </label>
      <p id={helpId} className="text-xs leading-5 text-muted-foreground">{uiI18n.t("keyStorage", {ns: "demo"})}</p>
    </div>
    <details className="group">
      <summary className="cursor-pointer rounded-sm text-sm font-medium leading-7 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
        {(uiI18n.t("endpointAndModel", {ns: "demo"}) + " ")}<span className="ml-1 break-all font-normal text-muted-foreground">{model}</span>
      </summary>
      <div className="mt-3 space-y-4">
        <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("whitelistOnlyHint", {ns: "demo"})}</p>
        <label className="block space-y-2 text-sm font-medium">{uiI18n.t("endpoint", {ns: "demo"})}<Input type="url" readOnly value={baseURL} className="bg-muted/40 text-muted-foreground" />
        </label>
        <label className="block space-y-2 text-sm font-medium">{uiI18n.t("modelId", {ns: "demo"})}<Input required value={model} autoCapitalize="none" spellCheck={false} onChange={event => { setModel(event.target.value); setTestNotice(null); }} />
        </label>
        <label className="block space-y-2 text-sm font-medium">{uiI18n.t("contextLength", {ns: "demo"})}<Input type="number" step="1" min="1" required value={contextSize} onChange={event => { setContextSize(event.target.value); setTestNotice(null); }} />
        </label>
      </div>
    </details>
    {testNotice ? (
      <p role={testNotice.ok ? "status" : "alert"} className={testNotice.ok ? "text-sm leading-6 text-emerald-700 dark:text-emerald-400" : "text-sm leading-6 text-destructive"}>
        {presentUiFeedback(testNotice.text)}
      </p>
    ) : connection.feedback?.lastFailure ? (
      <p role="alert" className="text-sm leading-6 text-destructive">{localizeMessage(connection.feedback.lastFailure.uiMessage, connection.feedback.lastFailure.message)}</p>
    ) : (
      <p role="status" className="text-sm leading-6 text-muted-foreground">{connection.feedback?.lastSuccessAt
        ? uiI18n.t("modelResponded", {ns: "demo"})
        : uiI18n.t("firstRequestCheck", {ns: "demo"})}</p>
    )}
    {error ? <p role="alert" className="text-sm leading-6 text-destructive">{presentUiFeedback(error)}</p> : null}
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" disabled={saving || testing}>{saving ? uiI18n.t("updating", {ns: "demo"}) : onSaved ? uiI18n.t("saveAndReturn", {ns: "demo"}) : uiI18n.t("useModel", {ns: "demo"})}</Button>
      <Button type="button" variant="outline" disabled={saving || testing || (!apiKey.trim() && !reuse)} onClick={() => void runConnectionTest()}>
        {testing ? uiI18n.t("testingConnection", {ns: "demo"}) : uiI18n.t("testConnection", {ns: "demo"})}
      </Button>
      {canReuseKey && onSaved ? <Button type="button" variant="ghost" disabled={saving || testing} onClick={() => void disconnect()}>{uiI18n.t("disconnect", {ns: "demo"})}</Button> : null}
    </div>
  </form>;
}
