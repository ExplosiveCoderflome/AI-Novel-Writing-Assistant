export function resolveNovelEditTarget(detail?: { narrativeForm?: string | null } | null) {
  if (!detail) return "unavailable";
  return detail.narrativeForm === "short_story" ? "story" : "editor";
}

export function shouldMountNovelWorkspaceRail(input: {
  hasWorkspaceRoute: boolean;
  isEditRoute: boolean;
  isDetailResolved: boolean;
  narrativeForm?: string | null;
}): boolean {
  if (!input.hasWorkspaceRoute) {
    return false;
  }
  if (!input.isEditRoute) return input.narrativeForm !== "short_story";
  return resolveNovelEditTarget(input.isDetailResolved ? input : null) === "editor";
}

export function shouldQueryLongFormWorkspaceRailData(input: {
  novelId: string;
  isDetailResolved: boolean;
  narrativeForm?: string | null;
}): boolean {
  return Boolean(input.novelId) && resolveNovelEditTarget(input.isDetailResolved ? input : null) === "editor";
}
