import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  AuthorPreferenceDimension,
  ConfirmedAuthorPreferenceRule,
  LearnedObservation,
  LearningDecision,
  HistoryPreview,
  HistoryReviewRequest,
  PersonalAuthorMemoryExportBundle,
  PersonalAuthorMemoryImportResult,
  PersonalAuthorMemoryProfile,
  PersonalAuthorPreferenceRule,
  PersonalAuthorPreferenceRuleUpdate,
  PersonalAuthorPreferenceSource,
  PersonalMemoryKind,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { apiClient } from "./client";

const historyUrl = "/author-memory/history";
export async function listTrialBooks() {
  const { data } = await apiClient.get<ApiResponse<Array<{ id: string; title: string }>>>(historyUrl);
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function previewTrialChoices(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<HistoryPreview>>(historyUrl + "/" + encodeURIComponent(novelId));
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function reviewTrialChoices(novelId: string, request: HistoryReviewRequest, signal: AbortSignal) {
  const { data } = await apiClient.post<ApiResponse<{ count: number; tokens?: number }>>(
    historyUrl + "/" + encodeURIComponent(novelId), request, { signal, timeout: 100_000 },
  );
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

const observationsUrl = "/author-memory/observations";

export async function listMemoryObservations() {
  const { data } = await apiClient.get<ApiResponse<LearnedObservation[]>>(observationsUrl);
  if (!data.success || !Array.isArray(data.data)) throw new Error(data.error);
  return data.data;
}

export async function decideMemoryObservation(input: LearningDecision) {
  const { data } = await apiClient.post<ApiResponse<{ rule: ConfirmedAuthorPreferenceRule | null }>>(observationsUrl, input);
  if (!data.success || !data.data || (input.action === "confirm" && !data.data.rule)) throw new Error(data.error);
  return data.data;
}

export async function getPersonalAuthorMemory() {
  return (await apiClient.get<ApiResponse<PersonalAuthorMemoryProfile>>("/author-memory")).data;
}

export async function updatePersonalAuthorMemoryProfile(payload: {
  defaultInheritForNovels?: boolean;
  writingIdentity?: string;
  personalRedLines?: string[];
}) {
  return (await apiClient.put<ApiResponse<PersonalAuthorMemoryProfile>>("/author-memory/profile", payload)).data;
}

export async function createPersonalAuthorPreference(payload: {
  dimension: AuthorPreferenceDimension;
  memoryKind?: PersonalMemoryKind;
  title: string;
  ruleStatement: string;
  rationale?: string | null;
  genreTags?: string[];
  active?: boolean;
  source?: PersonalAuthorPreferenceSource;
  sourceNovelId?: string | null;
  sourceNovelTitle?: string | null;
}) {
  return (
    await apiClient.post<ApiResponse<{
      rule: PersonalAuthorPreferenceRule;
      created: boolean;
      profile: PersonalAuthorMemoryProfile;
    }>>("/author-memory/rules", payload)
  ).data;
}

export async function updatePersonalAuthorPreference(
  ruleId: string,
  payload: PersonalAuthorPreferenceRuleUpdate,
) {
  return (
    await apiClient.patch<ApiResponse<{
      rule: PersonalAuthorPreferenceRule;
      profile: PersonalAuthorMemoryProfile;
    }>>(`/author-memory/rules/${ruleId}`, payload)
  ).data;
}

export async function deletePersonalAuthorPreference(ruleId: string) {
  return (
    await apiClient.delete<ApiResponse<{
      deleted: boolean;
      profile: PersonalAuthorMemoryProfile;
    }>>(`/author-memory/rules/${ruleId}`)
  ).data;
}

export async function exportPersonalAuthorMemoryArchive() {
  return (
    await apiClient.get<ApiResponse<{
      bundle: PersonalAuthorMemoryExportBundle;
      markdown: string;
    }>>("/author-memory/export")
  ).data;
}

export async function importPersonalAuthorMemoryArchive(payload: {
  mode: "merge" | "replace";
  bundle: PersonalAuthorMemoryExportBundle;
}) {
  return (
    await apiClient.post<ApiResponse<PersonalAuthorMemoryImportResult>>("/author-memory/import", payload)
  ).data;
}
