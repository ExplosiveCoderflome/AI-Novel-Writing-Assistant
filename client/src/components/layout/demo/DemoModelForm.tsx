import { presentUiFeedback, localizeMessage, type UiFeedback } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { defaultDemoModel } from "@/lib/demo";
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
  const [baseURL, setBaseURL] = useState(profile.baseURL);
  const [model, setModel] = useState(profile.model);
  const [contextSize, setContextSize] = useState(String(profile.contextWindow));
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<UiFeedback>("");
  const reuse = canReuseKey && profile.baseURL === baseURL.trim().replace(/\/+$/, "") && profile.model === model.trim();
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await connection.update({ baseURL, model, contextWindow: Number(contextSize) }, apiKey);
      setApiKey("");
      onSaved?.();
    } catch (error) {
      setError(error instanceof Error ? error : {key: "demo:saveFailed"});
    }
  }
  async function disconnect() {
    setError("");
    try {
      await connection.update(null);
      setApiKey("");
      onSaved?.();
    } catch (error) {
      setError(error instanceof Error ? error : {key: "demo:disconnectFailed"});
    }
  }
  return <form onSubmit={submit} className="space-y-6">
    <div className="space-y-2">
      <label className="block space-y-2 text-sm font-medium">
        <span>{uiI18n.t("apiKey", {ns: "demo"})}</span>
        <Input type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
          aria-describedby={helpId}
          required={!reuse} value={apiKey} onChange={event => setApiKey(event.target.value)}
          placeholder={reuse ? uiI18n.t("reuseKey", {ns: "demo"}) : uiI18n.t("enterKey", {ns: "demo"})} />
      </label>
      <p id={helpId} className="text-sm leading-6 text-muted-foreground">{uiI18n.t("keyStorage", {ns: "demo"})}</p>
      <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("tabClosed", {ns: "demo"})}</p>
    </div>
    <details className="group" open={profile.baseURL !== defaultDemoModel.baseURL || undefined}>
      <summary className="cursor-pointer rounded-sm text-sm font-medium leading-7 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
        {(uiI18n.t("endpointAndModel", {ns: "demo"}) + " ")}<span className="ml-1 break-all font-normal text-muted-foreground">{profile.model}</span>
      </summary>
      <div className="mt-3 space-y-4">
        <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("compatibleModel", {ns: "demo"})}</p>
        <label className="block space-y-2 text-sm font-medium">{uiI18n.t("endpoint", {ns: "demo"})}<Input type="url" required value={baseURL} autoCapitalize="none" spellCheck={false} onChange={event => setBaseURL(event.target.value)} />
        </label>
        <label className="block space-y-2 text-sm font-medium">{uiI18n.t("modelId", {ns: "demo"})}<Input required value={model} autoCapitalize="none" spellCheck={false} onChange={event => setModel(event.target.value)} />
        </label>
        <label className="block space-y-2 text-sm font-medium">{uiI18n.t("contextLength", {ns: "demo"})}<Input type="number" step="1" min="1" required value={contextSize} onChange={event => setContextSize(event.target.value)} />
        </label>
      </div>
    </details>
    {connection.feedback?.lastFailure ? <p role="alert" className="text-sm leading-6 text-destructive">{localizeMessage(connection.feedback.lastFailure.uiMessage, connection.feedback.lastFailure.message)}</p>
      : <p role="status" className="text-sm leading-6 text-muted-foreground">{connection.feedback?.lastSuccessAt
        ? uiI18n.t("modelResponded", {ns: "demo"})
        : uiI18n.t("firstRequestCheck", {ns: "demo"})}</p>}
    {error ? <p role="alert" className="text-sm leading-6 text-destructive">{presentUiFeedback(error)}</p> : null}
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" disabled={saving}>{saving ? uiI18n.t("updating", {ns: "demo"}) : onSaved ? uiI18n.t("saveAndReturn", {ns: "demo"}) : uiI18n.t("useModel", {ns: "demo"})}</Button>
      {canReuseKey && onSaved ? <Button type="button" variant="ghost" disabled={saving} onClick={() => void disconnect()}>{uiI18n.t("disconnect", {ns: "demo"})}</Button> : null}
    </div>
  </form>;
}
