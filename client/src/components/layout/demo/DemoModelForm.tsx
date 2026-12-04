import { presentUiFeedback, localizeMessage, type UiFeedback } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DEMO_MODEL_PRESETS, matchDemoModelPreset, type DemoModelPreset } from "@/lib/demo";
import { useDemoModel } from "./useDemoModelConnection";

export function DemoModelForm({ onSaved }: { onSaved?: () => void }) {
  useUiTranslation("demo");
  const connection = useDemoModel();
  if (!connection) return null;
  return <ModelFields key={JSON.stringify(connection.profile)} connection={connection} onSaved={onSaved} />;
}

function ModelFields({ connection, onSaved }: {
  connection: NonNullable<ReturnType<typeof useDemoModel>>;
  onSaved?: () => void;
}) {
  useUiTranslation("demo");
  const { profile, canReuseKey, saving } = connection;
  const helpId = useId();
  const [presetId, setPresetId] = useState<DemoModelPreset["id"]>(() => matchDemoModelPreset(profile.baseURL));
  const [baseURL, setBaseURL] = useState(profile.baseURL);
  const [model, setModel] = useState(profile.model);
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
    if (preset.id !== "custom") {
      setBaseURL(preset.profile.baseURL);
      setModel(preset.profile.model);
      setContextSize(String(preset.profile.contextWindow));
    }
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
            {preset.id === "custom" ? uiI18n.t("customProvider", {ns: "demo"}) : preset.label}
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
      <p id={helpId} className="text-sm leading-6 text-muted-foreground">{uiI18n.t("keyStorage", {ns: "demo"})}</p>
      <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("tabClosed", {ns: "demo"})}</p>
    </div>
    <details className="group" open={presetId === "custom" || undefined}>
      <summary className="cursor-pointer rounded-sm text-sm font-medium leading-7 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
        {(uiI18n.t("endpointAndModel", {ns: "demo"}) + " ")}<span className="ml-1 break-all font-normal text-muted-foreground">{model}</span>
      </summary>
      <div className="mt-3 space-y-4">
        <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("compatibleModel", {ns: "demo"})}</p>
        <label className="block space-y-2 text-sm font-medium">{uiI18n.t("endpoint", {ns: "demo"})}<Input type="url" required value={baseURL} autoCapitalize="none" spellCheck={false} onChange={event => { setBaseURL(event.target.value); setPresetId(matchDemoModelPreset(event.target.value)); setTestNotice(null); }} />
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
