import { useEffect, useState } from "react";
import { Loader2, SlidersHorizontal, Sparkles, Trash2 } from "lucide-react";
import {
  ASSISTANT_CONTEXT_SECTIONS_BY_KIND,
  createDefaultAssistantContextConfig,
  type AssistantCompressedSummary,
  type AssistantContextConfig,
  type AssistantKind,
} from "@ai-novel/shared/types/assistantEnhancements";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import {
  clearAssistantSessionSummary,
  compressAssistantSession,
  updateAssistantSession,
} from "@/api/assistantSessions";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

const SECTION_LABEL_KEYS = {
  catalog: "contextSection_catalog",
  current_brief: "contextSection_current_brief",
  reference_book: "contextSection_reference_book",
  book_contract: "contextSection_book_contract",
  world: "contextSection_world",
  directives: "contextSection_directives",
  characters: "contextSection_characters",
  volumes: "contextSection_volumes",
  chapter_plans: "contextSection_chapter_plans",
  ledgers: "contextSection_ledgers",
  on_demand_research: "contextSection_on_demand_research",
  story_meta: "contextSection_story_meta",
  chapters: "contextSection_chapters",
  payoffs: "contextSection_payoffs",
  facts: "contextSection_facts",
  prior_proposal: "contextSection_prior_proposal",
} as const;

function sectionLabel(section: string): string {
  const key = SECTION_LABEL_KEYS[section as keyof typeof SECTION_LABEL_KEYS];
  return key ? uiI18n.t(key, { ns: "agentConversation" }) : section;
}

