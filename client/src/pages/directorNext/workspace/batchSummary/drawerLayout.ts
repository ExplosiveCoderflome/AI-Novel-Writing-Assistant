export const STAGE_SUMMARY_DRAWER_WIDTH_KEY = "director-stage-summary-drawer-width";
export const DEFAULT_STAGE_SUMMARY_DRAWER_WIDTH = 500;
export const MIN_STAGE_SUMMARY_DRAWER_WIDTH = 340;
export const MAX_STAGE_SUMMARY_DRAWER_WIDTH = 960;

export const DEFAULT_BOOK_EDIT_DRAWER_FALLBACK_WIDTH = 640;
const MIN_BOOK_EDIT_SIDE_BY_SIDE_WIDTH = 380;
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

export interface SideBySideDrawerGeometry {
  bookEditWidth: number;
  stageSummaryWidth: number;
  stageSummaryRightOffset: number;
}

/**
 * Computes responsive, non-overlapping widths and right offsets for side-by-side right slide-over drawers.
 * When both drawers are open, AI Book Edit docks at right=0 and Stage Recap shifts left to sit flush beside it.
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
      MIN_BOOK_EDIT_SIDE_BY_SIDE_WIDTH,
      safeViewport - MIN_STAGE_SUMMARY_DRAWER_WIDTH - MIN_VIEWPORT_EDGE_MARGIN,
    );
    const effectiveBookEdit = Math.min(
      Math.max(MIN_BOOK_EDIT_SIDE_BY_SIDE_WIDTH, Math.round(input.bookEditWidth)),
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
    // On very narrow viewports where both drawers cannot fit simultaneously, cap rightOffset cleanly inside viewport
    const rightOffset = effectiveBookEdit + effectiveStageSummary <= safeViewport
      ? effectiveBookEdit
      : Math.max(0, safeViewport - effectiveStageSummary);
    return {
      bookEditWidth: Math.min(effectiveBookEdit, safeViewport),
      stageSummaryWidth: Math.min(effectiveStageSummary, safeViewport),
      stageSummaryRightOffset: rightOffset,
    };
  }

  if (input.stageSummaryOpen) {
    return {
      bookEditWidth: Math.min(Math.round(input.bookEditWidth), safeViewport),
      stageSummaryWidth: clampStageSummaryDrawerWidth(input.stageSummaryWidth, safeViewport, 0),
      stageSummaryRightOffset: 0,
    };
  }

  return {
    bookEditWidth: Math.min(
      Math.max(MIN_BOOK_EDIT_SIDE_BY_SIDE_WIDTH, Math.round(input.bookEditWidth)),
      safeViewport,
    ),
    stageSummaryWidth: clampStageSummaryDrawerWidth(input.stageSummaryWidth, safeViewport, 0),
    stageSummaryRightOffset: 0,
  };
}
