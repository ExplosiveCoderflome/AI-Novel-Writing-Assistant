import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo } from "react";
import type { Dispatch, SetStateAction } from "react";
import { ChevronDown, Database, Search } from "lucide-react";
import type { EmbeddingProvider, RagEmbeddingModelStatus, RagProviderStatus } from "@/api/settings";
import { testEmbeddingConnection, testQdrantConnection } from "@/api/knowledge";
import ConnectionTestControl from "./ConnectionTestControl";
import SearchableSelect from "@/components/common/SearchableSelect";
import SelectField from "@/components/common/SelectField";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface KnowledgeEmbeddingSettingsFormState {
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string;
  embeddingApiKey: string;
  embeddingBaseURL: string;
  collectionVersion: number;
  collectionMode: "auto" | "manual";
  collectionName: string;
  collectionTag: string;
  autoReindexOnChange: boolean;
  embeddingBatchSize: number;
  embeddingTimeoutMs: number;
  embeddingMaxRetries: number;
  embeddingRetryBaseMs: number;
  embeddingConcurrency: number;
  enabled: boolean;
  qdrantUrl: string;
  qdrantApiKey: string;
  qdrantApiKeyConfigured: boolean;
  clearQdrantApiKey: boolean;
  qdrantTimeoutMs: number;
  qdrantUpsertMaxBytes: number;
  qdrantUpsertConcurrency: number;
  chunkSize: number;
  chunkOverlap: number;
  vectorCandidates: number;
  keywordCandidates: number;
  finalTopK: number;
  workerPollMs: number;
  workerMaxAttempts: number;
  workerRetryBaseMs: number;
  httpTimeoutMs: number;
}

interface KnowledgeEmbeddingSettingsCardProps {
  form: KnowledgeEmbeddingSettingsFormState;
  setForm: Dispatch<SetStateAction<KnowledgeEmbeddingSettingsFormState>>;
  providers: RagProviderStatus[];
  modelOptions: string[];
  modelQuery: {
    isLoading: boolean;
    data?: RagEmbeddingModelStatus;
  };
  isSaving: boolean;
  onSave: () => void;
}

function slugifySegment(value: string, fallback: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized || fallback;
}

function buildSuggestedCollectionName(form: KnowledgeEmbeddingSettingsFormState): string {
  const parts = [
    "ai",
    "novel",
    "rag",
    form.embeddingProvider,
    slugifySegment(form.embeddingModel, "embedding"),
    slugifySegment(form.collectionTag, "kb"),
    `v${form.collectionVersion}`,
  ];
  return parts.join("_").slice(0, 120);
}

