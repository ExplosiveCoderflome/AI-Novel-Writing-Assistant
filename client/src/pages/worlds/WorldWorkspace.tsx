import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Globe2, Trash2 } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import LLMSelector from "@/components/common/LLMSelector";
import {
  type WorldStructurePayload,
  answerWorldDeepeningQuestions,
  backfillWorldStructure,
  deleteWorld,
  checkWorldConsistency,
  confirmWorldLayer,
  createWorldLibraryItem,
  createWorldSnapshot,
  diffWorldSnapshots,
  exportWorldData,
  generateAllWorldLayers,
  generateWorldDeepeningQuestions,
  generateWorldLayer,
  generateWorldStructure,
  getWorldDetail,
  getWorldOverview,
  getWorldStructure,
  getWorldVisualization,
  importWorldData,
  listWorldLibrary,
  listWorldSnapshots,
  patchWorldConsistencyIssue,
  restoreWorldSnapshot,
  updateWorldAxioms,
  updateWorldLayer,
  updateWorldStructure,
  useWorldLibraryItem,
} from "@/api/world";
import { queryKeys } from "@/api/queryKeys";
import { toast } from "@/components/ui/toast";
import {readWorldAnswerIntegration} from "@ai-novel/shared/types/world";
import { useLLMStore } from "@/store/llmStore";
import { useSSE } from "@/hooks/useSSE";
import { featureFlags } from "@/config/featureFlags";
import {
  parseConsistencyReport,
} from "./worldConsistencyUi";
import WorldAssetsTab from "./components/workspace/WorldAssetsTab";
import WorldAxiomsCard from "./components/workspace/WorldAxiomsCard";
import WorldConsistencyTab from "./components/workspace/WorldConsistencyTab";
import WorldDeepeningTab, {collectWorldAnswerDrafts} from "./components/workspace/WorldDeepeningTab";
import WorldHandbookEditor from "./components/workspace/WorldHandbookEditor";
import WorldLayersTab from "./components/workspace/WorldLayersTab";
import WorldOverviewTab from "./components/workspace/WorldOverviewTab";
import WorldStructureTab from "./components/workspace/WorldStructureTab";
import {
  LAYERS,
  parseLayerStates,
  type LayerKey,
  type RefineAttribute,
} from "./components/workspace/worldWorkspaceShared";

export default function WorldWorkspace() {
  useUiTranslation("worlds");
  const { id = "" } = useParams();
  return <WorldWorkspaceContent key={id} id={id} />;
}

