import { actionFeedback, authorFeedback, createUiMessageError, useFeedbackState } from "../../i18n/index.ts";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { KnowledgeDocumentStatus, KnowledgeRecallTestResult } from "@ai-novel/shared/types/knowledge";
import { useSearchParams } from "react-router-dom";
import { toast } from "@/components/ui/toast";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { queryKeys } from "@/api/queryKeys";
import {
  activateKnowledgeDocumentVersion,
  clearFinishedRagJobs,
  createKnowledgeDocument,
  createKnowledgeDocumentVersion,
  deleteRagJob,
  getKnowledgeDocument,
  getRagHealth,
  getRagJobs,
  listKnowledgeDocuments,
  reindexKnowledgeDocument,
  testKnowledgeDocumentRecall,
  updateKnowledgeDocumentStatus,
  type RagHealthStatus,
  type RagJobSummary,
} from "@/api/knowledge";
import { getRagEmbeddingModels, getRagSettings, saveRagSettings } from "@/api/settings";
import { isTxtFile, readTextFile } from "@/lib/textFile";
import KnowledgeDocumentDetailDialog from "./components/KnowledgeDocumentDetailDialog";
import KnowledgeDocumentsTab from "./components/KnowledgeDocumentsTab";
import KnowledgeEmbeddingSettingsCard, { type KnowledgeEmbeddingSettingsFormState } from "./components/KnowledgeEmbeddingSettingsCard";
import KnowledgeLibraryOverview from "./components/KnowledgeLibraryOverview";
import KnowledgeOpsTab from "./components/KnowledgeOpsTab";

const TAB_VALUES = new Set(["documents", "ops", "settings"]);

function normalizeTab(raw: string | null): "documents" | "ops" | "settings" {
  if (raw && TAB_VALUES.has(raw)) {
    return raw as "documents" | "ops" | "settings";
  }
  return "documents";
}

