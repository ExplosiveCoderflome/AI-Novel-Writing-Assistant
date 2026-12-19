import {
  BOOK_OPENING_FIELD_LIMITS,
  type BookOpeningBrief,
  type SendBookOpeningMessageInput,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import { AppError } from "../../../middleware/errorHandler";
import { novelReferenceService } from "../../../services/novel/NovelReferenceService";
import { clampOpeningText, type OpeningReferenceBinding } from "./brief";

/** Resolve the explicit selection before either a chat turn or book launch. */
export async function resolveOpeningReferenceBrief(
  brief: BookOpeningBrief,
  input: Pick<SendBookOpeningMessageInput, "referenceBookAnalysisId" | "referenceClosenessMode">,
): Promise<{ brief: BookOpeningBrief; binding: OpeningReferenceBinding | null }> {
  const analysisId = input.referenceBookAnalysisId !== undefined
    ? input.referenceBookAnalysisId?.trim() || null
    : brief.referenceBookAnalysisId?.trim() || null;
  if (!analysisId) {
    return {
      brief: {
        ...brief,
        referenceBookAnalysisId: null,
        referenceBookTitle: "",
        referenceClosenessMode: null,
        referenceCarryoverSummary: "",
      },
      binding: null,
    };
  }

  const meta = await novelReferenceService.getAnalysisSummaryMeta(analysisId);
  if (!meta) {
    throw new AppError("所选参考拆书不可用，请选择已完成的拆书作品，或移除参考后继续。", 400, { uiMessage: { key: "serviceErrors:chooseACompletedReferenceAnalysisOrRemoveTheUnavailableReference" } });
  }
  const closenessMode = input.referenceClosenessMode
    ?? brief.referenceClosenessMode
    ?? "same_genre_skeleton";
  const binding: OpeningReferenceBinding = {
    analysisId: meta.id,
    title: clampOpeningText(meta.documentTitle || meta.title, BOOK_OPENING_FIELD_LIMITS.referenceBookTitle),
    closenessMode,
  };
  const sameSelection = brief.referenceBookAnalysisId === binding.analysisId
    && brief.referenceClosenessMode === binding.closenessMode;
  return {
    binding,
    brief: {
      ...brief,
      referenceBookAnalysisId: binding.analysisId,
      referenceBookTitle: binding.title,
      referenceClosenessMode: binding.closenessMode,
      referenceCarryoverSummary: sameSelection ? brief.referenceCarryoverSummary : "",
    },
  };
}
