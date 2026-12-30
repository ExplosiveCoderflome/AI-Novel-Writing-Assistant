import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { formatNumber } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { createUiMessageError, presentErrorMessage } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { TitleFactorySuggestion } from "@ai-novel/shared/types/title";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Settings2, Sparkles } from "lucide-react";
import { flattenGenreTreeOptions, type GenreTreeNode } from "@/api/genre";
import { generateNovelTitles, updateNovel, type NovelListResponse } from "@/api/novel";
import { createTitleLibraryEntry, generateTitleIdeas } from "@/api/title";
import { queryKeys } from "@/api/queryKeys";
import LLMSelector from "@/components/common/LLMSelector";
import SelectControl from "@/components/common/SelectControl";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { useLLMStore } from "@/store/llmStore";
import TitleSuggestionList from "./TitleSuggestionList";

interface TitleFactoryPanelProps {
  genreTree: GenreTreeNode[];
  novels: NovelListResponse["items"];
  libraryPanel?: ReactNode;
  libraryCount?: number | null;
  externalReference?: { title: string; nonce: number } | null;
}

type FactoryMode = "novel" | "brief" | "adapt";
type RightPaneView = "library" | "candidates";

const MODE_COPY: Record<FactoryMode, { title: string; description: string }> = {
  novel: {
    get title() { return uiI18n.t("presentation.fromANovel", { ns: "titles" }); },
    get description() { return uiI18n.t("presentation.useSavedNovelDetailsToGenerateCandidatesTailoredTo", { ns: "titles" }); },
  },
  brief: {
    get title() { return uiI18n.t("presentation.freeWorkshop", { ns: "titles" }); },
    get description() { return uiI18n.t("presentation.describeAGenreProtagonistOrCentralConflictToExplore", { ns: "titles" }); },
  },
  adapt: {
    get title() { return uiI18n.t("presentation.fromAReference", { ns: "titles" }); },
    get description() { return uiI18n.t("presentation.useAReferenceTitleSRhythmAndStructureTo", { ns: "titles" }); },
  },
};

const selectTriggerClassName = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const textareaClassName = "w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm leading-6 text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

function sortSuggestions<T extends { clickRate: number }>(items: T[]): T[] {
  return [...items].sort((left, right) => right.clickRate - left.clickRate);
}