export default function KnowledgePage() {
  useUiTranslation("knowledge");
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<KnowledgeDocumentStatus | "">("");
  const [selectedDocumentId, setSelectedDocumentId] = useState("");
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [versionBusy, setVersionBusy] = useState(false);
  const [recallQuery, setRecallQuery] = useState("");
  const [recallResult, setRecallResult] = useState<KnowledgeRecallTestResult | null>(null);
  const [ragJobsActionMessage, setRagJobsActionMessage] = useFeedbackState();
  const [ragForm, setRagForm] = useState<KnowledgeEmbeddingSettingsFormState>({
    embeddingProvider: "openai",
    embeddingModel: "text-embedding-3-small",
    embeddingApiKey: "",
    embeddingBaseURL: "",
    collectionVersion: 1,
    collectionMode: "auto",
    collectionName: "ai_novel_chunks_v1",
    collectionTag: "kb",
    autoReindexOnChange: true,
    embeddingBatchSize: 64,
    embeddingTimeoutMs: 30000,
    embeddingMaxRetries: 2,
    embeddingRetryBaseMs: 500,
    embeddingConcurrency: 4,
    enabled: true,
    qdrantUrl: "http://127.0.0.1:6333",
    qdrantApiKey: "",
    qdrantApiKeyConfigured: false,
    clearQdrantApiKey: false,
    qdrantTimeoutMs: 30000,
    qdrantUpsertMaxBytes: 24 * 1024 * 1024,
    qdrantUpsertConcurrency: 3,
    chunkSize: 800,
    chunkOverlap: 120,
    vectorCandidates: 40,
    keywordCandidates: 40,
    finalTopK: 8,
    workerPollMs: 2500,
    workerMaxAttempts: 5,
    workerRetryBaseMs: 5000,
    httpTimeoutMs: 30000,
  });

  const activeTab = normalizeTab(searchParams.get("tab"));
  const documentListQueryKey = queryKeys.knowledge.documents(`${keyword}-${status || "default"}`);
  const ragJobsQueryKey = queryKeys.knowledge.ragJobs("latest");

  const documentsQuery = useQuery({
    queryKey: documentListQueryKey,
    queryFn: () =>
      listKnowledgeDocuments({
        keyword: keyword.trim() || undefined,
        status: status || undefined,
      }),
  });

  const detailQuery = useQuery({
    queryKey: queryKeys.knowledge.detail(selectedDocumentId || "none"),
    queryFn: () => getKnowledgeDocument(selectedDocumentId),
    enabled: Boolean(selectedDocumentId),
  });

  const ragHealthQuery = useQuery({
    queryKey: queryKeys.knowledge.ragHealth,
    queryFn: () => {
      const previousHealth = queryClient.getQueryData<ApiResponse<RagHealthStatus>>(queryKeys.knowledge.ragHealth);
      return getRagHealth(previousHealth?.data);
    },
    enabled: activeTab === "ops",
  });

  const ragJobsQuery = useQuery({
    queryKey: ragJobsQueryKey,
    queryFn: () => getRagJobs({ limit: 30 }),
    enabled: activeTab === "ops" || activeTab === "documents",
    refetchInterval: (query) => {
      const jobs = query.state.data?.data ?? [];
      return jobs.some((item) => item.status === "queued" || item.status === "running") ? 2000 : false;
    },
  });

  const ragSettingsQuery = useQuery({
    queryKey: queryKeys.settings.rag,
    queryFn: getRagSettings,
    enabled: activeTab === "settings",
  });

  const ragEmbeddingModelsQuery = useQuery({
    queryKey: queryKeys.settings.ragEmbeddingModels(ragForm.embeddingProvider),
    queryFn: () => getRagEmbeddingModels(ragForm.embeddingProvider),
    enabled: activeTab === "settings",
  });

  useEffect(() => {
    const data = ragSettingsQuery.data?.data;
    if (!data) {
      return;
    }
    setRagForm({
      embeddingProvider: data.embeddingProvider,
      embeddingModel: data.embeddingModel,
      embeddingApiKey: "",
      embeddingBaseURL: "",
      collectionVersion: data.collectionVersion,
      collectionMode: data.collectionMode,
      collectionName: data.collectionName,
      collectionTag: data.collectionTag,
      autoReindexOnChange: data.autoReindexOnChange,
      embeddingBatchSize: data.embeddingBatchSize,
      embeddingTimeoutMs: data.embeddingTimeoutMs,
      embeddingMaxRetries: data.embeddingMaxRetries,
      embeddingRetryBaseMs: data.embeddingRetryBaseMs,
      embeddingConcurrency: data.embeddingConcurrency,
      enabled: data.enabled,
      qdrantUrl: data.qdrantUrl,
      qdrantApiKey: "",
      qdrantApiKeyConfigured: data.qdrantApiKeyConfigured,
      clearQdrantApiKey: false,
      qdrantTimeoutMs: data.qdrantTimeoutMs,
      qdrantUpsertMaxBytes: data.qdrantUpsertMaxBytes,
      qdrantUpsertConcurrency: data.qdrantUpsertConcurrency,
      chunkSize: data.chunkSize,
      chunkOverlap: data.chunkOverlap,
      vectorCandidates: data.vectorCandidates,
      keywordCandidates: data.keywordCandidates,
      finalTopK: data.finalTopK,
      workerPollMs: data.workerPollMs,
      workerMaxAttempts: data.workerMaxAttempts,
      workerRetryBaseMs: data.workerRetryBaseMs,
      httpTimeoutMs: data.httpTimeoutMs,
    });
  }, [ragSettingsQuery.data?.data]);

  useEffect(() => {
    const data = ragEmbeddingModelsQuery.data?.data;
    if (!data?.models?.length) {
      return;
    }
    setRagForm((prev) => {
      if (prev.embeddingProvider !== data.provider) {
        return prev;
      }
      if (prev.embeddingModel && data.models.includes(prev.embeddingModel)) {
        return prev;
      }
      return {
        ...prev,
        embeddingModel: data.defaultModel || data.models[0] || "",
      };
    });
  }, [ragEmbeddingModelsQuery.data?.data]);

  useEffect(() => {
    setRecallQuery("");
    setRecallResult(null);
  }, [selectedDocumentId, detailQuery.data?.data?.activeVersionId]);

  const saveRagMutation = useMutation({
    mutationFn: saveRagSettings,
    onSuccess: async (response) => {
      const data = response.data;
      if (data) {
        setRagForm((prev) => ({
          ...prev,
          embeddingProvider: data.embeddingProvider,
          embeddingModel: data.embeddingModel,
          embeddingApiKey: "",
          embeddingBaseURL: "",
          collectionVersion: data.collectionVersion,
          collectionMode: data.collectionMode,
          collectionName: data.collectionName,
          collectionTag: data.collectionTag,
          autoReindexOnChange: data.autoReindexOnChange,
          embeddingBatchSize: data.embeddingBatchSize,
          embeddingTimeoutMs: data.embeddingTimeoutMs,
          embeddingMaxRetries: data.embeddingMaxRetries,
          embeddingRetryBaseMs: data.embeddingRetryBaseMs,
          embeddingConcurrency: data.embeddingConcurrency,
          enabled: data.enabled,
          qdrantUrl: data.qdrantUrl,
          qdrantApiKey: "",
          qdrantApiKeyConfigured: data.qdrantApiKeyConfigured,
          clearQdrantApiKey: false,
          qdrantTimeoutMs: data.qdrantTimeoutMs,
          qdrantUpsertMaxBytes: data.qdrantUpsertMaxBytes,
          qdrantUpsertConcurrency: data.qdrantUpsertConcurrency,
          chunkSize: data.chunkSize,
          chunkOverlap: data.chunkOverlap,
          vectorCandidates: data.vectorCandidates,
          keywordCandidates: data.keywordCandidates,
          finalTopK: data.finalTopK,
          workerPollMs: data.workerPollMs,
          workerMaxAttempts: data.workerMaxAttempts,
          workerRetryBaseMs: data.workerRetryBaseMs,
          httpTimeoutMs: data.httpTimeoutMs,
        }));
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings.rag });
      await queryClient.invalidateQueries({ queryKey: ragJobsQueryKey });
      await queryClient.invalidateQueries({ queryKey: queryKeys.knowledge.ragHealth });
    },
  });

  const reindexMutation = useMutation({
    mutationFn: (id: string) => reindexKnowledgeDocument(id),
    onSuccess: async () => {
      setRecallResult(null);
      toast.success(uiI18n.t("indexQueued", { ns: "interaction" }));
      await queryClient.invalidateQueries({ queryKey: documentListQueryKey });
      await queryClient.invalidateQueries({ queryKey: ragJobsQueryKey });
      if (selectedDocumentId) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.knowledge.detail(selectedDocumentId) });
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("indexError", { ns: "interaction" }));
    },
  });

  const updateStatusMutation = useMutation({
    mutationFn: (payload: { id: string; status: KnowledgeDocumentStatus }) =>
      updateKnowledgeDocumentStatus(payload.id, payload.status),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["knowledge", "documents"] });
      await queryClient.invalidateQueries({ queryKey: ragJobsQueryKey });
      if (selectedDocumentId) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.knowledge.detail(selectedDocumentId) });
      }
    },
  });

  const activateVersionMutation = useMutation({
    mutationFn: (payload: { documentId: string; versionId: string }) =>
      activateKnowledgeDocumentVersion(payload.documentId, payload.versionId),
    onSuccess: async () => {
      setRecallResult(null);
      await queryClient.invalidateQueries({ queryKey: documentListQueryKey });
      if (selectedDocumentId) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.knowledge.detail(selectedDocumentId) });
      }
      await queryClient.invalidateQueries({ queryKey: ragJobsQueryKey });
    },
  });

  const recallTestMutation = useMutation({
    mutationFn: (payload: { documentId: string; query: string; limit?: number }) =>
      testKnowledgeDocumentRecall(payload.documentId, {
        query: payload.query,
        limit: payload.limit,
      }),
    onSuccess: (response) => {
      setRecallResult(response.data ?? null);
    },
  });

  const clearFinishedRagJobsMutation = useMutation({
    mutationFn: clearFinishedRagJobs,
    onSuccess: async (response) => {
      const feedback = !response.data
        ? authorFeedback("jobsCleared")
        : response.data.deletedCount > 0
          ? authorFeedback("jobsCount", { total: response.data.deletedCount })
          : authorFeedback("jobsEmpty");
      setRagJobsActionMessage(actionFeedback(response, feedback));
      await queryClient.invalidateQueries({ queryKey: ragJobsQueryKey });
    },
    onError: (error) => {
      setRagJobsActionMessage(error instanceof Error ? error : authorFeedback("jobsClearFailed"));
    },
  });

  const deleteRagJobMutation = useMutation({
    mutationFn: (jobId: string) => deleteRagJob(jobId),
    onSuccess: async (response) => {
      setRagJobsActionMessage(actionFeedback(response, authorFeedback("jobDeleted")));
      await queryClient.invalidateQueries({ queryKey: ragJobsQueryKey });
    },
    onError: (error) => {
      setRagJobsActionMessage(error instanceof Error ? error : authorFeedback("jobDeleteFailed"));
    },
  });

  const visibleDocuments = documentsQuery.data?.data ?? [];
  const knowledgeDocumentJobs = useMemo(
    () => (ragJobsQuery.data?.data ?? []).filter((item) => item.ownerType === "knowledge_document"),
    [ragJobsQuery.data?.data],
  );
  const latestKnowledgeDocumentJobs = useMemo(() => {
    const jobMap = new Map<string, RagJobSummary>();
    for (const job of knowledgeDocumentJobs) {
      const current = jobMap.get(job.ownerId);
      if (!current || new Date(job.updatedAt).getTime() > new Date(current.updatedAt).getTime()) {
        jobMap.set(job.ownerId, job);
      }
    }
    return jobMap;
  }, [knowledgeDocumentJobs]);
  const activeKnowledgeJobCount = useMemo(
    () => knowledgeDocumentJobs.filter((item) => item.status === "queued" || item.status === "running").length,
    [knowledgeDocumentJobs],
  );
  const previousActiveKnowledgeJobCount = useRef(0);
  const enabledCount = useMemo(
    () => visibleDocuments.filter((item) => item.status === "enabled").length,
    [visibleDocuments],
  );
  const disabledCount = useMemo(
    () => visibleDocuments.filter((item) => item.status === "disabled").length,
    [visibleDocuments],
  );
  const searchableDocumentCount = useMemo(
    () => visibleDocuments.filter((item) => item.status === "enabled" && item.latestIndexStatus === "succeeded").length,
    [visibleDocuments],
  );
  const failedIndexDocumentCount = useMemo(
    () => visibleDocuments.filter((item) => item.status !== "archived" && item.latestIndexStatus === "failed").length,
    [visibleDocuments],
  );
  const failedKnowledgeJobCount = useMemo(
    () => Array.from(latestKnowledgeDocumentJobs.values()).filter((item) => item.status === "failed").length,
    [latestKnowledgeDocumentJobs],
  );
  const failedJobs = (ragJobsQuery.data?.data ?? []).filter((item) => item.status === "failed").slice(0, 5);
  const selectedDocument = detailQuery.data?.data;
  const ragHealthNotice = ragHealthQuery.isError
    ? (ragHealthQuery.error instanceof Error ? ragHealthQuery.error.message : uiI18n.t("ragHealthLoad", { ns: "interaction" }))
    : (ragHealthQuery.data?.message && ragHealthQuery.data.message !== "RAG health check passed."
      ? (ragHealthQuery.data.message === "RAG health check failed."
        ? uiI18n.t("ragCheckFailed", { ns: "interaction" })
        : ragHealthQuery.data.message)
      : undefined);
  const recallErrorMessage = recallTestMutation.isError
    ? (recallTestMutation.error instanceof Error ? recallTestMutation.error.message : uiI18n.t("recallFailed", { ns: "interaction" }))
    : null;
  const documentListErrorMessage = documentsQuery.isError
    ? (documentsQuery.error instanceof Error ? documentsQuery.error.message : uiI18n.t("knowledgeLoad", { ns: "interaction" }))
    : undefined;
  const hasDocumentFilters = Boolean(keyword.trim() || status);

  const openDocumentsSection = () => {
    setSearchParams({ tab: "documents" });
    window.requestAnimationFrame(() => {
      document.getElementById("knowledge-documents")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const openUploadDialog = () => {
    setSearchParams({ tab: "documents" });
    setUploadDialogOpen(true);
  };

  useEffect(() => {
    if (previousActiveKnowledgeJobCount.current > 0 && activeKnowledgeJobCount === 0) {
      void queryClient.invalidateQueries({ queryKey: documentListQueryKey });
      if (selectedDocumentId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.knowledge.detail(selectedDocumentId) });
      }
    }
    previousActiveKnowledgeJobCount.current = activeKnowledgeJobCount;
  }, [activeKnowledgeJobCount, documentListQueryKey, queryClient, selectedDocumentId]);

  const handleUpload = async (file: File) => {
    if (!isTxtFile(file)) {
      throw createUiMessageError(authorFeedback("txtOnly"));
    }
    const content = await readTextFile(file);
    if (!content) {
      throw createUiMessageError(authorFeedback("emptyFile"));
    }
    await createKnowledgeDocument({
      title: uploadTitle.trim() || undefined,
      fileName: file.name,
      content,
    });
  };

  const handleVersionUpload = async (file: File) => {
    if (!selectedDocumentId) {
      return;
    }
    if (!isTxtFile(file)) {
      throw createUiMessageError(authorFeedback("txtOnly"));
    }
    const content = await readTextFile(file);
    if (!content) {
      throw createUiMessageError(authorFeedback("emptyFile"));
    }
    await createKnowledgeDocumentVersion(selectedDocumentId, {
      fileName: file.name,
      content,
    });
  };

  const handleUploadFile = async (file: File) => {
    try {
      setUploadBusy(true);
      await handleUpload(file);
      setUploadTitle("");
      await queryClient.invalidateQueries({ queryKey: documentListQueryKey });
    } finally {
      setUploadBusy(false);
    }
  };

  const handleUploadVersionFile = async (file: File) => {
    try {
      setVersionBusy(true);
      await handleVersionUpload(file);
      if (selectedDocumentId) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.knowledge.detail(selectedDocumentId) });
      }
      await queryClient.invalidateQueries({ queryKey: documentListQueryKey });
    } finally {
      setVersionBusy(false);
    }
  };

  const handleSaveRagSettings = () => {
    saveRagMutation.mutate({
      embeddingProvider: ragForm.embeddingProvider,
      embeddingModel: ragForm.embeddingModel.trim(),
      embeddingApiKey: ragForm.embeddingApiKey.trim() || undefined,
      embeddingBaseURL: ragForm.embeddingBaseURL.trim() || undefined,
      collectionMode: ragForm.collectionMode,
      collectionName: ragForm.collectionName.trim(),
      collectionTag: ragForm.collectionTag.trim(),
      autoReindexOnChange: ragForm.autoReindexOnChange,
      embeddingBatchSize: ragForm.embeddingBatchSize,
      embeddingTimeoutMs: ragForm.embeddingTimeoutMs,
      embeddingMaxRetries: ragForm.embeddingMaxRetries,
      embeddingRetryBaseMs: ragForm.embeddingRetryBaseMs,
      embeddingConcurrency: ragForm.embeddingConcurrency,
      enabled: ragForm.enabled,
      qdrantUrl: ragForm.qdrantUrl.trim(),
      qdrantApiKey: ragForm.qdrantApiKey.trim() || undefined,
      clearQdrantApiKey: ragForm.clearQdrantApiKey,
      qdrantTimeoutMs: ragForm.qdrantTimeoutMs,
      qdrantUpsertMaxBytes: ragForm.qdrantUpsertMaxBytes,
      qdrantUpsertConcurrency: ragForm.qdrantUpsertConcurrency,
      chunkSize: ragForm.chunkSize,
      chunkOverlap: ragForm.chunkOverlap,
      vectorCandidates: ragForm.vectorCandidates,
      keywordCandidates: ragForm.keywordCandidates,
      finalTopK: ragForm.finalTopK,
      workerPollMs: ragForm.workerPollMs,
      workerMaxAttempts: ragForm.workerMaxAttempts,
      workerRetryBaseMs: ragForm.workerRetryBaseMs,
      httpTimeoutMs: ragForm.httpTimeoutMs,
    });
  };

  const handleRecallTest = () => {
    if (!selectedDocumentId || !recallQuery.trim()) {
      return;
    }
    recallTestMutation.mutate({
      documentId: selectedDocumentId,
      query: recallQuery.trim(),
      limit: 6,
    });
  };

  const handleClearFinishedRagJobs = () => {
    if (!window.confirm(uiI18n.t("clearTasks", { ns: "interaction" }))) {
      return;
    }
    clearFinishedRagJobsMutation.mutate();
  };

  const handleDeleteRagJob = (jobId: string) => {
    if (!window.confirm(uiI18n.t("deleteTask", { ns: "interaction" }))) {
      return;
    }
    deleteRagJobMutation.mutate(jobId);
  };

  return (
    <div className="space-y-5">
      <KnowledgeLibraryOverview
        activeJobCount={activeKnowledgeJobCount}
        enabledCount={enabledCount}
        failedIndexDocumentCount={failedIndexDocumentCount}
        failedJobCount={failedKnowledgeJobCount}
        hasFilters={hasDocumentFilters}
        isError={documentsQuery.isError}
        isLoading={documentsQuery.isLoading}
        searchableDocumentCount={searchableDocumentCount}
        selectedDocumentId={selectedDocumentId}
        visibleDocumentCount={visibleDocuments.length}
        onClearFilters={() => {
          setKeyword("");
          setStatus("");
        }}
        onOpenDocuments={openDocumentsSection}
        onOpenOps={() => setSearchParams({ tab: "ops" })}
        onOpenSettings={() => setSearchParams({ tab: "settings" })}
        onRetry={() => void documentsQuery.refetch()}
        onUpload={openUploadDialog}
      />

      <Tabs
        value={activeTab}
        onValueChange={(value) => setSearchParams({ tab: value })}
        className="space-y-4"
      >
        <TabsList className="h-11 w-full justify-start gap-1 overflow-x-auto rounded-full bg-muted/30 p-1">
          <TabsTrigger value="documents" className="rounded-full px-5">{uiI18n.t("creativeMaterials", {ns: "knowledge"})}</TabsTrigger>
          <TabsTrigger value="ops" className="rounded-full px-5">{uiI18n.t("indexAndJobs", {ns: "knowledge"})}</TabsTrigger>
          <TabsTrigger value="settings" className="rounded-full px-5">{uiI18n.t("retrievalSettings", {ns: "knowledge"})}</TabsTrigger>
        </TabsList>

        <TabsContent value="documents">
          <KnowledgeDocumentsTab
            uploadTitle={uploadTitle}
            onUploadTitleChange={setUploadTitle}
            uploadDialogOpen={uploadDialogOpen}
            onUploadDialogOpenChange={setUploadDialogOpen}
            uploadBusy={uploadBusy}
            onUploadFile={handleUploadFile}
            keyword={keyword}
            onKeywordChange={setKeyword}
            status={status}
            onStatusChange={setStatus}
            documents={visibleDocuments}
            isLoading={documentsQuery.isLoading}
            errorMessage={documentListErrorMessage}
            onRetry={() => void documentsQuery.refetch()}
            onClearFilters={() => {
              setKeyword("");
              setStatus("");
            }}
            latestKnowledgeDocumentJobs={latestKnowledgeDocumentJobs}
            reindexingDocumentId={reindexMutation.isPending ? reindexMutation.variables : undefined}
            onSelectDocument={setSelectedDocumentId}
            onOpenRecallTest={(id) => {
              setRecallQuery("");
              setRecallResult(null);
              setSelectedDocumentId(id);
            }}
            onReindexDocument={(id) => reindexMutation.mutate(id)}
            onUpdateStatus={(id, nextStatus) => updateStatusMutation.mutate({ id, status: nextStatus })}
          />
        </TabsContent>

        <TabsContent value="ops">
          <KnowledgeOpsTab
            visibleDocumentsCount={visibleDocuments.length}
            enabledCount={enabledCount}
            disabledCount={disabledCount}
            ragHealth={ragHealthQuery.data?.data}
            ragHealthNotice={ragHealthNotice}
            jobs={ragJobsQuery.data?.data ?? []}
            failedJobs={failedJobs}
            actionMessage={ragJobsActionMessage}
            isClearingJobs={clearFinishedRagJobsMutation.isPending}
            deletingJobId={deleteRagJobMutation.isPending ? deleteRagJobMutation.variables : undefined}
            onClearFinishedJobs={handleClearFinishedRagJobs}
            onDeleteJob={handleDeleteRagJob}
            onOpenSettings={() => setSearchParams({ tab: "settings" })}
          />
        </TabsContent>

        <TabsContent value="settings">
          <KnowledgeEmbeddingSettingsCard
            form={ragForm}
            setForm={setRagForm}
            providers={ragSettingsQuery.data?.data?.providers ?? []}
            modelOptions={ragEmbeddingModelsQuery.data?.data?.models ?? []}
            modelQuery={{
              isLoading: ragEmbeddingModelsQuery.isLoading,
              data: ragEmbeddingModelsQuery.data?.data,
            }}
            isSaving={saveRagMutation.isPending}
            onSave={handleSaveRagSettings}
          />
        </TabsContent>
      </Tabs>

      <KnowledgeDocumentDetailDialog
        open={Boolean(selectedDocumentId)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedDocumentId("");
          }
        }}
        document={selectedDocument}
        selectedDocumentId={selectedDocumentId}
        versionBusy={versionBusy}
        onUploadVersionFile={handleUploadVersionFile}
        onReindex={() => selectedDocumentId && reindexMutation.mutate(selectedDocumentId)}
        recallQuery={recallQuery}
        onRecallQueryChange={setRecallQuery}
        onRecallTest={handleRecallTest}
        recallPending={recallTestMutation.isPending}
        recallErrorMessage={recallErrorMessage}
        recallResult={recallResult}
        onRestoreDocument={() => selectedDocumentId && updateStatusMutation.mutate({
          id: selectedDocumentId,
          status: "enabled",
        })}
        restorePending={updateStatusMutation.isPending}
        onActivateVersion={(versionId) =>
          activateVersionMutation.mutate({
            documentId: selectedDocumentId,
            versionId,
          })}
        activateVersionPending={activateVersionMutation.isPending}
      />
    </div>
  );
}
