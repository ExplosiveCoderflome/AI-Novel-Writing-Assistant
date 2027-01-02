import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  AuthorPreferenceDimension,
  AuthorPreferenceException,
  ConfirmedAuthorPreferenceRule,
  ManagedAuthorPreferences,
  ManagedNovelPersonalMemorySummary,
  NovelPersonalInheritMode,
  PersonalAuthorPreferenceRule,
  PersonalAuthorPreferenceSource,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { apiClient } from "../client";

export async function getManagedNovelAuthorPreferences(
  novelId: string,
  params?: { chapterOrder?: number },
) {
  const { data } = await apiClient.get<ApiResponse<ManagedAuthorPreferences>>(
    `/novels/${novelId}/v1/preferences/managed`,
    { params },
  );
  return data;
}

export async function updateNovelAuthorPreference(
  novelId: string,
  ruleId: string,
  payload: { title?: string; ruleStatement?: string },
) {
  const { data } = await apiClient.patch<ApiResponse<ConfirmedAuthorPreferenceRule>>(
    `/novels/${novelId}/v1/preferences/${ruleId}`,
    payload,
  );
  return data;
}

export async function addNovelAuthorPreferenceException(
  novelId: string,
  ruleId: string,
  exception: AuthorPreferenceException,
) {
  const { data } = await apiClient.post<ApiResponse<ConfirmedAuthorPreferenceRule>>(
    `/novels/${novelId}/v1/preferences/${ruleId}/exceptions`,
    exception,
  );
  return data;
}

export async function updateNovelAuthorPreferenceException(
  novelId: string,
  ruleId: string,
  index: number,
  exception: AuthorPreferenceException,
) {
  const { data } = await apiClient.put<ApiResponse<ConfirmedAuthorPreferenceRule>>(
    `/novels/${novelId}/v1/preferences/${ruleId}/exceptions/${index}`,
    exception,
  );
  return data;
}

export async function removeNovelAuthorPreferenceException(novelId: string, ruleId: string, index: number) {
  const { data } = await apiClient.delete<ApiResponse<ConfirmedAuthorPreferenceRule>>(
    `/novels/${novelId}/v1/preferences/${ruleId}/exceptions/${index}`,
  );
  return data;
}

export async function updateNovelPersonalPreferencePolicy(
  novelId: string,
  payload: {
    inheritMode?: NovelPersonalInheritMode;
    mutedPersonalRuleIds?: string[];
    muteWritingIdentity?: boolean;
    mutedRedLines?: string[];
  },
) {
  const { data } = await apiClient.put<ApiResponse<ManagedNovelPersonalMemorySummary>>(
    `/novels/${novelId}/v1/preferences/personal-policy`,
    payload,
  );
  return data;
}

export async function promoteNovelAuthorPreferenceToPersonal(
  novelId: string,
  ruleId: string,
  payload?: { genreTags?: string[]; rationale?: string | null },
) {
  const { data } = await apiClient.post<ApiResponse<{
    personalRule: PersonalAuthorPreferenceRule;
    created: boolean;
    personalMemory: ManagedNovelPersonalMemorySummary;
  }>>(
    `/novels/${novelId}/v1/preferences/${ruleId}/promote-to-personal`,
    payload ?? {},
  );
  return data;
}

export async function confirmNovelPersonalAuthorPreference(
  novelId: string,
  payload: {
    dimension: AuthorPreferenceDimension;
    title: string;
    ruleStatement: string;
    rationale?: string | null;
    genreTags?: string[];
    source?: PersonalAuthorPreferenceSource;
  },
) {
  const { data } = await apiClient.post<ApiResponse<{
    rule: ConfirmedAuthorPreferenceRule;
    personalRule: PersonalAuthorPreferenceRule;
    created: boolean;
    personalMemory: ManagedNovelPersonalMemorySummary;
  }>>(
    `/novels/${novelId}/v1/preferences/confirm-personal`,
    payload,
  );
  return data;
}
