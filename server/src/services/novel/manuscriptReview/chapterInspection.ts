import { chapterInspection } from "@ai-novel/shared/types/director/finalReview/contract";
import { proseParagraphs } from "@ai-novel/shared/types/director/proseReview/discussion";
import type {
  CheckupChapterResultPayload,
  FocusedChapterResultPayload,
  FocusedReviewPlan,
  ManuscriptReviewChapterResultPayload,
  ManuscriptReviewTaskKind,
} from "@ai-novel/shared/types/novel/manuscriptReview";
import { prisma } from "../../../db/prisma";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  buildFinalInspectionContextBlocks,
  finalInspectionPrompt,
} from "../../../prompting/prompts/novel/finalReview/inspection.prompt";
import {
  checkupChapterSignalsPrompt,
  focusedChapterEvidencePrompt,
} from "../../../prompting/prompts/novel/review/manuscriptReview.prompts";
import { readFinalChapter } from "../../../app/director/finalReview/manuscript";
import { anchorFinalFindings, finalModelOptions } from "../../../app/director/finalReview/inspection";
import { anchorAndVerifyQuoteInParagraphs } from "./quoteAnchoring";
import { parseModelKey } from "./types";
import type { FocusedReviewExecutionMode, PeerChapterSummary } from "./crossChapterContext";
import {
  chapterInsufficientDefaultMessage,
  quotesAllUnverifiedMessage,
} from "./reviewMessages";

export interface RunSingleChapterInspectionInput {
  task: {
    id: string;
    novelId: string;
    kind: ManuscriptReviewTaskKind;
    userRequest: string | null;
    modelKey: string;
    plan: FocusedReviewPlan | null;
  };
  chapterRow: {
    chapterId: string;
    chapterOrder: number;
    chapterTitle: string;
    sourceHash: string;
  };
  bookTitle: string;
  bookPremise: string | null;
  totalChapters: number;
  characterNames: string[];
  chapterContent: string;
  previousEnding: string | null;
  reviewMode?: FocusedReviewExecutionMode;
  targetChapterRange?: {
    fromOrder: number;
    toOrder: number;
    totalTargetChapters: number;
  };
  peerChapterSummaries?: PeerChapterSummary[];
  signal: AbortSignal;
}

