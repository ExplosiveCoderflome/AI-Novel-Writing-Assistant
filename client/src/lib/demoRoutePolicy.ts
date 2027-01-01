const DEMO_UNAVAILABLE_ROUTES = [
  "/knowledge",
  "/settings",
  "/market-radar",
  "/comic",
  "/drama",
  "/book-analysis",
  "/auto-director",
  "/manuscripts",
  "/chat",
  "/chat-legacy",
  "/novels/import-manuscript",
  "/novels/auto-director",
  "/novels/opening-chat",
  "/novels/create",
  "/create",
  "/creative-hub",
  "/prompt-workbench",
] as const;

export function isDemoRouteAvailable(path: string): boolean {
  return !DEMO_UNAVAILABLE_ROUTES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}
