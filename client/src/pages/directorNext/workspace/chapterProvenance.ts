import { i18n as uiI18n } from "../../../i18n/index.ts";
import { hasChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import type { ChapterAuthorProvenance } from "@ai-novel/shared/types/novel";
import type { WorkspaceChapter } from "./model";

export function resolveWorkspaceChapterProvenance(
  chapter: Pick<WorkspaceChapter, "authorProvenance" | "content" | "hasContent" | "contentAvailability">,
): ChapterAuthorProvenance | null {
  if (chapter.authorProvenance === "human_locked") {
    return "human_locked";
  }
  if (!hasChapterProse(chapter)) {
    return null;
  }
  return chapter.authorProvenance ?? "ai_generated";
}

export function provenanceLabel(provenance: ChapterAuthorProvenance | null): string | null {
  if (provenance === "human_locked") return uiI18n.t("lockedDraft", { ns: "interaction" });
  if (provenance === "human_edited") return uiI18n.t("editedDraft", { ns: "interaction" });
  if (provenance === "ai_generated") return uiI18n.t("generatedDraft", { ns: "interaction" });
  return null;
}

export function provenanceHint(provenance: ChapterAuthorProvenance | null): string | null {
  if (provenance === "human_locked") return uiI18n.t("lockedHint", { ns: "interaction" });
  if (provenance === "human_edited") return uiI18n.t("editedHint", { ns: "interaction" });
  if (provenance === "ai_generated") return uiI18n.t("generatedHint", { ns: "interaction" });
  return null;
}
