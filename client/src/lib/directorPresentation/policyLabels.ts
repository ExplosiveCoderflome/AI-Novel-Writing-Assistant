import type { DirectorIssueCatalogEntry, DirectorIssuePolicyPreset } from "@ai-novel/shared/types/directorIssue";
import { i18n } from "../../i18n/index.ts";

export function presentDirectorIssueEntry(
  entry: DirectorIssueCatalogEntry,
  field: "label" | "lockedReason",
): string | undefined {
  const value = entry[field];
  return typeof value === "string"
    ? i18n.t("presentation.issuePolicy.entries." + entry.code + "." + field, {ns: "directorMetadata", defaultValue: value})
    : value;
}

export function presentDirectorIssuePreset(
  preset: Pick<DirectorIssuePolicyPreset, "id" | "name" | "description">,
  field: "name" | "description",
): string {
  return i18n.t("presentation.issuePolicy.presets." + preset.id + "." + field, {ns: "directorMetadata", defaultValue: preset[field]});
}

export function presentDirectorIssueAction(value: string, scope: "global" | "novel", original: string): string {
  return i18n.t("presentation.issuePolicy.actions." + scope + "." + value, {ns: "directorMetadata", defaultValue: original});
}

export function presentDirectorIssueCategory(value: string, original: string): string {
  return i18n.t("presentation.issuePolicy.categories." + value, {ns: "directorMetadata", defaultValue: original});
}
