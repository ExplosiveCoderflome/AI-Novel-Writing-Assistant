import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {
  BOOK_ANALYSIS_STRUCTURED_FIELD_SPECS,
  BOOK_ANALYSIS_STRUCTURED_FIELD_LABELS,
  type BookAnalysisEvidenceItem,
  type BookAnalysisForeshadowingItem,
  type BookAnalysisPacingBeat,
  type BookAnalysisSection,
  type BookAnalysisTimelineNode,
} from "@ai-novel/shared/types/bookAnalysis";
import {
  groupBookAnalysisTimelineNodesByPhase,
  normalizeBookAnalysisTimelineNodes,
} from "@ai-novel/shared/utils/bookAnalysisTimeline";
import {
  normalizeBookAnalysisForeshadowingLedger,
  normalizeBookAnalysisPacingBeats,
} from "@ai-novel/shared/utils/bookAnalysisPacing";
import { Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { BookAnalysisMode } from "../hooks/bookAnalysisWorkspace.types";
import { BookAnalysisForeshadowingLedger, BookAnalysisPacingCurve } from "./BookAnalysisPacingAndLedgerPanel";

interface SummaryRow {
  key: string;
  label: string;
  values: string[];
  timelineNodes: BookAnalysisTimelineNode[];
  pacingBeats: BookAnalysisPacingBeat[];
  foreshadowingItems: BookAnalysisForeshadowingItem[];
  evidence: BookAnalysisEvidenceItem[];
}

function normalizeStructuredValue(value: unknown): string[] {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean)
      .slice(0, 6);
  }
  return [];
}

function fieldLabel(key: string): string {
  return Object.hasOwn(BOOK_ANALYSIS_STRUCTURED_FIELD_LABELS, key)
    ? uiI18n.t(`display.fields.${key}`, { ns: "bookAnalysis", defaultValue: BOOK_ANALYSIS_STRUCTURED_FIELD_LABELS[key] })
    : key;
}

function buildSummaryRows(section: BookAnalysisSection, evidenceItems?: BookAnalysisEvidenceItem[]): SummaryRow[] {
  const structuredData = section.structuredData;
  if (!structuredData || typeof structuredData !== "object") {
    return [];
  }
  const fieldSpecs = new Map((BOOK_ANALYSIS_STRUCTURED_FIELD_SPECS[section.sectionKey] ?? [])
    .map((field) => [field.key, field.type]));
  const evidenceSource = evidenceItems ?? section.evidence;

  return Object.entries(structuredData)
    .map(([key, value]) => {
      const fieldType = fieldSpecs.get(key);
      const isTimelineNodeArray = fieldType === "timelineNodeArray";
      const isPacingBeatArray = fieldType === "pacingBeatArray";
      const isForeshadowingArray = fieldType === "foreshadowingArray";
      return {
        key,
        label: fieldLabel(key),
        values: isTimelineNodeArray || isPacingBeatArray || isForeshadowingArray ? [] : normalizeStructuredValue(value),
        timelineNodes: isTimelineNodeArray ? normalizeBookAnalysisTimelineNodes(value, 6) : [],
        pacingBeats: isPacingBeatArray ? normalizeBookAnalysisPacingBeats(value) : [],
        foreshadowingItems: isForeshadowingArray ? normalizeBookAnalysisForeshadowingLedger(value) : [],
        evidence: evidenceSource.filter((item) => item.fieldKey === key),
      };
    })
    .filter((row) => row.values.length > 0 || row.timelineNodes.length > 0 || row.pacingBeats.length > 0 || row.foreshadowingItems.length > 0)
    .slice(0, 12);
}

function formatEvidenceTooltip(evidence: BookAnalysisEvidenceItem[]): string {
  return evidence
    .slice(0, 4)
    .map((item) => {
      const indexLabel = item.fieldIndex === undefined ? "" : ` #${item.fieldIndex + 1}`;
      return `[${item.sourceLabel}] ${item.label}${indexLabel}\n${item.excerpt}`;
    })
    .join("\n\n");
}

function getWarningLabels(section: BookAnalysisSection): string[] {
  return Array.from(new Set((section.normalizationWarnings ?? [])
    .map(fieldLabel)
    .filter(Boolean)));
}

