import { BOOK_ANALYSIS_SECTIONS, type BookAnalysisSection } from "@ai-novel/shared/types/bookAnalysis";
import { i18n } from "@/i18n";

export function bookAnalysisSectionTitle(section: Pick<BookAnalysisSection, "sectionKey" | "title">): string {
  const definition = BOOK_ANALYSIS_SECTIONS.find((entry) => entry.key === section.sectionKey);
  return definition && definition.title === section.title
    ? i18n.t(`display.sections.${definition.key}`, { ns: "bookAnalysis" })
    : section.title;
}
