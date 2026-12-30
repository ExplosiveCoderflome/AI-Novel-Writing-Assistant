import type { BookAnalysisSectionKey } from "@ai-novel/shared/types/bookAnalysis";
import type { BookAnalysisSourceCoverage } from "@ai-novel/shared/utils/bookAnalysisCoverage";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  CreativeCarryoverClosenessMode,
  CreativeCarryoverContract,
  CreativeCarryoverMode,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { apiClient } from "./client";

export type CreativeCarryoverGenerateResult =
  | {
    status: "ready";
    contract: CreativeCarryoverContract;
    sourceCoverage?: BookAnalysisSourceCoverage;
    coverageWarning?: string | null;
  }
  | {
    status: "insufficient_material";
    bookAnalysisId: string;
    analysisTitle: string;
    missingSectionKeys?: BookAnalysisSectionKey[];
    missingSectionTitles: string[];
    sourceVersionReadable: boolean;
  };

export async function generateCreativeCarryoverContract(
  input: {
    writingLanguage?: WritingLanguage;
    mode: CreativeCarryoverMode;
    closenessMode?: CreativeCarryoverClosenessMode;
    bookAnalysisId: string;
    userIdea?: string;
    provider?: LLMProvider | string;
    model?: string;
    temperature?: number;
  },
  options?: { signal?: AbortSignal },
): Promise<ApiResponse<CreativeCarryoverGenerateResult>> {
  const { data } = await apiClient.post<ApiResponse<CreativeCarryoverGenerateResult>>(
    "/novels/director/creative-carryover-contracts",
    input,
    options?.signal ? { signal: options.signal } : undefined,
  );
  return data;
}
