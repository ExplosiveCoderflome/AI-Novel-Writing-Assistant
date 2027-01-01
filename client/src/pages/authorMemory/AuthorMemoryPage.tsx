import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  BookMarked,
  CheckCircle2,
  CircleAlert,
  FileText,
  Loader2,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  ToggleLeft,
  ToggleRight,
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
import {
  AssetLibraryEmptyState,
  AssetLibraryHeader,
  AssetLibraryRecommendation,
  AssetLibrarySection,
  AssetLibraryStatusGrid,
  type AssetLibraryStatusItem,
} from "@/components/assetLibrary";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { feedbackFromResponse, presentErrorMessage, presentUiFeedback, useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";
import { AuthorMemoryArchiveDialog } from "./AuthorMemoryArchiveDialog";
import { AuthorMemoryIdentityPanel } from "./AuthorMemoryIdentityPanel";
import { AuthorMemoryRuleRow, parseTagInput } from "./AuthorMemoryRuleRow";

type RuleScopeFilter = "all" | "universal" | "genre_tagged" | "paused";

function triggerTextDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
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
  const [composerOpen, setComposerOpen] = useState(false);
  const [dimension, setDimension] = useState<AuthorPreferenceDimension>("emotion");
  const [title, setTitle] = useState("");
  const [ruleStatement, setRuleStatement] = useState("");
  const [genreTagsText, setGenreTagsText] = useState("");
  const [rationale, setRationale] = useState("");
  const [filterDimension, setFilterDimension] = useState<"all" | AuthorPreferenceDimension>("all");
  const [scopeFilter, setScopeFilter] = useState<RuleScopeFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");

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
      await invalidateMemory();
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "settingsPages:authorMemory.profileSaved" })));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("authorMemory.saveError"));
    },
  });

  const createRuleMutation = useMutation({
    mutationFn: () => createPersonalAuthorPreference({
      dimension,
      title: title.trim(),
      ruleStatement: ruleStatement.trim(),
      rationale: rationale.trim() || null,
      genreTags: parseTagInput(genreTagsText),
      source: "manual",
    }),
    onSuccess: async (response) => {
      if (!response.success) {
        throw new Error(response.error || t("authorMemory.saveError"));
      }
      setTitle("");
      setRuleStatement("");
      setGenreTagsText("");
      setRationale("");
      setComposerOpen(false);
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
      await invalidateMemory();
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "settingsPages:authorMemory.imported" })));
    },
  });

  const rules = profile?.rules ?? [];
  const activeRuleCount = rules.filter((item) => item.active).length;
  const universalActiveCount = rules.filter((item) => item.active && item.genreTags.length === 0).length;
  const genreTaggedActiveCount = activeRuleCount - universalActiveCount;
  const hasIdentity = Boolean(profile?.writingIdentity.trim());
  const redLineCount = profile?.personalRedLines.length ?? 0;
  const hasAnyMemory = rules.length > 0 || hasIdentity || redLineCount > 0;
  const statusUnavailable = memoryQuery.isLoading || memoryQuery.isError || !profile;

  const statusItems = useMemo<AssetLibraryStatusItem[]>(() => [
    {
      key: "inheritance",
      label: t("authorMemory.statusInheritanceLabel"),
      value: statusUnavailable
        ? "—"
        : profile.defaultInheritForNovels
          ? t("authorMemory.inheritStatusOn")
          : t("authorMemory.inheritStatusOff"),
      detail: statusUnavailable
        ? undefined
        : profile.defaultInheritForNovels
          ? t("authorMemory.statusInheritanceDetailOn")
          : t("authorMemory.statusInheritanceDetailOff"),
      icon: profile?.defaultInheritForNovels ? ToggleRight : ToggleLeft,
      tone: statusUnavailable ? "neutral" : profile.defaultInheritForNovels ? "success" : "warning",
    },
    {
      key: "rules",
      label: t("authorMemory.statusRulesLabel"),
      value: statusUnavailable ? "—" : `${activeRuleCount}/${rules.length}`,
      detail: statusUnavailable
        ? undefined
        : t("authorMemory.statusRulesDetail", { universal: universalActiveCount, tagged: genreTaggedActiveCount }),
      icon: BookMarked,
      tone: statusUnavailable ? "neutral" : activeRuleCount > 0 ? "info" : "neutral",
    },
    {
      key: "identity",
      label: t("authorMemory.statusIdentityLabel"),
      value: statusUnavailable
        ? "—"
        : hasIdentity
          ? t("authorMemory.statusConfigured")
          : t("authorMemory.statusUnset"),
      detail: statusUnavailable
        ? undefined
        : hasIdentity
          ? t("authorMemory.statusIdentityDetailSet")
          : t("authorMemory.statusIdentityDetailEmpty"),
      icon: FileText,
      tone: statusUnavailable ? "neutral" : hasIdentity ? "success" : "neutral",
    },
    {
      key: "redLines",
      label: t("authorMemory.statusRedLinesLabel"),
      value: statusUnavailable ? "—" : redLineCount,
      detail: statusUnavailable ? undefined : t("authorMemory.statusRedLinesDetail"),
      icon: ShieldAlert,
      tone: statusUnavailable ? "neutral" : redLineCount > 0 ? "info" : "neutral",
    },
  ], [
    activeRuleCount,
    genreTaggedActiveCount,
    hasIdentity,
    profile,
    redLineCount,
    rules.length,
    statusUnavailable,
    t,
    universalActiveCount,
  ]);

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

  const recommendation = memoryQuery.isError ? (
    <AssetLibraryRecommendation
      icon={CircleAlert}
      tone="danger"
      title={t("authorMemory.loadError")}
      description={t("authorMemory.loadErrorHint")}
      action={(
        <Button type="button" size="sm" variant="outline" onClick={() => void memoryQuery.refetch()}>
          {t("authorMemory.retryLoad")}
        </Button>
      )}
    />
  ) : memoryQuery.isLoading || !profile ? (
    <AssetLibraryRecommendation
      icon={Loader2}
      tone="neutral"
      title={t("authorMemory.loading")}
      description={t("authorMemory.portabilityNote")}
    />
  ) : !hasAnyMemory ? (
    <AssetLibraryRecommendation
      icon={Sparkles}
      tone="info"
      title={t("authorMemory.emptyRecommendationTitle")}
      description={t("authorMemory.emptyRecommendationDescription")}
      action={(
        <Button type="button" size="sm" onClick={() => setComposerOpen(true)}>
          {t("authorMemory.addFirstRuleAction")}
        </Button>
      )}
    />
  ) : !profile.defaultInheritForNovels ? (
    <AssetLibraryRecommendation
      icon={ToggleLeft}
      tone="warning"
      title={t("authorMemory.defaultInheritOffTitle")}
      description={t("authorMemory.defaultInheritDescription")}
      action={(
        <Button
          type="button"
          size="sm"
          disabled={updateProfileMutation.isPending}
          onClick={() => updateProfileMutation.mutate({ defaultInheritForNovels: true })}
        >
          {t("authorMemory.turnOnDefaultInherit")}
        </Button>
      )}
    />
  ) : (
    <AssetLibraryRecommendation
      icon={CheckCircle2}
      tone="success"
      title={t("authorMemory.defaultInheritOnTitle")}
      description={t("authorMemory.defaultInheritDescription")}
      action={(
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={updateProfileMutation.isPending}
          onClick={() => updateProfileMutation.mutate({ defaultInheritForNovels: false })}
        >
          {t("authorMemory.turnOffDefaultInherit")}
        </Button>
      )}
    />
  );

  const scopeFilterTabs: Array<{ value: RuleScopeFilter; label: string }> = [
    { value: "all", label: t("authorMemory.scopeFilterAll") },
    { value: "universal", label: t("authorMemory.scopeFilterUniversal") },
    { value: "genre_tagged", label: t("authorMemory.scopeFilterGenreTagged") },
    { value: "paused", label: t("authorMemory.scopeFilterPaused") },
  ];

  return (
    <div className="space-y-6">
      <AssetLibraryHeader
        icon={Sparkles}
        title={t("authorMemory.pageTitle")}
        description={t("authorMemory.pageDescription")}
        actions={(
          <>
            <Button
              type="button"
              variant="outline"
              className="gap-1.5"
              onClick={() => setArchiveDialogOpen(true)}
            >
              <Archive className="h-4 w-4" aria-hidden="true" />
              <span>{t("authorMemory.archiveAction")}</span>
            </Button>
            <Button
              type="button"
              className="gap-1.5"
              onClick={() => setComposerOpen((prev) => !prev)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{composerOpen ? t("authorMemory.cancelAction") : t("authorMemory.addRuleTrigger")}</span>
            </Button>
          </>
        )}
      />

      <AssetLibraryStatusGrid items={statusItems} />

      {recommendation}

      {profile ? (
        <WorkspaceColumns
          layoutId="author-memory"
          className="grid items-start gap-6 xl:workspace-split"
          gap={24}
          minCenter={460}
          right={{
            label: t("authorMemory.resizeProfilePane"),
            initial: "400px",
            min: 320,
          }}
        >
          <AssetLibrarySection
            title={t("authorMemory.rulesSectionTitle", { total: rules.length, active: activeRuleCount })}
            description={t("authorMemory.rulesSectionDescription")}
          >
            <div className="space-y-4">
              {composerOpen ? (
                <form
                  className="space-y-3 rounded-md bg-muted/35 p-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (title.trim() && ruleStatement.trim()) createRuleMutation.mutate();
                  }}
                >
                  <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
                    <div className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                      <span>{t("authorMemory.dimensionLabel")}</span>
                      <Select
                        size="md"
                        aria-label={t("authorMemory.dimensionLabel")}
                        value={dimension}
                        onValueChange={(next) => setDimension(next as AuthorPreferenceDimension)}
                        options={AUTHOR_PREFERENCE_DIMENSIONS.map((dim) => ({
                          value: dim,
                          label: t(`readerStudio.preferences.dimensions.${dim}`, { ns: "directorNext" }),
                        }))}
                      />
                    </div>
                    <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                      <span>{t("authorMemory.titleLabel")}</span>
                      <input
                        type="text"
                        value={title}
                        onChange={(event) => setTitle(event.target.value)}
                        placeholder={t("authorMemory.titlePlaceholder")}
                        className="h-9 rounded-md border border-input bg-background px-3 text-base text-foreground sm:text-sm"
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                    <span>{t("authorMemory.ruleLabel")}</span>
                    <textarea
                      rows={2}
                      value={ruleStatement}
                      onChange={(event) => setRuleStatement(event.target.value)}
                      placeholder={t("authorMemory.rulePlaceholder")}
                      className="rounded-md border border-input bg-background px-3 py-2 text-base text-foreground sm:text-sm"
                    />
                  </label>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                      <span>{t("authorMemory.genreTagsLabel")}</span>
                      <input
                        type="text"
                        value={genreTagsText}
                        onChange={(event) => setGenreTagsText(event.target.value)}
                        placeholder={t("authorMemory.genreTagsPlaceholder")}
                        className="h-9 rounded-md border border-input bg-background px-3 text-base text-foreground sm:text-sm"
                      />
                      <span className="text-[11px] font-normal text-muted-foreground">
                        {t("authorMemory.genreTagsHint")}
                      </span>
                    </label>
                    <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                      <span>{t("authorMemory.rationaleLabel")}</span>
                      <input
                        type="text"
                        value={rationale}
                        onChange={(event) => setRationale(event.target.value)}
                        placeholder={t("authorMemory.rationalePlaceholder")}
                        className="h-9 rounded-md border border-input bg-background px-3 text-base text-foreground sm:text-sm"
                      />
                    </label>
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button type="button" size="sm" variant="ghost" onClick={() => setComposerOpen(false)}>
                      {t("authorMemory.cancelAction")}
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      className="gap-1.5"
                      disabled={!title.trim() || !ruleStatement.trim() || createRuleMutation.isPending}
                    >
                      {createRuleMutation.isPending
                        ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        : <Plus className="h-4 w-4" aria-hidden="true" />}
                      <span>{t("authorMemory.confirmAddRuleAction")}</span>
                    </Button>
                  </div>
                </form>
              ) : null}

              {rules.length > 0 ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-[14rem] flex-1">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <input
                        type="text"
                        value={searchQuery}
                        aria-label={t("authorMemory.searchPlaceholder")}
                        placeholder={t("authorMemory.searchPlaceholder")}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        className="h-9 w-full rounded-md border border-input bg-background pl-9 pr-3 text-base text-foreground sm:text-sm"
                      />
                    </div>
                    <Select
                      size="md"
                      aria-label={t("authorMemory.filterDimensionLabel")}
                      value={filterDimension}
                      onValueChange={(value) => setFilterDimension(value as "all" | AuthorPreferenceDimension)}
                      className="w-40"
                      options={[
                        { value: "all", label: t("authorMemory.allDimensions") },
                        ...AUTHOR_PREFERENCE_DIMENSIONS.map((dim) => ({
                          value: dim,
                          label: t(`readerStudio.preferences.dimensions.${dim}`, { ns: "directorNext" }),
                        })),
                      ]}
                    />
                  </div>

                  <div role="tablist" aria-label={t("authorMemory.scopeFilterLabel")} className="inline-flex flex-wrap gap-1 rounded-md bg-muted/45 p-1">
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
                            "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                            active
                              ? "bg-background text-foreground shadow-xs"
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
                <AssetLibraryEmptyState
                  icon={Sparkles}
                  title={t("authorMemory.emptyRulesTitle")}
                  description={t("authorMemory.emptyRulesHint")}
                  action={!composerOpen ? (
                    <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => setComposerOpen(true)}>
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>{t("authorMemory.addFirstRuleAction")}</span>
                    </Button>
                  ) : undefined}
                />
              ) : filteredRules.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">{t("authorMemory.noMatchingRules")}</p>
              ) : (
                <div className="divide-y divide-border/50 border-t border-border/50">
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
            </div>
          </AssetLibrarySection>

          <AuthorMemoryIdentityPanel
            profile={profile}
            isSaving={updateProfileMutation.isPending}
            onSaveProfile={(patch) => updateProfileMutation.mutate(patch)}
          />
        </WorkspaceColumns>
      ) : null}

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
