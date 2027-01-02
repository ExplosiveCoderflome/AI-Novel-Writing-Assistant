import { authorText, authorFeedback, createUiMessageError } from "../../i18n/index.ts";
import UiText from "@/components/i18n/LocalizedText";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { getLocale, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import type { NovelStoryMode, StoryModeProfile } from "@ai-novel/shared/types/storyMode";
import {
  createStoryModeChildren,
  createStoryModeTree,
  deleteStoryMode,
  filterStoryModeTreeForLanguage,
  flattenStoryModeTreeOptions,
  generateStoryModeChild,
  generateStoryModeExpansion,
  generateStoryModeTree,
  getStoryModeTree,
  updateStoryMode,
  type StoryModeTreeDraft,
  type StoryModeTreeNode,
} from "@/api/storyMode";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { useLLMStore } from "@/store/llmStore";
import StoryModeProfileFields from "./components/StoryModeProfileFields";
import StoryModeTreeBrowser from "./components/StoryModeTreeBrowser";
import SelectControl from "@/components/common/SelectControl";
import StoryModeCreateDialog from "./components/StoryModeCreateDialog";
import StoryModeExpansionDialog from "./components/StoryModeExpansionDialog";

type StoryModeProfileDraft = StoryModeProfile;

interface StoryModeDialogState {
  name: string;
  description: string;
  template: string;
  profile: StoryModeProfileDraft;
}

function createEmptyProfile(): StoryModeProfileDraft {
  return {
    coreDrive: "",
    readerReward: "",
    progressionUnits: [],
    allowedConflictForms: [],
    forbiddenConflictForms: [],
    conflictCeiling: "medium",
    resolutionStyle: "",
    chapterUnit: "",
    volumeReward: "",
    mandatorySignals: [],
    antiSignals: [],
  };
}

function createEmptyDraft(): StoryModeTreeDraft {
  return {
    name: "",
    description: "",
    template: "",
    profile: createEmptyProfile(),
    children: [],
  };
}

function cloneDraft(draft: StoryModeTreeDraft): StoryModeTreeDraft {
  return {
    name: draft.name,
    description: draft.description ?? "",
    template: draft.template ?? "",
    profile: { ...draft.profile },
    children: draft.children.map((child) => cloneDraft(child)),
  };
}

function countStoryModes(nodes: StoryModeTreeNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countStoryModes(node.children), 0);
}

function findStoryModeNode(nodes: StoryModeTreeNode[], id: string): StoryModeTreeNode | null {
  for (const node of nodes) {
    if (node.id === id) {
      return node;
    }
    const child = findStoryModeNode(node.children, id);
    if (child) {
      return child;
    }
  }
  return null;
}

function collectDescendantIds(node: StoryModeTreeNode): string[] {
  return node.children.flatMap((child) => [child.id, ...collectDescendantIds(child)]);
}

function normalizeProfileInput(profile: StoryModeDialogState["profile"]): StoryModeProfile {
  return {
    coreDrive: profile.coreDrive.trim(),
    readerReward: profile.readerReward.trim(),
    progressionUnits: profile.progressionUnits,
    allowedConflictForms: profile.allowedConflictForms,
    forbiddenConflictForms: profile.forbiddenConflictForms,
    conflictCeiling: profile.conflictCeiling,
    resolutionStyle: profile.resolutionStyle.trim(),
    chapterUnit: profile.chapterUnit.trim(),
    volumeReward: profile.volumeReward.trim(),
    mandatorySignals: profile.mandatorySignals,
    antiSignals: profile.antiSignals,
  };
}

function toDialogState(node?: StoryModeTreeNode | null): StoryModeDialogState {
  return {
    name: node?.name ?? "",
    description: node?.description ?? "",
    template: node?.template ?? "",
    profile: node?.profile ? { ...node.profile } : createEmptyProfile(),
  };
}

