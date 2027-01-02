import { useMemo, useState } from "react";
import { create } from "zustand";
import { MemoryObservations } from "./MemoryObservations";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Power,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Link, useInRouterContext } from "react-router-dom";
import {
  PERSONAL_MEMORY_KINDS,
  inferPersonalMemoryKind,
  type AuthorPreferenceDimension,
  type PersonalAuthorMemoryExportBundle,
  type PersonalAuthorPreferenceRule,
  type PersonalAuthorPreferenceRuleUpdate,
  type PersonalMemoryKind,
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
import { toast } from "@/components/ui/toast";
import { feedbackFromResponse, presentErrorMessage, presentUiFeedback, useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";
import { AuthorMemoryArchiveDialog } from "./AuthorMemoryArchiveDialog";
import { parseTagInput } from "./AuthorMemoryRuleRow";

const MEMORY_KIND_DEFAULT_DIMENSION: Record<PersonalMemoryKind, AuthorPreferenceDimension> = {
  collaboration: "structure",
  taste: "plot",
  craft: "language",
};

const QUICK_MEMORY_STARTERS: ReadonlyArray<{
  key: "compareTwoRoutes" | "directCritique" | "equalLeads" | "groundedVillain" | "showEmotion" | "dialogue";
  kind: PersonalMemoryKind;
}> = [
  { key: "compareTwoRoutes", kind: "collaboration" },
  { key: "directCritique", kind: "collaboration" },
  { key: "equalLeads", kind: "taste" },
  { key: "groundedVillain", kind: "taste" },
  { key: "showEmotion", kind: "craft" },
  { key: "dialogue", kind: "craft" },
];

// A note follows the author between the drawer and the full view in this window only.
const useMemoryDraft = create<{
  selectedKind: PersonalMemoryKind; noteInput: string; showGenreInput: boolean; genreTagsText: string;
}>(() => ({ selectedKind: "taste", noteInput: "", showGenreInput: false, genreTagsText: "" }));

function triggerTextDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function deriveMemoryTitle(statement: string): string {
  const compact = statement.trim().replace(/\s+/g, " ");
  const firstClause = compact.split(/[。！？!?;；\n]/)[0]?.trim() || compact;
  return firstClause.length <= 24 ? firstClause : `${firstClause.slice(0, 23).trim()}…`;
}

function SafeInternalLink({
  to,
  children,
  onNavigate,
}: {
  to: string;
  children: string;
  onNavigate?: () => void;
}) {
  const inRouter = useInRouterContext();
  const className = "font-medium text-foreground/85 underline-offset-4 hover:text-primary hover:underline";
  if (inRouter) {
    return <Link to={to} onClick={onNavigate} className={className}>{children}</Link>;
  }
  return <a href={to} onClick={onNavigate} className={className}>{children}</a>;
}

function MemoryNoteRow({
  rule,
  isBusy,
  compact,
  onUpdate,
  onDelete,
}: {
  rule: PersonalAuthorPreferenceRule;
  isBusy: boolean;
  compact: boolean;
  onUpdate: (
    ruleId: string,
    patch: PersonalAuthorPreferenceRuleUpdate,
  ) => Promise<unknown>;
  onDelete: (ruleId: string) => void;
}) {
  const { t } = useTranslation("settingsPages");
  const kind = inferPersonalMemoryKind(rule);
  const [editBase, setEditBase] = useState<PersonalAuthorPreferenceRule | null>(null);
  const [editKind, setEditKind] = useState<PersonalMemoryKind>(kind);
  const [editText, setEditText] = useState(rule.ruleStatement);
  const [editTags, setEditTags] = useState(rule.genreTags.join("、"));

  const sourceLabel = rule.source === "promoted_from_novel" && rule.sourceNovelTitle
    ? t("authorMemory.sourceFromNovel", { title: rule.sourceNovelTitle })
    : rule.source === "candidate_confirmed" && rule.sourceNovelTitle
      ? t("authorMemory.sourceLearnedFromNovel", { title: rule.sourceNovelTitle })
      : rule.source === "imported"
        ? t("authorMemory.sourceImported")
        : null;

  return (
    <article
      className={cn("group space-y-2 transition-colors", compact ? "py-3" : "py-3.5")}
      data-testid="personal-memory-rule-row"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-medium",
              kind === "collaboration"
                ? "bg-info/10 text-info"
                : kind === "taste"
                  ? "bg-primary/10 text-primary"
                  : "bg-muted/80 text-muted-foreground",
            )}
            >
              {t(`authorMemory.kinds.${kind}`)}
            </span>
            {rule.genreTags.map((tag) => (
              <span key={tag} className="rounded-full bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                {tag}
              </span>
            ))}
            {!rule.active ? (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                {t("authorMemory.pausedBadge")}
              </span>
            ) : null}
          </div>

          <p className={cn(
            "text-sm leading-6",
            rule.active ? "text-foreground" : "text-muted-foreground line-through",
          )}
          >
            {rule.ruleStatement}
          </p>

          {(rule.rationale || sourceLabel) ? (
            <p className="text-xs leading-5 text-muted-foreground">
              {[rule.rationale ? t("authorMemory.rationaleLine", { rationale: rule.rationale }) : "", sourceLabel ?? ""]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 transition-opacity duration-150 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
          <button
            type="button"
            disabled={isBusy}
            aria-label={rule.active ? t("authorMemory.pauseAction") : t("authorMemory.enableAction")}
            title={rule.active ? t("authorMemory.pauseAction") : t("authorMemory.enableAction")}
            onClick={() => void onUpdate(rule.id, { active: !rule.active, expectedUpdatedAt: rule.updatedAt }).catch(() => undefined)}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={isBusy}
            aria-label={t("authorMemory.editAction")}
            title={t("authorMemory.editAction")}
            onClick={() => {
              setEditKind(kind);
              setEditText(rule.ruleStatement);
              setEditTags(rule.genreTags.join("、"));
              setEditBase(rule);
            }}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={isBusy}
            aria-label={t("authorMemory.forgetAction")}
            title={t("authorMemory.forgetAction")}
            onClick={() => onDelete(rule.id)}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {editBase ? (
        <form
          className="space-y-2.5 rounded-lg bg-muted/35 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = editText.trim();
            if (!trimmed) return;
            const patch: PersonalAuthorPreferenceRuleUpdate = { expectedUpdatedAt: editBase.updatedAt };
            if (editKind !== inferPersonalMemoryKind(editBase)) patch.memoryKind = editKind;
            if (trimmed !== editBase.ruleStatement) {
              patch.title = deriveMemoryTitle(trimmed);
              patch.ruleStatement = trimmed;
            }
            if (editTags !== editBase.genreTags.join("、")) patch.genreTags = parseTagInput(editTags);
            if (Object.keys(patch).length === 1) {
              setEditBase(null);
              return;
            }
            void onUpdate(rule.id, patch).then(() => setEditBase(null), () => undefined);
          }}
        >
          <div className="flex flex-wrap gap-1">
            {PERSONAL_MEMORY_KINDS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setEditKind(option)}
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-xs transition-colors",
                  editKind === option
                    ? "bg-primary/15 font-medium text-primary"
                    : "text-muted-foreground hover:bg-background/80 hover:text-foreground",
                )}
              >
                {t(`authorMemory.kinds.${option}`)}
              </button>
            ))}
          </div>
          <textarea
            rows={2}
            value={editText}
            aria-label={t("authorMemory.ruleLabel")}
            onChange={(event) => setEditText(event.target.value)}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-base leading-6 text-foreground sm:text-sm"
          />
          <input
            type="text"
            value={editTags}
            aria-label={t("authorMemory.genreTagsLabel")}
            placeholder={t("authorMemory.genreTagsPlaceholder")}
            onChange={(event) => setEditTags(event.target.value)}
            className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-base text-foreground sm:text-xs"
          />
          <div className="flex justify-end gap-1.5">
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditBase(null)}>
              {t("authorMemory.cancelAction")}
            </Button>
            <Button type="submit" size="sm" className="h-7 px-3 text-xs" disabled={isBusy || !editText.trim()}>
              {t("authorMemory.saveAction")}
            </Button>
          </div>
        </form>
      ) : null}
    </article>
  );
}

