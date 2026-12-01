import {createHash} from "node:crypto";
interface ScanDocument {model: string; id: string; chapterOrder: number | null; fields: Record<string, string>}

/** Body changes are handled per chapter; added/removed sources and metadata changes require a fresh preview. */
export function renameScanFingerprint(documents: ScanDocument[]): string {
  const sources = documents.map(document => [document.model, document.id, document.chapterOrder,
    document.model === "chapter" ? null : Object.entries(document.fields).sort(([a], [b]) => a.localeCompare(b))]);
  return createHash("sha256").update(JSON.stringify(sources.sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1]))))).digest("hex");
}
