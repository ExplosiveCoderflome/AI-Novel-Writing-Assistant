const STORAGE_KEY = "ai-novel.ui.fontSize";
const scales = { small: 0.9, standard: 1, large: 1.1, extraLarge: 1.25 } as const;
export type UiFontSize = keyof typeof scales;
export const uiFontSizes = Object.keys(scales) as UiFontSize[];

function parseUiFontSize(value: unknown): UiFontSize | null {
  return uiFontSizes.find((size) => size === value) ?? null;
}

export function readUiFontSize(): UiFontSize {
  if (typeof window === "undefined") return "standard";
  const runtime = window.__AI_NOVEL_RUNTIME__;
  // Desktop runs the renderer on a dynamic local port, so native ui-locale.json is
  // authoritative across restarts while localStorage remains the web fallback.
  if (runtime?.mode === "desktop") {
    const nativeSize = parseUiFontSize(runtime.uiFontSize);
    if (nativeSize) return nativeSize;
  }
  try {
    const stored = parseUiFontSize(window.localStorage.getItem(STORAGE_KEY));
    if (stored) return stored;
  } catch { /* Keep the default preference if browser storage is restricted. */ }
  return "standard";
}

export function applyUiFontSize(size: UiFontSize, root = document.documentElement): void {
  if (size === "standard") root.style.removeProperty("--ui-font-scale");
  else root.style.setProperty("--ui-font-scale", String(scales[size]));
}

export async function persistUiFontSize(size: UiFontSize): Promise<void> {
  try {
    window.localStorage.setItem(STORAGE_KEY, size);
  } catch { /* Desktop storage may still be available. */ }
  if (window.__AI_NOVEL_RUNTIME__?.mode === "desktop") {
    try {
      await window.__AI_NOVEL_DESKTOP__?.setUiFontSize?.(size);
    } catch { /* Keep the current session usable if the bridge is unavailable. */ }
  }
}