export function AssistantContextPanel({
  assistantKind,
  resourceId,
  sessionId,
  contextConfig,
  compressedSummary,
  writingLanguage,
  open,
  onOpenChange,
  onChanged,
  supportsChapterRange,
}: {
  assistantKind: AssistantKind;
  resourceId: string;
  sessionId: string;
  contextConfig?: AssistantContextConfig;
  compressedSummary?: AssistantCompressedSummary | null;
  writingLanguage?: WritingLanguage;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
  supportsChapterRange?: boolean;
}) {
  useUiTranslation("agentConversation");
  const allSections = ASSISTANT_CONTEXT_SECTIONS_BY_KIND[assistantKind];
  const resolved = contextConfig ?? createDefaultAssistantContextConfig(assistantKind);

  const [selectedSections, setSelectedSections] = useState<string[]>(
    resolved.includedSections ?? [...allSections],
  );
  const [rangeFrom, setRangeFrom] = useState<string>(resolved.chapterRange?.from ? String(resolved.chapterRange.from) : "");
  const [rangeTo, setRangeTo] = useState<string>(resolved.chapterRange?.to ? String(resolved.chapterRange.to) : "");
  const [maxHistoryTurns, setMaxHistoryTurns] = useState<number>(resolved.maxHistoryTurns);
  const [autoSummarize, setAutoSummarize] = useState<boolean>(resolved.autoSummarize);
  const [thresholdTurns, setThresholdTurns] = useState<number>(resolved.summarizeThresholdTurns);
  const [saving, setSaving] = useState(false);
  const [compressing, setCompressing] = useState(false);

  useEffect(() => {
    setSelectedSections(resolved.includedSections ?? [...allSections]);
    setRangeFrom(resolved.chapterRange?.from ? String(resolved.chapterRange.from) : "");
    setRangeTo(resolved.chapterRange?.to ? String(resolved.chapterRange.to) : "");
    setMaxHistoryTurns(resolved.maxHistoryTurns);
    setAutoSummarize(resolved.autoSummarize);
    setThresholdTurns(resolved.summarizeThresholdTurns);
  }, [
    sessionId,
    resolved.maxHistoryTurns,
    resolved.autoSummarize,
    resolved.summarizeThresholdTurns,
    resolved.chapterRange?.from,
    resolved.chapterRange?.to,
    resolved.includedSections?.join(","),
  ]);

  const toggleSection = (key: string) => {
    setSelectedSections((prev) => (
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    ));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const fromNum = Number.parseInt(rangeFrom, 10);
      const toNum = Number.parseInt(rangeTo, 10);
      const response = await updateAssistantSession(assistantKind, resourceId, sessionId, {
        contextConfig: {
          includedSections: selectedSections,
          chapterRange: supportsChapterRange && (Number.isFinite(fromNum) && fromNum > 0 || Number.isFinite(toNum) && toNum > 0)
            ? {
              from: Number.isFinite(fromNum) && fromNum > 0 ? fromNum : null,
              to: Number.isFinite(toNum) && toNum > 0 ? toNum : null,
            }
            : null,
          maxHistoryTurns: Math.min(30, Math.max(1, maxHistoryTurns)),
          autoSummarize,
          summarizeThresholdTurns: Math.min(20, Math.max(1, thresholdTurns)),
        },
      });
      if (!response.success) {
        toast.error(response.error || uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
        return;
      }
      toast.success(uiI18n.t("contextSettingsSavedToast", { ns: "agentConversation" }));
      onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
    } finally {
      setSaving(false);
    }
  };

  const handleCompress = async () => {
    setCompressing(true);
    try {
      const response = await compressAssistantSession(
        assistantKind,
        resourceId,
        sessionId,
        writingLanguage ? { writingLanguage } : {},
      );
      if (!response.success || !response.data) {
        toast.error(response.error || uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
        return;
      }
      toast.success(uiI18n.t("contextCompressDoneToast", {
        ns: "agentConversation",
        count: response.data.summarizedTurnCount,
      }));
      onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
    } finally {
      setCompressing(false);
    }
  };

  const handleClearSummary = async () => {
    try {
      const response = await clearAssistantSessionSummary(assistantKind, resourceId, sessionId);
      if (!response.success) {
        toast.error(response.error || uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
        return;
      }
      toast.success(uiI18n.t("contextSummaryClearedToast", { ns: "agentConversation" }));
      onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => onOpenChange(true)}
        className="inline-flex items-center gap-1 rounded-full bg-muted/60 px-2.5 py-1 text-[11px] text-muted-foreground transition hover:bg-muted hover:text-foreground"
      >
        <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
        <span>{uiI18n.t("contextToggleButton", { ns: "agentConversation" })}</span>
        {compressedSummary ? (
          <span className="rounded-full bg-primary/15 px-1.5 text-[10px] text-primary">
            {uiI18n.t("sessionCompressedBadge", { ns: "agentConversation" })}
          </span>
        ) : null}
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-xl bg-muted/35 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <SlidersHorizontal className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>{uiI18n.t("contextPanelTitle", { ns: "agentConversation" })}</span>
        </div>
        <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => onOpenChange(false)}>
          {uiI18n.t("sessionCancel", { ns: "agentConversation" })}
        </Button>
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-muted-foreground">
          {uiI18n.t("contextSectionsLabel", { ns: "agentConversation" })}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1.5">
          {allSections.map((section) => (
            <label key={section} className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]">
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-primary"
                checked={selectedSections.includes(section)}
                onChange={() => toggleSection(section)}
              />
              <span>{sectionLabel(section)}</span>
            </label>
          ))}
        </div>
      </div>

      {supportsChapterRange ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-muted-foreground">
            {uiI18n.t("contextChapterRangeLabel", { ns: "agentConversation" })}
          </span>
          <input
            type="number"
            min={1}
            value={rangeFrom}
            onChange={(event) => setRangeFrom(event.target.value)}
            placeholder={uiI18n.t("contextChapterRangeFrom", { ns: "agentConversation" })}
            className="h-7 w-20 rounded-md border border-input bg-background px-2 text-[11px]"
          />
          <span className="text-muted-foreground">-</span>
          <input
            type="number"
            min={1}
            value={rangeTo}
            onChange={(event) => setRangeTo(event.target.value)}
            placeholder={uiI18n.t("contextChapterRangeTo", { ns: "agentConversation" })}
            className="h-7 w-20 rounded-md border border-input bg-background px-2 text-[11px]"
          />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <label className="inline-flex items-center gap-1.5 text-[11px]">
          <span className="text-muted-foreground">
            {uiI18n.t("contextHistoryTurnsLabel", { ns: "agentConversation" })}
          </span>
          <input
            type="number"
            min={1}
            max={30}
            value={maxHistoryTurns}
            onChange={(event) => setMaxHistoryTurns(Number(event.target.value) || 12)}
            className="h-7 w-14 rounded-md border border-input bg-background px-2 text-[11px]"
          />
        </label>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px]">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-primary"
            checked={autoSummarize}
            onChange={(event) => setAutoSummarize(event.target.checked)}
          />
          <span>{uiI18n.t("contextAutoSummarizeLabel", { ns: "agentConversation" })}</span>
        </label>
        {autoSummarize ? (
          <label className="inline-flex items-center gap-1.5 text-[11px]">
            <span className="text-muted-foreground">
              {uiI18n.t("contextSummarizeThresholdLabel", { ns: "agentConversation" })}
            </span>
            <input
              type="number"
              min={1}
              max={20}
              value={thresholdTurns}
              onChange={(event) => setThresholdTurns(Number(event.target.value) || 4)}
              className="h-7 w-14 rounded-md border border-input bg-background px-2 text-[11px]"
            />
          </label>
        ) : null}
        <Button type="button" size="sm" className="h-7 px-2.5 text-[11px]" disabled={saving} onClick={() => void handleSave()}>
          {uiI18n.t("sessionSave", { ns: "agentConversation" })}
        </Button>
      </div>

      <div className="space-y-1.5 border-t border-border/50 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-muted-foreground">
            {compressedSummary
              ? uiI18n.t("contextSummaryHeader", { ns: "agentConversation", count: compressedSummary.summarizedTurnCount })
              : uiI18n.t("contextSummaryEmpty", { ns: "agentConversation" })}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 gap-1 px-2 text-[11px]"
              disabled={compressing}
              onClick={() => void handleCompress()}
            >
              {compressing ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3 w-3" aria-hidden="true" />}
              <span>
                {compressing
                  ? uiI18n.t("contextCompressing", { ns: "agentConversation" })
                  : uiI18n.t("contextCompressNow", { ns: "agentConversation" })}
              </span>
            </Button>
            {compressedSummary ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                onClick={() => void handleClearSummary()}
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>{uiI18n.t("contextClearSummary", { ns: "agentConversation" })}</span>
              </Button>
            ) : null}
          </div>
        </div>
        {compressedSummary ? (
          <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg bg-background/70 p-2 text-[11px] leading-5">
            <p className="whitespace-pre-wrap text-foreground">{compressedSummary.summaryText}</p>
            {compressedSummary.keyDecisions.length > 0 ? (
              <div>
                <div className="font-medium text-muted-foreground">
                  {uiI18n.t("contextSummaryKeyDecisions", { ns: "agentConversation" })}
                </div>
                <ul className="list-disc pl-4 text-foreground/90">
                  {compressedSummary.keyDecisions.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </div>
            ) : null}
            {compressedSummary.openQuestions.length > 0 ? (
              <div>
                <div className="font-medium text-muted-foreground">
                  {uiI18n.t("contextSummaryOpenQuestions", { ns: "agentConversation" })}
                </div>
                <ul className="list-disc pl-4 text-foreground/90">
                  {compressedSummary.openQuestions.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
