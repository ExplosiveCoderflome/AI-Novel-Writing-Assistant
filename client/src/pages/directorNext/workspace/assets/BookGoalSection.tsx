import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Columns2, Loader2, Lock, Pencil, Sparkles, Unlock, Wand2 } from "lucide-react";
import { BookEndingComparisonDialog } from "../../openingAgent/BookEndingComparisonDialog";
import {
  BOOK_GOAL_ITEM_KEYS,
  BOOK_GOAL_LIMITS,
  exceedsBookGoalLimits,
  type SaveBookGoalInput,
  bookGoalStatementSource,
  buildOrganizeBookGoalRequest,
  createEmptyBookGoal,
  formatBookEndingOptionStatement,
  hasBookGoalContent,
  nextBookGoalDraftOrigin,
  normalizeBookGoal,
  originFromBookGoal,
  type BookEndingOption,
  type BookGoal,
  type BookGoalDraftOrigin,
  type BookGoalItemKey,
  type GoalSource,
} from "@ai-novel/shared/types/director/bookGoal";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import { Select } from "@/components/ui/select";
import {
  organizeDirectorBookGoal,
  saveDirectorBookGoal,
  suggestDirectorBookEndingOptions,
} from "@/api/directorNext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

interface BookGoalSectionProps {
  novelId: string;
  writingLanguage: WritingLanguage;
  bookGoal: BookGoal | null;
  endingFlavor: string | null;
  preview?: boolean;
  onHandoffToBookEdit?: (prompt: string) => void;
}

function sourceBadgeClass(source: GoalSource): string {
  if (source === "author_locked") {
    return "bg-primary/12 text-primary";
  }
  if (source === "ai_suggested") {
    return "bg-amber-500/12 text-amber-700 dark:text-amber-300";
  }
  return "bg-muted text-muted-foreground";
}

function joinLabel(label: string, detail: string, writingLanguage: "zh-CN" | "en"): string {
  return writingLanguage === "en" ? `${label}: ${detail}` : `${label}：${detail}`;
}

