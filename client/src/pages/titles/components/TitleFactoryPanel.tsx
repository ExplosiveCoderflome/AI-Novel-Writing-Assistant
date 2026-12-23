import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { formatNumber } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { createUiMessageError, presentErrorMessage } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import type { TitleFactorySuggestion } from "@ai-novel/shared/types/title";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Settings2, Sparkles } from "lucide-react";
import { flattenGenreTreeOptions, type GenreTreeNode } from "@/api/genre";
import { generateNovelTitles, updateNovel, type NovelListResponse } from "@/api/novel";
import { createTitleLibraryEntry } from "@/api/title";
import { queryKeys } from "@/api/queryKeys";
import { generateTitleIdeas } from "@/api/title";
import LLMSelector from "@/components/common/LLMSelector";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { useLLMStore } from "@/store/llmStore";
import TitleSuggestionList from "./TitleSuggestionList";
import SelectControl from "@/components/common/SelectControl";

interface TitleFactoryPanelProps {
  genreTree: GenreTreeNode[];
  novels: NovelListResponse["items"];
}

type FactoryMode = "novel" | "brief" | "adapt";

const MODE_COPY: Record<FactoryMode, { title: string; description: string }> = {
  novel: {
    get title(){return uiI18n.t("presentation.fromANovel", {ns: "titles"});},
    get description(){return uiI18n.t("presentation.useSavedNovelDetailsToGenerateCandidatesTailoredTo", {ns: "titles"});},
  },
  brief: {
    get title(){return uiI18n.t("presentation.freeWorkshop", {ns: "titles"});},
    get description(){return uiI18n.t("presentation.describeAGenreProtagonistOrCentralConflictToExplore", {ns: "titles"});},
  },
  adapt: {
    get title(){return uiI18n.t("presentation.fromAReference", {ns: "titles"});},
    get description(){return uiI18n.t("presentation.useAReferenceTitleSRhythmAndStructureTo", {ns: "titles"});},
  },
};

const controlClassName = "w-full rounded-xl border-0 bg-background/85 px-3 py-2.5 text-sm outline-none shadow-sm ring-1 ring-border/45 transition hover:bg-background focus:bg-background focus:ring-2 focus:ring-primary/25";
const inputClassName = "h-10 rounded-xl border-0 bg-background/85 shadow-sm ring-1 ring-border/45 transition hover:bg-background focus-visible:ring-primary/25";
const textareaClassName = `${controlClassName} resize-y leading-6`;

function sortSuggestions<T extends { clickRate: number }>(items: T[]): T[] {
  return [...items].sort((left, right) => right.clickRate - left.clickRate);
}

