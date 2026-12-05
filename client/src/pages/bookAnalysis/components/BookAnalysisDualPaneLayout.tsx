import { i18n as uiI18n, useTranslation } from "@/i18n";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import type { DocumentChapter } from "@ai-novel/shared/types/knowledge";
import type { ReactNode, RefObject } from "react";
import type {
  BookAnalysisChapterHighlightRange,
  BookAnalysisChapterReaderHandle,
} from "../hooks/useBookAnalysisChapterReader";
import BookAnalysisChapterReader from "./BookAnalysisChapterReader";

interface BookAnalysisDualPaneLayoutProps {
  enabled: boolean;
  chapters: DocumentChapter[];
  sourceVersionContent: string;
  readerRef: RefObject<BookAnalysisChapterReaderHandle | null>;
  currentChapterIndex: number | null;
  highlightRange: BookAnalysisChapterHighlightRange | null;
  onActiveChapterChange: (chapterIndex: number) => void;
  onSelectChapter: (chapterIndex: number) => void;
  children: ReactNode;
}

export default function BookAnalysisDualPaneLayout({
  enabled,
  chapters,
  sourceVersionContent,
  readerRef,
  currentChapterIndex,
  highlightRange,
  onActiveChapterChange,
  onSelectChapter,
  children,
}: BookAnalysisDualPaneLayoutProps) {
  useTranslation("bookAnalysis");
  if (!enabled) {
    return <>{children}</>;
  }

  return (
    <WorkspaceColumns layoutId="book-analysis-reading" className="grid items-start gap-4 workspace-split" minCenter={230}
      left={{ label: uiI18n.t("display.resizeReader", {ns: "bookAnalysis"}), initial: "45%", min: 200 }}>
      <BookAnalysisChapterReader
        ref={readerRef}
        chapters={chapters}
        sourceVersionContent={sourceVersionContent}
        currentChapterIndex={currentChapterIndex}
        highlightRange={highlightRange}
        onActiveChapterChange={onActiveChapterChange}
        onSelectChapter={onSelectChapter}
      />
      <div className="min-w-0">{children}</div>
    </WorkspaceColumns>
  );
}
