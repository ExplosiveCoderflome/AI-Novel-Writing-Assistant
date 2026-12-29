import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { SaveDialogOptions, SaveDialogReturnValue } from "electron";

export async function saveNovelExport(
  input: unknown,
  downloads: string,
  choose: (options: SaveDialogOptions) => Promise<SaveDialogReturnValue>,
  write: (filePath: string, bytes: Uint8Array) => Promise<void> = writeFile,
) {
  if (!input || typeof input !== "object" || !("content" in input) || !("fileName" in input)
    || !(input.content instanceof Uint8Array) || typeof input.fileName !== "string") {
    throw new Error("导出文件数据无效。");
  }
  const name = input.fileName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").trim();
  const suffix = path.extname(name);
  const extension = suffix.slice(1).toLowerCase();
  if (!["txt", "md", "json", "zip"].includes(extension)) throw new Error("导出文件名无效。");
  const fileName = name.slice(0, -suffix.length).slice(0, 180) + suffix;
  const result = await choose({
    title: fileName,
    defaultPath: path.join(downloads, fileName),
    filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
  });
  if (result.canceled || !result.filePath) return { cancelled: true };
  await write(result.filePath, input.content);
  return { cancelled: false };
}
