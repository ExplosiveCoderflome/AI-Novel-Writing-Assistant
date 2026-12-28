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
  getManagedNovelAuthorPreferences,
  removeNovelAuthorPreferenceException,
  updateNovelAuthorPreference,
  updateNovelAuthorPreferenceException,
} from "@/api/novel/authorPreferences";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { AuthorPreferenceRuleItem, type AuthorPreferenceRuleActions } from "./AuthorPreferenceRuleItem";

interface AuthorPreferenceSectionProps {
  novelId: string;
  preview?: boolean;
}

export function AuthorPreferenceSection({ novelId, preview = false }: AuthorPreferenceSectionProps) {
  const { t } = useTranslation("directorNext");
  const queryClient = useQueryClient();
  const [dimension, setDimension] = useState<AuthorPreferenceDimension>("emotion");
  const [title, setTitle] = useState("");
  const [ruleStatement, setRuleStatement] = useState("");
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

  const confirmMutation = useMutation({
    mutationFn: async () => {
      const response = await confirmNovelAuthorPreference(novelId, {
        dimension,
        title: title.trim(),
        ruleStatement: ruleStatement.trim(),
        scope: "book",
      });
      if (!response.success) {
        throw new Error(response.error || t("readerStudio.preferences.runError"));
      }
      return response.data;
    },
    onSuccess: async () => {
      setTitle("");
      setRuleStatement("");
      setComposerOpen(false);
      await queryClient.invalidateQueries({ queryKey });
      toast.success(t("readerStudio.preferences.addedToast"));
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
      await queryClient.invalidateQueries({ queryKey });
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
        | "readerStudio.preferences.exceptionRemovedToast";
    }) => {
      const response = await change.run();
      if (!response.success) {
        throw new Error(response.error || t("readerStudio.preferences.runError"));
      }
      return change.toastKey;
    },
    onSuccess: async (toastKey) => {
      await queryClient.invalidateQueries({ queryKey });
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
    onRevoke: (ruleId) => revokeMutation.mutate(ruleId),
  };

  const groups = prefsQuery.data?.groups ?? [];
  const totalActive = prefsQuery.data?.totalActive ?? 0;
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
          <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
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
    </div>
  );
}