export interface AuthorMemoryStreamProps {
  compact?: boolean;
  onNavigate?: () => void;
}

export function AuthorMemoryStream({
  compact = false,
  onNavigate,
}: AuthorMemoryStreamProps) {
  const { t } = useTranslation("settingsPages");
  const queryClient = useQueryClient();

  const memoryQuery = useQuery({
    queryKey: queryKeys.authorMemory,
    queryFn: getPersonalAuthorMemory,
  });

  const profile = memoryQuery.data?.data;

  const { selectedKind, noteInput, showGenreInput, genreTagsText } = useMemoryDraft();
  const [filterKind, setFilterKind] = useState<"all" | PersonalMemoryKind>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);

  const invalidateMemory = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.authorMemory }),
      queryClient.invalidateQueries({ queryKey: ["novel-v1-preferences"] }),
    ]);
  };

  const updateProfileMutation = useMutation({
    mutationFn: updatePersonalAuthorMemoryProfile,
    onSuccess: async (response) => {
      if (!response.success) throw new Error(response.error || t("authorMemory.saveError"));
      await invalidateMemory();
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "settingsPages:authorMemory.profileSaved" })));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("authorMemory.saveError"));
    },
  });

  const createRuleMutation = useMutation({
    mutationFn: (input: { statement: string; kind: PersonalMemoryKind; genreTags?: string[] }) => {
      const statement = input.statement.trim();
      return createPersonalAuthorPreference({
        dimension: MEMORY_KIND_DEFAULT_DIMENSION[input.kind],
        memoryKind: input.kind,
        title: deriveMemoryTitle(statement),
        ruleStatement: statement,
        genreTags: input.genreTags ?? [],
        source: "manual",
      });
    },
    onSuccess: async (response, input) => {
      if (!response.success) throw new Error(response.error || t("authorMemory.saveError"));
      const current = useMemoryDraft.getState();
      if (current.noteInput === input.statement && current.selectedKind === input.kind
        && JSON.stringify(parseTagInput(current.genreTagsText)) === JSON.stringify(input.genreTags)) {
        useMemoryDraft.setState({ noteInput: "", genreTagsText: "", showGenreInput: false });
      }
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
      if (!response.success) throw new Error(response.error || t("authorMemory.saveError"));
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
      if (!response.success) throw new Error(response.error || t("authorMemory.saveError"));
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
      if (!response.success || !response.data) throw new Error(response.error || t("authorMemory.exportError"));
      return { format, data: response.data };
    },
    onSuccess: ({ format, data }) => {
      if (format === "json") {
        triggerTextDownload("author-writing-memory.json", `${JSON.stringify(data.bundle, null, 2)}\n`, "application/json;charset=utf-8");
      } else {
        triggerTextDownload("author-writing-memory.md", data.markdown, "text/markdown;charset=utf-8");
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
      if (!response.success || !response.data) throw new Error(response.error || t("authorMemory.importError"));
      return response;
    },
    onSuccess: async (response) => {
      await invalidateMemory();
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "settingsPages:authorMemory.imported" })));
    },
  });

  const rules = profile?.rules ?? [];
  const filteredRules = useMemo(() => {
    const keyword = searchQuery.trim().toLocaleLowerCase("zh-Hans-CN");
    return rules.filter((rule) => {
      const kind = inferPersonalMemoryKind(rule);
      if (filterKind !== "all" && kind !== filterKind) return false;
      if (!keyword) return true;
      return [
        rule.title,
        rule.ruleStatement,
        rule.rationale ?? "",
        ...rule.genreTags,
        rule.sourceNovelTitle ?? "",
      ].some((field) => field.toLocaleLowerCase("zh-Hans-CN").includes(keyword));
    });
  }, [rules, filterKind, searchQuery]);

  const isBusy = updateProfileMutation.isPending
    || createRuleMutation.isPending
    || updateRuleMutation.isPending
    || deleteRuleMutation.isPending;

  if (memoryQuery.isLoading) {
    return (
      <div className="space-y-3 py-4" role="status" aria-label={t("authorMemory.loading")}>
        <div className="h-20 w-full animate-pulse rounded-xl bg-muted/45" />
        <div className="h-14 w-full animate-pulse rounded-lg bg-muted/35" />
        <div className="h-14 w-3/4 animate-pulse rounded-lg bg-muted/25" />
      </div>
    );
  }

  if (memoryQuery.isError || !profile) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-destructive/[0.06] px-4 py-3.5">
        <div className="space-y-0.5">
          <p className="text-sm font-medium text-foreground">{t("authorMemory.loadError")}</p>
          <p className="text-xs text-muted-foreground">{t("authorMemory.loadErrorHint")}</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void memoryQuery.refetch()}>
          {t("authorMemory.retryLoad")}
        </Button>
      </div>
    );
  }

  return (
    <div className={cn("flex min-h-0 flex-col", compact ? "space-y-5" : "space-y-6")}>
      <MemoryObservations autoUse={profile.defaultInheritForNovels} />
      <div className="space-y-1 border-t border-border/50 pt-4">
        <h2 className="text-sm font-semibold">{t("authorMemory.learning.manual")}</h2>
        <p className="text-xs leading-5 text-muted-foreground">
          {profile.defaultInheritForNovels ? t("authorMemory.learning.on") : t("authorMemory.learning.off")}
        </p>
      </div>
      <form
        className="space-y-2.5 rounded-xl border border-border/70 bg-card p-3 transition-colors focus-within:border-primary/45"
        onSubmit={(event) => {
          event.preventDefault();
          if (!noteInput.trim() || createRuleMutation.isPending) return;
          createRuleMutation.mutate({
            statement: noteInput,
            kind: selectedKind,
            genreTags: parseTagInput(genreTagsText),
          });
        }}
      >
        <textarea
          rows={2}
          value={noteInput}
          maxLength={600}
          disabled={createRuleMutation.isPending}
          aria-label={t("authorMemory.rememberInputLabel")}
          placeholder={t("authorMemory.rememberInputPlaceholder")}
          onChange={(event) => useMemoryDraft.setState({ noteInput: event.target.value })}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && noteInput.trim() && !createRuleMutation.isPending) {
              event.preventDefault();
              createRuleMutation.mutate({
                statement: noteInput,
                kind: selectedKind,
                genreTags: parseTagInput(genreTagsText),
              });
            }
          }}
          className="w-full resize-none bg-transparent px-1 text-base leading-6 text-foreground placeholder:text-muted-foreground/75 focus:outline-none sm:text-sm"
        />

        {showGenreInput ? (
          <div className="border-t border-border/45 pt-2">
            <input
              type="text"
              value={genreTagsText}
              aria-label={t("authorMemory.genreTagsLabel")}
              placeholder={t("authorMemory.genreTagsPlaceholder")}
              disabled={createRuleMutation.isPending}
              onChange={(event) => useMemoryDraft.setState({ genreTagsText: event.target.value })}
              className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-base text-foreground sm:text-xs"
            />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/40 pt-2">
          <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={t("authorMemory.kindLabel")}>
            {PERSONAL_MEMORY_KINDS.map((kind) => {
              const active = selectedKind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => useMemoryDraft.setState({ selectedKind: kind })}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs transition-colors",
                    active
                      ? "bg-primary/15 font-medium text-primary"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  {t(`authorMemory.kinds.${kind}`)}
                </button>
              );
            })}
            <button
              type="button"
              aria-expanded={showGenreInput}
              onClick={() => useMemoryDraft.setState({ showGenreInput: !showGenreInput })}
              className="inline-flex items-center gap-0.5 rounded-full px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              <span>{t("authorMemory.optionalGenreToggle")}{!showGenreInput && genreTagsText.trim() ? " · " + genreTagsText : ""}</span>
              {showGenreInput ? <ChevronUp className="h-3 w-3" aria-hidden="true" /> : <ChevronDown className="h-3 w-3" aria-hidden="true" />}
            </button>
          </div>

          <Button
            type="submit"
            size="sm"
            className="h-7 gap-1 rounded-full px-3 text-xs"
            disabled={!noteInput.trim() || createRuleMutation.isPending}
          >
            {createRuleMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
            <span>{t("authorMemory.rememberAction")}</span>
          </Button>
        </div>
      </form>

      {/* 2. Filter strip (only once memories exist) */}
      {rules.length > 0 && <h2 className="text-sm font-semibold">{t("authorMemory.learning.saved")}</h2>}
      {rules.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={t("authorMemory.kindLabel")}>
            {(["all", ...PERSONAL_MEMORY_KINDS] as const).map((tab) => {
              const active = filterKind === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilterKind(tab)}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs transition-colors",
                    active
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab === "all" ? t("authorMemory.scopeFilterAll") : t(`authorMemory.kinds.${tab}`)}
                </button>
              );
            })}
          </div>

          {rules.length >= 6 || searchQuery ? (
            <div className="relative min-w-[10rem] flex-1 sm:max-w-[14rem]">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                aria-label={t("authorMemory.searchPlaceholder")}
                placeholder={t("authorMemory.searchPlaceholder")}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="h-7 w-full rounded-full border border-transparent bg-muted/45 pl-8 pr-3 text-base text-foreground focus:border-border focus:bg-background focus:outline-none sm:text-xs"
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 3. Serene Memory Stream OR Friendly Empty Starters */}
      {rules.length === 0 ? (
        <div className="space-y-4 rounded-xl bg-muted/25 p-4">
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">{t("authorMemory.emptyMemoryTitle")}</p>
              <p className="text-xs leading-5 text-muted-foreground">{t("authorMemory.emptyMemoryDescription")}</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {QUICK_MEMORY_STARTERS.filter((starter) => starter.kind === selectedKind).map((starter) => {
              const text = t(`authorMemory.memoryStarters.${starter.key}`);
              return (
                <button
                  key={starter.key}
                  type="button"
                  disabled={createRuleMutation.isPending || !!noteInput.trim()}
                  onClick={() => useMemoryDraft.setState({ noteInput: text })}
                  className="text-left text-sm text-primary hover:underline disabled:text-muted-foreground disabled:no-underline"
                >
                  + {text}
                </button>
              );
            })}
          </div>
        </div>
      ) : filteredRules.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">{t("authorMemory.noMatchingRules")}</p>
      ) : (
        <div className="divide-y divide-border/45 border-t border-border/45">
          {filteredRules.map((rule) => (
            <MemoryNoteRow
              key={rule.id}
              rule={rule}
              isBusy={isBusy}
              compact={compact}
              onUpdate={(ruleId, patch) => updateRuleMutation.mutateAsync({ ruleId, patch })}
              onDelete={(ruleId) => deleteRuleMutation.mutate(ruleId)}
            />
          ))}
        </div>
      )}

      {/* 4. Quiet bottom control & clear division-of-labor links */}
      <footer className="space-y-3 border-t border-border/50 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={profile.defaultInheritForNovels}
            disabled={updateProfileMutation.isPending}
            onClick={() => updateProfileMutation.mutate({
              defaultInheritForNovels: !profile.defaultInheritForNovels,
            })}
            className={cn(
              "inline-flex h-8 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
              profile.defaultInheritForNovels
                ? "border-success/30 bg-success/10 text-success hover:bg-success/15"
                : "border-border bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground",
            )}
          >
            <span
              className={cn(
                "h-2 w-2 rounded-full",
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

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setArchiveDialogOpen(true)}
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("authorMemory.archiveAction")}</span>
          </Button>
        </div>

        <p className="text-xs leading-5 text-muted-foreground">
          {t("authorMemory.divisionPrefix")}{" "}
          <SafeInternalLink to="/style-engine" onNavigate={onNavigate}>
            {t("authorMemory.divisionStyleEngine")}
          </SafeInternalLink>
          {" · "}
          {t("authorMemory.divisionMiddle")}{" "}
          <SafeInternalLink to="/anti-ai-rules" onNavigate={onNavigate}>
            {t("authorMemory.divisionAntiAi")}
          </SafeInternalLink>
        </p>
      </footer>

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
