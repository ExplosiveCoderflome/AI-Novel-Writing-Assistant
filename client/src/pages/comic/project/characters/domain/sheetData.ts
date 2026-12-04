import type { CharacterExpressionData, CharacterSheetData, ComicCharacter } from "@/api/comic";

export function parseSheetData(character: ComicCharacter): CharacterSheetData {
  try {
    return character.sheetData ? JSON.parse(character.sheetData) : { status: "idle" };
  } catch {
    return { status: "idle" };
  }
}

export function getExpressionData(sheetData: CharacterSheetData): CharacterExpressionData {
  return sheetData.assets?.expression ?? { status: "idle" };
}