export default function StoryModeManagementPage() {
  useUiTranslation("storyModes");
  const [searchParams] = useSearchParams();
  const llm = useLLMStore();
  const queryClient = useQueryClient();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [editingStoryModeId, setEditingStoryModeId] = useState("");
  const [defaultParentId, setDefaultParentId] = useState("");
  const [generationPrompt, setGenerationPrompt] = useState("");
  const [childDerivationCount, setChildDerivationCount] = useState(1);
  const [generatedChildCandidates, setGeneratedChildCandidates] = useState<StoryModeTreeDraft[]>([]);
  const [selectedGeneratedChildIndexes, setSelectedGeneratedChildIndexes] = useState<number[]>([]);
  const [activeGeneratedChildIndex, setActiveGeneratedChildIndex] = useState<number | null>(null);
  const [createDraft, setCreateDraft] = useState<StoryModeTreeDraft>(createEmptyDraft());
  const [editState, setEditState] = useState<StoryModeDialogState>(toDialogState());
  const [expansionDialogOpen, setExpansionDialogOpen] = useState(false);
  const [expansionParentId, setExpansionParentId] = useState("");
  const [expansionPrompt, setExpansionPrompt] = useState("");
  const [expansionCount, setExpansionCount] = useState(3);
  const [expansionCandidates, setExpansionCandidates] = useState<StoryModeTreeDraft[]>([]);
  const [selectedExpansionIndexes, setSelectedExpansionIndexes] = useState<number[]>([]);
  const [showAllLanguages, setShowAllLanguages] = useState(false);

  const storyModeTreeQuery = useQuery({
    queryKey: queryKeys.storyModes.all,
    queryFn: getStoryModeTree,
  });

  const assetLanguage = normalizeWritingLanguage(getLocale());
  const fullStoryModeTree = storyModeTreeQuery.data?.data ?? [];
  const storyModeTree = useMemo(
    () => (showAllLanguages ? fullStoryModeTree : filterStoryModeTreeForLanguage(fullStoryModeTree, assetLanguage)),
    [assetLanguage, fullStoryModeTree, showAllLanguages],
  );
  const isCreatingChild = Boolean(defaultParentId);
  const totalStoryModes = useMemo(() => countStoryModes(storyModeTree), [storyModeTree]);
  const editingStoryMode = useMemo(
    () => (editingStoryModeId ? findStoryModeNode(fullStoryModeTree, editingStoryModeId) : null),
    [editingStoryModeId, fullStoryModeTree],
  );
  const parentOptions = useMemo(
    () => flattenStoryModeTreeOptions(storyModeTree).filter((item) => item.level === 0),
    [storyModeTree],
  );
  const rootOptions = parentOptions;
  const blockedParentIds = useMemo(
    () => editingStoryMode ? new Set([editingStoryMode.id, ...collectDescendantIds(editingStoryMode)]) : new Set<string>(),
    [editingStoryMode],
  );

  useEffect(() => {
    if (!createDialogOpen) {
      return;
    }
    setCreateDraft(createEmptyDraft());
    setGenerationPrompt("");
    setChildDerivationCount(1);
    setGeneratedChildCandidates([]);
    setSelectedGeneratedChildIndexes([]);
    setActiveGeneratedChildIndex(null);
  }, [createDialogOpen, defaultParentId]);

  useEffect(() => {
    if (!editingStoryMode) {
      return;
    }
    setEditState(toDialogState(editingStoryMode));
  }, [editingStoryMode]);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.storyModes.all });
  };

  const createMutation = useMutation({
    mutationFn: () => createStoryModeTree({
      name: createDraft.name.trim(),
      description: createDraft.description?.trim() || undefined,
      template: createDraft.template?.trim() || undefined,
      profile: normalizeProfileInput(createDraft.profile),
      parentId: defaultParentId || null,
      children: createDraft.children.map((child) => ({
        ...child,
        profile: normalizeProfileInput(child.profile),
      })),
    }),
    onSuccess: async () => {
      await invalidate();
      toast.success(uiI18n.t("modeCreated", { ns: "interaction" }));
      setCreateDialogOpen(false);
    },
  });

  const createSelectedChildrenMutation = useMutation({
    mutationFn: async () => {
      if (!defaultParentId) {
        throw createUiMessageError(authorFeedback("parentMode"));
      }

      const drafts = selectedGeneratedChildIndexes
        .map((index) => generatedChildCandidates[index])
        .filter((draft): draft is StoryModeTreeDraft => Boolean(draft))
        .map((draft) => ({
          ...cloneDraft(draft),
          profile: normalizeProfileInput(draft.profile),
          children: [],
        }));

      if (drafts.length === 0) {
        throw createUiMessageError(authorFeedback("chooseSubtype"));
      }

      return createStoryModeChildren({
        parentId: defaultParentId,
        drafts,
      });
    },
    onSuccess: async (response) => {
      await invalidate();
      const savedCount = response.data?.length ?? selectedGeneratedChildIndexes.length;
      toast.success(uiI18n.t("modesCreated", { ns: "interaction", count: savedCount }));
      setCreateDialogOpen(false);
    },
  });

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!editingStoryMode) {
        throw createUiMessageError(authorFeedback("missingMode"));
      }
      return updateStoryMode(editingStoryMode.id, {
        name: editState.name.trim(),
        description: editState.description.trim() || null,
        template: editState.template.trim() || null,
        profile: normalizeProfileInput(editState.profile),
      });
    },
    onSuccess: async () => {
      await invalidate();
      toast.success(uiI18n.t("modeUpdated", { ns: "interaction" }));
      setEditingStoryModeId("");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteStoryMode(id),
    onSuccess: async () => {
      await invalidate();
      toast.success(uiI18n.t("modeDeleted", { ns: "interaction" }));
    },
  });

  const expansionMutation = useMutation({
    mutationFn: async () => {
      const response = await generateStoryModeExpansion({
        ...(expansionParentId ? { parentId: expansionParentId } : {}),
        prompt: expansionPrompt.trim() || undefined,
        count: expansionCount,
        provider: llm.provider,
        model: llm.model,
        temperature: llm.temperature,
        maxTokens: llm.maxTokens,
      });
      return response.data ?? [];
    },
    onSuccess: (drafts) => {
      setExpansionCandidates(drafts.map(cloneDraft));
      setSelectedExpansionIndexes(drafts.map((_draft, index) => index));
      toast.success(uiI18n.t("modesRecommended", { ns: "interaction", count: drafts.length }));
    },
  });

  const saveExpansionMutation = useMutation({
    mutationFn: async () => {
      const drafts = selectedExpansionIndexes
        .map((index) => expansionCandidates[index])
        .filter((draft): draft is StoryModeTreeDraft => Boolean(draft))
        .map((draft) => ({ ...cloneDraft(draft), children: [], profile: normalizeProfileInput(draft.profile) }));
      if (drafts.length === 0) throw createUiMessageError(authorFeedback("chooseMode"));
      if (expansionParentId) {
        return createStoryModeChildren({ parentId: expansionParentId, drafts });
      }
      const created: NovelStoryMode[] = [];
      for (const draft of drafts) {
        const response = await createStoryModeTree({
          name: draft.name,
          description: draft.description,
          template: draft.template,
          profile: draft.profile,
          parentId: null,
          children: [],
        });
        if (response.data) created.push(response.data);
      }
      return { success: true, data: created, message: "推进模式根节点创建成功。" };
    },
    onSuccess: async (response) => {
      await invalidate();
      toast.success(uiI18n.t("modesAdded", { ns: "interaction", count: response.data?.length ?? selectedExpansionIndexes.length }));
      setExpansionDialogOpen(false);
    },
  });

  const generateMutation = useMutation({
    mutationFn: async (): Promise<
      | { kind: "child"; drafts: StoryModeTreeDraft[] }
      | { kind: "tree"; draft: StoryModeTreeDraft | null }
    > => {
      if (isCreatingChild) {
        const response = await generateStoryModeChild({
          parentId: defaultParentId,
          prompt: generationPrompt.trim() || undefined,
          count: childDerivationCount,
          provider: llm.provider,
          model: llm.model,
          temperature: llm.temperature,
          maxTokens: llm.maxTokens,
        });
        return {
          kind: "child",
          drafts: response.data ?? [],
        };
      }

      const response = await generateStoryModeTree({
        prompt: generationPrompt.trim(),
        provider: llm.provider,
        model: llm.model,
        temperature: llm.temperature,
        maxTokens: llm.maxTokens,
      });
      return {
        kind: "tree",
        draft: response.data ?? null,
      };
    },
    onSuccess: (result) => {
      if (result.kind === "child") {
        const candidates = result.drafts.map((item) => cloneDraft(item));
        if (candidates.length === 0) {
          return;
        }
        setGeneratedChildCandidates(candidates);
        setSelectedGeneratedChildIndexes(candidates.map((_item, index) => index));
        setActiveGeneratedChildIndex(0);
        setCreateDraft(cloneDraft(candidates[0]));
        toast.success(uiI18n.t("modesDrafted", { ns: "interaction", count: candidates.length }));
        return;
      }
      setSelectedGeneratedChildIndexes([]);
      setActiveGeneratedChildIndex(null);
      if (!result.draft) {
        return;
      }
      setGeneratedChildCandidates([]);
      setCreateDraft(cloneDraft(result.draft));
      toast.success(uiI18n.t("modeTree", { ns: "interaction" }));
    },
  });

  const handleCreateRoot = () => {
    setDefaultParentId("");
    setCreateDialogOpen(true);
  };

  const handleCreateChild = (parentId: string) => {
    setDefaultParentId(parentId);
    setCreateDialogOpen(true);
  };

  const updateCreateDraft = (updater: (draft: StoryModeTreeDraft) => StoryModeTreeDraft) => {
    setCreateDraft((prev) => {
      const next = updater(prev);
      if (isCreatingChild && activeGeneratedChildIndex !== null) {
        setGeneratedChildCandidates((prevCandidates) => prevCandidates.map((candidate, index) => (
          index === activeGeneratedChildIndex ? cloneDraft(next) : candidate
        )));
      }
      return next;
    });
  };

  const handleApplyGeneratedChild = (draft: StoryModeTreeDraft, index: number) => {
    setActiveGeneratedChildIndex(index);
    setCreateDraft(cloneDraft(draft));
  };

  const handleToggleGeneratedChildSelection = (index: number) => {
    setSelectedGeneratedChildIndexes((prev) => (
      prev.includes(index)
        ? prev.filter((item) => item !== index)
        : [...prev, index].sort((left, right) => left - right)
    ));
  };

  const handleDelete = (node: StoryModeTreeNode) => {
    const descendantCount = collectDescendantIds(node).length;
    const message = descendantCount > 0
      ? authorText("deleteStoryModeTree", { name: node.name, total: descendantCount })
      : authorText("deleteStoryMode", { name: node.name });
    const confirmed = window.confirm(message);
    if (!confirmed) {
      return;
    }
    deleteMutation.mutate(node.id);
  };

  const selectedParentLabel = useMemo(() => {
    if (!defaultParentId) {
      return uiI18n.t("rootMode", { ns: "interaction" });
    }
    return parentOptions.find((item) => item.id === defaultParentId)?.path ?? uiI18n.t("rootMode", { ns: "interaction" });
  }, [defaultParentId, parentOptions, uiI18n.resolvedLanguage]);

  const editParentOptions = useMemo(
    () => parentOptions.filter((item) => !blockedParentIds.has(item.id)),
    [blockedParentIds, parentOptions],
  );

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <StoryModeCreateDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        isCreatingChild={isCreatingChild}
        selectedParentLabel={selectedParentLabel}
        generationPrompt={generationPrompt}
        onGenerationPromptChange={setGenerationPrompt}
        childDerivationCount={childDerivationCount}
        onChildDerivationCountChange={setChildDerivationCount}
        draft={createDraft}
        onDraftChange={updateCreateDraft}
        generatedChildCandidates={generatedChildCandidates}
        selectedGeneratedChildIndexes={selectedGeneratedChildIndexes}
        activeGeneratedChildIndex={activeGeneratedChildIndex}
        onApplyGeneratedChild={handleApplyGeneratedChild}
        onToggleGeneratedChildSelection={handleToggleGeneratedChildSelection}
        onGenerate={() => generateMutation.mutate()}
        onReset={() => {
          setActiveGeneratedChildIndex(null);
          setCreateDraft(createEmptyDraft());
        }}
        isGenerating={generateMutation.isPending}
        onSaveCurrent={() => createMutation.mutate()}
        isSavingCurrent={createMutation.isPending}
        onSaveSelectedChildren={() => createSelectedChildrenMutation.mutate()}
        isSavingSelectedChildren={createSelectedChildrenMutation.isPending}
      />

      <StoryModeExpansionDialog
        open={expansionDialogOpen}
        onOpenChange={(open) => {
          setExpansionDialogOpen(open);
          if (!open) {
            setExpansionCandidates([]);
            setSelectedExpansionIndexes([]);
          }
        }}
        rootOptions={rootOptions}
        parentId={expansionParentId}
        onParentIdChange={(id) => { setExpansionParentId(id); setExpansionCandidates([]); setSelectedExpansionIndexes([]); }}
        prompt={expansionPrompt}
        onPromptChange={setExpansionPrompt}
        count={expansionCount}
        onCountChange={setExpansionCount}
        candidates={expansionCandidates}
        selectedIndexes={selectedExpansionIndexes}
        onToggle={(index) => setSelectedExpansionIndexes((prev) => prev.includes(index) ? prev.filter((item) => item !== index) : [...prev, index].sort((a, b) => a - b))}
        onGenerate={() => expansionMutation.mutate()}
        onSave={() => saveExpansionMutation.mutate()}
        isGenerating={expansionMutation.isPending}
        isSaving={saveExpansionMutation.isPending}
      />

      <Dialog open={Boolean(editingStoryMode)} onOpenChange={(open) => { if (!open) setEditingStoryModeId(""); }}>
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-auto">
          <DialogHeader>
            <DialogTitle>{uiI18n.t("editProgressionMode", {ns: "storyModes"})}</DialogTitle>
            <DialogDescription>{uiI18n.t("editProgressionModeHint", {ns: "storyModes"})}</DialogDescription>
          </DialogHeader>

          {editingStoryMode ? (
            <div className="space-y-4">
              <div className="rounded-lg border bg-muted/20 p-3 text-sm text-muted-foreground"><UiText namespace="storyModes" messageKey="currentParentSummary" values={{value1: (editingStoryMode.parentId ? (editParentOptions.find((item) => item.id === editingStoryMode.parentId)?.path ?? uiI18n.t("notFound", {ns: "storyModes"})) : uiI18n.t("rootNode", {ns: "storyModes"}))}} /></div>
              <label className="space-y-2 text-sm">
                <span className="font-medium text-foreground">{uiI18n.t("name", {ns: "storyModes"})}</span>
                <Input value={editState.name} onChange={(event) => setEditState((prev) => ({ ...prev, name: event.target.value }))} />
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-medium text-foreground">{uiI18n.t("descriptionLabel", {ns: "storyModes"})}</span>
                <textarea
                  rows={3}
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  value={editState.description}
                  onChange={(event) => setEditState((prev) => ({ ...prev, description: event.target.value }))}
                />
              </label>
              <label className="space-y-2 text-sm">
                <span className="font-medium text-foreground">{uiI18n.t("manualTemplateSupplement", {ns: "storyModes"})}</span>
                <textarea
                  rows={3}
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  value={editState.template}
                  onChange={(event) => setEditState((prev) => ({ ...prev, template: event.target.value }))}
                />
              </label>
              <StoryModeProfileFields
                value={editState.profile}
                onChange={(profile) => setEditState((prev) => ({ ...prev, profile }))}
              />
            </div>
          ) : null}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setEditingStoryModeId("")}>{uiI18n.t("cancel", {ns: "storyModes"})}</Button>
            <Button type="button" onClick={() => updateMutation.mutate()} disabled={updateMutation.isPending || !editState.name.trim()}>
              {updateMutation.isPending ? uiI18n.t("saving", {ns: "storyModes"}) : uiI18n.t("saveChanges", {ns: "storyModes"})}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Card className="flex min-h-[32rem] flex-1 flex-col">
        <CardHeader className="flex shrink-0 flex-row items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle>{uiI18n.t("storyModeLibraryTitle", {ns: "storyModes"})}</CardTitle>
            <CardDescription>{uiI18n.t("storyModeLibraryDescription", {ns: "storyModes"})}</CardDescription>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="text-sm text-muted-foreground"><UiText namespace="storyModes" messageKey="currentStoryModeCount" values={{totalStoryModes: (totalStoryModes)}} /></div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setShowAllLanguages((prev) => !prev)}>
                {showAllLanguages
                  ? uiI18n.t("currentLanguageOnly", {ns: "common"})
                  : uiI18n.t("showAllLanguages", {ns: "common"})}
              </Button>
              {storyModeTree.length > 0 ? (
                <Button type="button" variant="outline" onClick={() => {
                  setExpansionParentId(rootOptions[0]?.id ?? "");
                  setExpansionCandidates([]);
                  setSelectedExpansionIndexes([]);
                  setExpansionDialogOpen(true);
                }}>{uiI18n.t("expandAdvanceMode", {ns: "storyModes"})}</Button>
              ) : null}
              <Button type="button" onClick={handleCreateRoot}>{uiI18n.t("createStoryModeTree", {ns: "storyModes"})}</Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col space-y-4">
          {storyModeTreeQuery.isLoading ? (
            <div className="text-sm text-muted-foreground">{uiI18n.t("loadingStoryModeTree", {ns: "storyModes"})}</div>
          ) : null}

          {!storyModeTreeQuery.isLoading && storyModeTree.length === 0 ? (
            <div className="rounded-xl border border-dashed p-6 text-center">
              <div className="text-sm font-medium text-foreground">{uiI18n.t("noStoryModesYet", {ns: "storyModes"})}</div>
              <div className="mt-1 text-sm text-muted-foreground">{uiI18n.t("createRootOrGenerateDraft", {ns: "storyModes"})}</div>
              <div className="mt-4">
                <Button type="button" onClick={handleCreateRoot}>{uiI18n.t("startCreating", {ns: "storyModes"})}</Button>
              </div>
            </div>
          ) : null}

          {!storyModeTreeQuery.isLoading && storyModeTree.length > 0 ? (
            <StoryModeTreeBrowser
              nodes={storyModeTree}
              initialSelectedId={searchParams.get("selectedId") ?? ""}
              onCreateChild={handleCreateChild}
              onEdit={setEditingStoryModeId}
              onDelete={handleDelete}
              deletingId={deleteMutation.isPending ? deleteMutation.variables : undefined}
            />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
