import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Loader2, Plus, Search, ShieldAlert, Sparkles, Upload, X } from "lucide-react";
import {
  AUTHOR_PREFERENCE_DIMENSIONS,
  personalAuthorMemoryExportBundleSchema,
  type AuthorPreferenceDimension,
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
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { feedbackFromResponse, presentErrorMessage, presentUiFeedback, useTranslation } from "@/i18n";
import { AuthorMemoryRuleRow, parseTagInput } from "./AuthorMemoryRuleRow";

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
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const memoryQuery = useQuery({
    queryKey: queryKeys.authorMemory,
    queryFn: getPersonalAuthorMemory,
  });

  const profile = memoryQuery.data?.data;

  const [writingIdentityDraft, setWritingIdentityDraft] = useState("");
  const [identityDirty, setIdentityDirty] = useState(false);
  const [redLineInput, setRedLineInput] = useState("");
  const [composerOpen, setComposerOpen] = useState(false);
  const [dimension, setDimension] = useState<AuthorPreferenceDimension>("emotion");
  const [title, setTitle] = useState("");
  const [ruleStatement, setRuleStatement] = useState("");
  const [genreTagsText, setGenreTagsText] = useState("");
  const [rationale, setRationale] = useState("");
  const [filterDimension, setFilterDimension] = useState<"all" | AuthorPreferenceDimension>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [importError, setImportError] = useState("");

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
    mutationFn: async () => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(importText);
      } catch {
        throw new Error(t("authorMemory.importInvalidJson"));
      }
      const checked = personalAuthorMemoryExportBundleSchema.safeParse(parsedJson);
      if (!checked.success) {
        throw new Error(t("authorMemory.importInvalidSchema"));
      }
      const response = await importPersonalAuthorMemoryArchive({
        mode: importMode,
        bundle: checked.data,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("authorMemory.importError"));
      }
      return response;
    },
    onSuccess: async (response) => {
      setImportError("");
      setImportText("");
      setImportOpen(false);
      setIdentityDirty(false);
      await invalidateMemory();
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "settingsPages:authorMemory.imported" })));
    },
    onError: (error) => {
      const message = error instanceof Error ? presentErrorMessage(error) : t("authorMemory.importError");
      setImportError(message);
    },
  });

  const rules = profile?.rules ?? [];
  const activeRuleCount = rules.filter((item) => item.active).length;
  const filteredRules = useMemo(() => {
    const keyword = searchQuery.trim().toLocaleLowerCase("zh-Hans-CN");
    return rules.filter((rule) => {
      if (filterDimension !== "all" && rule.dimension !== filterDimension) return false;
      if (!keyword) return true;
      return [
        rule.title,
        rule.ruleStatement,
        rule.rationale ?? "",
        ...rule.genreTags,
        rule.sourceNovelTitle ?? "",
      ].some((field) => field.toLocaleLowerCase("zh-Hans-CN").includes(keyword));
    });
  }, [rules, filterDimension, searchQuery]);

  const isBusy = updateProfileMutation.isPending
    || createRuleMutation.isPending
    || updateRuleMutation.isPending
    || deleteRuleMutation.isPending;

  const handleAddRedLine = () => {
    const nextLine = redLineInput.trim();
    if (!nextLine || !profile) return;
    setRedLineInput("");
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

  const handleImportFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(typeof reader.result === "string" ? reader.result : "");
      setImportError("");
    };
    reader.readAsText(file, "utf-8");
    event.target.value = "";
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-foreground">{t("authorMemory.pageTitle")}</h1>
        <p className="text-sm leading-6 text-muted-foreground">{t("authorMemory.pageDescription")}</p>
      </header>
      {memoryQuery.isLoading ? (
        <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          <span>{t("authorMemory.loading")}</span>
        </div>
      ) : memoryQuery.isError || !profile ? (
        <div className="flex items-center gap-3 text-sm text-destructive">
          <span>{t("authorMemory.loadError")}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void memoryQuery.refetch()}>
            {t("authorMemory.retryLoad")}
          </Button>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Global default inheritance & portable archive bar */}
          <section className="space-y-3 rounded-xl bg-muted/35 p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Sparkles className="size-4 text-primary" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-foreground">
                    {t("authorMemory.defaultInheritTitle")}
                  </h2>
                  <span className={`rounded px-2 py-0.5 text-xs font-medium ${
                    profile.defaultInheritForNovels
                      ? "bg-primary/15 text-primary"
                      : "bg-muted text-muted-foreground"
                  }`}
                  >
                    {profile.defaultInheritForNovels
                      ? t("authorMemory.inheritStatusOn")
                      : t("authorMemory.inheritStatusOff")}
                  </span>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  {t("authorMemory.defaultInheritDescription")}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant={profile.defaultInheritForNovels ? "outline" : "default"}
                disabled={updateProfileMutation.isPending}
                onClick={() => updateProfileMutation.mutate({
                  defaultInheritForNovels: !profile.defaultInheritForNovels,
                })}
              >
                {profile.defaultInheritForNovels
                  ? t("authorMemory.turnOffDefaultInherit")
                  : t("authorMemory.turnOnDefaultInherit")}
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-3">
              <p className="text-xs text-muted-foreground">
                {t("authorMemory.portabilityNote")}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs"
                  disabled={exportMutation.isPending}
                  onClick={() => exportMutation.mutate("json")}
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  <span>{t("authorMemory.exportJsonAction")}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs"
                  disabled={exportMutation.isPending}
                  onClick={() => exportMutation.mutate("markdown")}
                >
                  <FileText className="size-3.5" aria-hidden="true" />
                  <span>{t("authorMemory.exportMarkdownAction")}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={importOpen ? "secondary" : "outline"}
                  className="h-8 gap-1.5 text-xs"
                  onClick={() => {
                    setImportOpen((prev) => !prev);
                    setImportError("");
                  }}
                >
                  <Upload className="size-3.5" aria-hidden="true" />
                  <span>{t("authorMemory.importAction")}</span>
                </Button>
              </div>
            </div>

            {importOpen ? (
              <div className="space-y-3 border-t border-border/50 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      size="sm"
                      aria-label={t("authorMemory.importModeLabel")}
                      value={importMode}
                      onValueChange={(value) => setImportMode(value as "merge" | "replace")}
                      className="w-56"
                      options={[
                        { value: "merge", label: t("authorMemory.importModeMerge") },
                        { value: "replace", label: t("authorMemory.importModeReplace") },
                      ]}
                    />
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={handleImportFileChange}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {t("authorMemory.chooseJsonFile")}
                    </Button>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs text-muted-foreground"
                    onClick={() => setImportOpen(false)}
                  >
                    {t("authorMemory.cancelAction")}
                  </Button>
                </div>
                <textarea
                  rows={4}
                  value={importText}
                  aria-label={t("authorMemory.importJsonLabel")}
                  placeholder={t("authorMemory.importJsonPlaceholder")}
                  onChange={(event) => {
                    setImportText(event.target.value);
                    setImportError("");
                  }}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground"
                />
                {importError ? <p className="text-xs text-destructive">{importError}</p> : null}
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-xs"
                    disabled={!importText.trim() || importMutation.isPending}
                    onClick={() => importMutation.mutate()}
                  >
                    {importMutation.isPending ? t("authorMemory.importing") : t("authorMemory.confirmImportAction")}
                  </Button>
                </div>
              </div>
            ) : null}
          </section>

          {/* Section 1: Personal Writing Identity & Red Lines */}
          <section className="space-y-5">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">{t("authorMemory.identitySectionTitle")}</h2>
              <p className="text-xs leading-5 text-muted-foreground">
                {t("authorMemory.identitySectionDescription")}
              </p>
            </div>

            <div className="space-y-2">
              <label htmlFor="author-writing-identity" className="block text-xs font-medium text-muted-foreground">
                {t("authorMemory.writingIdentityLabel")}
              </label>
              <textarea
                id="author-writing-identity"
                rows={3}
                value={writingIdentityDraft}
                placeholder={t("authorMemory.writingIdentityPlaceholder")}
                onChange={(event) => {
                  setWritingIdentityDraft(event.target.value);
                  setIdentityDirty(true);
                }}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm leading-6 text-foreground"
              />
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">{t("authorMemory.writingIdentityHint")}</p>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 text-xs"
                  disabled={!identityDirty || updateProfileMutation.isPending}
                  onClick={() => updateProfileMutation.mutate({ writingIdentity: writingIdentityDraft })}
                >
                  {t("authorMemory.saveIdentityAction")}
                </Button>
              </div>
            </div>

            <div className="space-y-2.5 border-t border-border/50 pt-4">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <ShieldAlert className="size-3.5" aria-hidden="true" />
                <span>{t("authorMemory.redLinesLabel")}</span>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">{t("authorMemory.redLinesHint")}</p>
              <form
                className="flex flex-wrap gap-2"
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
                  className="h-9 min-w-[16rem] flex-1 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  className="h-9 gap-1.5 text-xs"
                  disabled={!redLineInput.trim() || updateProfileMutation.isPending}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>{t("authorMemory.addRedLineAction")}</span>
                </Button>
              </form>
              {profile.personalRedLines.length > 0 ? (
                <ul className="flex flex-wrap gap-2 pt-1">
                  {profile.personalRedLines.map((line) => (
                    <li
                      key={line}
                      className="inline-flex items-center gap-1.5 rounded-full bg-muted/60 px-3 py-1 text-xs text-foreground"
                    >
                      <span>{line}</span>
                      <button
                        type="button"
                        aria-label={t("authorMemory.removeRedLineAria", { line })}
                        className="rounded-full p-0.5 text-muted-foreground hover:text-destructive"
                        disabled={updateProfileMutation.isPending}
                        onClick={() => handleRemoveRedLine(line)}
                      >
                        <X className="size-3" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </section>

          {/* Section 2: Personal Long-Term Preference Rules */}
          <section className="space-y-4 border-t border-border/50 pt-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  {t("authorMemory.rulesSectionTitle", { total: rules.length, active: activeRuleCount })}
                </h2>
                <p className="text-xs leading-5 text-muted-foreground">
                  {t("authorMemory.rulesSectionDescription")}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant={composerOpen ? "outline" : "default"}
                className="h-8 gap-1.5 text-xs"
                onClick={() => setComposerOpen((prev) => !prev)}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>{composerOpen ? t("authorMemory.cancelAction") : t("authorMemory.addRuleTrigger")}</span>
              </Button>
            </div>

            {composerOpen ? (
              <form
                className="space-y-3 rounded-xl bg-muted/35 p-4"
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
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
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
                    className="rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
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
                      className="h-9 rounded-md border border-input bg-background px-3 text-xs text-foreground"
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
                      className="h-9 rounded-md border border-input bg-background px-3 text-xs text-foreground"
                    />
                  </label>
                </div>

                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setComposerOpen(false)}>
                    {t("authorMemory.cancelAction")}
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    disabled={!title.trim() || !ruleStatement.trim() || createRuleMutation.isPending}
                  >
                    {createRuleMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                    <span>{t("authorMemory.confirmAddRuleAction")}</span>
                  </Button>
                </div>
              </form>
            ) : null}

            {rules.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[14rem] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" aria-hidden="true" />
                  <input
                    type="text"
                    value={searchQuery}
                    aria-label={t("authorMemory.searchPlaceholder")}
                    placeholder={t("authorMemory.searchPlaceholder")}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-3 text-xs text-foreground"
                  />
                </div>
                <Select
                  size="sm"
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
            ) : null}

            {rules.length === 0 ? (
              <div className="rounded-xl bg-muted/25 px-6 py-10 text-center">
                <p className="mx-auto max-w-md text-xs leading-6 text-muted-foreground">
                  {t("authorMemory.emptyRulesHint")}
                </p>
                {!composerOpen ? (
                  <div className="mt-4">
                    <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => setComposerOpen(true)}>
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>{t("authorMemory.addFirstRuleAction")}</span>
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : filteredRules.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">{t("authorMemory.noMatchingRules")}</p>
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
          </section>
        </div>
      )}
    </div>
  );
}