export default function TitleFactoryPanel({ genreTree, novels }: TitleFactoryPanelProps) {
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
          throw createUiMessageError({key: "titles:presentation.selectNovelFirst"});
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

  // Per-request callbacks detach on reset, including when switching away and back.
  const handleGenerate = () => generateMutation.mutate(undefined, {
    onSuccess: ({ scope: requestScope, rows: next }) => {
      if (requestScope !== scope) return;
      setSelectedTitle(next[0]?.title ?? "");
      toast.success(uiI18n.t("presentation.generatedCount",{ns:"titles",count:next.length,quantity:formatNumber(next.length)}));
    },
  });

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
      toast.success(uiI18n.t("presentation.titleSavedToTheLibrary", {ns: "titles"}));
    },
  });

  const handleCopy = async (suggestion: TitleFactorySuggestion) => {
    await navigator.clipboard.writeText(suggestion.title);
    setSelectedTitle(suggestion.title);
    toast.success(uiI18n.t("presentation.titleCopiedToTheClipboard", {ns: "titles"}));
  };

  const handlePrimaryAction = (suggestion: TitleFactorySuggestion) => {
    if (mode !== "novel") return void handleCopy(suggestion);
    if (!selectedNovel) return;
    renameMutation.reset();
    setRename({ id: selectedNovel.id, previous: selectedNovel.title, title: suggestion.title });
  };

  const modeCopy = MODE_COPY[mode];

  return (
    <div className="space-y-6">
      <Tabs value={mode} onValueChange={(value) => {
        generateMutation.reset();
        setSelectedTitle("");
        setMode(value as FactoryMode);
        setTitleStyle("");
        setTitleAvoid("");
      }}>
        <section className="rounded-3xl bg-muted/[0.18] p-4 sm:p-6">
          <div className="mx-auto max-w-3xl">
            <TabsList className="grid h-11 w-full grid-cols-3 rounded-full bg-background/70 p-1 shadow-sm">
              <TabsTrigger value="novel" className="rounded-full">{uiI18n.t("fromANovel", {ns: "titles"})}</TabsTrigger>
              <TabsTrigger value="brief" className="rounded-full">{uiI18n.t("freeWorkshop", {ns: "titles"})}</TabsTrigger>
              <TabsTrigger value="adapt" className="rounded-full">{uiI18n.t("fromAReference", {ns: "titles"})}</TabsTrigger>
            </TabsList>
            <p className="mt-3 text-center text-sm leading-6 text-muted-foreground">{modeCopy.description}</p>
          </div>

          <div className="mx-auto mt-6 max-w-4xl">
            <TabsContent value="novel" className="mt-0 space-y-3">
              <div className="space-y-2">
                <label htmlFor="title-factory-novel" className="text-sm font-medium text-foreground">{uiI18n.t("whichNovelNeedsATitle", {ns: "titles"})}</label>
                <SelectControl
                  id="title-factory-novel"
                  className={controlClassName}
                  value={selectedNovelId}
                  onChange={(event) => {
                    generateMutation.reset();
                    setSelectedTitle("");
                    setSelectedNovelId(event.target.value);
                    setTitleStyle("");
                    setTitleAvoid("");
                  }}
                >
                  <option value="">{uiI18n.t("chooseAProject", {ns: "titles"})}</option>
                  {novels.map((novel) => (
                    <option key={novel.id} value={novel.id}>
                      {novel.title}
                    </option>
                  ))}
                </SelectControl>
              </div>
              <div className="text-xs leading-5 text-muted-foreground">{uiI18n.t("worksBestWithASavedDescriptionAndGenreCandidates", {ns: "titles"})}</div>
            </TabsContent>

            <TabsContent value="brief" className="mt-0 grid gap-4 md:grid-cols-[minmax(0,1fr)_240px]">
              <div className="space-y-3">
                <label htmlFor="title-factory-brief" className="text-sm font-medium text-foreground">{uiI18n.t("creativeBrief", {ns: "titles"})}</label>
                <textarea
                  id="title-factory-brief"
                  className={`${textareaClassName} min-h-[176px]`}
                  value={brief}
                  onChange={(event) => setBrief(event.target.value)}
                  placeholder={uiI18n.t("describeTheGenreProtagonistConflictStyleAndReaderExpectations", {ns: "titles"})}
                />
              </div>
              <div className="space-y-3">
                <label htmlFor="title-factory-genre" className="text-sm font-medium text-foreground">{uiI18n.t("genreFilter", {ns: "titles"})}</label>
                <SelectControl
                  id="title-factory-genre"
                  className={controlClassName}
                  value={genreId}
                  onChange={(event) => setGenreId(event.target.value)}
                >
                  <option value="">{uiI18n.t("anyGenre", {ns: "titles"})}</option>
                  {genreOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.path}
                    </option>
                  ))}
                </SelectControl>
                <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("leaveThisBlankIfYouAreUnsureTheModel", {ns: "titles"})}</p>
              </div>
            </TabsContent>

            <TabsContent value="adapt" className="mt-0 space-y-4">
              <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_240px]">
                <div className="space-y-3">
                  <label htmlFor="title-factory-reference" className="text-sm font-medium text-foreground">{uiI18n.t("referenceTitle", {ns: "titles"})}</label>
                  <Input
                    id="title-factory-reference"
                    value={referenceTitle}
                    onChange={(event) => setReferenceTitle(event.target.value)}
                    placeholder={uiI18n.t("forExampleScavengingPowerInTheWasteland", {ns: "titles"})}
                    className={inputClassName}
                  />
                </div>
                <div className="space-y-3">
                  <label htmlFor="title-factory-adapt-genre" className="text-sm font-medium text-foreground">{uiI18n.t("genreFilter", {ns: "titles"})}</label>
                  <SelectControl
                    id="title-factory-adapt-genre"
                    className={controlClassName}
                    value={genreId}
                    onChange={(event) => setGenreId(event.target.value)}
                  >
                    <option value="">{uiI18n.t("anyGenre", {ns: "titles"})}</option>
                    {genreOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.path}
                      </option>
                    ))}
                  </SelectControl>
                </div>
              </div>
              <div className="space-y-3">
                <label htmlFor="title-factory-adapt-brief" className="text-sm font-medium text-foreground">{uiI18n.t("storyBrief", {ns: "titles"})}</label>
                <textarea
                  id="title-factory-adapt-brief"
                  className={`${textareaClassName} min-h-[132px]`}
                  value={brief}
                  onChange={(event) => setBrief(event.target.value)}
                  placeholder={uiI18n.t("describeYourStorySGenreCharactersAndAppealThe", {ns: "titles"})}
                />
              </div>
            </TabsContent>
          </div>

          <div className="mx-auto mt-4 grid max-w-4xl gap-4 sm:grid-cols-2">
            <label className="space-y-2 text-sm">
              <span>{t("titleStyle")}</span>
              <Input value={titleStyle} maxLength={300} placeholder={t("styleHint")}
                onChange={event => setTitleStyle(event.target.value)} />
            </label>
            <label className="space-y-2 text-sm">
              <span>{t("titleAvoid")}</span>
              <Input value={titleAvoid} maxLength={500} placeholder={t("avoidHint")}
                onChange={event => setTitleAvoid(event.target.value)} />
            </label>
          </div>

          <div className="mx-auto mt-6 flex max-w-4xl flex-col gap-3 border-t border-border/40 pt-4 lg:flex-row lg:items-center lg:justify-between">
            <button
              type="button"
              className="inline-flex items-center gap-2 text-left text-xs text-muted-foreground transition hover:text-foreground"
              onClick={() => setShowModelSettings((value) => !value)}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span><UiText namespace="titles" messageKey="model" values={{provider: (llm.provider), model: (llm.model)}} /></span>
            </button>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
              <label className="flex items-center gap-2 text-sm">
                <span className="font-medium text-foreground">{uiI18n.t("count", {ns: "titles"})}</span>
                <Input
                  type="number"
                  min={3}
                  max={24}
                  step={1}
                  value={count}
                  onChange={(event) => setCount(Number(event.target.value) || 10)}
                  className={`${inputClassName} w-20`}
                />
              </label>
              <Button
                type="button"
                className="h-10 gap-2 rounded-full px-6"
                onClick={handleGenerate}
                disabled={generateMutation.isPending}
              >
                <Sparkles className="h-4 w-4" />
                {generateMutation.isPending ? uiI18n.t("generatingStatus_51d362", {ns: "titles"}) : uiI18n.t("generateTitles", {ns: "titles"})}
              </Button>
            </div>
          </div>

          {showModelSettings ? (
            <div className="mx-auto mt-4 max-w-4xl border-t border-border/40 pt-4">
              <LLMSelector showParameters showBadge={false} />
            </div>
          ) : null}
          {generateMutation.error ? (
            <div className="mx-auto mt-4 max-w-4xl rounded-xl bg-destructive/[0.055] px-4 py-3 text-sm text-destructive">
              {generateMutation.error instanceof Error ? presentErrorMessage(generateMutation.error) : uiI18n.t("couldNotGenerateTitlesPleaseTryAgain", {ns: "titles"})}
            </div>
          ) : null}
        </section>
      </Tabs>

      <section className="space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <h3 className="text-base font-semibold text-foreground">{uiI18n.t("titleCandidates", {ns: "titles"})}</h3>
          <div className="text-xs text-muted-foreground">
            {suggestions.length > 0 ? uiI18n.t("presentation.candidateCount",{ns:"titles",count:suggestions.length,quantity:formatNumber(suggestions.length)}) : uiI18n.t("generatedResultsWillAppearHere", {ns: "titles"})}
          </div>
        </div>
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
          emptyMessage={uiI18n.t("presentation.readyToGenerate",{ns:"titles",mode:modeCopy.title})}
        />
      </section>
      <Dialog open={Boolean(rename)} onOpenChange={open => {
        if (!open && !renameMutation.isPending) setRename(null);
      }}>
        <AppDialogContent title={t("confirmRename")} className="max-w-md"
          description={t("renameScope")}
          footer={<>
            <Button variant="outline" disabled={renameMutation.isPending} onClick={() => setRename(null)}>
              {t("cancelRename")}
            </Button>
            <Button disabled={!rename || renameMutation.isPending} onClick={() => rename && renameMutation.mutate(rename)}>
              {t("applyTitle")}
            </Button>
          </>}>
          {rename && <p className="break-words">{t("renameChange", { previous: rename.previous, title: rename.title })}</p>}
          {renameMutation.error && <p role="alert" className="text-destructive">{presentErrorMessage(renameMutation.error)}</p>}
        </AppDialogContent>
      </Dialog>
    </div>
  );
}
