import { Eye, EyeOff, Sparkles } from "lucide-react";
import { Link, useInRouterContext } from "react-router-dom";
import type {
  ManagedNovelPersonalMemorySummary,
  NovelPersonalInheritMode,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useTranslation } from "@/i18n";

interface AuthorPersonalMemoryPanelProps {
  personalMemory: ManagedNovelPersonalMemorySummary;
  isBusy: boolean;
  readOnly: boolean;
  onUpdatePolicy: (patch: {
    inheritMode?: NovelPersonalInheritMode;
    mutedPersonalRuleIds?: string[];
    muteWritingIdentity?: boolean;
    mutedRedLines?: string[];
  }) => Promise<unknown>;
}

function MemorySettingsLink({ label }: { label: string }) {
  const inRouter = useInRouterContext();
  const className = "text-xs font-medium text-primary hover:underline";
  if (inRouter) {
    return <Link to="/settings/author-memory" className={className}>{label}</Link>;
  }
  return <a href="/settings/author-memory" className={className}>{label}</a>;
}

export function AuthorPersonalMemoryPanel({
  personalMemory,
  isBusy,
  readOnly,
  onUpdatePolicy,
}: AuthorPersonalMemoryPanelProps) {
  const { t } = useTranslation("directorNext");

  const hasContent = Boolean(personalMemory.writingIdentity.trim())
    || personalMemory.personalRedLines.length > 0
    || personalMemory.rules.length > 0;

  const mutedRedLineSet = new Set(personalMemory.mutedRedLines);
  const toggleRuleMute = (ruleId: string, currentlyMuted: boolean) => {
    const current = personalMemory.rules.filter((item) => item.mutedForBook).map((item) => item.id);
    const next = currentlyMuted
      ? current.filter((id) => id !== ruleId)
      : [...current, ruleId];
    void onUpdatePolicy({ mutedPersonalRuleIds: next }).catch(() => undefined);
  };

  const toggleRedLineMute = (line: string, currentlyMuted: boolean) => {
    const next = currentlyMuted
      ? personalMemory.mutedRedLines.filter((item) => item !== line)
      : [...personalMemory.mutedRedLines, line];
    void onUpdatePolicy({ mutedRedLines: next }).catch(() => undefined);
  };

  return (
    <section className="space-y-4 border-t border-border/50 pt-5" data-testid="book-personal-memory-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-foreground">
              {t("readerStudio.preferences.personalMemoryHeading")}
            </h3>
            <span className={`rounded px-2 py-0.5 text-xs ${
              personalMemory.effectiveInherited
                ? "bg-primary/15 text-primary"
                : "bg-muted text-muted-foreground"
            }`}
            >
              {personalMemory.effectiveInherited
                ? t("readerStudio.preferences.personalInheritActive")
                : t("readerStudio.preferences.personalInheritOff")}
            </span>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {t("readerStudio.preferences.personalMemoryIntro")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!readOnly ? (
            <Select
              size="sm"
              aria-label={t("readerStudio.preferences.personalInheritModeLabel")}
              value={personalMemory.inheritMode}
              disabled={isBusy}
              onValueChange={(next) => {
                void onUpdatePolicy({ inheritMode: next as NovelPersonalInheritMode }).catch(() => undefined);
              }}
              className="w-48"
              options={[
                {
                  value: "default",
                  label: personalMemory.globalDefaultInherit
                    ? t("readerStudio.preferences.inheritModeDefaultOn")
                    : t("readerStudio.preferences.inheritModeDefaultOff"),
                },
                { value: "enabled", label: t("readerStudio.preferences.inheritModeEnabled") },
                { value: "disabled", label: t("readerStudio.preferences.inheritModeDisabled") },
              ]}
            />
          ) : null}
          <MemorySettingsLink label={t("readerStudio.preferences.managePersonalMemoryLink")} />
        </div>
      </div>

      {!hasContent ? (
        <p className="rounded-lg bg-muted/25 px-4 py-3 text-xs leading-5 text-muted-foreground">
          {t("readerStudio.preferences.personalMemoryEmpty")}
        </p>
      ) : (
        <div className={`space-y-3 ${personalMemory.effectiveInherited ? "" : "opacity-65"}`}>
          {personalMemory.writingIdentity.trim() ? (
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg bg-muted/30 px-3.5 py-2.5">
              <div className="min-w-0 flex-1 space-y-1">
                <span className="text-xs font-medium text-foreground">
                  {t("readerStudio.preferences.personalIdentityLabel")}
                </span>
                <p className={`text-xs leading-5 ${personalMemory.muteWritingIdentity ? "text-muted-foreground/70 line-through" : "text-muted-foreground"}`}>
                  {personalMemory.writingIdentity}
                </p>
              </div>
              {!readOnly && personalMemory.effectiveInherited ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                  disabled={isBusy}
                  onClick={() => void onUpdatePolicy({ muteWritingIdentity: !personalMemory.muteWritingIdentity }).catch(() => undefined)}
                >
                  {personalMemory.muteWritingIdentity
                    ? <Eye className="size-3.5" aria-hidden="true" />
                    : <EyeOff className="size-3.5" aria-hidden="true" />}
                  <span>
                    {personalMemory.muteWritingIdentity
                      ? t("readerStudio.preferences.unmuteForBookAction")
                      : t("readerStudio.preferences.muteForBookAction")}
                  </span>
                </Button>
              ) : null}
            </div>
          ) : null}

          {personalMemory.personalRedLines.length > 0 ? (
            <div className="space-y-1.5">
              <h4 className="text-xs font-medium text-muted-foreground">
                {t("readerStudio.preferences.personalRedLinesLabel")}
              </h4>
              <ul className="divide-y divide-border/40 border-t border-border/40">
                {personalMemory.personalRedLines.map((line) => {
                  const muted = mutedRedLineSet.has(line);
                  return (
                    <li key={line} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                      <span className={muted ? "text-muted-foreground/70 line-through" : "text-foreground"}>
                        {line}
                      </span>
                      {!readOnly && personalMemory.effectiveInherited ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                          disabled={isBusy}
                          onClick={() => toggleRedLineMute(line, muted)}
                        >
                          {muted ? <Eye className="size-3.5" aria-hidden="true" /> : <EyeOff className="size-3.5" aria-hidden="true" />}
                          <span>
                            {muted
                              ? t("readerStudio.preferences.unmuteForBookAction")
                              : t("readerStudio.preferences.muteForBookAction")}
                          </span>
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {personalMemory.rules.length > 0 ? (
            <div className="divide-y divide-border/50 border-t border-border/50">
              {personalMemory.rules.map((rule) => {
                const inactiveForBook = !personalMemory.effectiveInherited || !rule.active || rule.mutedForBook || !rule.genreMatched;
                return (
                  <div key={rule.id} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid="inherited-personal-rule">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                          {t(`readerStudio.preferences.dimensions.${rule.dimension}`)}
                        </span>
                        {rule.genreTags.length === 0 ? (
                          <span className="rounded bg-primary/10 px-2 py-0.5 text-xs text-foreground">
                            {t("readerStudio.preferences.personalUniversalTag")}
                          </span>
                        ) : (
                          rule.genreTags.map((tag) => (
                            <span key={tag} className="rounded bg-primary/10 px-2 py-0.5 text-xs text-foreground">
                              {tag}
                            </span>
                          ))
                        )}
                        {!rule.active ? (
                          <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                            {t("readerStudio.preferences.personalRulePausedGlobally")}
                          </span>
                        ) : !rule.genreMatched ? (
                          <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                            {t("readerStudio.preferences.personalRuleGenreUnmatched")}
                          </span>
                        ) : rule.mutedForBook ? (
                          <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                            {t("readerStudio.preferences.personalRuleMutedForBook")}
                          </span>
                        ) : null}
                        <span className={`text-sm font-medium ${inactiveForBook ? "text-muted-foreground line-through" : "text-foreground"}`}>
                          {rule.title}
                        </span>
                      </div>
                      <p className="text-xs leading-5 text-muted-foreground">{rule.ruleStatement}</p>
                      {rule.rationale ? (
                        <p className="text-xs leading-5 text-muted-foreground/85">
                          {t("readerStudio.preferences.personalRationaleLine", { rationale: rule.rationale })}
                        </p>
                      ) : null}
                    </div>
                    {!readOnly && personalMemory.effectiveInherited && rule.active && rule.genreMatched ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground"
                        disabled={isBusy}
                        onClick={() => toggleRuleMute(rule.id, rule.mutedForBook)}
                      >
                        {rule.mutedForBook
                          ? <Eye className="size-3.5" aria-hidden="true" />
                          : <EyeOff className="size-3.5" aria-hidden="true" />}
                        <span>
                          {rule.mutedForBook
                            ? t("readerStudio.preferences.unmuteForBookAction")
                            : t("readerStudio.preferences.muteForBookAction")}
                        </span>
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
