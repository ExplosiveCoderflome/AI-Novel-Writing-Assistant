import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {
  BOOK_ANALYSIS_STRUCTURED_FIELD_SPECS,
  BOOK_ANALYSIS_STRUCTURED_FIELD_LABELS,
  type BookAnalysisEvidenceItem,
  type BookAnalysisSection,
  type BookAnalysisTimelineNode,
} from "@ai-novel/shared/types/bookAnalysis";
import {
  groupBookAnalysisTimelineNodesByPhase,
  normalizeBookAnalysisTimelineNodes,
} from "@ai-novel/shared/utils/bookAnalysisTimeline";
import { Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { BookAnalysisMode } from "../hooks/bookAnalysisWorkspace.types";

interface SummaryRow {
  key: string;
  label: string;
  values: string[];
  timelineNodes: BookAnalysisTimelineNode[];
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
      const isTimelineNodeArray = fieldSpecs.get(key) === "timelineNodeArray";
      return {
        key,
        label: fieldLabel(key),
        values: isTimelineNodeArray ? [] : normalizeStructuredValue(value),
        timelineNodes: isTimelineNodeArray ? normalizeBookAnalysisTimelineNodes(value, 6) : [],
        evidence: evidenceSource.filter((item) => item.fieldKey === key),
      };
    })
    .filter((row) => row.values.length > 0 || row.timelineNodes.length > 0)
    .slice(0, 8);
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
  if (rows.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4 rounded-2xl bg-muted/20 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-medium">{analysisMode === "diagnosis" ? uiI18n.t("diagnosisConclusion", {ns: "bookAnalysis"}) : uiI18n.t("keyConclusion", {ns: "bookAnalysis"})}</div>
        <div className="text-xs text-muted-foreground">
          {analysisMode === "diagnosis" ? uiI18n.t("fromStructuredDiagnosis", {ns: "bookAnalysis"}) : uiI18n.t("fromStructuredAnalysis", {ns: "bookAnalysis"})}
        </div>
      </div>
      {warningLabels.length > 0 ? (
        <div className="rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-foreground"><UiText namespace="bookAnalysis" messageKey="fieldsTruncatedWarning" values={{value1: (warningLabels.join(uiI18n.t("display.listSeparator", {ns: "bookAnalysis"})))}} /></div>
      ) : null}
      <div className="grid gap-x-8 gap-y-1 md:grid-cols-2">
        {rows.map((row) => (
          <div key={row.key} className="border-b border-border/35 py-3 last:border-b-0 md:[&:nth-last-child(-n+2)]:border-b-0">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <span>{row.label}</span>
              {row.evidence.length > 0 ? (
                <span
                  aria-label={uiI18n.t("sourceExcerptForLabel", {ns: "bookAnalysis", label: uiTextValue((row.label), "template")})}
                  title={formatEvidenceTooltip(row.evidence)}
                >
                  <Info className="h-3.5 w-3.5 text-primary" />
                </span>
              ) : null}
              {currentChapterIndex !== null && row.timelineNodes.length > 0 && row.evidence.some((item) => item.chapterIndex === currentChapterIndex) ? (
                <Badge variant="secondary">{uiI18n.t("thisChapter", {ns: "bookAnalysis"})}</Badge>
              ) : null}
            </div>
            {row.timelineNodes.length > 0 ? (
              <TimelineNodeList nodes={row.timelineNodes} />
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {row.values.map((value, index) => {
                  const isCurrentChapterValue = currentChapterIndex !== null && row.evidence.some((item) => (
                    item.chapterIndex === currentChapterIndex &&
                    (item.fieldIndex === undefined || item.fieldIndex === index)
                  ));
                  return (
                    <span
                      key={`${row.key}-${index}-${value}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-background/80 px-2.5 py-1.5 text-xs leading-5 text-foreground"
                    >
                      <span>{value}</span>
                      {isCurrentChapterValue ? <Badge variant="secondary">{uiI18n.t("thisChapter", {ns: "bookAnalysis"})}</Badge> : null}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
