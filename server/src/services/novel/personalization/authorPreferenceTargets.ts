import type {
  AuthorPreferenceException,
  AuthorPreferenceScope,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { AppError } from "../../../middleware/errorHandler";

/**
 * A narrow preference without its target can never be resolved, and must never be
 * stored as a wider one. Reject it so the author picks the target explicitly.
 */
export function assertAuthorPreferenceTarget(input: {
  scope: AuthorPreferenceScope;
  characterId?: string | null;
  sceneTag?: string | null;
  chapterOrder?: number | null;
}): void {
  if (input.scope === "scene" && !input.sceneTag?.trim()) {
    throw new AppError("指定场景的偏好必须填写场景名称。", 400, {
      uiMessage: { key: "serviceErrors:authorPreferenceSceneTagRequired" },
    });
  }
  if (input.scope === "character" && !input.characterId?.trim()) {
    throw new AppError("指定角色的偏好必须选择角色。", 400, {
      uiMessage: { key: "serviceErrors:authorPreferenceCharacterRequired" },
    });
  }
  if (input.scope === "once" && !(Number.isInteger(input.chapterOrder) && Number(input.chapterOrder) >= 1)) {
    throw new AppError("单章偏好必须指定生效章节。", 400, {
      uiMessage: { key: "serviceErrors:authorPreferenceChapterRequired" },
    });
  }
}

export function normalizeAuthorPreferenceException(exception: AuthorPreferenceException): AuthorPreferenceException {
  const characterId = exception.characterId?.trim() || null;
  const sceneTag = exception.sceneTag?.trim() || null;
  const chapterOrder = exception.chapterOrder ?? null;
  if (!characterId && !sceneTag && chapterOrder === null) {
    throw new AppError("例外至少需要指定一个角色、场景或章节。", 400, {
      uiMessage: { key: "serviceErrors:authorPreferenceExceptionTargetRequired" },
    });
  }
  return { characterId, sceneTag, chapterOrder, note: exception.note.trim() };
}
