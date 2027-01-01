import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  AUTHOR_PREFERENCE_DIMENSIONS,
  type AuthorPreferenceDimension,
  type PersonalAuthorMemoryExportBundle,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import {
  createPersonalAuthorPreference,
  deletePersonalAuthorPreference,
  exportPersonalAuthorMemoryArchive,
  getPersonalAuthorMemory,
  importPersonalAuthorMemoryArchive,
  updatePersonalAuthorMemoryProfile,
  updatePersonalAuthorPreference,
} from "@/api/authorMemory";
import { queryKeys } from "@/api/queryKeys";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { feedbackFromResponse, presentErrorMessage, presentUiFeedback, useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";
import { AuthorMemoryArchiveDialog } from "./AuthorMemoryArchiveDialog";
import { AuthorMemoryLivePreview } from "./AuthorMemoryLivePreview";
import { AuthorMemoryRuleRow, parseTagInput } from "./AuthorMemoryRuleRow";

type RuleScopeFilter = "all" | "universal" | "genre_tagged" | "paused";

const IDENTITY_STARTER_KEYS = [
  "restraint",
  "actionEmotion",
  "causalTwist",
  "subtextDialogue",
  "groundedCharacters",
  "cleanPacing",
] as const;

const RED_LINE_STARTER_KEYS = [
  "forcedMisunderstanding",
  "deusExMachina",
  "preachyMonologue",
  "flatVillain",
] as const;

function triggerTextDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function deriveRuleTitle(statement: string): string {
  const compact = statement.trim().replace(/\s+/g, " ");
  const firstClause = compact.split(/[。！？!?;；\n]/)[0]?.trim() || compact;
  return firstClause.length <= 24 ? firstClause : `${firstClause.slice(0, 23).trim()}…`;
}

export default function AuthorMemoryPage() {
  const { t } = useTranslation(["settingsPages", "directorNext"]);
  const queryClient = useQueryClient();

  const memoryQuery = useQuery({
    queryKey: queryKeys.authorMemory,
    queryFn: getPersonalAuthorMemory,
  });

  const profile = memoryQuery.data?.data;

  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);
  const [writingIdentityDraft, setWritingIdentityDraft] = useState("");
  const [identityDirty, setIdentityDirty] = useState(false);
  const [redLineInput, setRedLineInput] = useState("");

  // Quick-capture conversational rule bar
  const [dimension, setDimension] = useState<AuthorPreferenceDimension>("emotion");
  const [ruleStatement, setRuleStatement] = useState("");
  const [showAdvancedFields, setShowAdvancedFields] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [genreTagsText, setGenreTagsText] = useState("");
  const [rationale, setRationale] = useState("");

  // Subtle filter controls (shown only when useful)
  const [filterDimension, setFilterDimension] = useState<"all" | AuthorPreferenceDimension>("all");
  const [scopeFilter, setScopeFilter] = useState<RuleScopeFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    if (profile && !identityDirty) {
      setWritingIdentityDraft(profile.writingIdentity);
    }
  }, [profile, identityDirty]);

  const invalidateMemory = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.authorMemory }),
      queryClient.invalidateQueries({ queryKey: ["novel-v1-preferences"] }),
    ]);
  };

  const updateProfileMutation = useMutation({
    mutationFn: updatePersonalAuthorMemoryProfile,
    onSuccess: async (response) => {
      if (!response.success) {
        throw new Error(response.error || t("authorMemory.saveError"));
      }
      setIdentityDirty(false);
      await invalidateMemory();
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "settingsPages:authorMemory.profileSaved" })));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("authorMemory.saveError"));
    },
  });

  const createRuleMutation = useMutation({
    mutationFn: () => {
      const statement = ruleStatement.trim();
      const resolvedTitle = customTitle.trim() || deriveRuleTitle(statement);
      return createPersonalAuthorPreference({
        dimension,
        title: resolvedTitle,
        ruleStatement: statement,
        rationale: rationale.trim() || null,
        genreTags: parseTagInput(genreTagsText),
        source: "manual",
      });
    },
    onSuccess: async (response) => {
      if (!response.success) {
        throw new Error(response.error || t("authorMemory.saveError"));
      }
      setRuleStatement("");
      setCustomTitle("");
      setGenreTagsText("");
      setRationale("");
      setShowAdvancedFields(false);
      await invalidateMemory();
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "settingsPages:authorMemory.ruleAdded" })));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("authorMemory.saveError"));
    },
  });

  const updateRuleMutation = useMutation({
    mutationFn: ({ ruleId, patch }: {
      ruleId: string;
      patch: Parameters<typeof updatePersonalAuthorPreference>[1];
    }) => updatePersonalAuthorPreference(ruleId, patch),
    onSuccess: async (response) => {
      if (!response.success) {
        throw new Error(response.error || t("authorMemory.saveError"));
      }
      await invalidateMemory();
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "settingsPages:authorMemory.ruleUpdated" })));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("authorMemory.saveError"));
    },
  });

  const deleteRuleMutation = useMutation({
    mutationFn: deletePersonalAuthorPreference,
    onSuccess: async (response) => {
      if (!response.success) {
        throw new Error(response.error || t("authorMemory.saveError"));
      }
      await invalidateMemory();
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "settingsPages:authorMemory.ruleDeleted" })));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("authorMemory.saveError"));
    },
  });

  const exportMutation = useMutation({
    mutationFn: async (format: "json" | "markdown") => {
      const response = await exportPersonalAuthorMemoryArchive();
      if (!response.success || !response.data) {
        throw new Error(response.error || t("authorMemory.exportError"));
      }
      return { format, data: response.data };
    },
    onSuccess: ({ format, data }) => {
      if (format === "json") {
        triggerTextDownload(
          "author-writing-memory.json",
          `${JSON.stringify(data.bundle, null, 2)}\n`,
          "application/json;charset=utf-8",
        );
      } else {
        triggerTextDownload(
          "author-writing-memory.md",
          data.markdown,
          "text/markdown;charset=utf-8",
        );
      }
      toast.success(t(format === "json" ? "authorMemory.exportedJsonToast" : "authorMemory.exportedMarkdownToast"));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("authorMemory.exportError"));
    },
  });

  const importMutation = useMutation({
    mutationFn: async (payload: { mode: "merge" | "replace"; bundle: PersonalAuthorMemoryExportBundle }) => {
      const response = await importPersonalAuthorMemoryArchive(payload);
      if (!response.success || !response.data) {
        throw new Error(response.error || t("authorMemory.importError"));
      }
      return response;
    },
    onSuccess: async (response) => {
      setIdentityDirty(false);
      await invalidateMemory();
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "settingsPages:authorMemory.imported" })));
    },
  });

  const rules = profile?.rules ?? [];
  const activeRuleCount = rules.filter((item) => item.active).length;

  const filteredRules = useMemo(() => {
    const keyword = searchQuery.trim().toLocaleLowerCase("zh-Hans-CN");
    return rules.filter((rule) => {
      if (filterDimension !== "all" && rule.dimension !== filterDimension) return false;
      if (scopeFilter === "universal" && (!rule.active || rule.genreTags.length > 0)) return false;
      if (scopeFilter === "genre_tagged" && (!rule.active || rule.genreTags.length === 0)) return false;
      if (scopeFilter === "paused" && rule.active) return false;
      if (!keyword) return true;
      return [
        rule.title,
        rule.ruleStatement,
        rule.rationale ?? "",
        ...rule.genreTags,
        rule.sourceNovelTitle ?? "",
      ].some((field) => field.toLocaleLowerCase("zh-Hans-CN").includes(keyword));
    });
  }, [rules, filterDimension, scopeFilter, searchQuery]);

  const isBusy = updateProfileMutation.isPending
    || createRuleMutation.isPending
    || updateRuleMutation.isPending
    || deleteRuleMutation.isPending;

  const appendIdentitySnippet = (snippet: string) => {
    const current = writingIdentityDraft.trim();
    if (current.includes(snippet)) return;
    const separator = current ? (/[。！？.!?]$/.test(current) ? " " : "；") : "";
    const next = `${current}${separator}${snippet}`.slice(0, 1200);
    setWritingIdentityDraft(next);
    setIdentityDirty(true);
  };

  const handleAddRedLine = (rawLine?: string) => {
    const nextLine = (rawLine ?? redLineInput).trim();
    if (!nextLine || !profile) return;
    if (profile.personalRedLines.includes(nextLine)) {
      setRedLineInput("");
      return;
    }
    if (!rawLine) setRedLineInput("");
    updateProfileMutation.mutate({
      personalRedLines: [...profile.personalRedLines, nextLine],
    });
  };

  const handleRemoveRedLine = (target: string) => {
    if (!profile) return;
    updateProfileMutation.mutate({
      personalRedLines: profile.personalRedLines.filter((line) => line !== target),
    });
  };

  const scopeFilterTabs: Array<{ value: RuleScopeFilter; label: string }> = [
    { value: "all", label: t("authorMemory.scopeFilterAll") },
    { value: "universal", label: t("authorMemory.scopeFilterUniversal") },
    { value: "genre_tagged", label: t("authorMemory.scopeFilterGenreTagged") },
    { value: "paused", label: t("authorMemory.scopeFilterPaused") },
  ];

  const showFilterBar = rules.length >= 4 || Boolean(searchQuery) || filterDimension !== "all" || scopeFilter !== "all";

  return (
    <div className="space-y-8 pb-10">
      {/* Quiet editorial header — zero KPI tiles, zero alert banners */}
      <header className="flex flex-col gap-4 border-b border-border/50 pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {t("authorMemory.pageTitle")}
          </h1>
          <p className="max-w-[68ch] text-sm leading-6 text-muted-foreground">
            {t("authorMemory.pageDescription")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {profile ? (
            <button
              type="button"
              role="switch"
              aria-checked={profile.defaultInheritForNovels}
              disabled={updateProfileMutation.isPending}
              onClick={() => updateProfileMutation.mutate({
                defaultInheritForNovels: !profile.defaultInheritForNovels,
              })}
              className={cn(
                "inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
                profile.defaultInheritForNovels
                  ? "border-success/30 bg-success/10 text-success hover:bg-success/15"
                  : "border-border bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full transition-colors",
                  profile.defaultInheritForNovels ? "bg-success" : "bg-muted-foreground/45",
                )}
                aria-hidden="true"
              />
              <span>
                {profile.defaultInheritForNovels
                  ? t("authorMemory.switchDefaultOn")
                  : t("authorMemory.switchDefaultOff")}
              </span>
            </button>
          ) : null}

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 gap-1.5 text-muted-foreground hover:text-foreground"
            onClick={() => setArchiveDialogOpen(true)}
          >
            <Archive className="h-4 w-4" aria-hidden="true" />
            <span>{t("authorMemory.archiveAction")}</span>
          </Button>
        </div>
      </header>

      {memoryQuery.isLoading ? (
        <div className="space-y-4 py-6" role="status" aria-label={t("authorMemory.loading")}>
          <div className="h-5 w-40 animate-pulse rounded bg-muted/70" />
          <div className="h-28 w-full animate-pulse rounded-xl bg-muted/45" />
          <div className="h-20 w-full animate-pulse rounded-xl bg-muted/35" />
        </div>
      ) : memoryQuery.isError || !profile ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-destructive/[0.06] px-5 py-4">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">{t("authorMemory.loadError")}</p>
            <p className="text-xs text-muted-foreground">{t("authorMemory.loadErrorHint")}</p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => void memoryQuery.refetch()}>
            {t("authorMemory.retryLoad")}
          </Button>
        </div>
      ) : (
        <WorkspaceColumns
          layoutId="author-memory"
          className="grid items-start gap-8 xl:workspace-split"
          gap={32}
          minCenter={480}
          right={{
            label: t("authorMemory.resizeProfilePane"),
            initial: "380px",
            min: 300,
          }}
        >
          {/* Left editorial canvas: calm notebook flow without boxed admin panels */}
          <main className="min-w-0 space-y-10">
            {/* 1. Personal Writing Identity */}
            <section className="space-y-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="space-y-0.5">
                  <label htmlFor="author-writing-identity" className="text-base font-medium text-foreground">
                    {t("authorMemory.writingIdentityLabel")}
                  </label>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {t("authorMemory.identitySectionDescription")}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {identityDirty ? (
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 gap-1.5 px-3 text-xs"
                      disabled={updateProfileMutation.isPending}
                      onClick={() => updateProfileMutation.mutate({ writingIdentity: writingIdentityDraft })}
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t("authorMemory.saveIdentityAction")}</span>
                    </Button>
                  ) : writingIdentityDraft.trim() ? (
                    <span className="text-xs text-muted-foreground">
                      {t("authorMemory.identitySavedState")}
                    </span>
                  ) : null}
                </div>
              </div>

              <textarea
                id="author-writing-identity"
                rows={4}
                maxLength={1200}
                value={writingIdentityDraft}
                placeholder={t("authorMemory.writingIdentityPlaceholder")}
                onChange={(event) => {
                  setWritingIdentityDraft(event.target.value);
                  setIdentityDirty(true);
                }}
                className="w-full resize-y rounded-xl border border-transparent bg-muted/30 px-4 py-3.5 text-base leading-7 text-foreground transition-colors placeholder:text-muted-foreground/70 hover:bg-muted/40 focus:border-border focus:bg-background focus:outline-none focus:ring-2 focus:ring-ring/20 sm:text-sm"
              />

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs text-muted-foreground">
                  {t("authorMemory.identityStartersLabel")}
                </span>
                {IDENTITY_STARTER_KEYS.map((key) => {
                  const chipText = t(`authorMemory.identityStarters.${key}`);
                  const alreadyIn = writingIdentityDraft.includes(chipText);
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={alreadyIn}
                      onClick={() => appendIdentitySnippet(chipText)}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-xs transition-colors",
                        alreadyIn
                          ? "bg-primary/10 text-primary/80"
                          : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {alreadyIn ? `✓ ${chipText}` : `+ ${chipText}`}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 2. Standing Red Lines */}
            <section className="space-y-3.5 border-t border-border/50 pt-8">
              <div className="space-y-0.5">
                <h2 className="text-base font-medium text-foreground">
                  {t("authorMemory.redLinesLabel")}
                </h2>
                <p className="text-xs leading-5 text-muted-foreground">
                  {t("authorMemory.redLinesHint")}
                </p>
              </div>

              {profile.personalRedLines.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {profile.personalRedLines.map((line) => (
                    <li
                      key={line}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted/55 px-3 py-1.5 text-sm text-foreground"
                    >
                      <span className="min-w-0 break-words">{line}</span>
                      <button
                        type="button"
                        aria-label={t("authorMemory.removeRedLineAria", { line })}
                        className="shrink-0 rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-background/80 hover:text-destructive focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                        disabled={updateProfileMutation.isPending}
                        onClick={() => handleRemoveRedLine(line)}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}

              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  handleAddRedLine();
                }}
              >
                <input
                  type="text"
                  value={redLineInput}
                  aria-label={t("authorMemory.redLinesLabel")}
                  placeholder={t("authorMemory.redLinePlaceholder")}
                  onChange={(event) => setRedLineInput(event.target.value)}
                  className="h-9 min-w-[14rem] flex-1 rounded-lg border border-transparent bg-muted/30 px-3.5 text-base text-foreground transition-colors placeholder:text-muted-foreground/70 hover:bg-muted/40 focus:border-border focus:bg-background focus:outline-none sm:text-sm"
                />
                {redLineInput.trim() ? (
                  <Button
                    type="submit"
                    size="sm"
                    variant="secondary"
                    className="h-9 px-3 text-xs"
                    disabled={updateProfileMutation.isPending}
                  >
                    {t("authorMemory.addRedLineAction")}
                  </Button>
                ) : null}
              </form>

              {profile.personalRedLines.length < 4 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs text-muted-foreground">
                    {t("authorMemory.redLineStartersLabel")}
                  </span>
                  {RED_LINE_STARTER_KEYS.map((key) => {
                    const text = t(`authorMemory.redLineStarters.${key}`);
                    if (profile.personalRedLines.includes(text)) return null;
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={updateProfileMutation.isPending}
                        onClick={() => handleAddRedLine(text)}
                        className="rounded-full bg-muted/45 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        + {text}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </section>

            {/* 3. Standing Writing Preferences — Conversational 1-step capture + Serene notes */}
            <section className="space-y-5 border-t border-border/50 pt-8">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="text-base font-medium text-foreground">
                    {t("authorMemory.rulesNotebookHeading")}
                  </h2>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {t("authorMemory.rulesSectionDescription")}
                  </p>
                </div>
                {rules.length > 0 ? (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {t("authorMemory.rulesCountBrief", { active: activeRuleCount, total: rules.length })}
                  </span>
                ) : null}
              </div>

              {/* 1-step natural quick capture */}
              <form
                className="space-y-3 rounded-xl border border-border/70 bg-card p-3.5 transition-colors focus-within:border-primary/45"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (ruleStatement.trim()) createRuleMutation.mutate();
                }}
              >
                <textarea
                  rows={2}
                  value={ruleStatement}
                  aria-label={t("authorMemory.ruleLabel")}
                  placeholder={t("authorMemory.quickCapturePlaceholder")}
                  onChange={(event) => setRuleStatement(event.target.value)}
                  className="w-full resize-none bg-transparent px-1 text-base leading-6 text-foreground placeholder:text-muted-foreground/75 focus:outline-none sm:text-sm"
                />

                {showAdvancedFields ? (
                  <div className="grid gap-2.5 border-t border-border/50 pt-3 sm:grid-cols-3">
                    <input
                      type="text"
                      value={customTitle}
                      aria-label={t("authorMemory.titleLabel")}
                      placeholder={t("authorMemory.optionalTitlePlaceholder")}
                      onChange={(event) => setCustomTitle(event.target.value)}
                      className="h-8 rounded-md border border-input bg-background px-2.5 text-base text-foreground sm:text-xs"
                    />
                    <input
                      type="text"
                      value={genreTagsText}
                      aria-label={t("authorMemory.genreTagsLabel")}
                      placeholder={t("authorMemory.genreTagsPlaceholder")}
                      onChange={(event) => setGenreTagsText(event.target.value)}
                      className="h-8 rounded-md border border-input bg-background px-2.5 text-base text-foreground sm:text-xs"
                    />
                    <input
                      type="text"
                      value={rationale}
                      aria-label={t("authorMemory.rationaleLabel")}
                      placeholder={t("authorMemory.rationalePlaceholder")}
                      onChange={(event) => setRationale(event.target.value)}
                      className="h-8 rounded-md border border-input bg-background px-2.5 text-base text-foreground sm:text-xs"
                    />
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/40 pt-2.5">
                  <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={t("authorMemory.dimensionLabel")}>
                    {AUTHOR_PREFERENCE_DIMENSIONS.map((dim) => {
                      const selected = dimension === dim;
                      return (
                        <button
                          key={dim}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => setDimension(dim)}
                          className={cn(
                            "rounded-full px-2.5 py-1 text-xs transition-colors",
                            selected
                              ? "bg-primary/15 font-medium text-primary"
                              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                          )}
                        >
                          {t(`readerStudio.preferences.dimensions.${dim}`, { ns: "directorNext" })}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedFields((prev) => !prev)}
                      className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                    >
                      <span>{t("authorMemory.moreDetailsToggle")}</span>
                      {showAdvancedFields
                        ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>

                    <Button
                      type="submit"
                      size="sm"
                      className="h-8 gap-1.5 rounded-full px-3.5 text-xs"
                      disabled={!ruleStatement.trim() || createRuleMutation.isPending}
                    >
                      {createRuleMutation.isPending
                        ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                      <span>{t("authorMemory.rememberAction")}</span>
                    </Button>
                  </div>
                </div>
              </form>

              {/* Quiet filter bar only once there are enough rules to warrant filtering */}
              {showFilterBar ? (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex min-w-[12rem] flex-1 items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <input
                        type="text"
                        value={searchQuery}
                        aria-label={t("authorMemory.searchPlaceholder")}
                        placeholder={t("authorMemory.searchPlaceholder")}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        className="h-8 w-full rounded-md border border-transparent bg-muted/35 pl-8 pr-3 text-base text-foreground focus:border-border focus:bg-background focus:outline-none sm:text-xs"
                      />
                    </div>
                    <Select
                      size="sm"
                      aria-label={t("authorMemory.filterDimensionLabel")}
                      value={filterDimension}
                      onValueChange={(value) => setFilterDimension(value as "all" | AuthorPreferenceDimension)}
                      className="w-36"
                      options={[
                        { value: "all", label: t("authorMemory.allDimensions") },
                        ...AUTHOR_PREFERENCE_DIMENSIONS.map((dim) => ({
                          value: dim,
                          label: t(`readerStudio.preferences.dimensions.${dim}`, { ns: "directorNext" }),
                        })),
                      ]}
                    />
                  </div>

                  <div role="tablist" aria-label={t("authorMemory.scopeFilterLabel")} className="inline-flex gap-1 rounded-full bg-muted/40 p-0.5">
                    {scopeFilterTabs.map((tab) => {
                      const active = scopeFilter === tab.value;
                      return (
                        <button
                          key={tab.value}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setScopeFilter(tab.value)}
                          className={cn(
                            "rounded-full px-2.5 py-1 text-xs transition-colors",
                            active
                              ? "bg-background font-medium text-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {rules.length === 0 ? (
                <div className="flex items-start gap-3 rounded-xl bg-muted/25 px-4 py-4 text-xs leading-6 text-muted-foreground">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary/80" aria-hidden="true" />
                  <p>{t("authorMemory.emptyRulesSoftHint")}</p>
                </div>
              ) : filteredRules.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{t("authorMemory.noMatchingRules")}</p>
              ) : (
                <div className="divide-y divide-border/45 border-t border-border/45">
                  {filteredRules.map((rule) => (
                    <AuthorMemoryRuleRow
                      key={rule.id}
                      rule={rule}
                      isBusy={isBusy}
                      onUpdate={(ruleId, patch) => updateRuleMutation.mutateAsync({ ruleId, patch })}
                      onDelete={(ruleId) => deleteRuleMutation.mutate(ruleId)}
                    />
                  ))}
                </div>
              )}
            </section>
          </main>

          {/* Right resizable companion pane: calm live Personal Agent memory preview */}
          <AuthorMemoryLivePreview
            profile={profile}
            writingIdentityDraft={writingIdentityDraft}
          />
        </WorkspaceColumns>
      )}

      <AuthorMemoryArchiveDialog
        open={archiveDialogOpen}
        onOpenChange={setArchiveDialogOpen}
        isExporting={exportMutation.isPending}
        isImporting={importMutation.isPending}
        onExport={(format) => exportMutation.mutate(format)}
        onImport={(payload) => importMutation.mutateAsync(payload)}
      />
    </div>
  );
}