export async function runSingleChapterInspection(
  input: RunSingleChapterInspectionInput,
): Promise<{
  status: "checked" | "insufficient_evidence";
  result: ManuscriptReviewChapterResultPayload;
  errorMessage: string | null;
}> {
  const { provider, model } = parseModelKey(input.task.modelKey);
  const paragraphs = proseParagraphs(input.chapterContent).fields;

  if (input.task.kind === "final_review") {
    const finalData = await readFinalChapter(
      prisma,
      input.task.novelId,
      input.chapterRow.chapterId,
      input.chapterRow.sourceHash,
    );
    const contextBlocks = buildFinalInspectionContextBlocks(
      finalData.book.bookGoalRaw,
      finalData.book.writingLanguage,
    );
    const response = await runStructuredPrompt({
      asset: finalInspectionPrompt,
      promptInput: finalData.input,
      ...(contextBlocks.length > 0 ? { contextBlocks } : {}),
      options: {
        ...finalModelOptions(input.task.novelId, input.chapterRow.chapterId, finalData.book.contract),
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
        signal: input.signal,
      },
    });
    const report = chapterInspection.parse(response.output);
    report.findings = anchorFinalFindings(report.findings, finalData.input.chapter.paragraphs);
    return {
      status: "checked",
      result: { kind: "final_review", findings: report.findings },
      errorMessage: null,
    };
  }

  if (input.task.kind === "focused_review") {
    const plan = input.task.plan;
    const response = await runStructuredPrompt({
      asset: focusedChapterEvidencePrompt,
      promptInput: {
        bookTitle: input.bookTitle,
        userRequest: input.task.userRequest ?? "",
        planObjective: plan?.objective ?? (input.task.userRequest ?? ""),
        targets: plan?.targets ?? [],
        comparisonMethod: plan?.comparisonMethod ?? "",
        requiredEvidence: plan?.requiredEvidence ?? [],
        chapterOrder: input.chapterRow.chapterOrder,
        chapterTitle: input.chapterRow.chapterTitle,
        paragraphs,
        characterNames: input.characterNames,
        ...(input.reviewMode ? { reviewMode: input.reviewMode } : {}),
        ...(input.targetChapterRange ? { targetChapterRange: input.targetChapterRange } : {}),
        ...(input.peerChapterSummaries ? { peerChapterSummaries: input.peerChapterSummaries } : {}),
      },
      options: {
        novelId: input.task.novelId,
        entrypoint: "manuscript_review",
        stage: "focused_review_chapter",
        provider,
        model,
        temperature: 0.2,
        signal: input.signal,
      },
    });
    const verifiedObservations = response.output.observations.map((obs) => {
      const check = anchorAndVerifyQuoteInParagraphs(paragraphs, obs.paragraph, obs.quote);
      return {
        ...obs,
        paragraph: check.paragraph,
        verified: check.verified,
        ...(check.rejectionReason ? { rejectionReason: check.rejectionReason } : {}),
        ...(check.rejectionReasonUiMessage ? { rejectionReasonUiMessage: check.rejectionReasonUiMessage } : {}),
      };
    });
    const verifiedCount = verifiedObservations.filter((obs) => obs.verified).length;
    const allRejected = verifiedObservations.length > 0 && verifiedCount === 0;
    const isInsufficient = response.output.evidenceStatus === "insufficient_evidence" || allRejected;
    const allRejectedMsg = allRejected ? quotesAllUnverifiedMessage() : null;
    const defaultInsufficientMsg = !allRejected && isInsufficient && !response.output.insufficientReason
      ? chapterInsufficientDefaultMessage()
      : null;
    const payload: FocusedChapterResultPayload = {
      kind: "focused_review",
      evidenceStatus: isInsufficient ? "insufficient_evidence" : response.output.evidenceStatus,
      summary: response.output.summary,
      observations: verifiedObservations,
      insufficientReason: allRejectedMsg
        ? allRejectedMsg.text
        : response.output.insufficientReason,
      ...(allRejectedMsg
        ? { insufficientReasonUiMessage: allRejectedMsg.uiMessage }
        : defaultInsufficientMsg
          ? { insufficientReasonUiMessage: defaultInsufficientMsg.uiMessage }
          : {}),
    };
    return {
      status: isInsufficient ? "insufficient_evidence" : "checked",
      result: payload,
      errorMessage: isInsufficient
        ? (payload.insufficientReason ?? chapterInsufficientDefaultMessage().text)
        : null,
    };
  }

  // full_book_checkup
  const response = await runStructuredPrompt({
    asset: checkupChapterSignalsPrompt,
    promptInput: {
      bookTitle: input.bookTitle,
      bookPremise: input.bookPremise,
      totalChapters: input.totalChapters,
      chapterOrder: input.chapterRow.chapterOrder,
      chapterTitle: input.chapterRow.chapterTitle,
      paragraphs,
      characterNames: input.characterNames,
      previousEnding: input.previousEnding ? input.previousEnding.slice(-1200) : null,
    },
    options: {
      novelId: input.task.novelId,
      entrypoint: "manuscript_review",
      stage: "full_book_checkup_chapter",
      provider,
      model,
      temperature: 0.2,
      signal: input.signal,
    },
  });
  const verifiedSignals = response.output.signals.map((sig) => {
    const check = anchorAndVerifyQuoteInParagraphs(paragraphs, sig.paragraph, sig.quote);
    return {
      ...sig,
      paragraph: check.paragraph,
      verified: check.verified,
      ...(check.rejectionReason ? { rejectionReason: check.rejectionReason } : {}),
      ...(check.rejectionReasonUiMessage ? { rejectionReasonUiMessage: check.rejectionReasonUiMessage } : {}),
    };
  });
  const verifiedCount = verifiedSignals.filter((sig) => sig.verified).length;
  const allRejected = verifiedSignals.length > 0 && verifiedCount === 0;
  const isInsufficient = response.output.evidenceStatus === "insufficient_evidence" || allRejected;
  const allRejectedMsg = allRejected ? quotesAllUnverifiedMessage() : null;
  const defaultInsufficientMsg = !allRejected && isInsufficient && !response.output.insufficientReason
    ? chapterInsufficientDefaultMessage()
    : null;
  const payload: CheckupChapterResultPayload = {
    kind: "full_book_checkup",
    evidenceStatus: isInsufficient ? "insufficient_evidence" : response.output.evidenceStatus,
    summary: response.output.summary,
    signals: verifiedSignals,
    insufficientReason: allRejectedMsg
      ? allRejectedMsg.text
      : response.output.insufficientReason,
    ...(allRejectedMsg
      ? { insufficientReasonUiMessage: allRejectedMsg.uiMessage }
      : defaultInsufficientMsg
        ? { insufficientReasonUiMessage: defaultInsufficientMsg.uiMessage }
        : {}),
  };
  return {
    status: isInsufficient ? "insufficient_evidence" : "checked",
    result: payload,
    errorMessage: isInsufficient
      ? (payload.insufficientReason ?? chapterInsufficientDefaultMessage().text)
      : null,
  };
}
