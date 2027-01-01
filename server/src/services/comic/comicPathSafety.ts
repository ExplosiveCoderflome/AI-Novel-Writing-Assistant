import path from "node:path";
import { AppError } from "../../middleware/errorHandler";

const SAFE_COMIC_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const SAFE_COMIC_FILENAME_RE = /^[A-Za-z0-9._-]{1,255}$/;

/** Strict single-segment identifier validation to prevent directory traversal via route params. */
export function isSafeComicId(value: string): boolean {
  const trimmed = value.trim();
  return SAFE_COMIC_ID_RE.test(trimmed) && !trimmed.includes("..");
}

/** Strict single-segment filename validation (no path separators, no parent-dir segments, no leading dot). */
export function isSafeComicFilename(value: string): boolean {
  const trimmed = value.trim();
  if (!SAFE_COMIC_FILENAME_RE.test(trimmed)) return false;
  if (trimmed.startsWith(".") || trimmed.includes("..")) return false;
  return path.basename(trimmed) === trimmed;
}

/**
 * Resolve path segments strictly within `baseDir`.
 * Returns `null` if any segment escapes `baseDir` or resolves to `baseDir` itself.
 */
export function resolveContainedPath(baseDir: string, ...segments: string[]): string | null {
  if (segments.length === 0) return null;
  for (const segment of segments) {
    if (!segment || segment.includes("\0")) return null;
  }
  const root = path.resolve(baseDir);
  const candidate = path.resolve(root, ...segments);
  const relative = path.relative(root, candidate);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return null;
  }
  return candidate;
}

export function assertContainedPath(baseDir: string, ...segments: string[]): string {
  const resolved = resolveContainedPath(baseDir, ...segments);
  if (!resolved) {
    throw new AppError("非法的资源路径。", 400, { uiMessage: { key: "serviceErrors:invalidResourcePath" } });
  }
  return resolved;
}
