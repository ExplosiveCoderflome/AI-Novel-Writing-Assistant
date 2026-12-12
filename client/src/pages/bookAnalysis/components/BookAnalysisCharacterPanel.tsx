import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  BookAnalysisCharacter,
  BookAnalysisCharacterDimension,
  BookAnalysisCharacterGenerationDepth,
} from "@ai-novel/shared/types/bookAnalysisCharacter";
import { BOOK_ANALYSIS_CHARACTER_DIMENSION_LABELS } from "@ai-novel/shared/types/bookAnalysisCharacter";
import { CHARACTER_PROFILE_FIELD_LABELS } from "@ai-novel/shared/types/characterProfile";
import type { CharacterProfile } from "@ai-novel/shared/types/characterProfile";
import { BookMarked, ChevronDown, Loader2, MessageCircle, Pencil, Search, Sparkles, Trash2, UserRound } from "lucide-react";
import { promoteBookAnalysisCharacter } from "@/api/bookAnalysis";
import { queryKeys } from "@/api/queryKeys";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import CharacterConversationWorkbench from "@/components/characterConversation/CharacterConversationWorkbench";
import BookAnalysisCharacterAppearancePanel from "./BookAnalysisCharacterAppearancePanel";
import BookAnalysisCharacterCandidateCard from "./BookAnalysisCharacterCandidateCard";
import BookAnalysisCharacterDeepSections from "./BookAnalysisCharacterDeepSections";
import BookAnalysisCharacterImagePanel from "./BookAnalysisCharacterImagePanel";
import SelectControl from "@/components/common/SelectControl";

const DEFAULT_DIMENSIONS: BookAnalysisCharacterDimension[] = [
  "basic",
  "appearance",
  "personality",
  "capability",
  "motivation",
  "arc",
  "relations",
  "scenes",
  "languageStyle",
  "thinkingPattern",
  "values",
  "secrets",
];

const PROFILE_TEXT_FIELDS: Array<keyof CharacterProfile> = [
  "appearance",
  "personality",
  "outerGoal",
  "innerNeed",
  "speakingStyle",
  "growthTrajectory",
];

interface CharacterEditDraft {
  name: string;
  role: string;
  personality: string;
}

interface BookAnalysisCharacterPanelProps {
  analysisId: string;
  characters: BookAnalysisCharacter[];
  disabled: boolean;
  isLoading: boolean;
  pending: {
    generate: boolean;
    identify: boolean;
    generateProfile: boolean;
    generateAll: boolean;
    generatingIds: Set<string>;
    create: boolean;
    update: boolean;
    delete: boolean;
  };
  onIdentify: () => Promise<void>;
  onGenerateProfile: (
    characterId: string,
    input: {
      generationDepth: BookAnalysisCharacterGenerationDepth;
      selectedDimensions: BookAnalysisCharacterDimension[];
    },
  ) => Promise<void>;
  onGenerateAll: (input: {
    generationDepth: BookAnalysisCharacterGenerationDepth;
    selectedDimensions: BookAnalysisCharacterDimension[];
  }) => Promise<void>;
  batchSummary: {
    generated: number;
    failed: number;
    pending: number;
    total: number;
  } | null;
  onDismissBatchSummary: () => void;
  onCreate: (input: {
    name: string;
    role: string;
    profile?: Partial<CharacterProfile>;
    generationDepth?: BookAnalysisCharacterGenerationDepth;
    selectedDimensions?: BookAnalysisCharacterDimension[];
  }) => Promise<void>;
  onUpdate: (
    characterId: string,
    input: {
      name?: string;
      role?: string;
      profile?: Partial<CharacterProfile>;
      selectedDimensions?: BookAnalysisCharacterDimension[];
    },
  ) => Promise<void>;
  onDelete: (characterId: string) => Promise<void>;
}

