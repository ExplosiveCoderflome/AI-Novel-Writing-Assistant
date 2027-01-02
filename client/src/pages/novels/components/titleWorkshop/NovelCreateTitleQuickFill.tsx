import { formatNumber, createUiMessageError } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TitleFactorySuggestion, TitleLibraryEntry } from "@ai-novel/shared/types/title";
import type { NovelBasicFormState } from "../../novelBasicInfo.shared";
import { buildGenerationBrief } from "./generation";
import {
  buildTitleLibraryListKey,
  createTitleLibraryEntry,
  generateTitleIdeas,
  listTitleLibrary,
} from "@/api/title";
import { queryKeys } from "@/api/queryKeys";
import AiButton from "@/components/common/AiButton";
import { ActiveRouteModelPill } from "@/pages/settings/models";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { useLLMStore } from "@/store/llmStore";
import TitleSuggestionList from "@/pages/titles/components/TitleSuggestionList";
import { getClickRateBadgeClass, truncateText } from "@/pages/titles/titleStudio.shared";

interface NovelCreateTitleQuickFillProps {
  basicForm: NovelBasicFormState;
  onApplyTitle: (title: string) => void;
}

const DEFAULT_TITLE_COUNT = 8;
const TITLE_LIBRARY_PAGE_SIZE = 8;

function sortSuggestions(items: TitleFactorySuggestion[]): TitleFactorySuggestion[] {
  return [...items].sort((left, right) => right.clickRate - left.clickRate);
}

function renderLibraryDescription(entry: TitleLibraryEntry): string {
  if (entry.description?.trim()) {
    return truncateText(entry.description, 100);
  }
  if (entry.keywords?.trim()) {
    return uiI18n.t("presentation.keywords", {ns:"novelTitleWorkshop",keywords:truncateText(entry.keywords,80)});
  }
  return uiI18n.t("presentation.aSavedTitleYouCanUseInTheCreation", {ns: "novelTitleWorkshop"});
}

function joinKeywords(...values: Array<string | null | undefined>): string | null {
  const next = values
    .map((value) => value?.trim() ?? "")
    .filter(Boolean)
    .join(" / ")
    .slice(0, 160);
  return next || null;
}

