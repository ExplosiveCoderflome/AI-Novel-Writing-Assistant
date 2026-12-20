export const STAGE_SUMMARY_DRAWER_WIDTH_KEY = "director-stage-summary-drawer-width";
export const BOOK_EDIT_DRAWER_WIDTH_KEY = "director-book-edit-drawer-width";
export const DEFAULT_STAGE_SUMMARY_DRAWER_WIDTH = 500;
export const MIN_STAGE_SUMMARY_DRAWER_WIDTH = 340;
export const MAX_STAGE_SUMMARY_DRAWER_WIDTH = 960;

export const DEFAULT_BOOK_EDIT_DRAWER_FALLBACK_WIDTH = 640;
export const MIN_BOOK_EDIT_DRAWER_WIDTH = 380;
export const MAX_BOOK_EDIT_DRAWER_WIDTH = 1240;
const MIN_VIEWPORT_EDGE_MARGIN = 48;

export function clampStageSummaryDrawerWidth(
  width: number,
  viewportWidth: number,
  rightOffset = 0,
): number {
  const safeViewport = Math.max(MIN_STAGE_SUMMARY_DRAWER_WIDTH, Math.round(viewportWidth));
  const available = Math.max(
    MIN_STAGE_SUMMARY_DRAWER_WIDTH,
    safeViewport - Math.max(0, Math.round(rightOffset)) - MIN_VIEWPORT_EDGE_MARGIN,
  );
  const maxAllowed = Math.min(MAX_STAGE_SUMMARY_DRAWER_WIDTH, available);
  return Math.round(Math.min(maxAllowed, Math.max(MIN_STAGE_SUMMARY_DRAWER_WIDTH, width)));
}

export function clampBookEditDrawerWidth(width: number, viewportWidth: number): number {
  const safeViewport = Math.max(MIN_BOOK_EDIT_DRAWER_WIDTH, Math.round(viewportWidth));
  const maxAllowed = Math.min(
    MAX_BOOK_EDIT_DRAWER_WIDTH,
    Math.max(MIN_BOOK_EDIT_DRAWER_WIDTH, safeViewport - MIN_VIEWPORT_EDGE_MARGIN),
  );
  return Math.round(Math.min(maxAllowed, Math.max(MIN_BOOK_EDIT_DRAWER_WIDTH, width)));
}

export function readSavedStageSummaryDrawerWidth(
  storage: Pick<Storage, "getItem"> | null = typeof window !== "undefined" ? window.localStorage : null,
  viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1440,
): number {
  if (!storage) return DEFAULT_STAGE_SUMMARY_DRAWER_WIDTH;
  try {
    const raw = storage.getItem(STAGE_SUMMARY_DRAWER_WIDTH_KEY);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed)
      ? clampStageSummaryDrawerWidth(parsed, viewportWidth, 0)
      : clampStageSummaryDrawerWidth(DEFAULT_STAGE_SUMMARY_DRAWER_WIDTH, viewportWidth, 0);
  } catch {
    return DEFAULT_STAGE_SUMMARY_DRAWER_WIDTH;
  }
}

export function readSavedBookEditDrawerWidth(
  storage: Pick<Storage, "getItem"> | null = typeof window !== "undefined" ? window.localStorage : null,
  viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1440,
): number {
  if (!storage) return DEFAULT_BOOK_EDIT_DRAWER_FALLBACK_WIDTH;
  try {
    const raw = storage.getItem(BOOK_EDIT_DRAWER_WIDTH_KEY);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed)
      ? clampBookEditDrawerWidth(parsed, viewportWidth)
      : clampBookEditDrawerWidth(DEFAULT_BOOK_EDIT_DRAWER_FALLBACK_WIDTH, viewportWidth);
  } catch {
    return DEFAULT_BOOK_EDIT_DRAWER_FALLBACK_WIDTH;
  }
}

export function saveStageSummaryDrawerWidth(
  width: number,
  storage: Pick<Storage, "setItem"> | null = typeof window !== "undefined" ? window.localStorage : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(STAGE_SUMMARY_DRAWER_WIDTH_KEY, String(Math.round(width)));
  } catch {
    // Ignore storage errors in private mode.
  }
}

export function saveBookEditDrawerWidth(
  width: number,
  storage: Pick<Storage, "setItem"> | null = typeof window !== "undefined" ? window.localStorage : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(BOOK_EDIT_DRAWER_WIDTH_KEY, String(Math.round(width)));
  } catch {
    // Ignore storage errors in private mode.
  }
}

export interface SideBySideDrawerGeometry {
  bookEditWidth: number;
  stageSummaryWidth: number;
  stageSummaryRightOffset: number;
  topOffset?: number;
  bottomOffset?: number;
}

export interface MutableDrawerElementLike {
  style: {
    width: string;
    transform: string;
    transition: string;
    top?: string;
    bottom?: string;
  };
}

/**
 * Computes responsive, non-overlapping widths and horizontal shift for side-by-side right drawers.
 * When both drawers are open, AI Book Edit sits at right=0 and Stage Recap translates left via GPU transform.
 */
