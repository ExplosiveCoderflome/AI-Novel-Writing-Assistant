import { useState } from "react";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import {
  BOOK_ANALYSIS_CHARACTER_DIMENSION_LABELS,
  type BookAnalysisCharacterEvidenceItem,
  type BookAnalysisCharacterProfileSection,
} from "@ai-novel/shared/types/bookAnalysisCharacter";
import MarkdownViewer from "@/components/common/MarkdownViewer";

interface BookAnalysisCharacterDeepSectionsProps {
  profileSections: BookAnalysisCharacterProfileSection[];
  evidence: BookAnalysisCharacterEvidenceItem[];
}

function EvidenceQuoteList({ items }: { items: BookAnalysisCharacterEvidenceItem[] }) {
  useUiTranslation("bookAnalysis");
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="mt-3 space-y-2 border-t border-border/35 pt-3">
      <div className="text-[11px] font-medium text-muted-foreground">
        <UiText namespace="bookAnalysis" messageKey="dimensionEvidenceCount" values={{ count: items.length }} />
      </div>
      <div className="space-y-2">
        {items.slice(0, 5).map((item, index) => {
          const text = (item.quote || item.excerpt || "").trim();
          if (!text) {
            return null;
          }
          return (
            <blockquote
              key={`${item.label}-${index}`}
              className="rounded-lg border-l-2 border-primary/40 bg-background/75 px-3 py-2 text-xs leading-6 text-muted-foreground"
            >
              <div className="mb-0.5 flex flex-wrap items-center gap-2 text-[11px]">
                {item.label ? <span className="font-medium text-foreground">{item.label}</span> : null}
                {typeof item.chapterIndex === "number" && item.chapterIndex >= 0 ? (
                  <span className="rounded bg-muted/70 px-1.5 py-0.5 text-foreground/80">
                    <UiText namespace="bookAnalysis" messageKey="chapterNumber" values={{ value1: item.chapterIndex + 1 }} />
                  </span>
                ) : null}
                {item.sourceLabel ? <span>{item.sourceLabel}</span> : null}
              </div>
              <p className="whitespace-pre-wrap text-foreground/85">{text}</p>
            </blockquote>
          );
        })}
      </div>
    </div>
  );
}

export default function BookAnalysisCharacterDeepSections({
  profileSections,
  evidence,
}: BookAnalysisCharacterDeepSectionsProps) {
  useUiTranslation("bookAnalysis");
  const readableSections = profileSections.filter((section) => section.content?.trim());
  const [selectedDimension, setSelectedDimension] = useState<string>(readableSections[0]?.dimension ?? "");

  if (readableSections.length === 0 && evidence.length === 0) {
    return null;
  }

  const activeSection = readableSections.find((section) => section.dimension === selectedDimension)
    ?? readableSections[0]
    ?? null;

  return (
    <section className="mt-5 space-y-3 border-t border-border/40 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-medium text-foreground">
          {uiI18n.t("deepDimensionAnalysis", { ns: "bookAnalysis" })}
        </div>
        {readableSections.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {readableSections.map((section) => {
              const active = activeSection?.dimension === section.dimension;
              const label = section.title?.trim()
                || BOOK_ANALYSIS_CHARACTER_DIMENSION_LABELS[section.dimension]
                || section.dimension;
              return (
                <button
                  key={section.dimension}
                  type="button"
                  onClick={() => setSelectedDimension(section.dimension)}
                  className={`rounded-lg px-2.5 py-1 text-xs transition-colors ${
                    active
                      ? "bg-primary/10 font-medium text-primary ring-1 ring-primary/30"
                      : "bg-background/75 text-muted-foreground hover:bg-background hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {activeSection ? (
        <div className="rounded-xl bg-background/80 p-4">
          <MarkdownViewer content={activeSection.content} className="w-full" />
          <EvidenceQuoteList items={activeSection.evidence} />
        </div>
      ) : (
        <EvidenceQuoteList items={evidence} />
      )}
    </section>
  );
}
