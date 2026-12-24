import { BookAnalysisSettlementError } from "../caching/bookAnalysis.budget";
import type { DocumentChapter } from "@ai-novel/shared/types/knowledge";
import type { DocumentChapterService } from "../../knowledge/DocumentChapterService";
import { withExecutionSignal } from "../../../platform/runtime/execution";
import { isBookAnalysisRequestAborted } from "../shared/bookAnalysis.invocation";
import { analysisSignal, isAnalysisAborted } from "./lifecycle";

export async function getDocumentChaptersSafely(
  documentChapterService: DocumentChapterService,
  documentVersionId: string,
  content: string,
  options: { analysisId?: string } = {},
): Promise<DocumentChapter[]> {
  try {
    const signal = analysisSignal();
    const ensureOptions = {
      ...(options.analysisId ? { analysisId: options.analysisId } : {}),
      ...(signal ? { signal } : {}),
    };
    const result = await (signal
      ? withExecutionSignal(signal, () => documentChapterService.ensureChaptersForVersion(documentVersionId, undefined, ensureOptions))
      : documentChapterService.ensureChaptersForVersion(documentVersionId, undefined, ensureOptions));
    return result.chapters;
  } catch (error) {
    if (error instanceof BookAnalysisSettlementError || isAnalysisAborted(error) || isBookAnalysisRequestAborted(error)) throw error;
    return [{
      id: "inline-single-chapter",
      documentVersionId,
      chapterIndex: 0,
      title: "全文",
      startOffset: 0,
      endOffset: content.length,
      charCount: content.length,
      summary: null,
      splitter: "single",
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    }];
  }
}
