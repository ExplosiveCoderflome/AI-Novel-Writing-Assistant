import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  AuthorPreferenceDimension,
  AuthorPreferenceScope,
  BookLearningRetrospectiveRecord,
  BookLearningSessionView,
  ComparativeSourceOption,
  ComparativeSourceType,
  ConfirmedAuthorPreferenceRule,
  RetrospectiveOutcome,
} from "@ai-novel/shared/types/novel";
import { apiClient } from "../client";

export async function listNovelLearningSources(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<ComparativeSourceOption[]>>(
    `/novels/${novelId}/v1/learning/sources`,
  );
  return data;
}

export async function listNovelLearningSessions(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<BookLearningSessionView[]>>(
    `/novels/${novelId}/v1/learning/sessions`,
  );
  return data;
}

export async function runNovelComparativeStudy(
  novelId: string,
  payload: {
    sourceType: ComparativeSourceType;
    sourceRefId: string;
    fromChapterOrder: number;
    toChapterOrder: number;
    focusQuestion?: string;
    provider?: string;
    model?: string;
    async?: boolean;
  },
) {
  const { data } = await apiClient.post<ApiResponse<BookLearningSessionView>>(
    `/novels/${novelId}/v1/learning/comparative-study`,
    payload,
  );
  return data;
}

export async function cancelNovelLearningSession(novelId: string, sessionId: string) {
  const { data } = await apiClient.post<ApiResponse<BookLearningSessionView>>(
    `/novels/${novelId}/v1/learning/sessions/${sessionId}/cancel`,
    {},
  );
  return data;
}

export async function runNovelPostRevisionRecheck(
  novelId: string,
  payload: {
    originalQuestion: string;
    fromChapterOrder: number;
    toChapterOrder: number;
    revisions: Array<{
      chapterOrder: number;
      beforeContent: string;
      afterContent?: string;
    }>;
    provider?: string;
    model?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<BookLearningSessionView>>(
    `/novels/${novelId}/v1/learning/post-revision-recheck`,
    payload,
  );
  return data;
}

export async function listNovelRetrospectives(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<BookLearningRetrospectiveRecord[]>>(
    `/novels/${novelId}/v1/learning/retrospectives`,
  );
  return data;
}

export async function createNovelRetrospective(
  novelId: string,
  payload: {
    sessionId?: string | null;
    chapterOrder?: number | null;
    keptWhat: string;
    whyChanged: string;
    outcome: RetrospectiveOutcome;
    outcomeSummary: string;
    lessons: Array<{
      lessonId: string;
      dimension: AuthorPreferenceDimension;
      title: string;
      ruleStatement: string;
      scope: AuthorPreferenceScope;
      selected?: boolean;
    }>;
  },
) {
  const { data } = await apiClient.post<ApiResponse<BookLearningRetrospectiveRecord>>(
    `/novels/${novelId}/v1/learning/retrospectives`,
    payload,
  );
  return data;
}

export async function promoteNovelRetrospectiveLessons(
  novelId: string,
  retrospectiveId: string,
  payload: { selectedLessonIds: string[] },
) {
  const { data } = await apiClient.post<ApiResponse<{
    retrospective: BookLearningRetrospectiveRecord;
    promotedRules: ConfirmedAuthorPreferenceRule[];
  }>>(`/novels/${novelId}/v1/learning/retrospectives/${retrospectiveId}/promote`, payload);
  return data;
}