function toggleDimension(
  dimensions: BookAnalysisCharacterDimension[],
  dimension: BookAnalysisCharacterDimension,
): BookAnalysisCharacterDimension[] {
  if (dimensions.includes(dimension)) {
    const next = dimensions.filter((item) => item !== dimension);
    return next.length > 0 ? next : ["basic"];
  }
  return [...dimensions, dimension];
}

function buildEditDraft(character: BookAnalysisCharacter): CharacterEditDraft {
  return {
    name: character.name,
    role: character.role,
    personality: character.profile.personality ?? "",
  };
}

function availableChapterAnchors(character: BookAnalysisCharacter): number[] {
  const chapterIndexes = [
    ...character.evidence.map((item) => item.chapterIndex),
    ...character.profileSections.flatMap((section) => section.evidence.map((item) => item.chapterIndex)),
    ...character.arcs.map((arc) => arc.chapterIndex),
    ...character.scenes.flatMap((scene) => scene.evidence.map((item) => item.chapterIndex)),
  ]
    .filter((chapterIndex): chapterIndex is number => typeof chapterIndex === "number" && chapterIndex >= 0)
    .map((chapterIndex) => chapterIndex + 1);
  const appearanceChapterOrders = (character.appearance?.snapshots ?? [])
    .filter((snapshot) => snapshot.chapterIndex >= 0 && snapshot.evidence.length > 0)
    .map((snapshot) => snapshot.chapterIndex + 1);
  return [...new Set([...chapterIndexes, ...appearanceChapterOrders])].sort((left, right) => left - right);
}

function formatImportanceLabel(importance?: string | null): string {
  const normalized = importance?.trim().toLowerCase();
  if (normalized === "high") return uiI18n.t("characterImportanceHigh", { ns: "bookAnalysis" });
  if (normalized === "medium") return uiI18n.t("characterImportanceMedium", { ns: "bookAnalysis" });
  if (normalized === "low") return uiI18n.t("characterImportanceLow", { ns: "bookAnalysis" });
  return importance?.trim() ?? "";
}

function depthHintText(depth: BookAnalysisCharacterGenerationDepth): string {
  switch (depth) {
    case "brief":
      return uiI18n.t("depthHintBrief", { ns: "bookAnalysis" });
    case "deep":
      return uiI18n.t("depthHintDeep", { ns: "bookAnalysis" });
    case "exhaustive":
      return uiI18n.t("depthHintExhaustive", { ns: "bookAnalysis" });
    default:
      return uiI18n.t("depthHintStandard", { ns: "bookAnalysis" });
  }
}

function formatDepthLabel(depth: BookAnalysisCharacterGenerationDepth): string {
  switch (depth) {
    case "brief":
      return uiI18n.t("depthBrief", { ns: "bookAnalysis" });
    case "deep":
      return uiI18n.t("depthDeep", { ns: "bookAnalysis" });
    case "exhaustive":
      return uiI18n.t("depthFull", { ns: "bookAnalysis" });
    default:
      return uiI18n.t("depthStandard", { ns: "bookAnalysis" });
  }
}