export default function NovelCreateTitleQuickFill({
  basicForm,
  onApplyTitle,
}: NovelCreateTitleQuickFillProps) {
  useUiTranslation("novelTitleWorkshop");
  const llm = useLLMStore();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"generate" | "library">("generate");
  const [count, setCount] = useState(DEFAULT_TITLE_COUNT);
  const [search, setSearch] = useState("");
  const [manualBrief, setManualBrief] = useState("");
  const [referenceTitle, setReferenceTitle] = useState("");
  const [suggestions, setSuggestions] = useState<TitleFactorySuggestion[]>([]);

  const autoBrief = useMemo(() => buildGenerationBrief(basicForm), [basicForm]);
  const resolvedBrief = useMemo(
    () => [autoBrief, manualBrief.trim() ? `额外补充：${manualBrief.trim()}` : ""].filter(Boolean).join("\n"),
    [autoBrief, manualBrief],
  );
  const generationMode = referenceTitle.trim() ? "adapt" : "brief";
  const hasGenerationContext = Boolean(resolvedBrief.trim() || referenceTitle.trim());

  const titleLibraryParams = useMemo(
    () => ({
      page: 1,
      pageSize: TITLE_LIBRARY_PAGE_SIZE,
      search: search.trim() || undefined,
      genreId: basicForm.genreId || undefined,
      sort: "clickRate" as const,
    }),
    [basicForm.genreId, search],
  );
  const titleLibraryParamsKey = useMemo(
    () => buildTitleLibraryListKey(titleLibraryParams),
    [titleLibraryParams],
  );

  const libraryQuery = useQuery({
    queryKey: queryKeys.titles.list(titleLibraryParamsKey),
    queryFn: () => listTitleLibrary(titleLibraryParams),
    staleTime: 60 * 1000,
  });

  const generateMutation = useMutation({
    mutationFn: async () => {
      if (!hasGenerationContext) {
        throw createUiMessageError({key:"novelTitleWorkshop:presentation.briefRequired"});
      }
      const response = await generateTitleIdeas({
        writingLanguage: basicForm.writingLanguage,
        mode: generationMode,
        brief: resolvedBrief || undefined,
        referenceTitle: referenceTitle.trim() || undefined,
        genreId: basicForm.genreId || null,
        count: Math.min(24, Math.max(3, Math.floor(count) || DEFAULT_TITLE_COUNT)),
        provider: llm.provider,
        model: llm.model,
        temperature: llm.temperature,
        maxTokens: llm.maxTokens,
      });
      return response.data?.titles ?? [];
    },
    onSuccess: (rows) => {
      const next = sortSuggestions(rows);
      setSuggestions(next);
      toast.success(uiI18n.t("presentation.generatedTitles", {ns:"novelTitleWorkshop",count:next.length,quantity:formatNumber(next.length)}));
    },
  });

  const saveMutation = useMutation({
    mutationFn: (suggestion: TitleFactorySuggestion) => createTitleLibraryEntry({
      title: suggestion.title,
      description: basicForm.description.trim().slice(0, 400) || manualBrief.trim().slice(0, 400) || null,
      clickRate: suggestion.clickRate,
      keywords: joinKeywords(basicForm.title, referenceTitle, basicForm.styleTone),
      genreId: basicForm.genreId || null,
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.titles.all });
      toast.success(uiI18n.t("presentation.titleAddedToTheLibrary", {ns: "novelTitleWorkshop"}));
    },
  });

  const handleApplyTitle = (title: string, source: "generated" | "library") => {
    onApplyTitle(title);
    setOpen(false);
    toast.success(source === "generated" ? uiI18n.t("presentation.titleIdeaAddedToTheCreationForm", {ns: "novelTitleWorkshop"}) : uiI18n.t("presentation.savedTitleAddedToTheCreationForm", {ns: "novelTitleWorkshop"}));
  };

  const handleCopySuggestion = async (suggestion: TitleFactorySuggestion) => {
    await navigator.clipboard.writeText(suggestion.title);
    toast.success(uiI18n.t("presentation.titleCopiedToTheClipboard", {ns: "novelTitleWorkshop"}));
  };

  return (
    <>
      <div className="flex items-center justify-end">
        <AiButton type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>{uiI18n.t("quickTitleSelection", {ns: "novelTitleWorkshop"})}</AiButton>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{uiI18n.t("quickTitleSelection", {ns: "novelTitleWorkshop"})}</DialogTitle>
            <DialogDescription>{uiI18n.t("generateTitleIdeasOrChooseASavedTitleTo", {ns: "novelTitleWorkshop"})}</DialogDescription>
          </DialogHeader>

          <Tabs
            value={mode}
            onValueChange={(value) => setMode(value as "generate" | "library")}
            className="space-y-4"
          >
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="generate">{uiI18n.t("quickGeneration", {ns: "novelTitleWorkshop"})}</TabsTrigger>
              <TabsTrigger value="library">{uiI18n.t("chooseFromLibrary", {ns: "novelTitleWorkshop"})}</TabsTrigger>
            </TabsList>

            <TabsContent value="generate" className="space-y-4">
              <div className="space-y-4">
                <div className="text-xs leading-6 text-muted-foreground">{uiI18n.t("usesTheDescriptionGenreStylePacingAndPointOf", {ns: "novelTitleWorkshop"})}</div>
                <div>
                  <ActiveRouteModelPill taskType="planner" compact />
                </div>

                <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_280px]">
                  <div className="space-y-2">
                    <label
                      htmlFor="novel-create-title-quick-brief"
                      className="text-sm font-medium text-foreground"
                    >{uiI18n.t("additionalTitleBrief", {ns: "novelTitleWorkshop"})}</label>
                    <textarea
                      id="novel-create-title-quick-brief"
                      className="min-h-[132px] w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      value={manualBrief}
                      onChange={(event) => setManualBrief(event.target.value)}
                      placeholder={uiI18n.t("forExampleAnExiledMechanicDiscoversAnAncientMech", {ns: "novelTitleWorkshop"})}
                    />
                    <div className="text-xs leading-6 text-muted-foreground">{uiI18n.t("appliesOnlyToThisGenerationTheCreationFormIs", {ns: "novelTitleWorkshop"})}</div>
                  </div>

                  <div className="space-y-3">
                    <div className="space-y-2">
                      <label
                        htmlFor="novel-create-title-reference"
                        className="text-sm font-medium text-foreground"
                      >{uiI18n.t("referenceTitle", {ns: "novelTitleWorkshop"})}</label>
                      <Input
                        id="novel-create-title-reference"
                        value={referenceTitle}
                        onChange={(event) => setReferenceTitle(event.target.value)}
                        placeholder={uiI18n.t("optionalEnterATitleToGuideTheAdaptation", {ns: "novelTitleWorkshop"})}
                      />
                    </div>
                    <div className="text-xs leading-6 text-muted-foreground">
                      {referenceTitle.trim()
                        ? uiI18n.t("usesTheReferenceTitleSRhythmAndNamingStructure", {ns: "novelTitleWorkshop"})
                        : uiI18n.t("leaveBlankToGenerateFromTheBriefOrEnter", {ns: "novelTitleWorkshop"})}
                    </div>
                  </div>
                </div>

                <div className="border-l border-border/60 pl-3">
                  <div className="text-xs font-medium text-foreground">{uiI18n.t("informationFromTheCreationForm", {ns: "novelTitleWorkshop"})}</div>
                  <div className="mt-2 whitespace-pre-wrap text-xs leading-6 text-muted-foreground">
                    {autoBrief || uiI18n.t("addAGenreSellingPointOrConflictInThe", {ns: "novelTitleWorkshop"})}
                  </div>
                </div>

                <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                  <label className="space-y-2 text-sm">
                    <span className="font-medium text-foreground">{uiI18n.t("numberOfIdeas", {ns: "novelTitleWorkshop"})}</span>
                    <Input
                      type="number"
                      min={3}
                      max={24}
                      step={1}
                      value={count}
                      onChange={(event) => setCount(Number(event.target.value) || DEFAULT_TITLE_COUNT)}
                      className="w-[120px]"
                    />
                  </label>
                  <AiButton
                    type="button"
                    onClick={() => generateMutation.mutate()}
                    disabled={generateMutation.isPending || !hasGenerationContext}
                  >
                    {generateMutation.isPending ? uiI18n.t("generatingStatus_51d362", {ns: "novelTitleWorkshop"}) : uiI18n.t("generateTitleIdeas", {ns: "novelTitleWorkshop"})}
                  </AiButton>
                </div>

                {!hasGenerationContext ? (
                  <div className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800">{uiI18n.t("addATitleBriefOrReferenceTitleTheDescription", {ns: "novelTitleWorkshop"})}</div>
                ) : null}
              </div>

              <TitleSuggestionList
                suggestions={suggestions}
                selectedTitle={basicForm.title}
                primaryActionLabel={uiI18n.t("presentation.useTitle", {ns: "novelTitleWorkshop"})}
                primaryActionKind="custom"
                onPrimaryAction={(suggestion) => handleApplyTitle(suggestion.title, "generated")}
                onCopy={handleCopySuggestion}
                onSave={(suggestion) => saveMutation.mutate(suggestion)}
                savingTitle={saveMutation.isPending ? saveMutation.variables?.title ?? "" : ""}
                emptyMessage={uiI18n.t("presentation.enterAGenreOrSellingPointInTheAdditional", {ns: "novelTitleWorkshop"})}
              />
            </TabsContent>

            <TabsContent value="library" className="space-y-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="space-y-1">
                  <div className="text-sm font-medium text-foreground">{uiI18n.t("chooseASavedTitle", {ns: "novelTitleWorkshop"})}</div>
                  <div className="text-xs leading-6 text-muted-foreground"><>{uiI18n.t(basicForm.genreId ? "presentation.sortedByGenre" : "presentation.sortedByClickRate", {ns:"novelTitleWorkshop"})}</></div>
                </div>
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={uiI18n.t("searchTitleKeywords", {ns: "novelTitleWorkshop"})}
                  className="md:max-w-xs"
                />
              </div>

              {libraryQuery.isLoading ? (
                <div className="py-8 text-center text-sm text-muted-foreground">{uiI18n.t("loadingTitleLibrary", {ns: "novelTitleWorkshop"})}</div>
              ) : (libraryQuery.data?.data?.items ?? []).length === 0 ? (
                <div className="py-8 text-center text-sm text-muted-foreground">{uiI18n.t("noTitlesMatchTheseFiltersSwitchToQuickGeneration", {ns: "novelTitleWorkshop"})}</div>
              ) : (
                <div className="divide-y divide-border/60">
                  {(libraryQuery.data?.data?.items ?? []).map((entry) => {
                    const isSelected = basicForm.title.trim() === entry.title.trim();
                    return (
                      <div
                        key={entry.id}
                        className={`py-4 transition ${
                          isSelected ? "rounded-lg bg-primary/5 px-3" : ""
                        }`}
                      >
                        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                              {typeof entry.clickRate === "number" ? (
                                <Badge className={getClickRateBadgeClass(entry.clickRate)}><UiText namespace="novelTitleWorkshop" messageKey="estimated" values={{clickRate: formatNumber(entry.clickRate)}} /></Badge>
                              ) : null}
                              {typeof entry.usedCount === "number" ? (
                                <Badge variant="secondary"><>{uiI18n.t("presentation.useCount", {ns:"novelTitleWorkshop",count:entry.usedCount,quantity:formatNumber(entry.usedCount)})}</></Badge>
                              ) : null}
                              {entry.genre?.name ? <Badge variant="outline">{entry.genre.name}</Badge> : null}
                              {isSelected ? <Badge variant="outline">{uiI18n.t("selected", {ns: "novelTitleWorkshop"})}</Badge> : null}
                            </div>
                            <div className="text-lg font-semibold text-foreground">{entry.title}</div>
                            <div className="text-sm leading-6 text-muted-foreground">
                              {renderLibraryDescription(entry)}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <Button type="button" size="sm" onClick={() => handleApplyTitle(entry.title, "library")}>{uiI18n.t("useTitle", {ns: "novelTitleWorkshop"})}</Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </>
  );
}