function WorldWorkspaceContent({ id }: { id: string }) {
  useUiTranslation("worlds");
  const navigate = useNavigate();
  const [handbookDraft, setHandbookDraft] = useState<Pick<WorldStructurePayload, "structure" | "bindingSupport"> | null>(null);
  const llm = useLLMStore();
  const queryClient = useQueryClient();

  const [selectedLayer, setSelectedLayer] = useState<LayerKey>("foundation");
  const [layerDrafts, setLayerDrafts] = useState<Partial<Record<LayerKey, string>>>({});
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [llmQuickOptions, setLlmQuickOptions] = useState<Record<string, string[]>>({});
  const [diffFrom, setDiffFrom] = useState("");
  const [diffTo, setDiffTo] = useState("");
  const [snapshotLabel, setSnapshotLabel] = useState("");
  const [importFormat, setImportFormat] = useState<"json" | "markdown" | "text">("text");
  const [importContent, setImportContent] = useState("");
  const [libraryKeyword, setLibraryKeyword] = useState("");
  const [libraryCategory, setLibraryCategory] = useState("all");
  const [publishName, setPublishName] = useState("");
  const [publishCategory, setPublishCategory] = useState("custom");
  const [publishDescription, setPublishDescription] = useState("");
  const [refineAttribute, setRefineAttribute] = useState<RefineAttribute>("background");
  const [refineMode, setRefineMode] = useState<"replace" | "alternatives">("replace");
  const [refineLevel, setRefineLevel] = useState<"light" | "deep">("light");
  const [activeTab, setActiveTab] = useState("structure");
  const [advancedStructureOpen, setAdvancedStructureOpen] = useState(false);

  const worldDetailQuery = useQuery({
    queryKey: queryKeys.worlds.detail(id),
    queryFn: () => getWorldDetail(id),
    enabled: Boolean(id),
  });
  const structureQuery = useQuery({
    queryKey: queryKeys.worlds.structure(id),
    queryFn: () => getWorldStructure(id),
    enabled: Boolean(id),
  });
  const overviewQuery = useQuery({
    queryKey: queryKeys.worlds.overview(id),
    queryFn: () => getWorldOverview(id),
    enabled: Boolean(id),
  });
  const visualizationQuery = useQuery({
    queryKey: queryKeys.worlds.visualization(id),
    queryFn: () => getWorldVisualization(id),
    enabled: Boolean(id) && featureFlags.worldVisEnabled,
  });
  const snapshotQuery = useQuery({
    queryKey: queryKeys.worlds.snapshots(id),
    queryFn: () => listWorldSnapshots(id),
    enabled: Boolean(id),
  });
  const libraryQuery = useQuery({
    queryKey: queryKeys.worlds.library(
      `${worldDetailQuery.data?.data?.worldType ?? "all"}-${libraryCategory}-${libraryKeyword}`,
    ),
    queryFn: () =>
      listWorldLibrary({
        worldType: worldDetailQuery.data?.data?.worldType ?? undefined,
        category: libraryCategory === "all" ? undefined : libraryCategory,
        keyword: libraryKeyword.trim() || undefined,
        limit: 40,
      }),
    enabled: Boolean(id),
  });

  const world = worldDetailQuery.data?.data;
  const consistencyIssues = useMemo(() => world?.consistencyIssues ?? [], [world?.consistencyIssues]);
  const consistencyReport = useMemo(
    () => parseConsistencyReport(world?.consistencyReport, consistencyIssues),
    [consistencyIssues, world?.consistencyReport, uiI18n.resolvedLanguage],
  );
  const selectedLayerMeta = useMemo(
    () => LAYERS.find((item) => item.key === selectedLayer) ?? LAYERS[0],
    [selectedLayer, uiI18n.resolvedLanguage],
  );
  const layerStates = useMemo(() => parseLayerStates(world?.layerStates), [world?.layerStates]);
  const isInitialLayerGeneration = useMemo(
    () => LAYERS.every((layer) => (layerStates[layer.key]?.status ?? "pending") === "pending"),
    [layerStates],
  );
  const visibleDeepeningQuestions = useMemo(() => {
    const list = world?.deepeningQA ?? [];
    const actionable = list.filter((question) => question.status !== "integrated" || !readWorldAnswerIntegration(question.integratedSummary));
    return [...actionable.slice(0, 3), ...list.filter(question => !actionable.includes(question)).slice(0, 3)];
  }, [world?.deepeningQA]);

  const invalidateWorld = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.worlds.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.worlds.detail(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.worlds.structure(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.worlds.overview(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.worlds.visualization(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.worlds.snapshots(id) }),
    ]);
  };

  const generateLayerMutation = useMutation({
    mutationFn: (layerKey: LayerKey) =>
      generateWorldLayer(id, layerKey, { provider: llm.provider, model: llm.model, temperature: 0.7 }),
    onSuccess: async (response, layerKey) => {
      const generated = response.data?.generated ?? {};
      const text = Object.values(generated).find((item) => typeof item === "string" && item.trim()) ?? "";
      if (typeof text === "string" && text.trim()) {
        setLayerDrafts((prev) => ({ ...prev, [layerKey]: text }));
      }
      await invalidateWorld();
    },
  });
  const generateAllLayersMutation = useMutation({
    mutationFn: () => generateAllWorldLayers(id, { provider: llm.provider, model: llm.model, temperature: 0.7 }),
    onSuccess: invalidateWorld,
  });
  const saveLayerMutation = useMutation({
    mutationFn: (payload: { layerKey: LayerKey; content: string }) => updateWorldLayer(id, payload.layerKey, payload.content),
    onSuccess: invalidateWorld,
  });
  const confirmLayerMutation = useMutation({
    mutationFn: (layerKey: LayerKey) => confirmWorldLayer(id, layerKey),
    onSuccess: invalidateWorld,
  });
  const deepeningQuestionMutation = useMutation({
    mutationFn: () => generateWorldDeepeningQuestions(id, { provider: llm.provider, model: llm.model }),
    onSuccess: async (response) => {
      const nextMap: Record<string, string[]> = {};
      for (const item of response.data ?? []) {
        const options = (item.quickOptions ?? []).map((option) => option.trim()).filter(Boolean).slice(0, 4);
        if (options.length > 0) {
          nextMap[item.id] = options;
        }
      }
      if (Object.keys(nextMap).length > 0) {
        setLlmQuickOptions((prev) => ({ ...prev, ...nextMap }));
      }
      await invalidateWorld();
    },
  });
  const deepeningAnswerMutation = useMutation({
    mutationFn: (submitted: Record<string, string>) =>
      answerWorldDeepeningQuestions(
        id,
        Object.entries(submitted)
          .filter(([, answer]) => answer.trim())
          .map(([questionId, answer]) => ({ questionId, answer })),
        {provider: llm.provider, model: llm.model},
      ),
    onSuccess: async (response, submitted) => {
      setAnswerDrafts(current => Object.fromEntries(Object.entries(current).filter(([key, value]) => value !== submitted[key])));
      queryClient.setQueryData(queryKeys.worlds.detail(id), (current: typeof worldDetailQuery.data) => current?.data
        ? {...current, data: {...current.data, deepeningQA: response.data ?? current.data.deepeningQA}} : current);
      toast.success(uiI18n.t("presentation.answersWereIntegratedIntoTheWorldHandbookViewThem", {ns: "worlds"}));
      await invalidateWorld();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.integrationDidNotFinishYourAnswersWereRetainedTry", {ns: "worlds"})),
  });
  const consistencyMutation = useMutation({
    mutationFn: () => checkWorldConsistency(id, { provider: llm.provider, model: llm.model }),
    onSuccess: invalidateWorld,
  });
  const patchIssueMutation = useMutation({
    mutationFn: (payload: { issueId: string; status: "open" | "resolved" | "ignored" }) =>
      patchWorldConsistencyIssue(id, payload.issueId, payload.status),
    onSuccess: invalidateWorld,
  });
  const saveStructureMutation = useMutation({
    mutationFn: (payload: Parameters<typeof updateWorldStructure>[1]) => updateWorldStructure(id, payload),
  });
  const saveAxiomsMutation = useMutation({
    mutationFn: (axioms: string[]) => updateWorldAxioms(id, axioms),
    onSuccess: invalidateWorld,
  });
  const backfillStructureMutation = useMutation({
    mutationFn: () => backfillWorldStructure(id, { provider: llm.provider, model: llm.model }),
  });
  const generateStructureMutation = useMutation({
    mutationFn: (payload: Parameters<typeof generateWorldStructure>[1]) => generateWorldStructure(id, payload),
  });
  const snapshotCreateMutation = useMutation({
    mutationFn: () => createWorldSnapshot(id, snapshotLabel || undefined),
    onSuccess: async () => {
      setSnapshotLabel("");
      await invalidateWorld();
    },
  });
  const snapshotRestoreMutation = useMutation({
    mutationFn: (snapshotId: string) => restoreWorldSnapshot(id, snapshotId),
    onSuccess: invalidateWorld,
  });
  const snapshotDiffMutation = useMutation({
    mutationFn: () => diffWorldSnapshots(id, diffFrom, diffTo),
  });
  const publishLibraryMutation = useMutation({
    mutationFn: () =>
      createWorldLibraryItem({
        name: publishName.trim() || `${world?.name ?? "world"}-${selectedLayerMeta.key}`,
        description: publishDescription.trim() || (world?.[selectedLayerMeta.primaryField] ?? "")?.slice(0, 240) || "world setting item",
        category: publishCategory,
        worldType: world?.worldType ?? undefined,
        sourceWorldId: id,
      }),
    onSuccess: async () => {
      setPublishName("");
      setPublishDescription("");
      await queryClient.invalidateQueries({
        queryKey: queryKeys.worlds.library(
          `${worldDetailQuery.data?.data?.worldType ?? "all"}-${libraryCategory}-${libraryKeyword}`,
        ),
      });
    },
  });
  const importMutation = useMutation({
    mutationFn: () => importWorldData({ format: importFormat, content: importContent, provider: llm.provider, model: llm.model }),
    onSuccess: async () => {
      setImportContent("");
      await invalidateWorld();
    },
  });
  const deleteWorldMutation = useMutation({
    mutationFn: (worldId: string) => deleteWorld(worldId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.worlds.all });
      toast.success(uiI18n.t("presentation.worldSampleDeleted", {ns: "worlds"}));
      navigate("/worlds", { replace: true });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.unableToDeleteWorldSample", {ns: "worlds"}));
    },
  });

  const refineSSE = useSSE({ onDone: invalidateWorld });
  const [refineSource, setRefineSource] = useState<{ worldId: string; attribute: RefineAttribute } | null>(null);
  const showRefineOutput = refineSource?.worldId === id && refineSource?.attribute === refineAttribute;

  const handleExport = async (format: "markdown" | "json") => {
    const response = await exportWorldData(id, format);
    if (response.data?.content) {
      await navigator.clipboard.writeText(response.data.content);
    }
  };

  const handleDelete = () => {
    if (!id || !world) {
      return;
    }
    const confirmed = window.confirm(uiI18n.t("presentation.confirmDeleteWorldSample",{ns:"worlds",name:world.name}));
    if (!confirmed) {
      return;
    }
    deleteWorldMutation.mutate(id);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="mt-0.5 shrink-0 rounded-full"
            onClick={() => navigate("/worlds")}
            aria-label={uiI18n.t("backToWorldSampleLibrary", {ns: "worlds"})}
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/[0.07] text-primary">
            <Globe2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-xs text-muted-foreground">{uiI18n.t("worldSampleWorldHandbook", {ns: "worlds"})}</div>
            <h1 className="mt-1 truncate text-2xl font-semibold tracking-tight">{world?.name ?? uiI18n.t("loadingWorldSample", {ns: "worlds"})}</h1>
            {world?.version ? <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="worlds" messageKey="versionV2" values={{version: (world.version)}} /></div> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-start justify-end gap-2">
          <details className="group rounded-2xl bg-muted/25 px-4 py-2">
            <summary className="cursor-pointer list-none text-sm font-medium marker:hidden">{uiI18n.t("writingModel", {ns: "worlds"})}</summary>
            <div className="mt-3 w-[420px] max-w-[70vw]">
              <LLMSelector />
            </div>
          </details>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full text-muted-foreground hover:text-destructive"
            onClick={handleDelete}
            disabled={!id || !world || deleteWorldMutation.isPending}
          >
            <Trash2 className="h-4 w-4" />
            {deleteWorldMutation.isPending ? uiI18n.t("deletingStatus", {ns: "worlds"}) : uiI18n.t("deleteSample", {ns: "worlds"})}
          </Button>
        </div>
      </header>

      <Tabs
        value={activeTab}
        onValueChange={(nextTab) => {
          setActiveTab(nextTab);
          if (nextTab !== "structure") {
            setAdvancedStructureOpen(false);
          }
        }}
        className="space-y-5"
      >
        <TabsList className="h-11 w-full justify-start gap-1 overflow-x-auto rounded-full bg-muted/30 p-1">
          <TabsTrigger value="structure" className="rounded-full px-5">{uiI18n.t("handbookEditing", {ns: "worlds"})}</TabsTrigger>
          <TabsTrigger value="overview" className="rounded-full px-5">{uiI18n.t("readingAndGraphs", {ns: "worlds"})}</TabsTrigger>
          <TabsTrigger value="layers" className="rounded-full px-5">{uiI18n.t("aiLayers", {ns: "worlds"})}</TabsTrigger>
          <TabsTrigger value="deepening" className="rounded-full px-5">{uiI18n.t("completeSettings", {ns: "worlds"})}</TabsTrigger>
          <TabsTrigger value="consistency" className="rounded-full px-5">{uiI18n.t("consistency", {ns: "worlds"})}</TabsTrigger>
          <TabsTrigger value="assets" className="rounded-full px-5">{uiI18n.t("materialAndVersions", {ns: "worlds"})}</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <WorldOverviewTab
            summary={overviewQuery.data?.data?.summary}
            sections={overviewQuery.data?.data?.sections ?? []}
            structure={handbookDraft?.structure ?? structureQuery.data?.data?.structure}
            visualization={visualizationQuery.data?.data}
            onOpenStructure={() => setActiveTab("structure")}
            onOpenLayers={() => setActiveTab("layers")}
          />
        </TabsContent>

        <TabsContent value="structure">
          {!advancedStructureOpen ? (
            <WorldHandbookEditor
              initialPayload={structureQuery.data?.data}
              draft={handbookDraft}
              setDraft={setHandbookDraft}
              savePending={saveStructureMutation.isPending}
              backfillPending={backfillStructureMutation.isPending}
              generatePending={generateStructureMutation.isPending}
              onSave={async (structure, bindingSupport) => {
                const response = await saveStructureMutation.mutateAsync({ structure, bindingSupport });
                if (response.data) queryClient.setQueryData<typeof structureQuery.data>(queryKeys.worlds.structure(id), {
                  ...response, data: { worldId: id, hasStructuredData: true, structure: response.data.structure, bindingSupport: response.data.bindingSupport },
                });
                setHandbookDraft(current => current?.structure === structure && current.bindingSupport === bindingSupport ? null : current);
                await invalidateWorld();
              }}
              onBackfill={async () => {
                const response = await backfillStructureMutation.mutateAsync();
                await invalidateWorld();
                return response.data
                  ? { structure: response.data.structure, bindingSupport: response.data.bindingSupport }
                  : undefined;
              }}
              onGenerate={async (section, structure, bindingSupport) => {
                const response = await generateStructureMutation.mutateAsync({
                  section,
                  structure,
                  bindingSupport,
                  provider: llm.provider,
                  model: llm.model,
                });
                return response.data
                  ? { structure: response.data.structure, bindingSupport: response.data.bindingSupport }
                  : undefined;
              }}
              onOpenDeepening={() => setActiveTab("deepening")}
              onOpenLayers={() => setActiveTab("layers")}
              onOpenOverview={() => setActiveTab("overview")}
              onOpenAdvanced={() => setAdvancedStructureOpen(true)}
            />
          ) : (
            <>
              <Card className="rounded-3xl border-border/35 shadow-none">
                <CardHeader className="flex flex-row items-center justify-between gap-3">
                  <CardTitle className="text-lg">{uiI18n.t("advancedFields", {ns: "worlds"})}</CardTitle>
                  <Button variant="ghost" size="sm" className="rounded-full" onClick={() => setAdvancedStructureOpen(false)}>{uiI18n.t("backToHandbookEditing", {ns: "worlds"})}</Button>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">{uiI18n.t("manageOrganizationRelationshipsLocationControlAndStructureImportsHere", {ns: "worlds"})}</CardContent>
              </Card>
              {id ? (
                <WorldAxiomsCard
                  rawAxioms={world?.axioms}
                  savePending={saveAxiomsMutation.isPending}
                  onSave={(axioms) => saveAxiomsMutation.mutate(axioms)}
                />
              ) : null}
              <WorldStructureTab
                initialPayload={structureQuery.data?.data}
                savePending={saveStructureMutation.isPending}
                backfillPending={backfillStructureMutation.isPending}
                generatePending={generateStructureMutation.isPending}
                onSave={async (structure, bindingSupport) => {
                  await saveStructureMutation.mutateAsync({ structure, bindingSupport });
                  await invalidateWorld();
                }}
                onBackfill={async () => {
                  const response = await backfillStructureMutation.mutateAsync();
                  await invalidateWorld();
                  return response.data
                    ? { structure: response.data.structure, bindingSupport: response.data.bindingSupport }
                    : undefined;
                }}
                onGenerate={async (section, structure, bindingSupport) => {
                  const response = await generateStructureMutation.mutateAsync({
                    section,
                    structure,
                    bindingSupport,
                    provider: llm.provider,
                    model: llm.model,
                  });
                  return response.data
                    ? { structure: response.data.structure, bindingSupport: response.data.bindingSupport }
                    : undefined;
                }}
              />
            </>
          )}
        </TabsContent>

        <TabsContent value="layers">
          <WorldLayersTab
            world={world}
            selectedLayer={selectedLayer}
            setSelectedLayer={setSelectedLayer}
            layerDrafts={layerDrafts}
            setLayerDrafts={setLayerDrafts}
            layerStates={layerStates}
            isInitialLayerGeneration={isInitialLayerGeneration}
            generateAllPending={generateAllLayersMutation.isPending}
            generateLayerPending={generateLayerMutation.isPending}
            generateLayerVariable={generateLayerMutation.variables}
            saveLayerPending={saveLayerMutation.isPending}
            saveLayerVariable={saveLayerMutation.variables}
            confirmLayerPending={confirmLayerMutation.isPending}
            confirmLayerVariable={confirmLayerMutation.variables}
            onGenerateAll={() => generateAllLayersMutation.mutate()}
            onGenerateLayer={(layerKey) => generateLayerMutation.mutate(layerKey)}
            onSaveLayer={(payload) => saveLayerMutation.mutate(payload)}
            onConfirmLayer={(layerKey) => confirmLayerMutation.mutate(layerKey)}
            refineAttribute={refineAttribute}
            setRefineAttribute={setRefineAttribute}
            refineMode={refineMode}
            setRefineMode={setRefineMode}
            refineLevel={refineLevel}
            setRefineLevel={setRefineLevel}
            onStartRefine={() => {
              if (!id) return;
              setRefineSource({ worldId: id, attribute: refineAttribute });
              void refineSSE.start(`/worlds/${id}/refine`, {
                attribute: refineAttribute,
                currentValue: (world?.[refineAttribute] ?? "") || "N/A",
                refinementLevel: refineLevel,
                mode: refineMode,
                alternativesCount: 3,
                provider: llm.provider,
                model: llm.model,
              });
            }}
            refineStreaming={refineSSE.isStreaming}
            refineContent={showRefineOutput ? refineSSE.content : ""}
            refineError={showRefineOutput ? refineSSE.error : null}
            onAbortRefine={refineSSE.abort}
          />
        </TabsContent>

        <TabsContent value="deepening">
          <WorldDeepeningTab
            questions={visibleDeepeningQuestions}
            answerDrafts={answerDrafts}
            setAnswerDrafts={setAnswerDrafts}
            llmQuickOptions={llmQuickOptions}
            generatePending={deepeningQuestionMutation.isPending}
            submitPending={deepeningAnswerMutation.isPending}
            onGenerate={() => deepeningQuestionMutation.mutate()}
            onSubmit={() => deepeningAnswerMutation.mutate(collectWorldAnswerDrafts(visibleDeepeningQuestions, answerDrafts))}
          />
        </TabsContent>

        <TabsContent value="consistency">
          <WorldConsistencyTab
            report={consistencyReport}
            issues={consistencyIssues}
            checkPending={consistencyMutation.isPending}
            onCheck={() => consistencyMutation.mutate()}
            onPatchIssue={(payload) => patchIssueMutation.mutate(payload)}
          />
        </TabsContent>

        <TabsContent value="assets">
          <WorldAssetsTab
            worldId={id}
            world={world}
            selectedLayerPrimaryField={selectedLayerMeta.primaryField}
            libraryKeyword={libraryKeyword}
            setLibraryKeyword={setLibraryKeyword}
            libraryCategory={libraryCategory}
            setLibraryCategory={setLibraryCategory}
            publishName={publishName}
            setPublishName={setPublishName}
            publishCategory={publishCategory}
            setPublishCategory={setPublishCategory}
            publishDescription={publishDescription}
            setPublishDescription={setPublishDescription}
            snapshotLabel={snapshotLabel}
            setSnapshotLabel={setSnapshotLabel}
            diffFrom={diffFrom}
            setDiffFrom={setDiffFrom}
            diffTo={diffTo}
            setDiffTo={setDiffTo}
            importFormat={importFormat}
            setImportFormat={setImportFormat}
            importContent={importContent}
            setImportContent={setImportContent}
            libraryItems={libraryQuery.data?.data ?? []}
            snapshots={snapshotQuery.data?.data ?? []}
            diffChanges={snapshotDiffMutation.data?.data?.changes ?? []}
            createSnapshotPending={snapshotCreateMutation.isPending}
            publishPending={publishLibraryMutation.isPending}
            importPending={importMutation.isPending}
            onRefreshLibrary={() =>
              void queryClient.invalidateQueries({
                queryKey: queryKeys.worlds.library(
                  `${worldDetailQuery.data?.data?.worldType ?? "all"}-${libraryCategory}-${libraryKeyword}`,
                ),
              })
            }
            onInjectLibraryField={(libraryId) =>
              void useWorldLibraryItem(libraryId, { worldId: id, targetField: selectedLayerMeta.primaryField }).then(
                () => invalidateWorld(),
              )
            }
            onInjectLibraryStructure={(libraryId, targetCollection) =>
              void useWorldLibraryItem(libraryId, { worldId: id, targetCollection }).then(() => invalidateWorld())
            }
            onPublishLibrary={() => publishLibraryMutation.mutate()}
            onCreateSnapshot={() => snapshotCreateMutation.mutate()}
            onRestoreSnapshot={(snapshotId) => snapshotRestoreMutation.mutate(snapshotId)}
            onDiffSnapshots={() => snapshotDiffMutation.mutate()}
            onExport={handleExport}
            onImport={() => importMutation.mutate()}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
