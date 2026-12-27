import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Trash2 } from "lucide-react";
import {
  AUTHOR_PREFERENCE_DIMENSIONS,
  type AuthorPreferenceDimension,
} from "@ai-novel/shared/types/novel";
import {
  confirmNovelAuthorPreference,
  getNovelAuthorPreferences,
  revokeNovelAuthorPreference,
} from "@/api/novel";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { presentErrorMessage, useTranslation } from "@/i18n";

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

  const queryKey = ["novel-v1-preferences", novelId] as const;
  const prefsQuery = useQuery({
    queryKey,
    queryFn: async () => {
      const response = await getNovelAuthorPreferences(novelId);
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

  const rules = prefsQuery.data?.effectiveRules ?? [];
  const canSubmit = !preview && title.trim().length > 0 && ruleStatement.trim().length > 0 && !confirmMutation.isPending;

  return (
    <div className="space-y-6">
      <p className="rounded-md bg-muted/40 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
        {t("readerStudio.preferences.intro")}
      </p>

      {!preview ? (
        <form
          className="space-y-3 rounded-lg bg-muted/35 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) confirmMutation.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.preferences.dimensionLabel")}</span>
              <select
                value={dimension}
                onChange={(e) => setDimension(e.target.value as AuthorPreferenceDimension)}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              >
                {AUTHOR_PREFERENCE_DIMENSIONS.map((dim) => (
                  <option key={dim} value={dim}>
                    {t(`readerStudio.preferences.dimensions.${dim}`)}
                  </option>
                ))}
              </select>
            </label>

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

          <div className="flex justify-end">
            <Button type="submit" size="sm" className="h-9 gap-1.5" disabled={!canSubmit}>
              {confirmMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              <span>{confirmMutation.isPending ? t("readerStudio.preferences.adding") : t("readerStudio.preferences.addAction")}</span>
            </Button>
          </div>
        </form>
      ) : null}

      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-foreground">
          {t("readerStudio.preferences.activeHeading", { count: rules.length })}
        </h3>
        {rules.length === 0 ? (
          <p className="text-xs leading-6 text-muted-foreground">{t("readerStudio.preferences.emptyList")}</p>
        ) : (
          <div className="divide-y divide-border/60">
            {rules.map((rule) => (
              <div key={rule.id} className="flex items-start justify-between gap-4 py-3.5">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {t(`readerStudio.preferences.dimensions.${rule.dimension}`)}
                    </span>
                    <span className="text-sm font-medium text-foreground">{rule.title}</span>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">{rule.ruleStatement}</p>
                </div>
                {!preview ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-8 shrink-0 gap-1 text-xs text-muted-foreground hover:text-destructive"
                    disabled={revokeMutation.isPending}
                    onClick={() => revokeMutation.mutate(rule.id)}
                  >
                    <Trash2 className="size-3.5" />
                    <span>{t("readerStudio.preferences.revokeAction")}</span>
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
