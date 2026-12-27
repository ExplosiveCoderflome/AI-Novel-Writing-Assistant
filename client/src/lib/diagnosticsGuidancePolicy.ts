import { isDemoRouteAvailable } from "./demoRoutePolicy.ts";
import { resolveMobileTerminalRoute } from "../mobile/terminal/routePolicy.ts";

export const DIAGNOSTICS_SETTINGS_PATH = "/settings/maintenance";

export function canOpenDiagnosticsSettings(input: {
  isDemo: boolean;
  isMobile: boolean;
}): boolean {
  if (input.isDemo && !isDemoRouteAvailable(DIAGNOSTICS_SETTINGS_PATH)) {
    return false;
  }
  if (input.isMobile && resolveMobileTerminalRoute(DIAGNOSTICS_SETTINGS_PATH).kind === "desktop") {
    return false;
  }
  return true;
}

const LLM_AND_GENERATION_PATH_PREFIXES = [
  "/llm/",
  "/novels/",
  "/director-next/",
  "/novel-workflows/",
  "/outlines/",
  "/worlds/",
  "/book-analysis/",
  "/creative-hub/",
  "/chat/",
  "/images/",
  "/drama/",
  "/comic/",
  "/style-engine",
  "/style-extraction",
  "/market-radar/",
];

export function shouldAttachErrorToastGuidance(input: {
  url?: string;
  status?: number;
}): boolean {
  const url = (input.url ?? "").toLowerCase();
  if (url.includes("/diagnostics/")) {
    return false;
  }
  const { status } = input;
  if (status === 401 || status === 403 || status === 409) {
    return false;
  }
  if (status === undefined || status === 0) {
    return true;
  }
  if (status >= 500 || status === 408 || status === 429) {
    return true;
  }
  if (status >= 400 && status < 500) {
    return LLM_AND_GENERATION_PATH_PREFIXES.some((prefix) => url.includes(prefix));
  }
  return false;
}
