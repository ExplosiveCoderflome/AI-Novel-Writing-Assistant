import { authorFeedback, createUiMessageError } from "../../i18n/index.ts";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { CharacterRenamePage, CharacterRenamePreviewInput, CharacterRenameSelection, CharacterRenameStatus } from "@ai-novel/shared/types/characters/rename";
import { apiClient } from "../client";

const path = (novelId: string, characterId: string) => `/director-next/novels/${encodeURIComponent(novelId)}/characters/${encodeURIComponent(characterId)}/rename`;
const inline = {errorPresentation: "inline"} as const;
export interface RenameRecord {id: string; oldName: string; newName: string; status: CharacterRenameStatus; createdAt: string}

export async function listCharacterRenames(novelId: string, characterId: string) {
  return (await apiClient.get<ApiResponse<RenameRecord[]>>(path(novelId, characterId), inline)).data.data ?? [];
}

async function allItems(novelId: string, characterId: string, first: CharacterRenamePage | undefined) {
  if (!first) throw createUiMessageError(authorFeedback("renameRecord"));
  const result = {...first, items: [...first.items]};
  let cursor = first.nextCursor;
  while (cursor) {
    const next = (await apiClient.get<ApiResponse<CharacterRenamePage>>(`${path(novelId, characterId)}/${first.operation.id}`, {...inline, params: {cursor}})).data.data;
    if (!next) throw createUiMessageError(authorFeedback("renameScope"));
    result.items.push(...next.items);
    cursor = next.nextCursor;
  }
  return result;
}

export async function readCharacterRename(novelId: string, characterId: string, id: string) {
  const first = (await apiClient.get<ApiResponse<CharacterRenamePage>>(`${path(novelId, characterId)}/${encodeURIComponent(id)}`, inline)).data.data;
  return allItems(novelId, characterId, first);
}
export async function previewCharacterRename(novelId: string, characterId: string, input: CharacterRenamePreviewInput) {
  const first = (await apiClient.post<ApiResponse<CharacterRenamePage>>(`${path(novelId, characterId)}/preview`, input, inline)).data.data;
  return allItems(novelId, characterId, first);
}
export async function executeCharacterRename(novelId: string, characterId: string, id: string, action: "apply" | "revert", selection: CharacterRenameSelection) {
  const first = (await apiClient.post<ApiResponse<CharacterRenamePage>>(`${path(novelId, characterId)}/${encodeURIComponent(id)}/${action}`, action === "apply" ? {selection} : {}, inline)).data.data;
  return allItems(novelId, characterId, first);
}
