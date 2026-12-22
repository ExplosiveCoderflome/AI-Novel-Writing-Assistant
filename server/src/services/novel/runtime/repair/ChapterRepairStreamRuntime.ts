import type { BaseMessageChunk } from "@langchain/core/messages";
import type { GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import type { ReviewIssue } from "@ai-novel/shared/types/novel";
import type { StreamDoneHelpers } from "../../../../llm/streaming";
import { prisma } from "../../../../db/prisma";
import { streamTextPrompt } from "../../../../prompting/core/promptRunner";
import { withChapterRepairContext } from "../../../../prompting/prompts/novel/chapterLayeredContext";
import { auditService } from "../../../audit/AuditService";
import { ChapterPatchRepairFailedError } from "../../chapterPatchRepairService";
import {
  logPipelineError,
  type RepairOptions,
} from "../../novelCoreShared";
import { evaluateChapterAcceptance } from "../decision";
import {
  chapterGenerationAttemptGuard,
  createSupersededGenerationError,
  hashChapterContent,
  isChapterContentVersionConflict,
  isSupersededGenerationError,
  type ChapterLifecycleService,
} from "../lifecycle";
import type { ChapterArtifactSyncService } from "../ChapterArtifactSyncService";
import type { ChapterContentFinalizationService } from "../ChapterContentFinalizationService";
import type { GenerationContextAssembler } from "../GenerationContextAssembler";
import { ChapterArtifactSyncBoundaryError } from "../artifactSync/ChapterArtifactSyncResult";
import {
  ChapterContextAssemblyError,
  assembleChapterAuditContextPackage,
} from "./chapterAuditContext";
import {
  createHeavyRepairPromptExecution,
  prepareChapterRepairExecution,
} from "./chapterRepairRuntime";

export interface ChapterRepairStreamRuntimeDeps {
  assembler?: Pick<GenerationContextAssembler, "assemble">;
  auditService: Pick<typeof auditService, "auditChapter">;
  artifactSyncService: Pick<ChapterArtifactSyncService, "syncChapterArtifacts">;
  contentFinalizationService: Pick<ChapterContentFinalizationService, "finalizeChapterContent">;
  lifecycleService: Pick<ChapterLifecycleService, "saveWorkingContent" | "markChapterStatus" | "markGenerationState">;
  resolveAuditIssues?: (novelId: string, issueIds: string[]) => Promise<unknown>;
}

export class ChapterRepairStreamRuntime {
  constructor(private readonly deps: ChapterRepairStreamRuntimeDeps) {}

  async createRepairStream(
    novelId: string,
    chapterId: string,
    options: RepairOptions = {},
  ): Promise<{
    stream: AsyncIterable<BaseMessageChunk>;
    onDone: (fullContent: string, helpers: StreamDoneHelpers) => Promise<void>;
  }> {
    const [novel, chapter, bible] = await Promise.all([
      prisma.novel.findUnique({ where: { id: novelId } }),
      prisma.chapter.findFirst({ where: { id: chapterId, novelId } }),
      prisma.novelBible.findUnique({ where: { novelId } }),
    ]);
    if (!novel || !chapter) {
      throw new Error("小说或章节不存在");
    }

    const assembledContextPackage = await assembleChapterAuditContextPackage({
      assembler: this.deps.assembler,
      novelId,
      chapterId,
      options,
      operation: "repair",
    });
    const issues = await this.resolveRepairIssues(
      novelId,
      chapterId,
      chapter.content ?? "",
      options,
      assembledContextPackage,
    );
    const repairContextPackage = withChapterRepairContext(assembledContextPackage, issues);
    if (!repairContextPackage.chapterRepairContext) {
      const error = new Error("chapterRepairContext missing after successful context assembly");
      logPipelineError("Failed to derive repair context from assembled chapter context package.", {
        novelId,
        chapterId,
        operation: "repair",
        provider: options.provider ?? null,
        model: options.model ?? null,
        error: error.message,
      });
      throw new ChapterContextAssemblyError(novelId, chapterId, "repair", error);
    }

    const prepared = await prepareChapterRepairExecution({
      novelId,
      chapterId,
      novelTitle: novel.title,
      chapterTitle: chapter.title,
      content: chapter.content ?? "",
      issues,
      repairContext: repairContextPackage.chapterRepairContext,
      bibleContent: bible?.rawContent ?? "",
      options: {
        provider: options.provider,
        model: options.model,
        temperature: options.temperature,
        repairMode: options.repairMode,
      },
    });

    if (prepared.kind === "no_change") {
      return {
        stream: createSingleChunkStream(prepared.content),
        onDone: async (_fullContent, helpers) => {
          helpers.writeFrame({
            type: "run_status",
            runId: `chapter-repair:${chapterId}`,
            status: "succeeded",
            phase: "completed",
            message: `AI 复核认为正文无需修改，保留原稿。${prepared.reason}`,
            uiMessage: { key: "novelEditor:repairNoChange", params: { reason: prepared.reason } },
          });
        },
      };
    }

    const baseline = {
      expectedContentHash: hashChapterContent(chapter.content),
      expectedHumanEditedAtIso: chapter.humanEditedAt?.toISOString() ?? null,
    };
    if (prepared.kind === "patched") {
      return {
        stream: createSingleChunkStream(prepared.content),
        onDone: async (fullContent: string, helpers: StreamDoneHelpers) => {
          await this.finalizeRepairResult({
            novelId,
            chapterId,
            options,
            content: prepared.content.trim() || fullContent,
            ...baseline,
            contextPackage: assembledContextPackage,
            helpers,
          });
        },
      };
    }

    const streamed = await streamTextPrompt(createHeavyRepairPromptExecution(prepared));
    return {
      stream: streamed.stream as AsyncIterable<BaseMessageChunk>,
      onDone: async (fullContent: string, helpers: StreamDoneHelpers) => {
        const completed = await streamed.complete;
        await this.finalizeRepairResult({
          novelId,
          chapterId,
          options,
          content: completed.output.trim() || fullContent,
          ...baseline,
          contextPackage: assembledContextPackage,
          helpers,
        });
      },
    };
  }

  private async resolveRepairIssues(
    novelId: string,
    chapterId: string,
    content: string,
    options: RepairOptions,
    contextPackage: GenerationContextPackage,
  ): Promise<ReviewIssue[]> {
    if (Array.isArray(options.reviewIssues) && options.reviewIssues.length > 0) {
      return options.reviewIssues;
    }

    const auditIssues = options.auditIssueIds?.length
      ? await prisma.auditIssue.findMany({
        where: { id: { in: options.auditIssueIds } },
        orderBy: { createdAt: "asc" },
      })
      : [];
    if (auditIssues.length > 0) {
      return auditIssues.map((item) => ({
        severity: item.severity as ReviewIssue["severity"],
        category: item.auditType === "continuity"
          ? "coherence"
          : item.auditType === "character"
            ? "logic"
            : "pacing",
        evidence: item.evidence,
        fixSuggestion: item.fixSuggestion,
      }));
    }

    const fallbackAudit = await this.deps.auditService.auditChapter(novelId, chapterId, "full", {
      provider: options.provider,
      model: options.model,
      temperature: options.temperature,
      content,
      contextPackage,
    });
    return fallbackAudit.issues;
  }

  private async finalizeRepairResult(input: {
    novelId: string;
    chapterId: string;
    options: RepairOptions;
    content: string;
    expectedContentHash: string;
    expectedHumanEditedAtIso?: string | null;
    contextPackage: GenerationContextPackage;
    helpers: StreamDoneHelpers;
  }): Promise<void> {
    const runId = `chapter-repair:${input.chapterId}`;
    input.helpers.writeFrame({
      type: "run_status",
      runId,
      status: "running",
      phase: "finalizing",
      message: "修复稿已生成，正在保存正文并重新审校。",
    });

    const repairedContent = input.content.trim();
    if (!repairedContent) {
      throw new ChapterPatchRepairFailedError("修复结果为空，未保存章节正文。");
    }

    // A repair stream can finish after a new generation has already started.
    // Never let its late callback take ownership away from that request.
    if (chapterGenerationAttemptGuard.hasTrackedChapter(input.chapterId)) {
      throw createSupersededGenerationError("本章已有生成或修文任务，已取消保存本次修复稿。");
    }
    const attempt = chapterGenerationAttemptGuard.register(input.chapterId);
    const ownership = {
      assertExecutionOwnership: () => attempt.assertOwnership(),
      runSerializedWrite: <T>(operation: () => Promise<T>) => attempt.runSerializedWrite(operation),
    };
    let saved = false;
    try {
      attempt.activate();
      await this.deps.lifecycleService.saveWorkingContent({
        novelId: input.novelId,
        chapterId: input.chapterId,
        content: repairedContent,
        generationState: "repaired",
        expectedContentHash: input.expectedContentHash,
        expectedHumanEditedAtIso: input.expectedHumanEditedAtIso,
        ...ownership,
      });
      saved = true;
      const finalized = await this.deps.contentFinalizationService.finalizeChapterContent({
        novelId: input.novelId,
        chapterId: input.chapterId,
        request: {
          provider: input.options.provider,
          model: input.options.model,
          temperature: input.options.temperature,
        },
        contextPackage: input.contextPackage,
        content: repairedContent,
        runId: null,
        startMs: null,
        deferArtifactBackgroundSync: true,
        scheduleDeferredArtifactBackgroundSync: false,
        ...ownership,
        onTerminalStatusCommitted: attempt.markTerminalStatusCommitted,
      });
      const evaluation = evaluateChapterAcceptance({
        content: repairedContent,
        runtimePackage: finalized.runtimePackage,
        qualityThreshold: 75,
      });
      const pass = !finalized.needsRepair && evaluation.pass;
      const artifactSyncResult = await this.deps.artifactSyncService.syncChapterArtifacts(
        input.novelId,
        input.chapterId,
        repairedContent,
        {
          scheduleBackgroundSync: true,
          ...ownership,
          awaitArtifactDelta: true,
          skipLegacySummaryAndFacts: true,
          contentProvenance: pass ? "confirmed" : "debt",
          provider: input.options.provider,
          model: input.options.model,
        },
      );
      await attempt.assertOwnership();
      if (artifactSyncResult.status !== "completed" && artifactSyncResult.status !== "degraded") {
        throw new ChapterArtifactSyncBoundaryError(artifactSyncResult);
      }

      if (pass) {
        await attempt.runSerializedWrite(() => this.deps.lifecycleService.markGenerationState(input.chapterId, "approved", {
          content: repairedContent,
          chapterStatus: "pending_review",
        }));
        await attempt.assertOwnership();
        if (input.options.auditIssueIds?.length) {
          const resolveAuditIssues = this.deps.resolveAuditIssues
            ?? ((novelId: string, issueIds: string[]) => auditService.resolveIssues(novelId, issueIds));
          await resolveAuditIssues(input.novelId, input.options.auditIssueIds).catch(() => null);
        }
      }

      await attempt.assertOwnership();
      input.helpers.writeFrame({
        type: "run_status",
        runId,
        status: "succeeded",
        phase: "completed",
        message: pass
          ? "章节修复已完成，本章已达到可继续推进状态。"
          : "修复稿已保存，但仍有问题待继续处理。",
      });
    } catch (error) {
      if (saved && attempt.isCurrent() && !attempt.isTerminalStatusCommitted()) {
        try {
          await this.deps.lifecycleService.markChapterStatus(input.chapterId, "pending_review", {
            expectedCurrentStatus: "generating",
            recoverFromCurrentContent: true,
            ...ownership,
          });
        } catch (recoveryError) {
          if (!isChapterContentVersionConflict(recoveryError) && !isSupersededGenerationError(recoveryError)) {
            throw new AggregateError([error, recoveryError], "修文中断，章节状态恢复失败。");
          }
        }
      }
      throw error;
    } finally {
      attempt.dispose();
    }
  }
}

async function* createSingleChunkStream(content: string): AsyncIterable<BaseMessageChunk> {
  yield { content } as BaseMessageChunk;
}