export function computeSideBySideDrawerGeometry(input: {
  viewportWidth: number;
  bookEditOpen: boolean;
  bookEditWidth: number;
  stageSummaryOpen: boolean;
  stageSummaryWidth: number;
}): SideBySideDrawerGeometry {
  const safeViewport = Math.max(360, Math.round(input.viewportWidth));

  if (input.bookEditOpen && input.stageSummaryOpen) {
    const maxBookEdit = Math.max(
      MIN_BOOK_EDIT_DRAWER_WIDTH,
      safeViewport - MIN_STAGE_SUMMARY_DRAWER_WIDTH - MIN_VIEWPORT_EDGE_MARGIN,
    );
    const effectiveBookEdit = Math.min(
      Math.max(MIN_BOOK_EDIT_DRAWER_WIDTH, Math.round(input.bookEditWidth)),
      Math.min(maxBookEdit, safeViewport),
    );
    const maxStageSummary = Math.max(
      MIN_STAGE_SUMMARY_DRAWER_WIDTH,
      safeViewport - effectiveBookEdit - MIN_VIEWPORT_EDGE_MARGIN,
    );
    const effectiveStageSummary = Math.min(
      Math.max(MIN_STAGE_SUMMARY_DRAWER_WIDTH, Math.round(input.stageSummaryWidth)),
      Math.min(MAX_STAGE_SUMMARY_DRAWER_WIDTH, maxStageSummary),
    );
    const rightOffset = effectiveBookEdit + effectiveStageSummary <= safeViewport
      ? effectiveBookEdit
      : Math.max(0, safeViewport - effectiveStageSummary);
    return {
      bookEditWidth: Math.min(effectiveBookEdit, safeViewport),
      stageSummaryWidth: Math.min(effectiveStageSummary, safeViewport),
      stageSummaryRightOffset: rightOffset,
    };
  }

  return {
    bookEditWidth: clampBookEditDrawerWidth(input.bookEditWidth, safeViewport),
    stageSummaryWidth: clampStageSummaryDrawerWidth(input.stageSummaryWidth, safeViewport, 0),
    stageSummaryRightOffset: 0,
  };
}

/**
 * Writes geometry directly to ONLY the two drawer <aside> elements (never document.documentElement!),
 * avoiding full-document CSS custom property style invalidation across the workspace on every drag frame.
 * Shifts Stage Recap horizontally with GPU translate3d so dragging AI Book Edit triggers 0 reflow on Stage Recap.
 */
export function applySideBySideDrawerElementStyles(
  geometry: SideBySideDrawerGeometry,
  elements: {
    bookEditEl?: MutableDrawerElementLike | null;
    stageSummaryEl?: MutableDrawerElementLike | null;
  },
): void {
  const nextTop = typeof geometry.topOffset === "number"
    ? `${Math.max(0, Math.round(geometry.topOffset))}px`
    : null;
  const nextBottom = typeof geometry.bottomOffset === "number"
    ? `${Math.max(0, Math.round(geometry.bottomOffset))}px`
    : null;
  if (elements.bookEditEl) {
    const nextWidth = `min(100vw, ${geometry.bookEditWidth}px)`;
    if (elements.bookEditEl.style.width !== nextWidth) {
      elements.bookEditEl.style.width = nextWidth;
    }
    if (nextTop !== null && elements.bookEditEl.style.top !== nextTop) {
      elements.bookEditEl.style.top = nextTop;
    }
    if (nextBottom !== null && elements.bookEditEl.style.bottom !== nextBottom) {
      elements.bookEditEl.style.bottom = nextBottom;
    }
  }
  if (elements.stageSummaryEl) {
    const nextWidth = `min(100vw, ${geometry.stageSummaryWidth}px)`;
    const nextTransform = geometry.stageSummaryRightOffset > 0
      ? `translate3d(-${geometry.stageSummaryRightOffset}px, 0, 0)`
      : "translate3d(0px, 0, 0)";
    if (elements.stageSummaryEl.style.width !== nextWidth) {
      elements.stageSummaryEl.style.width = nextWidth;
    }
    if (elements.stageSummaryEl.style.transform !== nextTransform) {
      elements.stageSummaryEl.style.transform = nextTransform;
    }
    if (nextTop !== null && elements.stageSummaryEl.style.top !== nextTop) {
      elements.stageSummaryEl.style.top = nextTop;
    }
    if (nextBottom !== null && elements.stageSummaryEl.style.bottom !== nextBottom) {
      elements.stageSummaryEl.style.bottom = nextBottom;
    }
  }
}

export function setDrawerElementsResizing(
  resizing: boolean,
  elements: {
    bookEditEl?: MutableDrawerElementLike | null;
    stageSummaryEl?: MutableDrawerElementLike | null;
  },
): void {
  if (elements.stageSummaryEl) {
    elements.stageSummaryEl.style.transition = resizing ? "none" : "";
  }
}