export default function TitleFactoryPanel({
  genreTree,
  novels,
  libraryPanel,
  libraryCount = null,
  externalReference = null,
}: TitleFactoryPanelProps) {
  const { t } = useUiTranslation("titles");
  const llm = useLLMStore();
  const queryClient = useQueryClient();
  const genreOptions = useMemo(() => flattenGenreTreeOptions(genreTree), [genreTree]);
  const [mode, setMode] = useState<FactoryMode>("novel");
  const [selectedNovelId, setSelectedNovelId] = useState("");
  const [brief, setBrief] = useState("");
  const [referenceTitle, setReferenceTitle] = useState("");
  const [genreId, setGenreId] = useState("");
  const [count, setCount] = useState(10);
  const [selectedTitle, setSelectedTitle] = useState("");
  const [titleStyle, setTitleStyle] = useState("");
  const [titleAvoid, setTitleAvoid] = useState("");
  const [rename, setRename] = useState<{ id: string; previous: string; title: string } | null>(null);
  const scope = JSON.stringify([mode, mode === "novel" ? selectedNovelId : null]);
  const [showModelSettings, setShowModelSettings] = useState(false);
  const [rightView, setRightView] = useState<RightPaneView>(libraryPanel ? "library" : "candidates");

  const selectedNovel = useMemo(
    () => novels.find((item) => item.id === selectedNovelId) ?? null,
    [novels, selectedNovelId],
  );

  const generateMutation = useMutation({
    mutationFn: async () => {
      const resolvedGenreId = mode === "novel" ? selectedNovel?.genre?.id ?? null : genreId || null;
      const description = mode === "novel"
        ? `来源项目：${selectedNovel?.title ?? "未命名项目"}`
        : mode === "adapt"
          ? `参考标题：${referenceTitle.trim()}`
          : brief.trim().slice(0, 400);
      const keywords = mode === "novel"
        ? selectedNovel?.title ?? null
        : mode === "adapt"
          ? `改编灵感 / ${referenceTitle.trim()}`
          : brief.trim().slice(0, 160);
      const source = { description: description || null, keywords, genreId: resolvedGenreId };
      const preferences = { titleStyle: titleStyle.trim() || undefined, titleAvoid: titleAvoid.trim() || undefined };
      if (mode === "novel") {
        if (!selectedNovelId) {
          throw createUiMessageError({ key: "titles:presentation.selectNovelFirst" });
        }
        const response = await generateNovelTitles(selectedNovelId, {
          ...preferences,
          provider: llm.provider,
          model: llm.model,
          temperature: llm.temperature,
          count,
          maxTokens: llm.maxTokens,
        });
        return { scope, source, rows: sortSuggestions(response.data?.titles ?? []) };
      }

      const response = await generateTitleIdeas({
        ...preferences,
        mode,
        brief,
        referenceTitle,
        genreId: genreId || null,
        count,
        provider: llm.provider,
        model: llm.model,
        temperature: llm.temperature,
        maxTokens: llm.maxTokens,
      });
      return { scope, source, rows: sortSuggestions(response.data?.titles ?? []) };
    },
  });

  useEffect(() => {
    if (!externalReference) return;
    generateMutation.reset();
    setSelectedTitle("");
    setMode("adapt");
    setReferenceTitle(externalReference.title);
  }, [externalReference]);

  // Per-request callbacks detach on reset, including when switching away and back.
  const handleGenerate = () => {
    setRightView("candidates");
    generateMutation.mutate(undefined, {
      onSuccess: ({ scope: requestScope, rows: next }) => {
        if (requestScope !== scope) return;
        setSelectedTitle(next[0]?.title ?? "");
        setRightView("candidates");
        toast.success(uiI18n.t("presentation.generatedCount", { ns: "titles", count: next.length, quantity: formatNumber(next.length) }));
      },
    });
  };

  // A response arriving after a switch must never be adopted for another book.
  const suggestions = generateMutation.data?.scope === scope ? generateMutation.data.rows : [];
  const renameMutation = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => updateNovel(id, { title }),
    onSuccess: async (_, target) => {
      setSelectedTitle(target.title);
      setRename(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.all });
      toast.success(t("renamed"));
    },
  });

  const saveMutation = useMutation({
    mutationFn: (suggestion: TitleFactorySuggestion) => {
      const source = generateMutation.data?.source;
      if (!source) throw new Error("Missing title generation source");
      return createTitleLibraryEntry({
        title: suggestion.title,
        clickRate: suggestion.clickRate,
        ...source,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.titles.all });
      toast.success(uiI18n.t("presentation.titleSavedToTheLibrary", { ns: "titles" }));
    },
  });

  const handleCopy = async (suggestion: TitleFactorySuggestion) => {
    await navigator.clipboard.writeText(suggestion.title);
    setSelectedTitle(suggestion.title);
    toast.success(uiI18n.t("presentation.titleCopiedToTheClipboard", { ns: "titles" }));
  };

  const handlePrimaryAction = (suggestion: TitleFactorySuggestion) => {
    if (mode !== "novel") return void handleCopy(suggestion);
    if (!selectedNovel) return;
    renameMutation.reset();
    setRename({ id: selectedNovel.id, previous: selectedNovel.title, title: suggestion.title });
  };

  const modeCopy = MODE_COPY[mode];
  const showingLibrary = Boolean(libraryPanel) && rightView === "library";

  const setupPane = (
    <Tabs
      value={mode}
      onValueChange={(value) => {
        generateMutation.reset();
        setSelectedTitle("");
        setMode(value as FactoryMode);
        setTitleStyle("");
        setTitleAvoid("");
        if (libraryPanel) {
          setRightView("library");
        }
      }}
      className="flex min-h-0 flex-col rounded-lg bg-muted/[0.28] p-4 sm:p-5 lg:overflow-y-auto"
    >
      <div className="space-y-2.5">
        <TabsList className="grid h-9 w-full grid-cols-3 rounded-lg bg-muted/75 p-1">
          <TabsTrigger value="novel" className="rounded-md text-xs font-medium">
            {uiI18n.t("fromANovel", { ns: "titles" })}
          </TabsTrigger>
          <TabsTrigger value="brief" className="rounded-md text-xs font-medium">
            {uiI18n.t("freeWorkshop", { ns: "titles" })}
          </TabsTrigger>
          <TabsTrigger value="adapt" className="rounded-md text-xs font-medium">
            {uiI18n.t("fromAReference", { ns: "titles" })}
          </TabsTrigger>
        </TabsList>
        <p className="text-xs leading-5 text-muted-foreground">{modeCopy.description}</p>
      </div>

      <div className="mt-5 space-y-4">
        <TabsContent value="novel" className="mt-0 space-y-2">
          <label htmlFor="title-factory-novel" className="block text-sm font-medium text-foreground">
            {uiI18n.t("whichNovelNeedsATitle", { ns: "titles" })}
          </label>
          <SelectControl
            id="title-factory-novel"
            className={selectTriggerClassName}
            value={selectedNovelId}
            onChange={(event) => {
              generateMutation.reset();
              setSelectedTitle("");
              setSelectedNovelId(event.target.value);
              setTitleStyle("");
              setTitleAvoid("");
              if (libraryPanel) {
                setRightView("library");
              }
            }}
          >
            <option value="">{uiI18n.t("chooseAProject", { ns: "titles" })}</option>
            {novels.map((novel) => (
              <option key={novel.id} value={novel.id}>
                {novel.title}
              </option>
            ))}
          </SelectControl>
          <p className="text-xs leading-5 text-muted-foreground">
            {uiI18n.t("worksBestWithASavedDescriptionAndGenreCandidates", { ns: "titles" })}
          </p>
        </TabsContent>

        <TabsContent value="brief" className="mt-0 space-y-4">
          <div className="space-y-2">
            <label htmlFor="title-factory-brief" className="block text-sm font-medium text-foreground">
              {uiI18n.t("creativeBrief", { ns: "titles" })}
            </label>
            <textarea
              id="title-factory-brief"
              className={`${textareaClassName} min-h-[144px]`}
              value={brief}
              onChange={(event) => setBrief(event.target.value)}
              placeholder={uiI18n.t("describeTheGenreProtagonistConflictStyleAndReaderExpectations", { ns: "titles" })}
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="title-factory-genre" className="block text-sm font-medium text-foreground">
              {uiI18n.t("genreFilter", { ns: "titles" })}
            </label>
            <SelectControl
              id="title-factory-genre"
              className={selectTriggerClassName}
              value={genreId}
              onChange={(event) => setGenreId(event.target.value)}
            >
              <option value="">{uiI18n.t("anyGenre", { ns: "titles" })}</option>
              {genreOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.path}
                </option>
              ))}
            </SelectControl>
            <p className="text-xs leading-5 text-muted-foreground">
              {uiI18n.t("leaveThisBlankIfYouAreUnsureTheModel", { ns: "titles" })}
            </p>
          </div>
        </TabsContent>

        <TabsContent value="adapt" className="mt-0 space-y-4">
          <div className="space-y-2">
            <label htmlFor="title-factory-reference" className="block text-sm font-medium text-foreground">
              {uiI18n.t("referenceTitle", { ns: "titles" })}
            </label>
            <Input
              id="title-factory-reference"
              value={referenceTitle}
              onChange={(event) => setReferenceTitle(event.target.value)}
              placeholder={uiI18n.t("forExampleScavengingPowerInTheWasteland", { ns: "titles" })}
              className="h-9 bg-background"
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="title-factory-adapt-genre" className="block text-sm font-medium text-foreground">
              {uiI18n.t("genreFilter", { ns: "titles" })}
            </label>
            <SelectControl
              id="title-factory-adapt-genre"
              className={selectTriggerClassName}
              value={genreId}
              onChange={(event) => setGenreId(event.target.value)}
            >
              <option value="">{uiI18n.t("anyGenre", { ns: "titles" })}</option>
              {genreOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.path}
                </option>
              ))}
            </SelectControl>
          </div>
          <div className="space-y-2">
            <label htmlFor="title-factory-adapt-brief" className="block text-sm font-medium text-foreground">
              {uiI18n.t("storyBrief", { ns: "titles" })}
            </label>
            <textarea
              id="title-factory-adapt-brief"
              className={`${textareaClassName} min-h-[112px]`}
              value={brief}
              onChange={(event) => setBrief(event.target.value)}
              placeholder={uiI18n.t("describeYourStorySGenreCharactersAndAppealThe", { ns: "titles" })}
            />
          </div>
        </TabsContent>

        <div className="grid gap-3 border-t border-border/50 pt-4">
          <label className="space-y-1.5 text-sm">
            <span className="block font-medium text-foreground">{t("titleStyle")}</span>
            <Input
              value={titleStyle}
              maxLength={300}
              placeholder={t("styleHint")}
              className="h-9 bg-background"
              onChange={(event) => setTitleStyle(event.target.value)}
            />
          </label>
          <label className="space-y-1.5 text-sm">
            <span className="block font-medium text-foreground">{t("titleAvoid")}</span>
            <Input
              value={titleAvoid}
              maxLength={500}
              placeholder={t("avoidHint")}
              className="h-9 bg-background"
              onChange={(event) => setTitleAvoid(event.target.value)}
            />
          </label>
        </div>

        <div className="space-y-3 border-t border-border/50 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm">
              <span className="font-medium text-foreground">{uiI18n.t("count", { ns: "titles" })}</span>
              <Input
                type="number"
                min={3}
                max={24}
                step={1}
                value={count}
                onChange={(event) => setCount(Number(event.target.value) || 10)}
                className="h-9 w-20 bg-background tabular-nums"
              />
            </label>
            <Button
              type="button"
              className="h-9 gap-1.5 px-5"
              onClick={handleGenerate}
              disabled={generateMutation.isPending}
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {generateMutation.isPending
                ? uiI18n.t("generatingStatus_51d362", { ns: "titles" })
                : uiI18n.t("generateTitles", { ns: "titles" })}
            </Button>
          </div>

          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
            onClick={() => setShowModelSettings((value) => !value)}
          >
            <Settings2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span><UiText namespace="titles" messageKey="model" values={{ provider: llm.provider, model: llm.model }} /></span>
          </button>

          {showModelSettings ? (
            <div className="border-t border-border/50 pt-3">
              <LLMSelector showParameters showBadge={false} />
            </div>
          ) : null}

          {generateMutation.error ? (
            <div
              role="alert"
              className="rounded-md border border-destructive/25 bg-destructive/[0.06] px-3 py-2.5 text-sm text-destructive"
            >
              {generateMutation.error instanceof Error
                ? presentErrorMessage(generateMutation.error)
                : uiI18n.t("couldNotGenerateTitlesPleaseTryAgain", { ns: "titles" })}
            </div>
          ) : null}
        </div>
      </div>
    </Tabs>
  );

  const resultsPane = (
    <section className="flex min-h-0 min-w-0 flex-col gap-4 lg:overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
        {libraryPanel ? (
          <div role="tablist" aria-label={t("titleWorkshop")} className="flex items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={showingLibrary}
              onClick={() => setRightView("library")}
              className={`relative inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors ${
                showingLibrary
                  ? "bg-muted/70 font-semibold text-foreground"
                  : "font-medium text-muted-foreground hover:bg-muted/40 hover:text-foreground"
              }`}
            >
              <span>{t("titleLibrary")}</span>
              {typeof libraryCount === "number" ? (
                <span className="rounded bg-background/80 px-1.5 py-0.5 text-xs font-normal tabular-nums text-muted-foreground">
                  {formatNumber(libraryCount)}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!showingLibrary}
              onClick={() => setRightView("candidates")}
              className={`relative inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors ${
                !showingLibrary
                  ? "bg-muted/70 font-semibold text-foreground"
                  : "font-medium text-muted-foreground hover:bg-muted/40 hover:text-foreground"
              }`}
            >
              <span>{t("currentCandidates")}</span>
              {suggestions.length > 0 ? (
                <span className="rounded bg-primary/15 px-1.5 py-0.5 text-xs font-medium tabular-nums text-primary">
                  {formatNumber(suggestions.length)}
                </span>
              ) : null}
            </button>
          </div>
        ) : (
          <h2 className="text-base font-semibold text-foreground">{uiI18n.t("titleCandidates", { ns: "titles" })}</h2>
        )}

        <div className="text-xs text-muted-foreground">
          {showingLibrary ? null : generateMutation.isPending ? (
            t("generatingCandidatesHint")
          ) : suggestions.length > 0 ? (
            uiI18n.t("presentation.candidateCount", { ns: "titles", count: suggestions.length, quantity: formatNumber(suggestions.length) })
          ) : (
            uiI18n.t("generatedResultsWillAppearHere", { ns: "titles" })
          )}
        </div>
      </div>

      {showingLibrary ? (
        libraryPanel
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:overflow-y-auto lg:pr-1">
          <TitleSuggestionList
            layout="grid"
            suggestions={suggestions}
            selectedTitle={selectedTitle}
            primaryActionLabel={mode === "novel" ? t("applyTitle") : t("presentation.copyTitle")}
            primaryActionKind={mode === "novel" ? "custom" : "copy"}
            onPrimaryAction={handlePrimaryAction}
            onCopy={handleCopy}
            onSave={(suggestion) => saveMutation.mutate(suggestion)}
            savingTitle={saveMutation.isPending ? saveMutation.variables?.title ?? "" : ""}
            emptyMessage={uiI18n.t("presentation.readyToGenerate", { ns: "titles", mode: modeCopy.title })}
          />
        </div>
      )}
    </section>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <WorkspaceColumns
        layoutId="title-studio-factory"
        className="grid min-h-0 flex-1 items-stretch gap-6 lg:overflow-hidden lg:workspace-split"
        gap={24}
        minCenter={420}
        left={{ label: t("resizeSplitLabel"), initial: "420px", min: 340 }}
      >
        {setupPane}
        {resultsPane}
      </WorkspaceColumns>

      <Dialog
        open={Boolean(rename)}
        onOpenChange={(open) => {
          if (!open && !renameMutation.isPending) setRename(null);
        }}
      >
        <AppDialogContent
          title={t("confirmRename")}
          className="max-w-md"
          description={t("renameScope")}
          footer={(
            <>
              <Button variant="outline" disabled={renameMutation.isPending} onClick={() => setRename(null)}>
                {t("cancelRename")}
              </Button>
              <Button disabled={!rename || renameMutation.isPending} onClick={() => rename && renameMutation.mutate(rename)}>
                {t("applyTitle")}
              </Button>
            </>
          )}
        >
          {rename ? <p className="break-words">{t("renameChange", { previous: rename.previous, title: rename.title })}</p> : null}
          {renameMutation.error ? <p role="alert" className="text-destructive">{presentErrorMessage(renameMutation.error)}</p> : null}
        </AppDialogContent>
      </Dialog>
    </div>
  );
}
