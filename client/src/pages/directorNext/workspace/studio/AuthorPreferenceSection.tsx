import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, SlidersHorizontal } from "lucide-react";
import {
  AUTHOR_PREFERENCE_DIMENSIONS,
  type AuthorPreferenceDimension,
} from "@ai-novel/shared/types/novel";
import {
  confirmNovelAuthorPreference,
  revokeNovelAuthorPreference,
} from "@/api/novel";
import {
  addNovelAuthorPreferenceException,
  confirmNovelPersonalAuthorPreference,
  getManagedNovelAuthorPreferences,
  promoteNovelAuthorPreferenceToPersonal,
  removeNovelAuthorPreferenceException,
  updateNovelAuthorPreference,
  updateNovelAuthorPreferenceException,
  updateNovelPersonalPreferencePolicy,
} from "@/api/novel/authorPreferences";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { parseTagInput } from "@/pages/settings/components/AuthorMemoryRuleRow";
import { AuthorPersonalMemoryPanel } from "./AuthorPersonalMemoryPanel";
import { AuthorPreferenceRuleItem, type AuthorPreferenceRuleActions } from "./AuthorPreferenceRuleItem";

interface AuthorPreferenceSectionProps {
  novelId: string;
  preview?: boolean;
}

export function AuthorPreferenceSection({ novelId, preview = false }: AuthorPreferenceSectionProps) {
  const { t } = useTranslation("directorNext");
  const queryClient = useQueryClient();
  const [dimension, setDimension] = useState<AuthorPreferenceDimension>("emotion");
  const [targetScope, setTargetScope] = useState<"book" | "author_long_term">("book");
  const [title, setTitle] = useState("");
  const [ruleStatement, setRuleStatement] = useState("");
  const [genreTagsText, setGenreTagsText] = useState("");
  const [rationale, setRationale] = useState("");
  const [composerOpen, setComposerOpen] = useState(false);

  const queryKey = ["novel-v1-preferences", novelId] as const;
  const prefsQuery = useQuery({
    queryKey: [...queryKey, "managed", null],
    queryFn: async () => {
      const response = await getManagedNovelAuthorPreferences(novelId);
      return response.data ?? null;
    },
    enabled: Boolean(novelId) && !preview && novelId !== "preview",
  });

  const invalidatePreferences = async (includeGlobal = false) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey }),
      ...(includeGlobal ? [queryClient.invalidateQueries({ queryKey: queryKeys.settings.authorMemory })] : []),
    ]);
  };

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (targetScope === "author_long_term") {
        const response = await confirmNovelPersonalAuthorPreference(novelId, {
          dimension,
          title: title.trim(),
          ruleStatement: ruleStatement.trim(),
          rationale: rationale.trim() || null,
          genreTags: parseTagInput(genreTagsText),
          source: "manual",
        });
        if (!response.success) {
          throw new Error(response.error || t("readerStudio.preferences.runError"));
        }
        return { personal: true, data: response.data };
      }
      const response = await confirmNovelAuthorPreference(novelId, {
        dimension,
        title: title.trim(),
        ruleStatement: ruleStatement.trim(),
        scope: "book",
      });
      if (!response.success) {
        throw new Error(response.error || t("readerStudio.preferences.runError"));
      }
      return { personal: false, data: response.data };
    },
    onSuccess: async ({ personal }) => {
      setTitle("");
      setRuleStatement("");
      setGenreTagsText("");
      setRationale("");
      setTargetScope("book");
      setComposerOpen(false);
      await invalidatePreferences(personal);
      toast.success(t(personal ? "readerStudio.preferences.addedPersonalToast" : "readerStudio.preferences.addedToast"));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.preferences.runError"));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (ruleId: string) => {
      const response = await revokeNovelAuthorPreference(novelId, ruleId);
      if (!response.success) {
        throw new Error(response.error || t("readerStudio.preferences.runError"));
      }
      return response.data;
    },
    onSuccess: async () => {
      await invalidatePreferences();
      toast.success(t("readerStudio.preferences.revokedToast"));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.preferences.runError"));
    },
  });

  const changeMutation = useMutation({
    mutationFn: async (change: {
      run: () => Promise<{ success: boolean; error?: string }>;
      toastKey:
        | "readerStudio.preferences.correctedToast"
        | "readerStudio.preferences.exceptionSavedToast"
        | "readerStudio.preferences.exceptionRemovedToast"
        | "readerStudio.preferences.promotedToPersonalToast"
        | "readerStudio.preferences.personalPolicySavedToast";
      includeGlobal?: boolean;
    }) => {
      const response = await change.run();
      if (!response.success) {
        throw new Error(response.error || t("readerStudio.preferences.runError"));
      }
      return { toastKey: change.toastKey, includeGlobal: change.includeGlobal === true };
    },
    onSuccess: async ({ toastKey, includeGlobal }) => {
      await invalidatePreferences(includeGlobal);
      toast.success(t(toastKey));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.preferences.runError"));
    },
  });

  const ruleActions: AuthorPreferenceRuleActions = {
    onCorrect: (ruleId, patch) => changeMutation.mutateAsync({
      run: () => updateNovelAuthorPreference(novelId, ruleId, patch),
      toastKey: "readerStudio.preferences.correctedToast",
    }),
    onSaveException: (ruleId, index, exception) => changeMutation.mutateAsync({
      run: () => (index === null
        ? addNovelAuthorPreferenceException(novelId, ruleId, exception)
        : updateNovelAuthorPreferenceException(novelId, ruleId, index, exception)),
      toastKey: "readerStudio.preferences.exceptionSavedToast",
    }),
    onRemoveException: (ruleId, index) => changeMutation.mutateAsync({
      run: () => removeNovelAuthorPreferenceException(novelId, ruleId, index),
      toastKey: "readerStudio.preferences.exceptionRemovedToast",
    }),
    onPromoteToPersonal: (ruleId) => changeMutation.mutateAsync({
      run: () => promoteNovelAuthorPreferenceToPersonal(novelId, ruleId),
      toastKey: "readerStudio.preferences.promotedToPersonalToast",
      includeGlobal: true,
    }),
    onRevoke: (ruleId) => revokeMutation.mutate(ruleId),
  };

  const groups = prefsQuery.data?.groups ?? [];
  const totalActive = prefsQuery.data?.totalActive ?? 0;
  const personalMemory = prefsQuery.data?.personalMemory;
  const canSubmit = !preview && title.trim().length > 0 && ruleStatement.trim().length > 0 && !confirmMutation.isPending;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-foreground">
            {t("readerStudio.preferences.activeHeading", { count: totalActive })}
          </h3>
          <p className="text-xs leading-5 text-muted-foreground">
            {t("readerStudio.preferences.intro")}
          </p>
        </div>
        {!preview ? (
          <Button
            type="button"
            size="sm"
            variant={composerOpen ? "outline" : "default"}
            className="h-8 gap-1.5 px-3 text-xs"
            onClick={() => setComposerOpen((prev) => !prev)}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>
              {composerOpen
                ? t("readerStudio.studioModes.cancelAction")
                : t("readerStudio.studioModes.addPreferenceTrigger")}
            </span>
          </Button>
        ) : null}
      </div>

      {!preview && composerOpen ? (
        <form
          className="space-y-3 rounded-xl border border-border/70 bg-background p-4 shadow-xs"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) confirmMutation.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[11rem_13rem_minmax(0,1fr)]">
            <div className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.preferences.dimensionLabel")}</span>
              <Select
                size="md"
                aria-label={t("readerStudio.preferences.dimensionLabel")}
                value={dimension}
                onValueChange={(next) => setDimension(next as AuthorPreferenceDimension)}
                options={AUTHOR_PREFERENCE_DIMENSIONS.map((dim) => ({
                  value: dim,
                  label: t(`readerStudio.preferences.dimensions.${dim}`),
                }))}
              />
            </div>

            <div className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.preferences.saveTargetLabel")}</span>
              <Select
                size="md"
                aria-label={t("readerStudio.preferences.saveTargetLabel")}
                value={targetScope}
                onValueChange={(next) => setTargetScope(next as "book" | "author_long_term")}
                options={[
                  { value: "book", label: t("readerStudio.preferences.saveTargetBook") },
                  { value: "author_long_term", label: t("readerStudio.preferences.saveTargetPersonal") },
                ]}
              />
            </div>

            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.preferences.titleLabel")}</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t("readerStudio.preferences.titlePlaceholder")}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            <span>{t("readerStudio.preferences.ruleLabel")}</span>
            <textarea
              rows={2}
              value={ruleStatement}
              onChange={(e) => setRuleStatement(e.target.value)}
              placeholder={t("readerStudio.preferences.rulePlaceholder")}
              className="rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </label>

          {targetScope === "author_long_term" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.preferences.personalGenreTagsLabel")}</span>
                <input
                  type="text"
                  value={genreTagsText}
                  onChange={(e) => setGenreTagsText(e.target.value)}
                  placeholder={t("readerStudio.preferences.personalGenreTagsPlaceholder")}
                  className="h-9 rounded-md border border-input bg-background px-3 text-xs text-foreground"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                <span>{t("readerStudio.preferences.personalRationaleLabel")}</span>
                <input
                  type="text"
                  value={rationale}
                  onChange={(e) => setRationale(e.target.value)}
                  placeholder={t("readerStudio.preferences.personalRationalePlaceholder")}
                  className="h-9 rounded-md border border-input bg-background px-3 text-xs text-foreground"
                />
              </label>
            </div>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setComposerOpen(false)}>
              {t("readerStudio.studioModes.cancelAction")}
            </Button>
            <Button type="submit" size="sm" className="h-8 gap-1.5 text-xs" disabled={!canSubmit}>
              {confirmMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              <span>{confirmMutation.isPending ? t("readerStudio.preferences.adding") : t("readerStudio.preferences.addAction")}</span>
            </Button>
          </div>
        </form>
      ) : null}

      <section className="space-y-4">
        {prefsQuery.isError ? (
          <div className="flex flex-wrap items-center gap-3 text-xs text-destructive">
            <span>{t("readerStudio.preferences.loadError")}</span>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void prefsQuery.refetch()}>
              {t("readerStudio.preferences.retryLoad")}
            </Button>
          </div>
        ) : totalActive === 0 ? (
          <div className="rounded-xl bg-muted/20 px-6 py-10 text-center">
            <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
              <SlidersHorizontal className="size-4" aria-hidden="true" />
            </div>
            <p className="mx-auto max-w-md text-xs leading-6 text-muted-foreground">
              {t("readerStudio.preferences.emptyList")}
            </p>
            {!preview && !composerOpen ? (
              <div className="mt-4">
                <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => setComposerOpen(true)}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>{t("readerStudio.studioModes.addFirstPreferenceTrigger")}</span>
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-5">
            <p className="text-xs text-muted-foreground">{t("readerStudio.preferences.revokeHint")}</p>
            {groups.map((group) => (
              <div key={group.scope} className="space-y-1.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t(`readerStudio.preferences.scopes.${group.scope}`)}
                </h4>
                <div className="divide-y divide-border/50 border-t border-border/50">
                  {group.rules.map((rule) => (
                    <AuthorPreferenceRuleItem
                      key={rule.id}
                      rule={rule}
                      characters={prefsQuery.data?.characters ?? []}
                      isBusy={changeMutation.isPending || revokeMutation.isPending}
                      readOnly={preview}
                      {...ruleActions}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {personalMemory ? (
        <AuthorPersonalMemoryPanel
          personalMemory={personalMemory}
          isBusy={changeMutation.isPending || confirmMutation.isPending}
          readOnly={preview}
          onUpdatePolicy={(patch) => changeMutation.mutateAsync({
            run: () => updateNovelPersonalPreferencePolicy(novelId, patch),
            toastKey: "readerStudio.preferences.personalPolicySavedToast",
          })}
        />
      ) : null}
    </div>
  );
}