function parseNumberInput(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export default function KnowledgeEmbeddingSettingsCard({
  form,
  setForm,
  providers,
  modelOptions,
  modelQuery,
  isSaving,
  onSave,
}: KnowledgeEmbeddingSettingsCardProps) {
  useUiTranslation("knowledge");
  const suggestedCollectionName = useMemo(() => buildSuggestedCollectionName(form), [form]);
  const embeddingTestInput = useMemo(() => ({
    embeddingProvider: form.embeddingProvider,
    embeddingModel: form.embeddingModel,
    embeddingApiKey: form.embeddingApiKey,
    embeddingBaseURL: form.embeddingBaseURL,
    embeddingTimeoutMs: form.embeddingTimeoutMs,
  }), [form.embeddingProvider, form.embeddingModel, form.embeddingApiKey, form.embeddingBaseURL, form.embeddingTimeoutMs]);
  const qdrantTestInput = useMemo(() => ({
    qdrantUrl: form.qdrantUrl,
    qdrantApiKey: form.qdrantApiKey,
    clearQdrantApiKey: form.clearQdrantApiKey,
    qdrantTimeoutMs: form.qdrantTimeoutMs,
  }), [form.qdrantUrl, form.qdrantApiKey, form.clearQdrantApiKey, form.qdrantTimeoutMs]);
  const currentProvider = providers.find((item) => item.provider === form.embeddingProvider);
  const collectionNameToDisplay = form.collectionMode === "auto"
    ? suggestedCollectionName
    : form.collectionName.trim();

  return (
    <section className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/[0.07] text-primary">
            <Search className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-xl font-semibold tracking-tight">{uiI18n.t("letDocumentsJoinWriting", {ns: "knowledge"})}</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">{uiI18n.t("embeddingSettingsDescription", {ns: "knowledge"})}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {currentProvider ? (
            <Badge variant="secondary" className="border-0 bg-muted/60 font-normal">{currentProvider.name}</Badge>
          ) : null}
          <Badge variant="secondary" className={`border-0 font-normal ${form.enabled ? "bg-success/10 text-success" : "bg-muted/60"}`}>
            {form.enabled ? uiI18n.t("documentRetrievalEnabled", {ns: "knowledge"}) : uiI18n.t("documentRetrievalPaused", {ns: "knowledge"})}
          </Badge>
        </div>
      </header>

      <div className="space-y-5">
        <section className="space-y-5 rounded-3xl bg-muted/20 p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-background text-muted-foreground shadow-sm">
              <Search className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="font-medium">{uiI18n.t("chooseDocumentUnderstanding", {ns: "knowledge"})}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("embeddingProviderHint", {ns: "knowledge"})}</div>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <SelectField
                label={uiI18n.t("embeddingProvider", {ns: "knowledge"})}
                value={form.embeddingProvider}
                onValueChange={(value) =>
                  setForm((prev) => ({
                    ...prev,
                    embeddingProvider: value as EmbeddingProvider,
                    embeddingApiKey: "",
                    embeddingBaseURL: "",
                    embeddingModel: "",
                  }))}
                options={providers.map((item) => ({
                  value: item.provider,
                  label: item.name,
                }))}
              />
              {currentProvider ? (
                <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                  <Badge variant="secondary" className={`border-0 font-normal ${currentProvider.isConfigured ? "bg-success/10 text-success" : "bg-warning/10 text-warning"}`}>
                    {currentProvider.isConfigured ? uiI18n.t("connectionConfigured", {ns: "knowledge"}) : uiI18n.t("connectionNotConfigured", {ns: "knowledge"})}
                  </Badge>
                  <Badge variant="secondary" className={`border-0 font-normal ${currentProvider.isActive ? "bg-success/10 text-success" : "bg-muted/60"}`}>
                    {currentProvider.isActive ? uiI18n.t("available", {ns: "knowledge"}) : uiI18n.t("notEnabled", {ns: "knowledge"})}
                  </Badge>
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("embeddingModel", {ns: "knowledge"})}</div>
              {modelQuery.isLoading ? (
                <div className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">{uiI18n.t("loadingEmbeddingModels", {ns: "knowledge"})}</div>
              ) : modelOptions.length > 0 ? (
                <SearchableSelect
                  value={form.embeddingModel}
                  onValueChange={(value) => setForm((prev) => ({ ...prev, embeddingModel: value }))}
                  options={modelOptions.map((model) => ({ value: model }))}
                  placeholder={uiI18n.t("selectEmbeddingModel", {ns: "knowledge"})}
                  searchPlaceholder={uiI18n.t("completion.searchModels", { ns: "knowledge" })}
                  emptyText={uiI18n.t("noMatchingEmbeddingModels", {ns: "knowledge"})}
                />
              ) : null}
              <Input
                className={modelQuery.isLoading || modelOptions.length > 0 ? "hidden" : undefined}
                value={form.embeddingModel}
                onChange={(event) => setForm((prev) => ({ ...prev, embeddingModel: event.target.value }))}
                placeholder={uiI18n.t("embeddingModelExample", {ns: "knowledge"})}
              />
              {modelQuery.data ? (
                <div className="text-xs text-muted-foreground">
                  {modelQuery.data.source === "remote"
                    ? uiI18n.t("providerAvailableModelsCount", {ns: "knowledge", length: uiTextValue((modelQuery.data.models.length), "template")})
                    : uiI18n.t("recommendedModelHint", {ns: "knowledge"})}
                </div>
              ) : null}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("embeddingApiKey", {ns: "knowledge"})}</div>
              <Input
                type="password"
                value={form.embeddingApiKey}
                onChange={(event) => setForm((prev) => ({ ...prev, embeddingApiKey: event.target.value }))}
                placeholder={currentProvider?.isConfigured ? uiI18n.t("keepSavedKeyHint", {ns: "knowledge"}) : uiI18n.t("enterEmbeddingApiKey", {ns: "knowledge"})}
              />
            </div>
            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("embeddingApiBaseUrl", {ns: "knowledge"})}</div>
              <Input
                value={form.embeddingBaseURL}
                onChange={(event) => setForm((prev) => ({ ...prev, embeddingBaseURL: event.target.value }))}
                placeholder={currentProvider?.baseURL || uiI18n.t("defaultProviderUrlHint", {ns: "knowledge"})}
              />
            </div>
          </div>
          <div className="text-xs leading-5 text-muted-foreground">{uiI18n.t("embeddingConnectionScopeNote", {ns: "knowledge"})}</div>
          <ConnectionTestControl
            input={embeddingTestInput}
            label={uiI18n.t("completion.embeddingTest", { ns: "knowledge" })}
            hint={uiI18n.t("completion.embeddingHint", { ns: "knowledge" })}
            disabled={isSaving || !form.embeddingProvider.trim() || !form.embeddingModel.trim()}
            runTest={testEmbeddingConnection}
          />
        </section>

        <section className="space-y-5 rounded-3xl border border-border/35 bg-card/70 p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/[0.07] text-primary">
              <Database className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="font-medium">{uiI18n.t("connectDocumentLibrary", {ns: "knowledge"})}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("qdrantSupportHint", {ns: "knowledge"})}</div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-medium">{uiI18n.t("vectorStoreUrl", {ns: "knowledge"})}</div>
            <Input
              value={form.qdrantUrl}
              onChange={(event) => setForm((prev) => ({ ...prev, qdrantUrl: event.target.value }))}
              placeholder="http://127.0.0.1:6333"
            />
            <div className="text-xs text-muted-foreground">{uiI18n.t("vectorStoreUrlHint", {ns: "knowledge"})}</div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-medium">{uiI18n.t("vectorStoreApiKey", {ns: "knowledge"})}</div>
                <Badge variant="secondary" className={`border-0 font-normal ${form.qdrantApiKeyConfigured ? "bg-success/10 text-success" : "bg-muted/60"}`}>
                  {form.qdrantApiKeyConfigured ? uiI18n.t("completion.keyConfigured", { ns: "knowledge" }) : uiI18n.t("notSet", {ns: "knowledge"})}
                </Badge>
              </div>
              <Input
                type="password"
                value={form.qdrantApiKey}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    qdrantApiKey: event.target.value,
                    clearQdrantApiKey: false,
                  }))}
                placeholder={form.qdrantApiKeyConfigured ? uiI18n.t("keepSavedVectorKeyHint", {ns: "knowledge"}) : uiI18n.t("enterVectorStoreApiKey", {ns: "knowledge"})}
              />
            </div>

            <label className="flex items-center gap-2 rounded-2xl bg-muted/25 px-4 py-3 text-sm">
              <input
                type="checkbox"
                checked={form.clearQdrantApiKey}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    clearQdrantApiKey: event.target.checked,
                    qdrantApiKey: event.target.checked ? "" : prev.qdrantApiKey,
                  }))}
              />
              {uiI18n.t("clearSavedVectorApiKey", {ns: "knowledge"})}</label>
          </div>
          <ConnectionTestControl
            input={qdrantTestInput}
            label={uiI18n.t("completion.qdrantTest", { ns: "knowledge" })}
            hint={uiI18n.t("completion.qdrantHint", { ns: "knowledge" })}
            disabled={isSaving || !form.qdrantUrl.trim()}
            runTest={testQdrantConnection}
          />
        </section>

        <details className="group rounded-3xl bg-muted/20 p-5 sm:p-6">
          <summary className="flex cursor-pointer list-none flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1">
              <div className="font-medium">{uiI18n.t("advancedSettings", {ns: "knowledge"})}</div>
              <div className="text-xs text-muted-foreground"><UiText namespace="knowledge" messageKey="collectionVersionSummary" values={{collectionVersion: (form.collectionVersion)}} /></div>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              <span className="group-open:hidden">{uiI18n.t("expand", {ns: "knowledge"})}</span>
              <span className="hidden group-open:inline">{uiI18n.t("collapse", {ns: "knowledge"})}</span>
              <ChevronDown className="h-4 w-4 transition-transform duration-200 group-open:rotate-180" />
            </div>
          </summary>

          <div className="mt-5 space-y-6">
            <section className="space-y-4">
              <div className="space-y-1">
                <div className="text-sm font-medium">{uiI18n.t("collectionsAndIndexes", {ns: "knowledge"})}</div>
                <div className="text-xs text-muted-foreground">{uiI18n.t("autoNamingHint", {ns: "knowledge"})}</div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <SelectField
                  label={uiI18n.t("collectionNamingMode", {ns: "knowledge"})}
                  value={form.collectionMode}
                  onValueChange={(value) =>
                    setForm((prev) => ({
                      ...prev,
                      collectionMode: value as "auto" | "manual",
                    }))}
                  options={[
                    { value: "auto", label: uiI18n.t("completion.autoName", { ns: "knowledge" }) },
                    { value: "manual", label: uiI18n.t("completion.manualName", { ns: "knowledge" }) },
                  ]}
                />

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("collectionTag", {ns: "knowledge"})}</div>
                  <Input
                    value={form.collectionTag}
                    onChange={(event) => setForm((prev) => ({ ...prev, collectionTag: event.target.value }))}
                    placeholder={uiI18n.t("collectionTagPlaceholder", {ns: "knowledge"})}
                  />
                  <div className="text-xs text-muted-foreground">{uiI18n.t("collectionTagHint", {ns: "knowledge"})}</div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-sm font-medium">
                  {form.collectionMode === "auto" ? uiI18n.t("autoGenerateCollectionName", {ns: "knowledge"}) : uiI18n.t("vectorCollectionName", {ns: "knowledge"})}
                </div>
                {form.collectionMode === "auto" ? (
                  <div className="rounded-md border border-dashed bg-muted/20 p-3 font-mono text-xs break-all">
                    {collectionNameToDisplay}
                  </div>
                ) : (
                  <Input
                    value={form.collectionName}
                    onChange={(event) => setForm((prev) => ({ ...prev, collectionName: event.target.value }))}
                    placeholder={uiI18n.t("collectionNamePlaceholder", {ns: "knowledge"})}
                  />
                )}
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <SelectField
                  label={uiI18n.t("autoRebuildOnEmbeddingChange", {ns: "knowledge"})}
                  value={form.autoReindexOnChange ? "true" : "false"}
                  onValueChange={(value) =>
                    setForm((prev) => ({
                      ...prev,
                      autoReindexOnChange: value === "true",
                    }))}
                  options={[
                    { value: "true", label: uiI18n.t("completion.on", { ns: "knowledge" }) },
                    { value: "false", label: uiI18n.t("completion.off", { ns: "knowledge" }) },
                  ]}
                />

                <div className="rounded-md border bg-background p-3">
                  <div className="text-sm font-medium">{uiI18n.t("targetCollection", {ns: "knowledge"})}</div>
                  <div className="mt-2 font-mono text-xs break-all">{collectionNameToDisplay}</div>
                </div>
              </div>
            </section>

            <section className="space-y-4">
              <div className="space-y-1">
                <div className="text-sm font-medium">{uiI18n.t("connectionWriteParameters", {ns: "knowledge"})}</div>
                <div className="text-xs text-muted-foreground">{uiI18n.t("connectionWriteParametersHint", {ns: "knowledge"})}</div>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                <SelectField
                  label={uiI18n.t("ragStatus", {ns: "knowledge"})}
                  value={form.enabled ? "true" : "false"}
                  onValueChange={(value) =>
                    setForm((prev) => ({
                      ...prev,
                      enabled: value === "true",
                    }))}
                  options={[
                    { value: "true", label: uiI18n.t("completion.enabled", { ns: "knowledge" }) },
                    { value: "false", label: uiI18n.t("completion.paused", { ns: "knowledge" }) },
                  ]}
                />

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("vectorStoreTimeoutMs", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1000}
                    max={300000}
                    value={form.qdrantTimeoutMs}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        qdrantTimeoutMs: parseNumberInput(event.target.value, prev.qdrantTimeoutMs),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("maxWriteBytesPerRequest", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1024 * 1024}
                    max={64 * 1024 * 1024}
                    value={form.qdrantUpsertMaxBytes}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        qdrantUpsertMaxBytes: parseNumberInput(event.target.value, prev.qdrantUpsertMaxBytes),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("vectorWriteConcurrency", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1}
                    max={16}
                    value={form.qdrantUpsertConcurrency}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        qdrantUpsertConcurrency: parseNumberInput(event.target.value, prev.qdrantUpsertConcurrency),
                      }))}
                  />
                  <div className="text-xs text-muted-foreground">{uiI18n.t("vectorWriteConcurrencyHint", {ns: "knowledge"})}</div>
                </div>
              </div>
            </section>

            <section className="space-y-4">
              <div className="space-y-1">
                <div className="text-sm font-medium">{uiI18n.t("retrievalTuning", {ns: "knowledge"})}</div>
                <div className="text-xs text-muted-foreground">{uiI18n.t("retrievalTuningHint", {ns: "knowledge"})}</div>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("chunkSize", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={200}
                    max={4000}
                    value={form.chunkSize}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        chunkSize: parseNumberInput(event.target.value, prev.chunkSize),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("chunkOverlap", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={0}
                    max={1000}
                    value={form.chunkOverlap}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        chunkOverlap: parseNumberInput(event.target.value, prev.chunkOverlap),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("finalTopK", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1}
                    max={50}
                    value={form.finalTopK}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        finalTopK: parseNumberInput(event.target.value, prev.finalTopK),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("vectorCandidateCount", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1}
                    max={200}
                    value={form.vectorCandidates}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        vectorCandidates: parseNumberInput(event.target.value, prev.vectorCandidates),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("keywordCandidateCount", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1}
                    max={200}
                    value={form.keywordCandidates}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        keywordCandidates: parseNumberInput(event.target.value, prev.keywordCandidates),
                      }))}
                  />
                </div>
              </div>
            </section>

            <section className="space-y-4">
              <div className="space-y-1">
                <div className="text-sm font-medium">{uiI18n.t("embeddingRequestBehavior", {ns: "knowledge"})}</div>
                <div className="text-xs text-muted-foreground">{uiI18n.t("embeddingRequestBehaviorHint", {ns: "knowledge"})}</div>
              </div>

              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("embeddingBatchSize", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1}
                    max={256}
                    value={form.embeddingBatchSize}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        embeddingBatchSize: parseNumberInput(event.target.value, prev.embeddingBatchSize),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("embeddingConcurrency", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1}
                    max={16}
                    value={form.embeddingConcurrency}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        embeddingConcurrency: parseNumberInput(event.target.value, prev.embeddingConcurrency),
                      }))}
                  />
                  <div className="text-xs text-muted-foreground">{uiI18n.t("embeddingConcurrencyHint", {ns: "knowledge"})}</div>
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("embeddingTimeoutMs", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={5000}
                    max={300000}
                    value={form.embeddingTimeoutMs}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        embeddingTimeoutMs: parseNumberInput(event.target.value, prev.embeddingTimeoutMs),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("embeddingMaxRetries", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={0}
                    max={8}
                    value={form.embeddingMaxRetries}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        embeddingMaxRetries: parseNumberInput(event.target.value, prev.embeddingMaxRetries),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("embeddingRetryBaseIntervalMs", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={100}
                    max={10000}
                    value={form.embeddingRetryBaseMs}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        embeddingRetryBaseMs: parseNumberInput(event.target.value, prev.embeddingRetryBaseMs),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("workerPollIntervalMs", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={200}
                    max={60000}
                    value={form.workerPollMs}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        workerPollMs: parseNumberInput(event.target.value, prev.workerPollMs),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("workerMaxAttempts", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1}
                    max={20}
                    value={form.workerMaxAttempts}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        workerMaxAttempts: parseNumberInput(event.target.value, prev.workerMaxAttempts),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("workerRetryBaseIntervalMs", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1000}
                    max={300000}
                    value={form.workerRetryBaseMs}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        workerRetryBaseMs: parseNumberInput(event.target.value, prev.workerRetryBaseMs),
                      }))}
                  />
                </div>

                <div className="space-y-2">
                  <div className="text-sm font-medium">{uiI18n.t("ragHttpTimeoutMs", {ns: "knowledge"})}</div>
                  <Input
                    type="number"
                    min={1000}
                    max={300000}
                    value={form.httpTimeoutMs}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        httpTimeoutMs: parseNumberInput(event.target.value, prev.httpTimeoutMs),
                      }))}
                  />
                </div>
              </div>
            </section>
          </div>
        </details>

        <div className="flex flex-col gap-3 border-t border-border/30 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("retrievalSettingsSaveHint", {ns: "knowledge"})}</p>
          <Button
            className="w-full rounded-full sm:w-auto"
            onClick={onSave}
            disabled={
              isSaving
              || modelQuery.isLoading
              || !form.embeddingModel.trim()
              || !collectionNameToDisplay.trim()
              || !form.qdrantUrl.trim()
            }
          >
            {isSaving ? uiI18n.t("savingEllipsis", {ns: "knowledge"}) : uiI18n.t("saveRetrievalSettings", {ns: "knowledge"})}
          </Button>
        </div>
      </div>
    </section>
  );
}
