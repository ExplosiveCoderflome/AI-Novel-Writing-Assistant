export function shouldMountNovelWorkspaceRail(input: {
  hasWorkspaceRoute: boolean;
  isEditRoute: boolean;
  isDetailResolved: boolean;
  narrativeForm?: string | null;
}): boolean {
  if (!input.hasWorkspaceRoute) {
    return false;
  }
  if (input.narrativeForm === "short_story") {
    return false;
  }
  if (input.isEditRoute && !input.isDetailResolved) {
    return false;
  }
  return true;
}

export function shouldQueryLongFormWorkspaceRailData(input: {
  novelId: string;
  isDetailResolved: boolean;
  narrativeForm?: string | null;
}): boolean {
  return Boolean(input.novelId) && input.isDetailResolved && input.narrativeForm !== "short_story";
}
