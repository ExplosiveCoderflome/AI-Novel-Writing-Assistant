import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  AuthorPreferenceDimension,
  PersonalAuthorMemoryExportBundle,
  PersonalAuthorMemoryImportResult,
  PersonalAuthorMemoryProfile,
  PersonalAuthorPreferenceRule,
  PersonalAuthorPreferenceSource,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { apiClient } from "./client";

export async function getPersonalAuthorMemory() {
  return (await apiClient.get<ApiResponse<PersonalAuthorMemoryProfile>>("/settings/author-memory")).data;
}

export async function updatePersonalAuthorMemoryProfile(payload: {
  defaultInheritForNovels?: boolean;
  writingIdentity?: string;
  personalRedLines?: string[];
}) {
  return (await apiClient.put<ApiResponse<PersonalAuthorMemoryProfile>>("/settings/author-memory/profile", payload)).data;
}

export async function createPersonalAuthorPreference(payload: {
  dimension: AuthorPreferenceDimension;
  title: string;
  ruleStatement: string;
  rationale?: string | null;
  genreTags?: string[];
  active?: boolean;
  source?: PersonalAuthorPreferenceSource;
}) {
  return (
    await apiClient.post<ApiResponse<{
      rule: PersonalAuthorPreferenceRule;
      created: boolean;
      profile: PersonalAuthorMemoryProfile;
    }>>("/settings/author-memory/rules", payload)
  ).data;
}

export async function updatePersonalAuthorPreference(
  ruleId: string,
  payload: {
    dimension?: AuthorPreferenceDimension;
    title?: string;
    ruleStatement?: string;
    rationale?: string | null;
    genreTags?: string[];
    active?: boolean;
  },
) {
  return (
    await apiClient.patch<ApiResponse<{
      rule: PersonalAuthorPreferenceRule;
      profile: PersonalAuthorMemoryProfile;
    }>>(`/settings/author-memory/rules/${ruleId}`, payload)
  ).data;
}

export async function deletePersonalAuthorPreference(ruleId: string) {
  return (
    await apiClient.delete<ApiResponse<{
      deleted: boolean;
      profile: PersonalAuthorMemoryProfile;
    }>>(`/settings/author-memory/rules/${ruleId}`)
  ).data;
}

export async function exportPersonalAuthorMemoryArchive() {
  return (
    await apiClient.get<ApiResponse<{
      bundle: PersonalAuthorMemoryExportBundle;
      markdown: string;
    }>>("/settings/author-memory/export")
  ).data;
}

export async function importPersonalAuthorMemoryArchive(payload: {
  mode: "merge" | "replace";
  bundle: PersonalAuthorMemoryExportBundle;
}) {
  return (
    await apiClient.post<ApiResponse<PersonalAuthorMemoryImportResult>>("/settings/author-memory/import", payload)
  ).data;
}
