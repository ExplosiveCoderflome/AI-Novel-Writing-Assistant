import type { BookAnalysisDetail, BookAnalysisSection, BookAnalysisStatus } from "@ai-novel/shared/types/bookAnalysis";
import type { BookAnalysisCharacter } from "@ai-novel/shared/types/bookAnalysisCharacter";
import type { SectionDraft } from "./bookAnalysis.types";
import { i18n, formatDateTime } from "../../i18n/index.ts";

export function formatStatus(status: BookAnalysisStatus | BookAnalysisSection["status"]): string {
  switch (status) {
    case "draft":
      return i18n.t("presentation.statuses.draft", {ns:"bookAnalysis"});
    case "queued":
      return i18n.t("presentation.statuses.queued", {ns:"bookAnalysis"});
    case "running":
      return i18n.t("presentation.statuses.running", {ns:"bookAnalysis"});
    case "succeeded":
      return i18n.t("presentation.statuses.succeeded", {ns:"bookAnalysis"});
    case "failed":
      return i18n.t("presentation.statuses.failed", {ns:"bookAnalysis"});
    case "cancelled":
      return i18n.t("presentation.statuses.cancelled", {ns:"bookAnalysis"});
    case "archived":
      return i18n.t("presentation.statuses.archived", {ns:"bookAnalysis"});
    case "idle":
      return i18n.t("presentation.statuses.idle", {ns:"bookAnalysis"});
    default:
      return status;
  }
}

export function formatStage(stage?: string | null): string {
  switch (stage) {
    case "loading_cache":
      return i18n.t("presentation.stages.loading_cache", {ns:"bookAnalysis"});
    case "preparing_notes":
      return i18n.t("presentation.stages.preparing_notes", {ns:"bookAnalysis"});
    case "reducing_notes":
      return i18n.t("presentation.stages.reducing_notes", {ns:"bookAnalysis"});
    case "generating_overview":
      return i18n.t("presentation.stages.generating_overview", {ns:"bookAnalysis"});
    case "generating_sections":
      return i18n.t("presentation.stages.generating_sections", {ns:"bookAnalysis"});
    default:
      return stage?.trim() || i18n.t("presentation.unavailable", {ns:"bookAnalysis"});
  }
}

export { BOOK_ANALYSIS_BUDGET_EXCEEDED_CODE, isBookAnalysisBudgetExceeded } from "./domain/analysisBudget.ts";

export function formatDate(value?: string | null): string {
  if (!value) {
    return i18n.t("presentation.unavailable", {ns:"bookAnalysis"});
  }
  return formatDateTime(value);
}

export function formatCompactDate(value?: string | null): string {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return formatDate(value);
  }
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  const pad = (n: number) => String(n).padStart(2, "0");
  const monthDay = `${date.getMonth() + 1}/${date.getDate()}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return sameYear ? `${monthDay} ${time}` : `${date.getFullYear()}/${monthDay}`;
}

export function syncDrafts(detail: BookAnalysisDetail): Record<string, SectionDraft> {
  return Object.fromEntries(detail.sections.map((section) => [section.id, buildSectionDraft(section)]));
}

export function createDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function buildSectionDraft(section: BookAnalysisSection): SectionDraft {
  return {
    editedContent: section.editedContent?.trim() ? section.editedContent : section.aiContent ?? "",
    notes: section.notes ?? "",
    focusInstruction: section.focusInstruction ?? "",
    frozen: section.frozen,
    optimizeInstruction: "",
    optimizePreview: "",
  };
}

export function buildSectionUpdate(draft: SectionDraft, savedDraft: SectionDraft) {
  return {
    ...(draft.editedContent !== savedDraft.editedContent
      ? { editedContent: draft.editedContent.trim() ? draft.editedContent : null }
      : {}),
    notes: draft.notes.trim() ? draft.notes : null,
    focusInstruction: draft.focusInstruction.trim() ? draft.focusInstruction : null,
    frozen: draft.frozen,
  };
}

export function availableChapterAnchors(
  character: Pick<BookAnalysisCharacter, "evidence" | "profileSections" | "arcs" | "scenes" | "appearance">,
): number[] {
  const chapterIndexes = [
    ...character.evidence.map((item) => item.chapterIndex),
    ...character.profileSections.flatMap((section) => section.evidence.map((item) => item.chapterIndex)),
    ...character.arcs.map((arc) => arc.chapterIndex),
    ...character.scenes.flatMap((scene) => scene.evidence.map((item) => item.chapterIndex)),
  ]
    .filter((chapterIndex): chapterIndex is number => typeof chapterIndex === "number" && chapterIndex >= 0)
    .map((chapterIndex) => chapterIndex + 1);
  const appearanceChapterOrders = (character.appearance?.snapshots ?? [])
    .filter((snapshot) => snapshot.chapterIndex >= 0 && snapshot.evidence.length > 0)
    .map((snapshot) => snapshot.chapterIndex + 1);
  return [...new Set([...chapterIndexes, ...appearanceChapterOrders])].sort((left, right) => left - right);
}