export default function BookAnalysisCharacterPanel(props: BookAnalysisCharacterPanelProps) {
  useUiTranslation("bookAnalysis");
  const {
    characters,
    analysisId,
    disabled,
    isLoading,
    pending,
    onIdentify,
    onGenerateProfile,
    onGenerateAll,
    batchSummary,
    onDismissBatchSummary,
    onCreate,
    onUpdate,
    onDelete,
  } = props;
  const queryClient = useQueryClient();
  const [generationDepth, setGenerationDepth] = useState<BookAnalysisCharacterGenerationDepth>("standard");
  const [selectedDimensions, setSelectedDimensions] = useState<BookAnalysisCharacterDimension[]>(DEFAULT_DIMENSIONS);
  const [manualName, setManualName] = useState("");
  const [manualRole, setManualRole] = useState("");
  const [manualPersonality, setManualPersonality] = useState("");
  const [editingId, setEditingId] = useState("");
  const [editDraft, setEditDraft] = useState<CharacterEditDraft | null>(null);
  const [candidateExpanded, setCandidateExpanded] = useState<boolean | null>(null);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string>("all");
  const [characterSearch, setCharacterSearch] = useState("");
  const [promotingId, setPromotingId] = useState("");
  const [conversationTarget, setConversationTarget] = useState<{ characterId: string; chapterAnchor: number } | null>(null);

  const generatedCharacters = useMemo(
    () => characters.filter((character) => character.status === "generated"),
    [characters],
  );
  const candidateCharacters = useMemo(
    () => characters.filter((character) => character.status !== "generated"),
    [characters],
  );
  const effectiveCandidateExpanded = candidateExpanded ?? (generatedCharacters.length === 0 && candidateCharacters.length > 0);

  const filteredGeneratedCharacters = useMemo(() => {
    const keyword = characterSearch.trim().toLowerCase();
    const bySearch = keyword
      ? generatedCharacters.filter((character) =>
          character.name.toLowerCase().includes(keyword) || character.role.toLowerCase().includes(keyword))
      : generatedCharacters;
    if (selectedCharacterId === "all") {
      return bySearch;
    }
    const exact = bySearch.find((character) => character.id === selectedCharacterId);
    return exact ? [exact] : bySearch;
  }, [characterSearch, generatedCharacters, selectedCharacterId]);

  const pendingCandidateCount = candidateCharacters.filter((character) => character.status !== "generating").length;
  const failedCandidateCount = candidateCharacters.filter((character) => character.status === "failed").length;
  const freshCandidateCount = candidateCharacters.filter((character) => character.status === "candidate").length;
  const batchButtonTitle = (() => {
    if (failedCandidateCount > 0 && freshCandidateCount > 0) {
      return uiI18n.t("display.batchNewAndFailed", {ns: "bookAnalysis", fresh: freshCandidateCount, failed: failedCandidateCount});
    }
    if (failedCandidateCount > 0) {
      return uiI18n.t("display.batchFailed", {ns: "bookAnalysis", failed: failedCandidateCount});
    }
    return uiI18n.t("display.batchFresh", {ns: "bookAnalysis", fresh: freshCandidateCount});
  })();
  const operationPending = pending.generate || pending.identify || pending.generateProfile || pending.generateAll;
  const identifyDisabled = disabled || pending.identify;
  const generateAllDisabled = disabled || pending.generateAll || selectedDimensions.length === 0 || pendingCandidateCount === 0;
  const createDisabled = disabled || pending.create || !manualName.trim() || !manualRole.trim();
  const conversationCharacter = conversationTarget ? generatedCharacters.find((character) => character.id === conversationTarget.characterId) ?? null : null;
  const conversationAnchors = conversationCharacter ? availableChapterAnchors(conversationCharacter) : [];

  const quickPromoteMutation = useMutation({
    mutationFn: (characterId: string) => promoteBookAnalysisCharacter(analysisId, characterId, { includePrimaryImage: true }),
    onSuccess: async (response) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.baseCharacters.all });
      setPromotingId("");
      toast.success(
        response.data?.baseCharacter.name
          ? uiI18n.t("display.addedCharacter", { ns: "bookAnalysis", name: response.data.baseCharacter.name })
          : uiI18n.t("display.addedToLibrary", { ns: "bookAnalysis" }),
      );
    },
    onError: (error) => {
      setPromotingId("");
      toast.error(error instanceof Error ? error.message : uiI18n.t("addToLibraryFailed", { ns: "bookAnalysis" }));
    },
  });

  const handleQuickPromote = (characterId: string) => {
    if (disabled || quickPromoteMutation.isPending) {
      return;
    }
    setPromotingId(characterId);
    quickPromoteMutation.mutate(characterId);
  };

  const handleCreate = async () => {
    if (createDisabled) {
      return;
    }
    await onCreate({
      name: manualName.trim(),
      role: manualRole.trim(),
      profile: manualPersonality.trim() ? { personality: manualPersonality.trim() } : undefined,
      generationDepth: "brief",
      selectedDimensions: ["basic", "personality"],
    });
    setManualName("");
    setManualRole("");
    setManualPersonality("");
  };

  const startEdit = (character: BookAnalysisCharacter) => {
    setEditingId(character.id);
    setEditDraft(buildEditDraft(character));
  };

  const cancelEdit = () => {
    setEditingId("");
    setEditDraft(null);
  };

  const saveEdit = async (characterId: string) => {
    if (!editDraft?.name.trim() || !editDraft.role.trim()) {
      return;
    }
    await onUpdate(characterId, {
      name: editDraft.name.trim(),
      role: editDraft.role.trim(),
      profile: editDraft.personality.trim() ? { personality: editDraft.personality.trim() } : { personality: "" },
    });
    cancelEdit();
  };

  return (
    <Card className="border-0 bg-transparent shadow-none">
      <CardHeader className="px-0 pb-4 pt-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-lg tracking-tight">{uiI18n.t("characterProfiles", {ns: "bookAnalysis"})}</CardTitle>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("characterProfilesDescription", {ns: "bookAnalysis"})}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="border-0 bg-muted/65 font-normal"><UiText namespace="bookAnalysis" messageKey="profileCount" values={{length: (generatedCharacters.length)}} /></Badge>
            {candidateCharacters.length > 0 ? <Badge variant="secondary" className="border-0 bg-muted/65 font-normal"><UiText namespace="bookAnalysis" messageKey="candidateCount" values={{length: (candidateCharacters.length)}} /></Badge> : null}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 px-0">
        {conversationTarget && conversationCharacter ? (
          <CharacterConversationWorkbench
            subject={{ kind: "book_analysis_character", id: conversationCharacter.id, scopeKind: "book_analysis", scopeId: analysisId }}
            characterName={conversationCharacter.name}
            chapterAnchor={conversationTarget.chapterAnchor}
            chapterAnchorOptions={conversationAnchors}
            onChapterAnchorChange={(chapterAnchor) => setConversationTarget({ characterId: conversationCharacter.id, chapterAnchor })}
            defaultFullscreen
            closeOnExitFullscreen
            onClose={() => setConversationTarget(null)}
          />
        ) : null}

        <details className="group overflow-hidden rounded-2xl bg-muted/25">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-3.5 marker:hidden [&::-webkit-details-marker]:hidden">
            <div>
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
                {uiI18n.t("generateAndAddCharacters", {ns: "bookAnalysis"})}</div>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{uiI18n.t("generateCharactersDescription", {ns: "bookAnalysis"})}</p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
              <span className="group-open:hidden">{uiI18n.t("expand", {ns: "bookAnalysis"})}</span>
              <span className="hidden group-open:inline">{uiI18n.t("collapse", {ns: "bookAnalysis"})}</span>
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
            </span>
          </summary>
          <div className="grid gap-4 border-t border-border/35 p-4 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="space-y-4 rounded-xl bg-background/70 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => void onIdentify()} disabled={identifyDisabled}>
                  {pending.identify ? uiI18n.t("identifying", {ns: "bookAnalysis"}) : characters.length > 0 ? uiI18n.t("reidentifyCharacters", {ns: "bookAnalysis"}) : uiI18n.t("identifyCharacters", {ns: "bookAnalysis"})}
                </Button>
                {candidateCharacters.length > 0 ? (
                  <Button
                    size="sm"
                    onClick={() => void onGenerateAll({ generationDepth, selectedDimensions })}
                    disabled={generateAllDisabled}
                    title={batchButtonTitle}
                  >
                    {pending.generateAll ? uiI18n.t("generatingEllipsis", {ns: "bookAnalysis"}) : uiI18n.t("generateAllCount", {ns: "bookAnalysis", pendingCandidateCount: uiTextValue((pendingCandidateCount), "template")})}
                  </Button>
                ) : null}
                <SelectControl
                  className="h-9 rounded-md border bg-background px-2 text-sm"
                  value={generationDepth}
                  onChange={(event) => setGenerationDepth(event.target.value as BookAnalysisCharacterGenerationDepth)}
                  disabled={disabled || operationPending}
                >
                  <option value="brief">{uiI18n.t("depthBrief", {ns: "bookAnalysis"})}</option>
                  <option value="standard">{uiI18n.t("depthStandard", {ns: "bookAnalysis"})}</option>
                  <option value="deep">{uiI18n.t("depthDeep", {ns: "bookAnalysis"})}</option>
                  <option value="exhaustive">{uiI18n.t("depthFull", {ns: "bookAnalysis"})}</option>
                </SelectControl>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">{depthHintText(generationDepth)}</p>
              <div>
                <div className="mb-2 text-xs font-medium text-muted-foreground">{uiI18n.t("profileContents", {ns: "bookAnalysis"})}</div>
                <div className="flex flex-wrap gap-1.5">
                {DEFAULT_DIMENSIONS.map((dimension) => (
                  <Button
                    key={dimension}
                    size="sm"
                    variant="ghost"
                    className={selectedDimensions.includes(dimension)
                      ? "h-8 rounded-full bg-primary/10 px-3 text-primary hover:bg-primary/15 hover:text-primary"
                      : "h-8 rounded-full px-3 text-muted-foreground hover:bg-muted"}
                    onClick={() => setSelectedDimensions((current) => toggleDimension(current, dimension))}
                    disabled={disabled || operationPending}
                    aria-pressed={selectedDimensions.includes(dimension)}
                  >
                    {BOOK_ANALYSIS_CHARACTER_DIMENSION_LABELS[dimension]}
                  </Button>
                ))}
                </div>
              </div>
            </div>

            <div className="space-y-2 rounded-xl bg-background/70 p-4">
              <div className="pb-1 text-xs font-medium text-muted-foreground">{uiI18n.t("addCharacterManually", {ns: "bookAnalysis"})}</div>
              <Input
                value={manualName}
                onChange={(event) => setManualName(event.target.value)}
                placeholder={uiI18n.t("characterName", {ns: "bookAnalysis"})}
                disabled={disabled || pending.create}
              />
              <Input
                value={manualRole}
                onChange={(event) => setManualRole(event.target.value)}
                placeholder={uiI18n.t("characterRole", {ns: "bookAnalysis"})}
                disabled={disabled || pending.create}
              />
              <textarea
                className="min-h-[72px] w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={manualPersonality}
                onChange={(event) => setManualPersonality(event.target.value)}
                placeholder={uiI18n.t("personalityOrKeyTraits", {ns: "bookAnalysis"})}
                disabled={disabled || pending.create}
              />
              <Button size="sm" variant="outline" onClick={() => void handleCreate()} disabled={createDisabled}>{uiI18n.t("addManually", {ns: "bookAnalysis"})}</Button>
            </div>
          </div>
        </details>

        {batchSummary ? (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-sm ${
              batchSummary.failed + batchSummary.pending > 0
                ? "bg-warning/10 text-warning"
                : "bg-success/10 text-success"
            }`}
          >
            <div className="space-y-1">
              <div className="font-medium">
                {batchSummary.failed + batchSummary.pending === 0
                  ? uiI18n.t("batchGeneratedOfTotal", {ns: "bookAnalysis", generated: uiTextValue((batchSummary.generated), "template"), total: uiTextValue((batchSummary.total), "template")})
                  : uiI18n.t("batchGeneratedIncomplete", {ns: "bookAnalysis", generated: uiTextValue((batchSummary.generated), "template"), value2: uiTextValue((batchSummary.failed + batchSummary.pending), "template")})}
              </div>
              {batchSummary.failed + batchSummary.pending > 0 ? (
                <div className="text-xs"><UiText namespace="bookAnalysis" messageKey="characterBatchBudgetRecovery" values={{value1: (batchSummary.failed > 0 ? uiI18n.t("failedCount", {ns: "bookAnalysis", failed: uiTextValue((batchSummary.failed), "template")}) : ""), value2: (batchSummary.failed > 0 && batchSummary.pending > 0 ? "，" : ""), value3: (batchSummary.pending > 0 ? uiI18n.t("skippedBudgetCount", {ns: "bookAnalysis", pending: uiTextValue((batchSummary.pending), "template")}) : "")}} /></div>
              ) : null}
            </div>
            <Button size="sm" variant="ghost" onClick={onDismissBatchSummary}>{uiI18n.t("gotIt", {ns: "bookAnalysis"})}</Button>
          </div>
        ) : null}

        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {uiI18n.t("loadingCharacterProfiles", {ns: "bookAnalysis"})}
          </div>
        ) : null}

        {!isLoading && characters.length === 0 ? (
          <div className="space-y-3 rounded-2xl bg-muted/20 px-6 py-8 text-center">
            <div className="text-sm font-medium text-foreground">
              {uiI18n.t("identifyCandidatesFirst", { ns: "bookAnalysis" })}
            </div>
            <p className="mx-auto max-w-xl text-xs leading-6 text-muted-foreground">
              {uiI18n.t("identifyCharactersEmptyHint", { ns: "bookAnalysis" })}
            </p>
            <div className="pt-1">
              <Button type="button" size="sm" onClick={() => void onIdentify()} disabled={identifyDisabled}>
                {pending.identify ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                )}
                {pending.identify
                  ? uiI18n.t("identifying", { ns: "bookAnalysis" })
                  : uiI18n.t("identifyCharactersQuickCta", { ns: "bookAnalysis" })}
              </Button>
            </div>
          </div>
        ) : null}

        {!isLoading && candidateCharacters.length > 0 ? (
          <section className="overflow-hidden rounded-2xl bg-muted/25">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                onClick={() => setCandidateExpanded(!effectiveCandidateExpanded)}
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground">{uiI18n.t("pendingCharacters", {ns: "bookAnalysis"})}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="candidatesGenerateDepth" values={{length: (candidateCharacters.length)}} /></div>
                </div>
              </button>
              <div className="flex shrink-0 items-center gap-2">
                {pendingCandidateCount > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void onGenerateAll({ generationDepth, selectedDimensions })}
                    disabled={generateAllDisabled}
                    title={batchButtonTitle}
                  >
                    {pending.generateAll ? uiI18n.t("generatingEllipsis", {ns: "bookAnalysis"}) : uiI18n.t("generateAllCount", {ns: "bookAnalysis", pendingCandidateCount: uiTextValue((pendingCandidateCount), "template")})}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setCandidateExpanded(!effectiveCandidateExpanded)}
                >
                  {effectiveCandidateExpanded ? uiI18n.t("collapse", {ns: "bookAnalysis"}) : uiI18n.t("expand", {ns: "bookAnalysis"})}
                </Button>
              </div>
            </div>
            {effectiveCandidateExpanded ? (
              <div className="grid gap-3 border-t border-border/35 p-4 xl:grid-cols-2">
                {candidateCharacters.map((character) => (
                  <BookAnalysisCharacterCandidateCard
                    key={character.id}
                    character={character}
                    disabled={disabled}
                    isGenerating={pending.generatingIds.has(character.id)}
                    generationDepth={generationDepth}
                    selectedDimensions={selectedDimensions}
                    onGenerate={onGenerateProfile}
                    onDelete={onDelete}
                  />
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {!isLoading && generatedCharacters.length > 1 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/45 pb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedCharacterId("all")}
                className={`rounded-lg px-3 py-1.5 text-xs transition-colors ${
                  selectedCharacterId === "all"
                    ? "bg-primary/10 font-medium text-primary ring-1 ring-primary/30"
                    : "bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                }`}
              >
                {uiI18n.t("viewAllCharacters", { ns: "bookAnalysis" })} ({generatedCharacters.length})
              </button>
              {generatedCharacters.map((character) => {
                const selected = selectedCharacterId === character.id;
                const isCore = character.importance?.toLowerCase() === "high";
                return (
                  <button
                    key={character.id}
                    type="button"
                    onClick={() => setSelectedCharacterId(character.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${
                      selected
                        ? "bg-primary/10 font-medium text-primary ring-1 ring-primary/30"
                        : "bg-muted/35 text-foreground hover:bg-muted/65"
                    }`}
                  >
                    {isCore ? <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" /> : null}
                    <span>{character.name}</span>
                  </button>
                );
              })}
            </div>
            {generatedCharacters.length >= 5 ? (
              <div className="relative w-full sm:w-52">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/70" aria-hidden="true" />
                <Input
                  className="h-8 rounded-lg bg-background pl-8 text-xs shadow-none"
                  value={characterSearch}
                  onChange={(event) => setCharacterSearch(event.target.value)}
                  placeholder={uiI18n.t("searchCharacterPlaceholder", { ns: "bookAnalysis" })}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="space-y-5">
          {filteredGeneratedCharacters.map((character) => {
            const isEditing = editingId === character.id && editDraft;
            const importanceLabel = formatImportanceLabel(character.importance);
            const anchors = availableChapterAnchors(character);
            return (
              <article
                key={character.id}
                className="rounded-2xl bg-muted/20 p-5 text-sm sm:p-6"
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <Input
                      value={editDraft.name}
                      onChange={(event) => setEditDraft({ ...editDraft, name: event.target.value })}
                      disabled={pending.update}
                    />
                    <Input
                      value={editDraft.role}
                      onChange={(event) => setEditDraft({ ...editDraft, role: event.target.value })}
                      disabled={pending.update}
                    />
                    <textarea
                      className="min-h-[84px] w-full rounded-md border bg-background px-3 py-2 text-sm"
                      value={editDraft.personality}
                      onChange={(event) => setEditDraft({ ...editDraft, personality: event.target.value })}
                      disabled={pending.update}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => void saveEdit(character.id)} disabled={pending.update}>{uiI18n.t("save", {ns: "bookAnalysis"})}</Button>
                      <Button size="sm" variant="outline" onClick={cancelEdit} disabled={pending.update}>{uiI18n.t("cancel", {ns: "bookAnalysis"})}</Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border/40 pb-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/[0.08] text-primary">
                          <UserRound className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="truncate text-lg font-semibold tracking-tight text-foreground">{character.name}</div>
                            {importanceLabel ? (
                              <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${character.importance?.toLowerCase() === "high" ? "bg-primary/10 text-primary" : "bg-muted/70 text-muted-foreground"}`}>
                                {importanceLabel}
                              </span>
                            ) : null}
                            <span className="rounded-md bg-background/75 px-2 py-0.5 text-[11px] text-muted-foreground">
                              {formatDepthLabel(character.generationDepth)}
                            </span>
                          </div>
                          <div className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted-foreground">{character.role}</div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-8 rounded-lg"
                          onClick={() => {
                            if (anchors.length === 0) {
                              return;
                            }
                            setConversationTarget({ characterId: character.id, chapterAnchor: anchors[anchors.length - 1] });
                          }}
                          disabled={disabled || anchors.length === 0}
                          title={anchors.length === 0 ? uiI18n.t("noChapterEvidenceForInterview", {ns: "bookAnalysis"}) : undefined}
                        >
                          <MessageCircle className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          {uiI18n.t("interviewFromSource", {ns: "bookAnalysis"})}</Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 rounded-lg px-2.5"
                          onClick={() => handleQuickPromote(character.id)}
                          disabled={disabled || quickPromoteMutation.isPending}
                        >
                          {quickPromoteMutation.isPending && promotingId === character.id ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <BookMarked className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {uiI18n.t("promoteToLibraryQuick", { ns: "bookAnalysis" })}
                        </Button>
                        <Button size="sm" variant="ghost" className="h-8 rounded-lg px-2.5" onClick={() => startEdit(character)} disabled={disabled}>
                          <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                          {uiI18n.t("edit", {ns: "bookAnalysis"})}</Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 w-8 rounded-lg p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          aria-label={uiI18n.t("delete", {ns: "bookAnalysis"})}
                          title={uiI18n.t("delete", {ns: "bookAnalysis"})}
                          onClick={() => void onDelete(character.id)}
                          disabled={disabled || pending.delete}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>

                    <div className="grid gap-x-8 md:grid-cols-2">
                      {PROFILE_TEXT_FIELDS.map((field) => {
                        const value = character.profile[field];
                        return typeof value === "string" && value.trim() ? (
                          <div key={field} className="border-b border-border/35 py-3.5 last:border-b-0">
                            <div className="text-xs font-medium text-muted-foreground">{CHARACTER_PROFILE_FIELD_LABELS[field]}</div>
                            <div className="mt-1.5 whitespace-pre-wrap text-[13.5px] leading-6 text-foreground/90">{value}</div>
                          </div>
                        ) : null;
                      })}
                    </div>

                    <BookAnalysisCharacterDeepSections
                      profileSections={character.profileSections}
                      evidence={character.evidence}
                    />

                    {character.arcs.length > 0 || character.scenes.length > 0 ? (
                      <div className="mt-5 grid gap-6 border-t border-border/40 pt-4 md:grid-cols-2">
                        {character.arcs.length > 0 ? (
                          <section>
                            <div className="mb-3 font-medium text-foreground">{uiI18n.t("growthArc", {ns: "bookAnalysis"})}</div>
                            <div className="space-y-3 border-l border-primary/25 pl-4">
                              {character.arcs.map((arc) => (
                                <div key={arc.id} className="relative">
                                  <span className="absolute -left-[19px] top-1.5 h-2 w-2 rounded-full bg-primary/55" aria-hidden="true" />
                                  <div className="leading-6 text-foreground/90">{arc.stageLabel}</div>
                                  {arc.chapterIndex !== null && arc.chapterIndex !== undefined ? (
                                    <div className="mt-0.5 text-xs text-muted-foreground"><UiText namespace="bookAnalysis" messageKey="chapterNumber" values={{value1: (arc.chapterIndex + 1)}} /></div>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          </section>
                        ) : null}
                        {character.scenes.length > 0 ? (
                          <section>
                            <div className="mb-3 font-medium text-foreground">{uiI18n.t("keyScenes", {ns: "bookAnalysis"})}</div>
                            <div className="flex flex-wrap gap-2">
                              {character.scenes.map((scene) => (
                                <div key={scene.id} className="rounded-xl bg-background/80 px-3 py-2">
                                  <div className="leading-5 text-foreground">{scene.sceneLabel}</div>
                                  {scene.sceneType ? (
                                    <div className="mt-0.5 text-[11px] text-muted-foreground">{scene.sceneType}</div>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          </section>
                        ) : null}
                      </div>
                    ) : null}

                    <details className="group mt-5 border-t border-border/40 pt-4">
                      <summary className="flex cursor-pointer list-none items-center justify-between marker:hidden [&::-webkit-details-marker]:hidden">
                        <span className="font-medium text-foreground">{uiI18n.t("appearanceAndVisuals", {ns: "bookAnalysis"})}</span>
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <span className="group-open:hidden">{uiI18n.t("expand", {ns: "bookAnalysis"})}</span>
                          <span className="hidden group-open:inline">{uiI18n.t("collapse", {ns: "bookAnalysis"})}</span>
                          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
                        </span>
                      </summary>
                      <BookAnalysisCharacterAppearancePanel
                        analysisId={analysisId}
                        character={character}
                        disabled={disabled}
                      />
                      <BookAnalysisCharacterImagePanel
                        analysisId={analysisId}
                        character={character}
                        disabled={disabled}
                      />
                    </details>
                  </>
                )}
              </article>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