function TimelineNodeList({ nodes }: { nodes: BookAnalysisTimelineNode[] }) {
  useUiTranslation("bookAnalysis");
  const groups = groupBookAnalysisTimelineNodesByPhase(nodes, "");
  return (
    <div className="mt-2 space-y-2">
      {groups.map((group) => (
        <div key={group.phase} className="space-y-1.5">
          <div className="text-[11px] font-medium text-muted-foreground">{group.phase || uiI18n.t("display.noPhase", {ns: "bookAnalysis"})}</div>
          {group.nodes.map((node, index) => (
            <div key={`${group.phase}-${node.label}-${index}`} className="rounded-lg bg-background/75 px-2.5 py-2 text-xs">
              <div className="leading-5 text-foreground">{node.label}</div>
              {node.timeHint || node.sourceRefs?.length ? (
                <div className="mt-1 flex flex-wrap gap-1 text-[11px] text-muted-foreground">
                  {node.timeHint ? <span><UiText namespace="bookAnalysis" messageKey="timeLabel" values={{timeHint: (node.timeHint)}} /></span> : null}
                  {node.sourceRefs?.length ? <span><UiText namespace="bookAnalysis" messageKey="sourceLabel" values={{value1: (node.sourceRefs.join(uiI18n.t("display.listSeparator", {ns: "bookAnalysis"})))}} /></span> : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function isHeroSummaryField(key: string): boolean {
  return key === "oneLinePositioning" || key === "mainlineSummary" || key === "protagonistPositioning" || key === "worldFramework";
}

function shouldRenderAsCompactPills(key: string, values: string[]): boolean {
  if (key === "genreTags" || key === "sourceProperNouns") {
    return true;
  }
  if (values.length <= 1) {
    return false;
  }
  const avgLength = values.reduce((sum, item) => sum + item.length, 0) / values.length;
  return avgLength <= 14 && values.every((item) => item.length <= 22);
}

export default function BookAnalysisStructuredSummary({
  section,
  analysisMode = "reference",
  evidenceItems,
  currentChapterIndex = null,
}: {
  section: BookAnalysisSection;
  analysisMode?: BookAnalysisMode;
  evidenceItems?: BookAnalysisEvidenceItem[];
  currentChapterIndex?: number | null;
}) {
  useUiTranslation("bookAnalysis");
  const rows = buildSummaryRows(section, evidenceItems);
  const warningLabels = getWarningLabels(section);
  if (rows.length === 0 && warningLabels.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4 rounded-2xl bg-muted/25 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-medium text-foreground">{analysisMode === "diagnosis" ? uiI18n.t("diagnosisConclusion", {ns: "bookAnalysis"}) : uiI18n.t("keyConclusion", {ns: "bookAnalysis"})}</div>
        <div className="text-xs text-muted-foreground">
          {analysisMode === "diagnosis" ? uiI18n.t("fromStructuredDiagnosis", {ns: "bookAnalysis"}) : uiI18n.t("fromStructuredAnalysis", {ns: "bookAnalysis"})}
        </div>
      </div>
      {warningLabels.length > 0 ? (
        <div className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-foreground"><UiText namespace="bookAnalysis" messageKey="fieldsTruncatedWarning" values={{value1: (warningLabels.join(uiI18n.t("display.listSeparator", {ns: "bookAnalysis"})))}} /></div>
      ) : null}
      {rows.length > 0 ? (
        <div className="grid gap-x-8 gap-y-1 md:grid-cols-2">
          {rows.map((row) => {
            const isVisualBlock = row.pacingBeats.length > 0 || row.foreshadowingItems.length > 0;
            const isHero = (isHeroSummaryField(row.key) && row.values.length === 1) || isVisualBlock;
            const usePills = !isHero && shouldRenderAsCompactPills(row.key, row.values);
            return (
              <div
                key={row.key}
                className={`border-b border-border/35 py-3.5 last:border-b-0 ${isHero ? "md:col-span-2" : ""}`}
              >
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <span>{row.label}</span>
                  {row.evidence.length > 0 ? (
                    <span
                      aria-label={uiI18n.t("sourceExcerptForLabel", {ns: "bookAnalysis", label: uiTextValue((row.label), "template")})}
                      title={formatEvidenceTooltip(row.evidence)}
                    >
                      <Info className="h-3.5 w-3.5 text-primary/80" />
                    </span>
                  ) : null}
                  {currentChapterIndex !== null && row.timelineNodes.length > 0 && row.evidence.some((item) => item.chapterIndex === currentChapterIndex) ? (
                    <Badge variant="secondary">{uiI18n.t("thisChapter", {ns: "bookAnalysis"})}</Badge>
                  ) : null}
                </div>
                {row.pacingBeats.length > 0 ? (
                  <BookAnalysisPacingCurve beats={row.pacingBeats} />
                ) : row.foreshadowingItems.length > 0 ? (
                  <BookAnalysisForeshadowingLedger items={row.foreshadowingItems} />
                ) : row.timelineNodes.length > 0 ? (
                  <TimelineNodeList nodes={row.timelineNodes} />
                ) : isHero ? (
                  <p className="mt-1.5 text-sm leading-6 text-foreground">{row.values[0]}</p>
                ) : usePills ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {row.values.map((value, index) => {
                      const isCurrentChapterValue = currentChapterIndex !== null && row.evidence.some((item) => (
                        item.chapterIndex === currentChapterIndex &&
                        (item.fieldIndex === undefined || item.fieldIndex === index)
                      ));
                      return (
                        <span
                          key={`${row.key}-${index}-${value}`}
                          className="inline-flex items-center gap-1 rounded-md bg-background/85 px-2.5 py-1 text-xs leading-5 text-foreground"
                        >
                          <span>{value}</span>
                          {isCurrentChapterValue ? <Badge variant="secondary">{uiI18n.t("thisChapter", {ns: "bookAnalysis"})}</Badge> : null}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {row.values.map((value, index) => {
                      const isCurrentChapterValue = currentChapterIndex !== null && row.evidence.some((item) => (
                        item.chapterIndex === currentChapterIndex &&
                        (item.fieldIndex === undefined || item.fieldIndex === index)
                      ));
                      return (
                        <li
                          key={`${row.key}-${index}-${value}`}
                          className="flex items-start gap-2 text-[13px] leading-6 text-foreground"
                        >
                          <span className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                          <span className="min-w-0 flex-1 break-words">
                            {value}
                            {isCurrentChapterValue ? <Badge variant="secondary" className="ml-1.5 align-middle">{uiI18n.t("thisChapter", {ns: "bookAnalysis"})}</Badge> : null}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
