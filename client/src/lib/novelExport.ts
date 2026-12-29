import { saveDesktopExportFile } from "./desktop";
import { createDownload } from "./download";

export async function saveNovelExport({ blob, fileName }: { blob: Blob; fileName: string }) {
  const result = await saveDesktopExportFile(blob, fileName);
  if (result !== null) return result.cancelled ? "cancelled" : "saved";
  createDownload(blob, fileName);
  return "started";
}
