import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, RotateCcw, Wand2 } from "lucide-react";
import type {
  SecondDraftPassType,
  SecondDraftPlan,
  SecondDraftUndoReceipt,
} from "@ai-novel/shared/types/novel";
import {
  applyNovelSecondDraftProposals,
  generateNovelSecondDraftPlan,
  undoNovelSecondDraftReceipt,
} from "@/api/novel";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import type { WorkspaceChapter } from "../model";
import { SafeChapterRewriteBox } from "./SafeChapterRewriteBox";

interface SecondDraftSectionProps {
  novelId: string;
  chapters: readonly WorkspaceChapter[];
  maxReadableChapterOrder: number;
  preview?: boolean;
  onApplied?: () => Promise<void> | void;
}

const CORE_PASSES: SecondDraftPassType[] = ["continuity", "structure", "language"];

export function SecondDraftSection({
  novelId,
  chapters,
  maxReadableChapterOrder,
  preview = false,
  onApplied,
}: SecondDraftSectionProps) {
  const { t } = useTranslation("directorNext");
  const queryClient = useQueryClient();
  const llm = useLLMStore();
  const [selectedPasses, setSelectedPasses] = useState<SecondDraftPassType[]>(CORE_PASSES);
  const [fromOrder, setFromOrder] = useState(1);
  const [toOrder, setToOrder] = useState(() => Math.max(1, Math.min(maxReadableChapterOrder || 1, 20)));
  const [plan, setPlan] = useState<SecondDraftPlan | null>(null);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [undoReceipt, setUndoReceipt] = useState<SecondDraftUndoReceipt | null>(null);

  const passLabel = (pass: SecondDraftPassType) => {
    switch (pass) {
      case "continuity":
        return t("readerStudio.secondDraft.passContinuity");
      case "structure":
        return t("readerStudio.secondDraft.passStructure");
      case "character":
        return t("readerStudio.secondDraft.passCharacter");
      case "final_reading":
        return t("readerStudio.secondDraft.passFinalReading");
      case "language":
      default:
        return t("readerStudio.secondDraft.passLanguage");
    }
  };

  const togglePass = (pass: SecondDraftPassType) => {
    setSelectedPasses((prev) => (
      prev.includes(pass)
        ? (prev.length > 1 ? prev.filter((item) => item !== pass) : prev)
        : [...prev, pass]
    ));
  };

  const toggleProposal = (proposalId: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(proposalId)) next.delete(proposalId);
      else next.add(proposalId);
      return next;
    });
  };

  const planMutation = useMutation({
    mutationFn: async () => {
      const safeFrom = Math.max(1, Math.min(fromOrder, maxReadableChapterOrder));
      const safeTo = Math.max(safeFrom, Math.min(toOrder, maxReadableChapterOrder));
      const response = await generateNovelSecondDraftPlan(novelId, {
        fromChapterOrder: safeFrom,
        toChapterOrder: safeTo,
        passes: selectedPasses,
        provider: llm.provider,
        model: llm.model,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setPlan(data);
      setExcludedIds(new Set());
      setUndoReceipt(null);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  const applyMutation = useMutation({
    mutationFn: async () => {
      if (!plan) throw new Error(t("readerStudio.secondDraft.runError"));
      const response = await applyNovelSecondDraftProposals(novelId, {
        proposals: plan.proposals,
        excludeProposalIds: Array.from(excludedIds),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return response.data;
    },
    onSuccess: async (data) => {
      if (data.undoReceipt) {
        setUndoReceipt(data.undoReceipt);
      }
      if (data.appliedIds.length > 0) {
        toast.success(t("readerStudio.secondDraft.applySuccess", { applied: data.appliedIds.length }));
      } else {
        const firstFailed = data.failedItems[0];
        const firstReason = firstFailed ? localizeMessage(firstFailed.uiMessage, firstFailed.reason) : "";
        toast.error(t("readerStudio.secondDraft.applyNoneApplied", {
          skipped: data.skippedIds.length,
          failed: data.failedItems.length,
          reason: firstReason,
        }));
      }
      if (data.appliedIds.length > 0 && (data.skippedIds.length > 0 || data.failedItems.length > 0)) {
        toast.info(t("readerStudio.secondDraft.applySkippedAndFailed", {
          skipped: data.skippedIds.length,
          failed: data.failedItems.length,
        }));
      }
      if (data.warnings?.length) {
        for (const warning of data.warnings) {
          toast.info(localizeMessage(warning.uiMessage, warning.message));
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-book-history", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-workspace-chapter-prose", novelId] }),
      ]);
      await onApplied?.();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  const undoMutation = useMutation({
    mutationFn: async (proposalId?: string) => {
      if (!undoReceipt) throw new Error(t("readerStudio.secondDraft.runError"));
      const response = await undoNovelSecondDraftReceipt(novelId, {
        receipt: undoReceipt,
        proposalId,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return { data: response.data, proposalId };
    },
    onSuccess: async ({ data }) => {
      if (data.restoredProposalIds.length > 0) {
        toast.success(t("readerStudio.secondDraft.undoSuccess", { count: data.restoredProposalIds.length }));
      }
      if (data.blockedItems.length > 0) {
        const firstBlocked = data.blockedItems[0];
        toast.error(t("readerStudio.secondDraft.undoBlocked", {
          count: data.blockedItems.length,
          reason: firstBlocked ? localizeMessage(firstBlocked.uiMessage, firstBlocked.reason) : "",
        }));
      }
      setUndoReceipt((prev) => {
        if (!prev) return null;
        const remaining = prev.entries.filter((entry) => !data.restoredProposalIds.includes(entry.proposalId));
        return remaining.length > 0 ? { ...prev, entries: remaining } : null;
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-book-history", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-workspace-chapter-prose", novelId] }),
      ]);
      await onApplied?.();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  if (maxReadableChapterOrder < 1) {
    return (
      <p className="rounded-lg bg-muted/40 px-4 py-6 text-sm text-muted-foreground">
        {t("readerStudio.reader.noReadableChapters")}
      </p>
    );
  }

  const selectedCount = plan ? plan.proposals.filter((p) => !excludedIds.has(p.proposalId)).length : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4 rounded-lg bg-muted/35 p-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">{t("readerStudio.secondDraft.passesLabel")}</span>
          <div className="flex flex-wrap gap-2">
            {CORE_PASSES.map((pass) => {
              const active = selectedPasses.includes(pass);
              return (
                <button
                  key={pass}
                  type="button"
                  disabled={preview || planMutation.isPending}
                  onClick={() => togglePass(pass)}
                  className={`h-9 rounded-md border px-3 text-xs font-medium transition-colors ${
                    active
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {passLabel(pass)}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
          <span>{t("readerStudio.reader.fromChapter")}</span>
          <input
            type="number"
            min={1}
            max={maxReadableChapterOrder}
            value={fromOrder}
            disabled={preview || planMutation.isPending}
            onChange={(e) => setFromOrder(Math.max(1, Number(e.target.value) || 1))}
            className="h-9 w-24 rounded-md border border-input bg-background px-3 text-sm text-foreground tabular-nums"
          />
        </label>

        <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
          <span>{t("readerStudio.reader.toChapter")}</span>
          <input
            type="number"
            min={1}
            max={maxReadableChapterOrder}
            value={toOrder}
            disabled={preview || planMutation.isPending}
            onChange={(e) => setToOrder(Math.max(1, Number(e.target.value) || 1))}
            className="h-9 w-24 rounded-md border border-input bg-background px-3 text-sm text-foreground tabular-nums"
          />
        </label>

        <Button
          type="button"
          size="sm"
          className="h-9 gap-1.5"
          disabled={preview || planMutation.isPending}
          onClick={() => planMutation.mutate()}
        >
          {planMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}
          <span>{planMutation.isPending ? t("readerStudio.secondDraft.generating") : t("readerStudio.secondDraft.generateAction")}</span>
        </Button>
      </div>

      {undoReceipt && undoReceipt.entries.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100">
          <span>{t("readerStudio.secondDraft.applySuccess", { applied: undoReceipt.entries.length })}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            disabled={undoMutation.isPending}
            onClick={() => undoMutation.mutate(undefined)}
          >
            <RotateCcw className="size-3.5" />
            <span>{undoMutation.isPending ? t("readerStudio.secondDraft.undoing") : t("readerStudio.secondDraft.undoBatch")}</span>
          </Button>
        </div>
      ) : null}

      {!plan ? (
        <p className="text-xs leading-6 text-muted-foreground">{t("readerStudio.secondDraft.emptyHint")}</p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">{localizeMessage(plan.summaryUiMessage, plan.summary)}</p>
              <p className="text-xs text-muted-foreground">
                {t("readerStudio.secondDraft.selectedCount", { selected: selectedCount, total: plan.proposals.length })}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              className="h-9 gap-1.5"
              disabled={preview || selectedCount === 0 || applyMutation.isPending}
              onClick={() => applyMutation.mutate()}
            >
              {applyMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
              <span>
                {applyMutation.isPending
                  ? t("readerStudio.secondDraft.applying")
                  : t("readerStudio.secondDraft.applySelected", { count: selectedCount })}
              </span>
            </Button>
          </div>

          <div className="divide-y divide-border/60">
            {plan.proposals.map((prop) => {
              const checked = !excludedIds.has(prop.proposalId);
              const undoEntry = undoReceipt?.entries.find((e) => e.proposalId === prop.proposalId);
              return (
                <div key={prop.proposalId} className="space-y-2.5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={preview || applyMutation.isPending}
                        onChange={() => toggleProposal(prop.proposalId)}
                        className="size-4 rounded border-input"
                      />
                      <span>
                        {t("readerStudio.reader.chapterTitleLine", { order: prop.chapterOrder, title: prop.chapterTitle })}
                      </span>
                      <span className="rounded bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
                        {passLabel(prop.pass)}
                      </span>
                    </label>
                    {undoEntry ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 gap-1 text-xs text-muted-foreground hover:text-foreground"
                        disabled={undoMutation.isPending}
                        onClick={() => undoMutation.mutate(prop.proposalId)}
                      >
                        <RotateCcw className="size-3.5" />
                        <span>{t("readerStudio.secondDraft.undoItem")}</span>
                      </Button>
                    ) : null}
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">{prop.reason}</p>
                  <div className="grid gap-2 text-xs sm:grid-cols-2">
                    <div className="rounded-md bg-muted/40 p-2.5">
                      <div className="mb-1 font-medium text-muted-foreground">{t("readerStudio.secondDraft.beforeLabel")}</div>
                      <p className="leading-5 text-foreground/85">{prop.targetQuote}</p>
                    </div>
                    <div className="rounded-md bg-primary/5 p-2.5">
                      <div className="mb-1 font-medium text-primary">{t("readerStudio.secondDraft.afterLabel")}</div>
                      <p className="leading-5 text-foreground">{prop.replacementText}</p>
                    </div>
                  </div>
                  {prop.impactWarning ? (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      {t("readerStudio.secondDraft.impactLabel")}{t("readerStudio.punctuation.colon")}{localizeMessage(prop.impactWarningUiMessage ?? undefined, prop.impactWarning)}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <SafeChapterRewriteBox novelId={novelId} chapters={chapters} preview={preview} />
    </div>
  );
}
