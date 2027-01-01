import { useMemo, useState } from "react";
import { ShieldAlert, Sparkles } from "lucide-react";
import type { PersonalAuthorMemoryProfile } from "@ai-novel/shared/types/novel/authorPersonalization";
import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";

interface AuthorMemoryLivePreviewProps {
  profile: PersonalAuthorMemoryProfile;
  writingIdentityDraft: string;
}

function matchesPreviewGenre(genreTags: ReadonlyArray<string>, selectedGenre: string | null): boolean {
  if (!selectedGenre) return true;
  if (genreTags.length === 0) return true;
  const target = selectedGenre.trim().toLocaleLowerCase("zh-Hans-CN");
  return genreTags.some((tag) => {
    const norm = tag.trim().toLocaleLowerCase("zh-Hans-CN");
    return norm === "通用" || norm === "all" || norm.includes(target) || target.includes(norm);
  });
}

export function AuthorMemoryLivePreview({
  profile,
  writingIdentityDraft,
}: AuthorMemoryLivePreviewProps) {
  const { t } = useTranslation(["settingsPages", "directorNext"]);
  const [previewGenre, setPreviewGenre] = useState<string | null>(null);

  const activeRules = useMemo(
    () => profile.rules.filter((rule) => rule.active),
    [profile.rules],
  );

  const availableGenreTags = useMemo(() => {
    const set = new Set<string>();
    for (const rule of activeRules) {
      for (const tag of rule.genreTags) {
        const trimmed = tag.trim();
        if (trimmed && trimmed !== "通用") set.add(trimmed);
      }
    }
    return Array.from(set).slice(0, 8);
  }, [activeRules]);

  const effectivePreviewGenre = previewGenre && availableGenreTags.includes(previewGenre)
    ? previewGenre
    : null;

  const visibleRules = useMemo(
    () => activeRules.filter((rule) => matchesPreviewGenre(rule.genreTags, effectivePreviewGenre)),
    [activeRules, effectivePreviewGenre],
  );

  const identityText = writingIdentityDraft.trim();
  const hasAnything = Boolean(identityText) || profile.personalRedLines.length > 0 || activeRules.length > 0;

  return (
    <aside
      aria-label={t("authorMemory.previewHeading")}
      className="min-w-0 rounded-xl bg-muted/35 p-5 sm:p-6 xl:sticky xl:top-6"
      data-testid="author-memory-live-preview"
    >
      <div className="space-y-5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>{t("authorMemory.previewHeading")}</span>
            </h2>
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  profile.defaultInheritForNovels ? "bg-success" : "bg-muted-foreground/45",
                )}
                aria-hidden="true"
              />
              <span>
                {profile.defaultInheritForNovels
                  ? t("authorMemory.previewStatusAuto")
                  : t("authorMemory.previewStatusPerBook")}
              </span>
            </span>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {t("authorMemory.previewSubtitle")}
          </p>
        </div>

        {availableGenreTags.length > 0 ? (
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">
              {t("authorMemory.previewGenreLabel")}
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewGenre(null)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-xs transition-colors",
                  effectivePreviewGenre === null
                    ? "bg-foreground text-background font-medium"
                    : "bg-background/70 text-muted-foreground hover:text-foreground",
                )}
              >
                {t("authorMemory.previewGenreAll")}
              </button>
              {availableGenreTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setPreviewGenre(tag)}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs transition-colors",
                    effectivePreviewGenre === tag
                      ? "bg-foreground text-background font-medium"
                      : "bg-background/70 text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {!hasAnything ? (
          <div className="space-y-2 rounded-lg bg-background/65 px-4 py-5">
            <p className="text-sm font-medium text-foreground">
              {t("authorMemory.previewEmptyTitle")}
            </p>
            <p className="text-xs leading-6 text-muted-foreground">
              {t("authorMemory.previewEmptyBody")}
            </p>
          </div>
        ) : (
          <div className="space-y-5 rounded-lg bg-background/75 p-4">
            {identityText ? (
              <div className="space-y-1.5">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t("authorMemory.previewIdentityBlock")}
                </h3>
                <p className="whitespace-pre-wrap text-sm leading-6 text-foreground">
                  {identityText}
                </p>
              </div>
            ) : null}

            {profile.personalRedLines.length > 0 ? (
              <div className={cn("space-y-2", identityText && "border-t border-border/50 pt-4")}>
                <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("authorMemory.previewRedLinesBlock")}</span>
                </h3>
                <ul className="space-y-1.5 text-xs leading-5 text-foreground/90">
                  {profile.personalRedLines.map((line) => (
                    <li key={line} className="flex items-start gap-2">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-muted-foreground/70" aria-hidden="true" />
                      <span className="min-w-0 break-words">{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {visibleRules.length > 0 ? (
              <div className={cn("space-y-2.5", (identityText || profile.personalRedLines.length > 0) && "border-t border-border/50 pt-4")}>
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t("authorMemory.previewRulesBlock", { count: visibleRules.length })}
                </h3>
                <ul className="space-y-2.5">
                  {visibleRules.map((rule) => (
                    <li key={rule.id} className="space-y-0.5 text-xs leading-5">
                      <div className="flex flex-wrap items-baseline gap-1.5">
                        <span className="text-muted-foreground">
                          [{t(`readerStudio.preferences.dimensions.${rule.dimension}`, { ns: "directorNext" })}]
                        </span>
                        <span className="font-medium text-foreground">{rule.title}</span>
                      </div>
                      <p className="text-muted-foreground">{rule.ruleStatement}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}

        <p className="text-xs leading-5 text-muted-foreground/90">
          {t("authorMemory.previewTrustFooter")}
        </p>
      </div>
    </aside>
  );
}
