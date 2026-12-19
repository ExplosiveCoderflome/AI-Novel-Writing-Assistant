import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { AuditReport, AuditType, QualityScore, ReviewIssue } from "@ai-novel/shared/types/novel";
import type { ChapterRuntimePackage, GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import { AppError } from "../../middleware/errorHandler";
import { prisma } from "../../db/prisma";
import { payoffLedgerSyncService } from "../payoff/PayoffLedgerSyncService";
import { buildStoryModePromptBlock, normalizeStoryModeOutput } from "../storyMode/storyModeProfile";
import { openConflictService } from "../state/OpenConflictService";
import {
  normalizeAuditType,
  normalizeScore,
  normalizeSeverity,
  parseLegacyReviewOutput,
  ruleScore,
} from "../novel/novelP0Utils";
import { ragServices } from "../rag";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import { auditChapterLightPrompt, auditChapterPrompt } from "../../prompting/prompts/audit/audit.prompts";
import type { LightAuditOutput } from "./auditSchemas";
import { resolveAuditChapterContextBlocks } from "./auditPromptContext";

interface AuditOptions {
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  content?: string;
  contextPackage?: GenerationContextPackage;
  lengthControl?: ChapterRuntimePackage["lengthControl"];
  skipPayoffLedgerSync?: boolean;
  persist?: boolean;
  focusRequest?: string;
}

interface NormalizedAuditReportInput {
  auditType: AuditType;
  overallScore?: number;
  summary?: string;
  issues: Array<{
    severity: "low" | "medium" | "high" | "critical";
    code: string;
    description: string;
    evidence: string;
    fixSuggestion: string;
  }>;
}

interface AuditIssueOutput {
  severity?: string;
  code?: string;
  description?: string;
  evidence?: string;
  fixSuggestion?: string;
}

interface AuditReportOutput {
  auditType?: string;
  overallScore?: number;
  summary?: string;
  issues?: AuditIssueOutput[];
}

interface FullAuditOutput {
  score?: Partial<QualityScore>;
  issues?: ReviewIssue[];
  auditReports?: AuditReportOutput[];
}

export interface LightAuditAssessment {
  score: QualityScore;
  issues: ReviewIssue[];
  summary: string;
  continueRecommendation: "continue" | "suggest_repair" | "full_audit";
  shouldRunFullAudit: boolean;
  triggerReasons: string[];
  auditReports: AuditReport[];
}

const LEGACY_CATEGORY_MAP: Record<AuditType, ReviewIssue["category"]> = {
  continuity: "coherence",
  character: "logic",
  plot: "pacing",
  mode_fit: "coherence",
};

export class AuditService {
  async assessChapterAuditNeed(
    novelId: string,
    chapterId: string,
    options: AuditOptions = {},
  ): Promise<LightAuditAssessment> {
    const chapter = await prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      include: {
        novel: {
          select: {
            title: true,
          },
        },
      },
    });
    if (!chapter) {
      throw new Error("绔犺妭涓嶅瓨鍦ㄣ€?");
    }
    const content = options.content ?? chapter.content ?? "";
    const requestedTypes: AuditType[] = ["continuity", "character", "plot", "mode_fit"];
    if (!content.trim()) {
      await prisma.auditReport.deleteMany({
        where: { novelId, chapterId },
      });
      return {
        score: normalizeScore({}),
        issues: [{
          severity: "critical",
          category: "coherence",
          evidence: "绔犺妭鍐呭涓虹┖",
          fixSuggestion: "鍏堢敓鎴愭垨琛ュ叏姝ｆ枃锛屽啀杩涜瀹℃牎",
        }],
        summary: "绔犺妭鍐呭涓虹┖锛屽繀椤诲崌绾у畬鏁村鏍℃垨鍏堟敹鍥炴湰绔犳鏂囥€?",
        continueRecommendation: "full_audit",
        shouldRunFullAudit: true,
        triggerReasons: ["empty_content"],
        auditReports: [],
      };
    }

    const structured = await this.invokeLightAuditLLM(
      novelId,
      chapter.novel.title,
      chapter.title,
      content,
      requestedTypes,
      options,
    );
    const score = normalizeScore(structured.score ?? ruleScore(content));
    const issues = structured.issues ?? [];
    const continueRecommendation = structured.continueRecommendation ?? "continue";
    const shouldRunFullAudit = structured.shouldRunFullAudit
      || continueRecommendation === "full_audit"
      || issues.some((issue) => issue.severity === "high" || issue.severity === "critical");
    const summary = structured.summary?.trim()
      || (shouldRunFullAudit
        ? "绔犺妭瀛樺湪楂橀闄╅棶棰橈紝寤鸿鍗囩骇瀹屾暣瀹℃牎銆?"
        : issues.length > 0
          ? "绔犺妭鍙互缁х画鎺ㄨ繘锛屼絾鏈夊彲閫夌殑淇寤鸿銆?"
          : "绔犺妭鍙互缁х画鎺ㄨ繘锛屾湭鍙戠幇蹇呴』鍗囩骇鐨勯珮椋庨櫓闂銆?");
    const auditReports = await this.persistLightAuditReports(novelId, chapterId, score, summary, issues);
    return {
      score,
      issues,
      summary,
      continueRecommendation,
      shouldRunFullAudit,
      triggerReasons: structured.triggerReasons ?? [],
      auditReports,
    };
  }

  async auditChapter(
    novelId: string,
    chapterId: string,
    scope: "full" | AuditType = "full",
    options: AuditOptions = {},
  ): Promise<{ score: QualityScore; issues: ReviewIssue[]; auditReports: AuditReport[] }> {
    const chapter = await prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      include: {
        novel: {
          select: {
            title: true,
          },
        },
      },
    });
    if (!chapter) {
      throw new Error("章节不存在。");
    }
    const content = options.content ?? chapter.content ?? "";
    const requestedTypes: AuditType[] = scope === "full" ? ["continuity", "character", "plot", "mode_fit"] : [scope];
    const shouldPersist = options.persist !== false && !options.focusRequest?.trim();
    if (!content.trim()) {
      const score = normalizeScore({});
      const emptyReportsInput: NormalizedAuditReportInput[] = requestedTypes.map((type) => ({
        auditType: type,
        overallScore: 0,
        summary: "章节内容为空。",
        issues: [{
          severity: "critical",
          code: `${type}_empty`,
          description: "章节内容为空，无法完成审计。",
          evidence: "chapter content empty",
          fixSuggestion: "先生成或补全章节内容，再重新审计。",
        }],
      }));
      const reports = shouldPersist
        ? await this.persistAuditReports(novelId, chapterId, score, emptyReportsInput)
        : this.buildEphemeralAuditReports(novelId, chapterId, score, emptyReportsInput);
      return {
        score,
        issues: [{
          severity: "critical",
          category: "coherence",
          evidence: "章节内容为空",
          fixSuggestion: "先生成或补全正文，再进行审校",
        }],
        auditReports: reports,
      };
    }
    const structured = await this.invokeAuditLLM(novelId, chapter.novel.title, chapter.title, content, requestedTypes, options);
    const score = normalizeScore(structured.score ?? ruleScore(content));
    const auditReportsInput: NormalizedAuditReportInput[] = requestedTypes.map((type) => {
      const matched = structured.auditReports?.find((item) => normalizeAuditType(item.auditType) === type);
      return {
        auditType: type,
        overallScore: typeof matched?.overallScore === "number" ? matched.overallScore : score.overall,
        summary: matched?.summary?.trim() || `${type} 审计已生成。`,
        issues: (matched?.issues ?? []).map((issue, index) => ({
          severity: normalizeSeverity(issue.severity),
          code: issue.code?.trim() || `${type}_${index + 1}`,
          description: issue.description?.trim() || `${type} 审计问题`,
          evidence: issue.evidence?.trim() || "未提供证据",
          fixSuggestion: issue.fixSuggestion?.trim() || "请根据上下文修复该问题。",
        })),
      };
    });
    if (!shouldPersist) {
      const ephemeralReports = this.buildEphemeralAuditReports(novelId, chapterId, score, auditReportsInput);
      const issues = this.buildLegacyIssues(structured.issues ?? [], ephemeralReports);
      return {
        score,
        issues,
        auditReports: ephemeralReports,
      };
    }
    const persistedReports = await this.persistAuditReports(novelId, chapterId, score, auditReportsInput);
    const chapterOrder = chapter.order;
    const sourceSnapshot = await prisma.storyStateSnapshot.findFirst({
      where: { novelId, sourceChapterId: chapterId },
      select: { id: true },
    });
    await openConflictService.syncFromAuditReports({
      novelId,
      chapterId,
      chapterOrder,
      sourceSnapshotId: sourceSnapshot?.id ?? null,
      auditReports: persistedReports,
    });
    const ledger = options.skipPayoffLedgerSync
      ? null
      : await payoffLedgerSyncService.syncLedger(novelId, {
        chapterOrder,
        sourceChapterId: chapterId,
        provider: options.provider,
        model: options.model,
        temperature: options.temperature,
      }).catch(() => null);
    const syntheticPayoffReports = ledger
      ? payoffLedgerSyncService.buildSyntheticAuditReports(novelId, chapterId, chapterOrder, ledger)
      : [];
    const mergedReports = [
      ...persistedReports,
      ...syntheticPayoffReports,
    ];
    const issues = this.buildLegacyIssues(structured.issues ?? [], mergedReports);
    return {
      score,
      issues,
      auditReports: mergedReports,
    };
  }

  async listChapterAuditReports(novelId: string, chapterId: string): Promise<AuditReport[]> {
    return prisma.auditReport.findMany({
      where: { novelId, chapterId },
      include: {
        issues: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: [{ createdAt: "desc" }, { auditType: "asc" }],
    }) as unknown as Promise<AuditReport[]>;
  }

  async resolveIssues(novelId: string, issueIds: string[]) {
    if (issueIds.length === 0) {
      return [];
    }
    const issues = await prisma.auditIssue.findMany({
      where: { id: { in: issueIds } },
      include: {
        report: {
          select: { novelId: true },
        },
      },
    });
    const ownedIds = issues.filter((item) => item.report.novelId === novelId).map((item) => item.id);
    if (ownedIds.length === 0) {
      return [];
    }
    await prisma.auditIssue.updateMany({
      where: { id: { in: ownedIds } },
      data: { status: "resolved" },
    });
    await openConflictService.resolveFromAuditIssueIds(novelId, ownedIds);
    return prisma.auditIssue.findMany({
      where: { id: { in: ownedIds } },
      orderBy: { updatedAt: "desc" },
    });
  }

  private async invokeAuditLLM(
    novelId: string,
    novelTitle: string,
    chapterTitle: string,
    content: string,
    requestedTypes: AuditType[],
    options: AuditOptions,
  ): Promise<FullAuditOutput> {
    try {
      let ragContext = "";
      let storyModeContext = "";
      try {
        ragContext = await ragServices.hybridRetrievalService.buildContextBlock(
          content,
          {
            novelId,
            ownerTypes: ["novel", "chapter", "chapter_summary", "consistency_fact", "character", "bible"],
            finalTopK: 6,
          },
        );
      } catch {
        ragContext = "";
      }
      try {
        const novel = await prisma.novel.findUnique({
          where: { id: novelId },
          select: {
            primaryStoryMode: {
              select: {
                id: true,
                name: true,
                description: true,
                template: true,
                parentId: true,
                profileJson: true,
                createdAt: true,
                updatedAt: true,
              },
            },
            secondaryStoryMode: {
              select: {
                id: true,
                name: true,
                description: true,
                template: true,
                parentId: true,
                profileJson: true,
                createdAt: true,
                updatedAt: true,
              },
            },
          },
        });
        if (novel) {
          storyModeContext = buildStoryModePromptBlock({
            primary: novel.primaryStoryMode ? normalizeStoryModeOutput(novel.primaryStoryMode) : null,
            secondary: novel.secondaryStoryMode ? normalizeStoryModeOutput(novel.secondaryStoryMode) : null,
          });
        }
      } catch {
        storyModeContext = "";
      }
      const contextBlocks = await resolveAuditChapterContextBlocks({
        asset: auditChapterPrompt,
        novelId,
        contextPackage: options.contextPackage,
        ragContext,
      });
      const result = await runStructuredPrompt({
        asset: auditChapterPrompt,
        promptInput: {
          novelTitle,
          chapterTitle,
          requestedTypes,
          storyModeContext,
          content,
          ragContext,
          focusRequest: options.focusRequest,
        },
        contextBlocks,
        options: {
          provider: options.provider,
          model: options.model,
          temperature: options.temperature ?? 0.1,
          novelId,
          chapterId: options.contextPackage?.chapter.id,
          stage: "full_audit",
          triggerReason: requestedTypes.join(","),
        },
      });
      if (options.focusRequest?.trim()) {
        const score = result.output.score;
        if (!score || ![score.coherence, score.repetition, score.pacing, score.voice, score.engagement, score.overall].every(Number.isFinite)) {
          throw new AppError("专项审查没有返回完整评分，请重试。", 502, {
            code: "FOCUSED_REVIEW_INCOMPLETE",
            uiMessage: { key: "chapterEditor:focusedReviewFailed" },
          });
        }
      }
      return result.output;
    } catch (error) {
      if (options.focusRequest?.trim()) throw error;
      return parseLegacyReviewOutput(content);
    }
  }

  private async invokeLightAuditLLM(
    novelId: string,
    novelTitle: string,
    chapterTitle: string,
    content: string,
    requestedTypes: AuditType[],
    options: AuditOptions,
  ): Promise<LightAuditOutput> {
    try {
      let ragContext = "";
      let storyModeContext = "";
      try {
        ragContext = await ragServices.hybridRetrievalService.buildContextBlock(
          content,
          {
            novelId,
            ownerTypes: ["novel", "chapter", "chapter_summary", "consistency_fact", "character", "bible"],
            finalTopK: 3,
          },
        );
      } catch {
        ragContext = "";
      }
      try {
        const novel = await prisma.novel.findUnique({
          where: { id: novelId },
          select: {
            primaryStoryMode: {
              select: {
                id: true,
                name: true,
                description: true,
                template: true,
                parentId: true,
                profileJson: true,
                createdAt: true,
                updatedAt: true,
              },
            },
            secondaryStoryMode: {
              select: {
                id: true,
                name: true,
                description: true,
                template: true,
                parentId: true,
                profileJson: true,
                createdAt: true,
                updatedAt: true,
              },
            },
          },
        });
        if (novel) {
          storyModeContext = buildStoryModePromptBlock({
            primary: novel.primaryStoryMode ? normalizeStoryModeOutput(novel.primaryStoryMode) : null,
            secondary: novel.secondaryStoryMode ? normalizeStoryModeOutput(novel.secondaryStoryMode) : null,
          });
        }
      } catch {
        storyModeContext = "";
      }
      const contextBlocks = await resolveAuditChapterContextBlocks({
        asset: auditChapterLightPrompt,
        novelId,
        contextPackage: options.contextPackage,
        ragContext,
      });
      const result = await runStructuredPrompt({
        asset: auditChapterLightPrompt,
        promptInput: {
          novelTitle,
          chapterTitle,
          requestedTypes,
          storyModeContext,
          content,
          ragContext,
        },
        contextBlocks,
        options: {
          provider: options.provider,
          model: options.model,
          temperature: options.temperature ?? 0.1,
          novelId,
          chapterId: options.contextPackage?.chapter.id,
          stage: "light_audit",
          triggerReason: requestedTypes.join(","),
        },
      });
      return result.output;
    } catch {
      const fallbackScore = normalizeScore(ruleScore(content));
      const needsFullAudit = fallbackScore.coherence < 70 || fallbackScore.overall < 72;
      return {
        score: fallbackScore,
        summary: needsFullAudit
          ? "蹇€熷畼娴嬬粨鏋滄樉绀哄綋鍓嶇珷鑺傚彲鑳藉瓨鍦ㄨ繛璐€ф垨瀹屾暣鎬ч棶棰橈紝寤鸿鍗囩骇瀹屾暣瀹℃牎銆?"
          : "蹇€熷畼娴嬫湭鍙戠幇蹇呴』鍗囩骇鐨勯珮椋庨櫓闂銆?",
        issues: [],
        continueRecommendation: needsFullAudit ? "full_audit" : "continue",
        shouldRunFullAudit: needsFullAudit,
        triggerReasons: needsFullAudit ? ["light_audit_fallback_low_score"] : [],
      };
    }
  }

  private buildLegacyIssues(structuredIssues: ReviewIssue[], auditReports: AuditReport[]): ReviewIssue[] {
    if (structuredIssues.length > 0) {
      return structuredIssues;
    }
    return auditReports
      .flatMap((report) => report.issues.slice(0, 3).map((issue) => ({
        severity: issue.severity,
        category: LEGACY_CATEGORY_MAP[report.auditType],
        evidence: issue.evidence,
        fixSuggestion: issue.fixSuggestion,
      })))
      .slice(0, 8);
  }

  private async persistLightAuditReports(
    novelId: string,
    chapterId: string,
    score: QualityScore,
    summary: string,
    issues: ReviewIssue[],
  ): Promise<AuditReport[]> {
    await prisma.auditReport.deleteMany({
      where: { novelId, chapterId },
    });

    if (!summary.trim() && issues.length === 0) {
      return [];
    }

    return this.persistAuditReports(novelId, chapterId, score, [{
      auditType: "mode_fit",
      overallScore: score.overall,
      summary,
      issues: issues.slice(0, 4).map((issue, index) => ({
        severity: issue.severity,
        code: `light_audit_${index + 1}`,
        description: issue.evidence,
        evidence: issue.evidence,
        fixSuggestion: issue.fixSuggestion,
      })),
    }]);
  }

  private buildEphemeralAuditReports(
    novelId: string,
    chapterId: string,
    score: QualityScore,
    reports: NormalizedAuditReportInput[],
  ): AuditReport[] {
    const timestamp = new Date().toISOString();
    const legacyScoreJson = JSON.stringify(score);
    return reports.map((report) => {
      const reportId = `ephemeral:${chapterId}:${report.auditType}`;
      return {
        id: reportId,
        novelId,
        chapterId,
        auditType: report.auditType,
        overallScore: typeof report.overallScore === "number" ? report.overallScore : score.overall,
        summary: report.summary ?? null,
        legacyScoreJson,
        issues: report.issues.map((issue, index) => ({
          id: `${reportId}:${index + 1}`,
          reportId,
          auditType: report.auditType,
          severity: issue.severity,
          code: issue.code,
          description: issue.description,
          evidence: issue.evidence,
          fixSuggestion: issue.fixSuggestion,
          status: "open",
          createdAt: timestamp,
          updatedAt: timestamp,
        })),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
    });
  }

  private async persistAuditReports(
    novelId: string,
    chapterId: string,
    score: QualityScore,
    reports: NormalizedAuditReportInput[],
  ): Promise<AuditReport[]> {
    await prisma.$transaction(async (tx) => {
      await tx.auditReport.deleteMany({
        where: {
          novelId,
          chapterId,
          auditType: { in: reports.map((item) => item.auditType) },
        },
      });
      for (const report of reports) {
        await tx.auditReport.create({
          data: {
            novelId,
            chapterId,
            auditType: report.auditType,
            overallScore: typeof report.overallScore === "number" ? report.overallScore : score.overall,
            summary: report.summary ?? null,
            legacyScoreJson: JSON.stringify(score),
            issues: {
              create: report.issues.map((issue) => ({
                auditType: report.auditType,
                severity: issue.severity,
                code: issue.code,
                description: issue.description,
                evidence: issue.evidence,
                fixSuggestion: issue.fixSuggestion,
              })),
            },
          },
        });
      }
    });
    return prisma.auditReport.findMany({
      where: { novelId, chapterId, auditType: { in: reports.map((item) => item.auditType) } },
      include: {
        issues: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { createdAt: "desc" },
    }) as unknown as Promise<AuditReport[]>;
  }
}

export const auditService = new AuditService();
