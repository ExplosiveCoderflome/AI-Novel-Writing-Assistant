const preloadedKeys = new Set<string>();

function preloadOnce(key: string, loader: () => Promise<unknown>): void {
  if (preloadedKeys.has(key)) {
    return;
  }
  preloadedKeys.add(key);
  void loader().catch(() => {
    preloadedKeys.delete(key);
  });
}

/**
 * Warms up the matching primary route chunk while startup gates (auth / desktop engine)
 * are finishing so the first rendered screen appears without an extra skeleton flash.
 */
export function preloadRouteForPath(pathname: string): void {
  const normalized = pathname.trim() || "/";
  if (normalized === "/" || normalized === "") {
    preloadOnce("home", () => import("@/pages/Home"));
    return;
  }
  if (normalized === "/novels" || normalized.startsWith("/novels?")) {
    preloadOnce("novels", () => import("@/pages/novels/NovelList"));
    return;
  }
  if (normalized.startsWith("/book-analysis")) {
    preloadOnce("book-analysis", () => import("@/pages/bookAnalysis/BookAnalysisPage"));
    return;
  }
  if (normalized.startsWith("/lab/director/")) {
    preloadOnce("director-novel", () => import("@/pages/directorNext/DirectorNovelPage"));
    return;
  }
  if (normalized.startsWith("/novels/opening-chat")) {
    preloadOnce("opening-chat", () => import("@/pages/directorNext/openingAgent/BookOpeningAgentPage"));
    return;
  }
  if (normalized.startsWith("/novels/auto-director")) {
    preloadOnce("auto-director", () => import("@/pages/novels/autoDirector/AutoDirectorCreatePage"));
    return;
  }
  if (normalized.startsWith("/outlines")) {
    preloadOnce("outlines", () => import("@/pages/outlines/OutlineListPage"));
    return;
  }
  if (normalized.startsWith("/settings")) {
    preloadOnce("settings", () => import("@/pages/settings/views/ModelRoutesSettingsPage"));
  }
}
