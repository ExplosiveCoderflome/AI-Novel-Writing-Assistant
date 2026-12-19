export function normalizeCoverLocalPath(localPath: string | null | undefined): string | null {
  const normalized = localPath?.trim() ?? "";
  return normalized.length > 0 ? normalized : null;
}

export async function copyCoverLocalPath(localPath: string | null | undefined): Promise<boolean> {
  const normalized = normalizeCoverLocalPath(localPath);
  if (!normalized) {
    return false;
  }

  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    try {
      await navigator.clipboard.writeText(normalized);
      return true;
    } catch {
      // Fall back to execCommand when the async Clipboard API is blocked or unavailable.
    }
  }

  if (typeof document === "undefined" || !document.body || typeof document.execCommand !== "function") {
    return false;
  }

  const textarea = document.createElement("textarea");
  textarea.value = normalized;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);

  try {
    textarea.select();
    return Boolean(document.execCommand("copy"));
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}
