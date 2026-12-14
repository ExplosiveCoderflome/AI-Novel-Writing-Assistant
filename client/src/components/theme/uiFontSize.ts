const STORAGE_KEY = "ai-novel.ui.fontSize";
const scales = { small: 0.9, standard: 1, large: 1.1, extraLarge: 1.25 } as const;
export type UiFontSize = keyof typeof scales;
export const uiFontSizes = Object.keys(scales) as UiFontSize[];

export function readUiFontSize(): UiFontSize {
  if (typeof window === "undefined") return "standard";
  const runtime = window.__AI_NOVEL_RUNTIME__;
  let value: string | undefined = runtime?.mode === "desktop" ? runtime.uiFontSize : undefined;
  try {
    value = window.localStorage.getItem(STORAGE_KEY) ?? value;
  } catch { /* Keep the native preference if browser storage is restricted. */ }
  return uiFontSizes.find(size => size === value) ?? "standard";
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