function GoalLength({ value, limit }: { value: string; limit: number }) {
  return (
    <span className={value.length > limit ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
      {value.length} / {limit}
    </span>
  );
}

export function BookGoalSection({
  novelId,
  writingLanguage,
  bookGoal,
  endingFlavor,
  preview = false,
  onHandoffToBookEdit,
}: BookGoalSectionProps) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();

  const [editing, setEditing] = useState(false);
  const [adjustingDirection, setAdjustingDirection] = useState(false);
  const [directionInput, setDirectionInput] = useState("");
  const [confirmedGoal, setConfirmedGoal] = useState<BookGoal | null | undefined>(undefined);
  const effectiveBookGoal = confirmedGoal !== undefined ? confirmedGoal : bookGoal;
  const [editBase, setEditBase] = useState<BookGoal | null>(null);
  const [draft, setDraft] = useState<BookGoal>(() => (
    bookGoal ? normalizeBookGoal(bookGoal, bookGoal.updatedAt) : createEmptyBookGoal()
  ));
  const [endingOptions, setEndingOptions] = useState<BookEndingOption[]>([]);
  const [optionsNote, setOptionsNote] = useState<string | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [statementOrigin, setStatementOrigin] = useState<BookGoalDraftOrigin>(() => originFromBookGoal(bookGoal));
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setConfirmedGoal(undefined);
  }, [bookGoal]);

  useEffect(() => {
    if (editing) return;
    setDraft(effectiveBookGoal ? normalizeBookGoal(effectiveBookGoal, effectiveBookGoal.updatedAt) : createEmptyBookGoal());
    setStatementOrigin(originFromBookGoal(effectiveBookGoal));
  }, [editing, effectiveBookGoal]);

  const invalidateWorkspace = async () => {
    await queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] });
  };

  const saveMutation = useMutation({
    mutationFn: async (input: SaveBookGoalInput) => {
      const response = await saveDirectorBookGoal(novelId, input);
      if (!response.success) {
        throw new Error(response.error || uiI18n.t("bookOverview.bookGoalSaveFailed", { ns: "directorNext" }));
      }
      return response.data?.bookGoal ?? null;
    },
    onSuccess: async (saved) => {
      setConfirmedGoal(saved);
      setErrorMessage(null);
      await invalidateWorkspace();
      if (editing) {
        setEditing(false);
        toast.success(uiI18n.t("bookOverview.bookGoalSaveSuccess", { ns: "directorNext" }));
      } else if (saved) {
        toast.success(uiI18n.t("bookOverview.bookGoalQuickToggleSuccess", { ns: "directorNext" }));
      } else {
        toast.success(uiI18n.t("bookOverview.bookGoalSaveSuccess", { ns: "directorNext" }));
      }
    },
    onError: (error) => {
      void invalidateWorkspace();
      const msg = error instanceof Error
        ? error.message
        : uiI18n.t("bookOverview.bookGoalSaveFailed", { ns: "directorNext" });
      setErrorMessage(msg);
      toast.error(msg);
    },
  });

  const suggestMutation = useMutation({
    mutationFn: async (currentEndingIdea?: string) => {
      const response = await suggestDirectorBookEndingOptions(novelId, {
        ...(currentEndingIdea !== undefined ? { currentEndingIdea } : {}),
        writingLanguage,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookOverview.bookGoalRecommendFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setErrorMessage(null);
      setEndingOptions(data.options);
      setOptionsNote(data.note ?? null);
      setSelectedOptionId(null);
      if (!editing) {
        setDraft(effectiveBookGoal ? normalizeBookGoal(effectiveBookGoal, effectiveBookGoal.updatedAt) : createEmptyBookGoal());
        setEditBase(effectiveBookGoal ?? null);
        setEditing(true);
      }
    },
    onError: (error) => {
      const msg = error instanceof Error
        ? error.message
        : uiI18n.t("bookOverview.bookGoalRecommendFailed", { ns: "directorNext" });
      setErrorMessage(msg);
      toast.error(msg);
    },
  });

  const organizeMutation = useMutation({
    mutationFn: async () => {
      const response = await organizeDirectorBookGoal(novelId, buildOrganizeBookGoalRequest({
        statement: draft.authorStatement,
        origin: statementOrigin,
        existingBookGoal: normalizeBookGoal({
          ...draft,
          authorStatementSource: bookGoalStatementSource(statementOrigin),
        }, draft.updatedAt),
        writingLanguage,
      }));
      if (!response.success || !response.data?.bookGoal) {
        throw new Error(response.error || uiI18n.t("bookOverview.bookGoalOrganizeFailed", { ns: "directorNext" }));
      }
      return response.data.bookGoal;
    },
    onSuccess: (organized) => {
      setErrorMessage(null);
      const keepAiStatement = statementOrigin !== "author" && draft.authorStatement.trim().length > 0;
      setDraft(normalizeBookGoal({
        ...organized,
        authorStatement: keepAiStatement ? draft.authorStatement : organized.authorStatement,
        authorStatementSource: keepAiStatement ? "ai_suggested" : organized.authorStatementSource,
      }, organized.updatedAt));
      if (keepAiStatement) setStatementOrigin("ai");
      toast.success(uiI18n.t("bookOverview.bookGoalOrganizeSuccess", { ns: "directorNext" }));
    },
    onError: (error) => {
      const msg = error instanceof Error
        ? error.message
        : uiI18n.t("bookOverview.bookGoalOrganizeFailed", { ns: "directorNext" });
      setErrorMessage(msg);
      toast.error(msg);
    },
  });

  const hasSavedGoal = hasBookGoalContent(effectiveBookGoal);
  const displayGoal = effectiveBookGoal ? normalizeBookGoal(effectiveBookGoal, effectiveBookGoal.updatedAt) : null;
  const isMutating = saveMutation.isPending || suggestMutation.isPending || organizeMutation.isPending;

  const overLimit = exceedsBookGoalLimits(draft);

  const updateDraftItem = (key: BookGoalItemKey, patch: { value?: string; source?: GoalSource }) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((item) => {
        if (item.key !== key) return item;
        const nextValue = patch.value !== undefined ? patch.value : item.value;
        const requestedSource = patch.source ?? item.source;
        const nextSource: GoalSource = nextValue.trim()
          ? (requestedSource === "open" && patch.value !== undefined && !patch.source ? "author_locked" : requestedSource)
          : "open";
        return {
          ...item,
          value: nextValue,
          source: nextSource,
          reason: nextSource === "ai_suggested" ? item.reason : undefined,
        };
      }),
    }));
  };

  const handleQuickSourceToggle = (key: BookGoalItemKey, nextSource: GoalSource) => {
    if (!displayGoal || preview) return;
    const expectedItem = displayGoal.items.find((item) => item.key === key);
    if (expectedItem) saveMutation.mutate({ expectedItem, source: nextSource });
  };

  const handleSelectEndingOption = (option: BookEndingOption) => {
    setSelectedOptionId(option.id);
    setStatementOrigin("ai");
    setDraft((prev) => ({
      ...prev,
      authorStatement: formatBookEndingOptionStatement(option, writingLanguage),
      authorStatementSource: "ai_suggested",
      scaleLabel: option.scaleLabel,
      items: prev.items.map((item) => {
        if (item.key === "protagonist_end_state") {
          return {
            key: item.key,
            value: option.protagonistEndState,
            source: "ai_suggested",
            reason: option.whyItFits,
          };
        }
        return item;
      }),
    }));
  };

  const handleSave = () => {
    if (overLimit || isMutating) return;
    const normalized = normalizeBookGoal({
      ...draft,
      authorStatementSource: bookGoalStatementSource(statementOrigin),
      updatedAt: new Date().toISOString(),
    });
    saveMutation.mutate({ expectedBookGoal: editBase, bookGoal: hasBookGoalContent(normalized) ? normalized : null });
  };

  const buildDraftHandoffPrompt = (goalDraft: BookGoal): string => {
    const lines: string[] = [];
    if (goalDraft.authorStatement.trim()) {
      lines.push(goalDraft.authorStatement.trim());
    }
    if (goalDraft.scaleLabel.trim()) {
      lines.push(joinLabel(uiI18n.t("bookOverview.bookGoalScaleLabel", { ns: "directorNext" }), goalDraft.scaleLabel.trim(), writingLanguage));
    }
    for (const key of BOOK_GOAL_ITEM_KEYS) {
      const item = goalDraft.items.find((entry) => entry.key === key);
      if (item?.value.trim()) {
        lines.push(joinLabel(
          uiI18n.t(`bookOverview.bookGoalItem_${key}`, { ns: "directorNext" }),
          item.value.trim(),
          writingLanguage,
        ));
      }
    }
    const summary = lines.join("\n");
    if (!summary) {
      return uiI18n.t("bookOverview.adjustDirectionPrompt", { ns: "directorNext" });
    }
    return uiI18n.t("bookOverview.adjustDirectionPromptWithInput", {
      ns: "directorNext",
      input: summary,
    });
  };

  const handleHandoffDirection = () => {
    if (!onHandoffToBookEdit) return;
    const trimmed = directionInput.trim();
    const prompt = trimmed
      ? uiI18n.t("bookOverview.adjustDirectionPromptWithInput", { ns: "directorNext", input: trimmed })
      : uiI18n.t("bookOverview.adjustDirectionPrompt", { ns: "directorNext" });
    setAdjustingDirection(false);
    setDirectionInput("");
    onHandoffToBookEdit(prompt);
  };

  return (
    <section className="space-y-4 border-t border-border/50 pt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-foreground">
            {uiI18n.t("bookOverview.sectionBookGoal", { ns: "directorNext" })}
          </h3>
          {!editing && displayGoal?.scaleLabel ? (
            <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary">
              {displayGoal.scaleLabel}
            </span>
          ) : null}
        </div>
        {!preview ? (
          <div className="flex flex-wrap items-center gap-2">
            {!editing ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isMutating}
                  onClick={() => suggestMutation.mutate(displayGoal?.authorStatement)}
                >
                  {suggestMutation.isPending ? (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
                  )}
                  {suggestMutation.isPending
                    ? uiI18n.t("bookOverview.bookGoalRecommending", { ns: "directorNext" })
                    : uiI18n.t("bookOverview.bookGoalRecommendCta", { ns: "directorNext" })}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isMutating}
                  onClick={() => {
                    setErrorMessage(null);
                    setDraft(displayGoal ?? createEmptyBookGoal());
                    setEditBase(effectiveBookGoal ?? null);
                    setEditing(true);
                  }}
                >
                  <Pencil className="mr-1.5 size-3.5" aria-hidden="true" />
                  {hasSavedGoal
                    ? uiI18n.t("bookOverview.bookGoalEditCta", { ns: "directorNext" })
                    : uiI18n.t("bookOverview.bookGoalWriteOwnCta", { ns: "directorNext" })}
                </Button>
              </>
            ) : null}
            {onHandoffToBookEdit ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isMutating || (editing && overLimit)}
                onClick={() => {
                  if (editing) {
                    onHandoffToBookEdit(buildDraftHandoffPrompt(draft));
                  } else {
                    setAdjustingDirection((prev) => !prev);
                  }
                }}
              >
                <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
                {uiI18n.t("bookOverview.adjustDirectionCta", { ns: "directorNext" })}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {adjustingDirection && !editing && !preview && onHandoffToBookEdit ? (
        <div className="space-y-3 rounded-xl bg-muted/25 px-4 py-3.5">
          <div className="space-y-1">
            <div className="text-xs font-medium text-foreground">
              {uiI18n.t("bookOverview.adjustDirectionTitle", { ns: "directorNext" })}
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              {uiI18n.t("bookOverview.adjustDirectionHint", { ns: "directorNext" })}
            </p>
          </div>
          <textarea
            rows={3}
            value={directionInput}
            onChange={(event) => setDirectionInput(event.target.value)}
            placeholder={uiI18n.t("bookOverview.adjustDirectionInputPlaceholder", { ns: "directorNext" })}
            className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm leading-6 text-foreground placeholder:text-muted-foreground"
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isMutating}
              onClick={() => {
                setAdjustingDirection(false);
                setDirectionInput("");
              }}
            >
              {uiI18n.t("bookOverview.cancelEdit", { ns: "directorNext" })}
            </Button>
            {directionInput.trim() ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={isMutating}
                onClick={() => {
                  const statement = directionInput.trim();
                  const base = displayGoal ?? createEmptyBookGoal();
                  setDraft({
                    ...base,
                    authorStatement: statement,
                    authorStatementSource: "author_locked",
                  });
                  setStatementOrigin("author");
                  setAdjustingDirection(false);
                  setEditBase(effectiveBookGoal ?? null);
                  setEditing(true);
                }}
              >
                <Wand2 className="mr-1.5 size-3.5" aria-hidden="true" />
                {uiI18n.t("bookOverview.bookGoalOrganizeCta", { ns: "directorNext" })}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              disabled={isMutating}
              onClick={handleHandoffDirection}
            >
              <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
              {uiI18n.t("bookOverview.adjustDirectionPreviewCta", { ns: "directorNext" })}
            </Button>
          </div>
        </div>
      ) : null}

      {errorMessage ? (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
          {errorMessage}
        </div>
      ) : null}

      {editing ? (
        <fieldset disabled={isMutating} className="min-w-0 space-y-5 rounded-xl bg-muted/20 p-4">
          {overLimit ? (
            <p role="alert" className="text-sm text-destructive">
              {uiI18n.t("bookOverview.bookGoalOverLimit", { ns: "directorNext" })}
            </p>
          ) : null}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-foreground">
                {uiI18n.t("bookOverview.bookGoalAuthorStatementLabel", { ns: "directorNext" })}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isMutating || overLimit}
                  onClick={() => suggestMutation.mutate(draft.authorStatement)}
                >
                  {suggestMutation.isPending ? (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
                  )}
                  {suggestMutation.isPending
                    ? uiI18n.t("bookOverview.bookGoalRecommending", { ns: "directorNext" })
                    : uiI18n.t("bookOverview.bookGoalRecommendCta", { ns: "directorNext" })}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isMutating || overLimit}
                  onClick={() => organizeMutation.mutate()}
                >
                  {organizeMutation.isPending ? (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Wand2 className="mr-1.5 size-3.5" aria-hidden="true" />
                  )}
                  {organizeMutation.isPending
                    ? uiI18n.t("bookOverview.bookGoalOrganizing", { ns: "directorNext" })
                    : uiI18n.t("bookOverview.bookGoalOrganizeCta", { ns: "directorNext" })}
                </Button>
              </div>
            </div>
            <textarea
              rows={3}
              value={draft.authorStatement}
              onChange={(event) => {
                const next = nextBookGoalDraftOrigin(statementOrigin, event.target.value);
                setSelectedOptionId(null);
                setStatementOrigin(next.origin);
                setDraft((prev) => ({
                  ...prev,
                  authorStatement: event.target.value,
                  authorStatementSource: bookGoalStatementSource(next.origin),
                }));
              }}
              placeholder={uiI18n.t("bookOverview.bookGoalAuthorStatementPlaceholder", { ns: "directorNext" })}
              className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm leading-6 text-foreground placeholder:text-muted-foreground"
            />
            <GoalLength value={draft.authorStatement} limit={BOOK_GOAL_LIMITS.authorStatement} />
          </div>

          {endingOptions.length > 0 ? (
            <div className="space-y-2.5 border-t border-border/50 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.bookGoalRecommendHeading", { ns: "directorNext" })}
                </div>
                {endingOptions.length >= 2 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs text-primary hover:bg-primary/10"
                    disabled={isMutating}
                    onClick={() => setCompareOpen(true)}
                  >
                    <Columns2 className="mr-1.5 size-3.5" aria-hidden="true" />
                    {uiI18n.t("bookOpeningEndingCompareCta", {
                      ns: "directorNext",
                      count: endingOptions.length,
                    })}
                  </Button>
                ) : null}
              </div>
              {optionsNote ? (
                <p className="text-xs leading-5 text-muted-foreground">{optionsNote}</p>
              ) : null}
              <div className="divide-y divide-border/50 rounded-lg bg-background/70">
                {endingOptions.map((option) => {
                  const selected = selectedOptionId === option.id;
                  const stageChain = (option.stageRoadmapPreview ?? [])
                    .map((stage) => stage.stageName)
                    .filter(Boolean)
                    .join(" → ");
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => handleSelectEndingOption(option)}
                      className={`block w-full px-3.5 py-3 text-left transition ${
                        selected ? "bg-primary/[0.06]" : "hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-foreground">{option.title}</span>
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                            {option.scaleLabel}
                          </span>
                        </div>
                        <span className={`inline-flex items-center gap-1 text-xs font-medium ${selected ? "text-primary" : "text-muted-foreground"}`}>
                          {selected ? <Check className="size-3.5" aria-hidden="true" /> : null}
                          {selected
                            ? uiI18n.t("bookOverview.bookGoalRecommendSelectedBadge", { ns: "directorNext" })
                            : uiI18n.t("bookOverview.bookGoalRecommendUseCta", { ns: "directorNext" })}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-5 text-foreground/90">{option.summary}</p>
                      {stageChain ? (
                        <p className="mt-1 text-[11px] leading-5 text-primary/90">{stageChain}</p>
                      ) : null}
                      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                        {joinLabel(uiI18n.t("bookOverview.bookGoalRecommendWhyFits", { ns: "directorNext" }), option.whyItFits, writingLanguage)}
                        {option.pacingFitNote ? ` · ${option.pacingFitNote}` : ""}
                      </p>
                    </button>
                  );
                })}
              </div>
              {endingOptions.length >= 2 ? (
                <BookEndingComparisonDialog
                  open={compareOpen}
                  onOpenChange={setCompareOpen}
                  options={endingOptions}
                  selectedOptionId={selectedOptionId}
                  note={optionsNote}
                  disabled={isMutating}
                  onSelectOption={handleSelectEndingOption}
                />
              ) : null}
            </div>
          ) : null}

          {draft.scaleWarning ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3.5 py-2.5 text-xs leading-5 text-foreground">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <div className="space-y-0.5">
                <div className="font-medium text-amber-800 dark:text-amber-300">
                  {uiI18n.t("bookOverview.bookGoalScaleWarningTitle", { ns: "directorNext" })}
                </div>
                <p className="text-muted-foreground">{draft.scaleWarning}</p>
              </div>
            </div>
          ) : null}

          <div className="space-y-1.5 border-t border-border/50 pt-4">
            <label className="text-xs font-medium text-muted-foreground">
              {uiI18n.t("bookOverview.bookGoalScaleLabel", { ns: "directorNext" })}
            </label>
            <Input
              value={draft.scaleLabel}
              onChange={(event) => setDraft((prev) => ({ ...prev, scaleLabel: event.target.value }))}
              placeholder={uiI18n.t("bookOverview.bookGoalScalePlaceholder", { ns: "directorNext" })}
              className="h-9 max-w-md bg-background text-sm"
            />
            <GoalLength value={draft.scaleLabel} limit={BOOK_GOAL_LIMITS.scaleLabel} />
          </div>

          <div className="divide-y divide-border/50 border-t border-border/50">
            {BOOK_GOAL_ITEM_KEYS.map((key) => {
              const item = draft.items.find((entry) => entry.key === key) ?? { key, value: "", source: "open" as const };
              return (
                <div key={key} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-medium text-foreground">
                      {uiI18n.t(`bookOverview.bookGoalItem_${key}`, { ns: "directorNext" })}
                    </label>
                    <Select
                      size="sm"
                      aria-label={uiI18n.t(`bookOverview.bookGoalItem_${key}`, { ns: "directorNext" })}
                      value={item.source}
                      onValueChange={(next) => {
                        const nextSource = next as GoalSource;
                        updateDraftItem(key, {
                          source: nextSource,
                          ...(nextSource === "open" ? { value: "" } : {}),
                        });
                      }}
                      className="w-32"
                      options={[
                        { value: "author_locked", label: uiI18n.t("bookOverview.bookGoalSource_author_locked", { ns: "directorNext" }) },
                        { value: "ai_suggested", label: uiI18n.t("bookOverview.bookGoalSource_ai_suggested", { ns: "directorNext" }) },
                        { value: "open", label: uiI18n.t("bookOverview.bookGoalSource_open", { ns: "directorNext" }) },
                      ]}
                    />
                  </div>
                  <Input
                    value={item.value}
                    onChange={(event) => updateDraftItem(key, { value: event.target.value })}
                    placeholder={uiI18n.t("bookOverview.bookGoalItemPlaceholder", { ns: "directorNext" })}
                    className="h-9 bg-background text-sm"
                  />
                  <GoalLength value={item.value} limit={BOOK_GOAL_LIMITS.itemValue} />
                  {item.source === "ai_suggested" && item.reason ? (
                    <p className="text-[11px] leading-5 text-muted-foreground">
                      {uiI18n.t("bookOverview.bookGoalReasonPrefix", { ns: "directorNext" })}{item.reason}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>

          <p className="text-xs leading-5 text-muted-foreground">
            {uiI18n.t("bookOverview.bookGoalSaveScopeNotice", { ns: "directorNext" })}
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isMutating}
              onClick={() => {
                setDraft(createEmptyBookGoal());
                setStatementOrigin("open");
                setSelectedOptionId(null);
              }}
            >
              {uiI18n.t("bookOverview.bookGoalClearCta", { ns: "directorNext" })}
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isMutating}
                onClick={() => {
                  setEditing(false);
                  setErrorMessage(null);
                  setDraft(displayGoal ?? createEmptyBookGoal());
                }}
              >
                {uiI18n.t("bookOverview.cancelEdit", { ns: "directorNext" })}
              </Button>
              {onHandoffToBookEdit && hasBookGoalContent(draft) ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isMutating || overLimit}
                  onClick={() => onHandoffToBookEdit(buildDraftHandoffPrompt(draft))}
                >
                  <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
                  {uiI18n.t("bookOverview.adjustDirectionDraftPreviewCta", { ns: "directorNext" })}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                disabled={isMutating || overLimit}
                onClick={handleSave}
              >
                {saveMutation.isPending ? (
                  <>
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
                    {uiI18n.t("bookOverview.bookGoalSaving", { ns: "directorNext" })}
                  </>
                ) : (
                  uiI18n.t("bookOverview.bookGoalSaveCta", { ns: "directorNext" })
                )}
              </Button>
            </div>
          </div>
        </fieldset>
      ) : !hasSavedGoal || !displayGoal ? (
        <div className="space-y-3 rounded-xl bg-muted/20 p-4">
          <div className="text-sm font-medium text-foreground">
            {uiI18n.t("bookOverview.bookGoalUnsetTitle", { ns: "directorNext" })}
          </div>
          <p className="text-xs leading-6 text-muted-foreground">
            {uiI18n.t("bookOverview.bookGoalUnsetDesc", { ns: "directorNext" })}
          </p>
          {endingFlavor ? (
            <div className="space-y-1 border-t border-border/40 pt-3">
              <div className="text-xs font-medium text-muted-foreground">
                {uiI18n.t("bookOverview.currentEndingFlavorLabel", { ns: "directorNext" })}
              </div>
              <p className="text-sm leading-6 text-foreground">{endingFlavor}</p>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          {displayGoal.authorStatement ? (
            <div className="space-y-1 rounded-xl bg-muted/20 px-4 py-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {uiI18n.t("bookOverview.bookGoalAuthorStatementLabel", { ns: "directorNext" })}
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${sourceBadgeClass(displayGoal.authorStatementSource ?? "author_locked")}`}>
                  {uiI18n.t(`bookOverview.bookGoalSource_${displayGoal.authorStatementSource ?? "author_locked"}`, { ns: "directorNext" })}
                </span>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-7 text-foreground">
                {displayGoal.authorStatement}
              </p>
            </div>
          ) : null}

          {displayGoal.scaleWarning ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3.5 py-2.5 text-xs leading-5 text-foreground">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <div className="space-y-0.5">
                <div className="font-medium text-amber-800 dark:text-amber-300">
                  {uiI18n.t("bookOverview.bookGoalScaleWarningTitle", { ns: "directorNext" })}
                </div>
                <p className="text-muted-foreground">{displayGoal.scaleWarning}</p>
              </div>
            </div>
          ) : null}

          <dl className="divide-y divide-border/50">
            {BOOK_GOAL_ITEM_KEYS.map((key) => {
              const item = displayGoal.items.find((entry) => entry.key === key) ?? { key, value: "", source: "open" as const };
              return (
                <div key={key} className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <dt className="text-xs font-medium text-muted-foreground">
                        {uiI18n.t(`bookOverview.bookGoalItem_${key}`, { ns: "directorNext" })}
                      </dt>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${sourceBadgeClass(item.source)}`}>
                        {uiI18n.t(`bookOverview.bookGoalSource_${item.source}`, { ns: "directorNext" })}
                      </span>
                    </div>
                    <dd className={`text-sm leading-6 ${item.value ? "text-foreground" : "text-muted-foreground"}`}>
                      {item.value || uiI18n.t("bookOverview.bookGoalSource_open", { ns: "directorNext" })}
                    </dd>
                    {item.source === "ai_suggested" && item.reason ? (
                      <p className="text-xs leading-5 text-muted-foreground">
                        {uiI18n.t("bookOverview.bookGoalReasonPrefix", { ns: "directorNext" })}{item.reason}
                      </p>
                    ) : null}
                  </div>
                  {!preview && item.value ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {item.source === "author_locked" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={isMutating}
                          onClick={() => handleQuickSourceToggle(key, "ai_suggested")}
                          className="h-7 px-2 text-xs text-muted-foreground"
                        >
                          <Unlock className="mr-1 size-3" aria-hidden="true" />
                          {uiI18n.t("bookOverview.bookGoalUnlockCta", { ns: "directorNext" })}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={isMutating}
                          onClick={() => handleQuickSourceToggle(key, "author_locked")}
                          className="h-7 px-2 text-xs text-primary"
                        >
                          <Lock className="mr-1 size-3" aria-hidden="true" />
                          {uiI18n.t("bookOverview.bookGoalLockCta", { ns: "directorNext" })}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isMutating}
                        onClick={() => handleQuickSourceToggle(key, "open")}
                        className="h-7 px-2 text-xs text-muted-foreground"
                      >
                        {uiI18n.t("bookOverview.bookGoalSetOpenCta", { ns: "directorNext" })}
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </dl>

          {endingFlavor ? (
            <div className="space-y-1 border-t border-border/50 pt-3">
              <div className="text-xs font-medium text-muted-foreground">
                {uiI18n.t("bookOverview.currentEndingFlavorLabel", { ns: "directorNext" })}
              </div>
              <p className="text-sm leading-6 text-foreground">{endingFlavor}</p>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
