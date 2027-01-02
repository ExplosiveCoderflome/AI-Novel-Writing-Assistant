import { useState } from "react";
import { Pencil, Power, Trash2 } from "lucide-react";
import {
  AUTHOR_PREFERENCE_DIMENSIONS,
  type AuthorPreferenceDimension,
  type PersonalAuthorPreferenceRule,
  type PersonalAuthorPreferenceRuleUpdate,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";

const FIELD_CLASS = "h-9 rounded-md border border-input bg-background px-3 text-base text-foreground sm:text-sm";
const ACTION_CLASS = "h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground";

export function parseTagInput(raw: string): string[] {
  return Array.from(new Set(
    raw
      .split(/[,，、/\n]+/)
      .map((item) => item.trim())
      .filter(Boolean),
  ));
}

export interface AuthorMemoryRuleRowProps {
  rule: PersonalAuthorPreferenceRule;
  isBusy: boolean;
  onUpdate: (
    ruleId: string,
    patch: PersonalAuthorPreferenceRuleUpdate,
  ) => Promise<unknown>;
  onDelete: (ruleId: string) => void;
}

export function AuthorMemoryRuleRow({
  rule,
  isBusy,
  onUpdate,
  onDelete,
}: AuthorMemoryRuleRowProps) {
  const { t } = useTranslation(["settingsPages", "directorNext"]);
  const [editBase, setEditBase] = useState<PersonalAuthorPreferenceRule | null>(null);
  const [dimension, setDimension] = useState<AuthorPreferenceDimension>(rule.dimension);
  const [title, setTitle] = useState(rule.title);
  const [ruleStatement, setRuleStatement] = useState(rule.ruleStatement);
  const [rationale, setRationale] = useState(rule.rationale ?? "");
  const [tagsText, setTagsText] = useState(rule.genreTags.join("、"));

  const openEditor = () => {
    setDimension(rule.dimension);
    setTitle(rule.title);
    setRuleStatement(rule.ruleStatement);
    setRationale(rule.rationale ?? "");
    setTagsText(rule.genreTags.join("、"));
    setEditBase(rule);
  };

  const sourceLabel = rule.source === "promoted_from_novel" && rule.sourceNovelTitle
    ? t("authorMemory.sourceFromNovel", { title: rule.sourceNovelTitle })
    : rule.source === "candidate_confirmed" && rule.sourceNovelTitle
      ? t("authorMemory.sourceLearnedFromNovel", { title: rule.sourceNovelTitle })
      : rule.source === "imported"
        ? t("authorMemory.sourceImported")
        : null;

  return (
    <article
      className="group space-y-2.5 py-4 transition-colors"
      data-testid="personal-memory-rule-row"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-muted/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {t(`readerStudio.preferences.dimensions.${rule.dimension}`, { ns: "directorNext" })}
            </span>
            {rule.genreTags.map((tag) => (
              <span key={tag} className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary">
                {tag}
              </span>
            ))}
            {!rule.active ? (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                {t("authorMemory.pausedBadge")}
              </span>
            ) : null}
            <h3 className={cn(
              "text-sm font-medium leading-snug",
              rule.active ? "text-foreground" : "text-muted-foreground line-through",
            )}
            >
              {rule.title}
            </h3>
          </div>

          <p className={cn(
            "max-w-[68ch] text-sm leading-6",
            rule.active ? "text-foreground/80" : "text-muted-foreground/70",
          )}
          >
            {rule.ruleStatement}
          </p>

          {(rule.rationale || sourceLabel) ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground">
              {rule.rationale ? (
                <span>{t("authorMemory.rationaleLine", { rationale: rule.rationale })}</span>
              ) : null}
              {sourceLabel ? <span className="text-muted-foreground/75">{sourceLabel}</span> : null}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 transition-opacity duration-150 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={ACTION_CLASS}
            disabled={isBusy}
            onClick={() => void onUpdate(rule.id, { active: !rule.active, expectedUpdatedAt: rule.updatedAt }).catch(() => undefined)}
          >
            <Power aria-hidden="true" className="h-3.5 w-3.5" />
            <span>{rule.active ? t("authorMemory.pauseAction") : t("authorMemory.enableAction")}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={ACTION_CLASS}
            disabled={isBusy}
            onClick={openEditor}
          >
            <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
            <span>{t("authorMemory.editAction")}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={`${ACTION_CLASS} hover:text-destructive`}
            disabled={isBusy}
            onClick={() => onDelete(rule.id)}
          >
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
            <span>{t("authorMemory.deleteAction")}</span>
          </Button>
        </div>
      </div>

      {editBase ? (
        <form
          className="space-y-2.5 rounded-lg bg-muted/35 p-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!title.trim() || !ruleStatement.trim()) return;
            const patch: PersonalAuthorPreferenceRuleUpdate = { expectedUpdatedAt: editBase.updatedAt };
            if (dimension !== editBase.dimension) patch.dimension = dimension;
            if (title.trim() !== editBase.title) patch.title = title.trim();
            if (ruleStatement.trim() !== editBase.ruleStatement) patch.ruleStatement = ruleStatement.trim();
            if (rationale.trim() !== (editBase.rationale ?? "")) patch.rationale = rationale.trim() || null;
            if (tagsText !== editBase.genreTags.join("、")) patch.genreTags = parseTagInput(tagsText);
            if (Object.keys(patch).length === 1) {
              setEditBase(null);
              return;
            }
            void onUpdate(rule.id, patch).then(() => setEditBase(null), () => undefined);
          }}
        >
          <div className="grid gap-2.5 sm:grid-cols-[11rem_minmax(0,1fr)]">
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
            <input
              type="text"
              value={title}
              aria-label={t("authorMemory.titleLabel")}
              onChange={(event) => setTitle(event.target.value)}
              className={`${FIELD_CLASS} w-full`}
            />
          </div>
          <textarea
            rows={2}
            value={ruleStatement}
            aria-label={t("authorMemory.ruleLabel")}
            onChange={(event) => setRuleStatement(event.target.value)}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-base leading-6 text-foreground sm:text-sm"
          />
          <div className="grid gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              value={tagsText}
              aria-label={t("authorMemory.genreTagsLabel")}
              placeholder={t("authorMemory.genreTagsPlaceholder")}
              onChange={(event) => setTagsText(event.target.value)}
              className={`${FIELD_CLASS} w-full`}
            />
            <input
              type="text"
              value={rationale}
              aria-label={t("authorMemory.rationaleLabel")}
              placeholder={t("authorMemory.rationalePlaceholder")}
              onChange={(event) => setRationale(event.target.value)}
              className={`${FIELD_CLASS} w-full`}
            />
          </div>
          <div className="flex justify-end gap-1.5">
            <Button type="button" size="sm" variant="ghost" className={ACTION_CLASS} onClick={() => setEditBase(null)}>
              {t("authorMemory.cancelAction")}
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-8 px-3 text-xs"
              disabled={isBusy || !title.trim() || !ruleStatement.trim()}
            >
              {t("authorMemory.saveAction")}
            </Button>
          </div>
        </form>
      ) : null}
    </article>
  );
}
