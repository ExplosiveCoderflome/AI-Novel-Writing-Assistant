import { bookAnalysisRunState } from "../../api/bookAnalysisState.ts";
import type copy from "@/i18n/locales/zh-CN/features/bookAnalysis/completion";
import type {
  BookAnalysisDetail,
  BookAnalysisSection,
  BookAnalysisStatus,
} from "@ai-novel/shared/types/bookAnalysis";
import { isBookAnalysisBudgetExceeded } from "./domain/analysisBudget.ts";

export type BookAnalysisWorkspaceTone = "neutral" | "info" | "success" | "warning" | "danger";

export type BookAnalysisPrimaryAction =
  | "create"
  | "select"
  | "view_results"
  | "resume_recovery"
  | "resume_budget"
  | "rebuild"
  | "copy";

export interface BookAnalysisSectionSummary {
  total: number;
  expected: number;
  frozen: number;
  unselected: number;
  frozenReadable: number;
  readable: number;
  readableExpected: number;
  missingExpected: number;
  failedExpected: number;
  succeeded: number;
  running: number;
  failed: number;
}

export interface BookAnalysisNextAction {
  tone: BookAnalysisWorkspaceTone;
  title: string;
  description: string;
  action: BookAnalysisPrimaryAction | null;
  actionLabel?: string;
}

function hasStructuredContent(value: Record<string, unknown> | null | undefined): boolean {
  return Boolean(value && Object.keys(value).length > 0);
}

export function isReadableBookAnalysisSection(section: BookAnalysisSection): boolean {
  return Boolean(
    section.editedContent?.trim()
      || section.aiContent?.trim()
      || hasStructuredContent(section.structuredData),
  );
}

export function shouldResumeBookAnalysisSection(section: BookAnalysisSection): boolean {
  return !section.frozen && (section.status !== "succeeded" || !isReadableBookAnalysisSection(section));
}

export function isUnselectedBookAnalysisSection(section: BookAnalysisSection): boolean {
  return section.frozen && !isReadableBookAnalysisSection(section);
}

export function summarizeBookAnalysisSections(
  analysis: Pick<BookAnalysisDetail, "sections"> | null | undefined,
): BookAnalysisSectionSummary {
  const summary: BookAnalysisSectionSummary = {
    total: 0,
    expected: 0,
    frozen: 0,
    unselected: 0,
    frozenReadable: 0,
    readable: 0,
    readableExpected: 0,
    missingExpected: 0,
    failedExpected: 0,
    succeeded: 0,
    running: 0,
    failed: 0,
  };
  for (const section of analysis?.sections ?? []) {
    summary.total += 1;
    if (section.frozen) {
      summary.frozen += 1;
    } else {
      summary.expected += 1;
    }
    const readable = isReadableBookAnalysisSection(section);
    if (section.frozen) {
      if (readable) {
        summary.frozenReadable += 1;
      } else {
        summary.unselected += 1;
      }
    }
    if (readable) {
      summary.readable += 1;
    }
    if (!section.frozen && readable) {
      summary.readableExpected += 1;
    }
    if (!section.frozen && !readable) {
      summary.missingExpected += 1;
    }
    if (section.status === "succeeded") {
      summary.succeeded += 1;
    } else if (section.status === "running") {
      summary.running += 1;
    } else if (section.status === "failed") {
      summary.failed += 1;
      if (!section.frozen) {
        summary.failedExpected += 1;
      }
    }
  }
  return summary;
}

export function getPreferredBookAnalysisSection(
  sections: BookAnalysisSection[],
): BookAnalysisSection | null {
  return sections.find(isReadableBookAnalysisSection)
    ?? sections.find((section) => section.status === "succeeded")
    ?? sections[0]
    ?? null;
}

export type BookAnalysisDisplayKey = {
  [Key in keyof typeof copy]: (typeof copy)[Key] extends string ? Key : never;
}[keyof typeof copy];

type DisplayText = (key: BookAnalysisDisplayKey, params?: Record<string, string | number>) => string | undefined;

function describeMissingExpectedSections(sections: BookAnalysisSectionSummary, display?: DisplayText): string {
  return sections.missingExpected > 0
    ? (display?.("missing", { count: sections.missingExpected }) ?? `仍有 ${sections.missingExpected} 个计划小节缺少可读结果。`)
    : (display?.("noMissing") ?? "计划范围内没有缺失小节。");
}

export function resolveBookAnalysisNextAction(input: {
  analysis?: BookAnalysisDetail | null;
  analysesCount: number;
  status?: BookAnalysisStatus | null;
}, display?: DisplayText): BookAnalysisNextAction {
  const analysis = input.analysis ?? null;
  if (!analysis) {
    if (input.analysesCount > 0) {
      return {
        tone: "info",
        title: (display?.("selectTitle") ?? "选择一份拆书分析"),
        description: (display?.("selectDescription") ?? "从分析列表选择记录后，这里会显示来源、生成阶段和可阅读结果。"),
        action: "select",
      };
    }
    return {
      tone: "info",
      title: (display?.("createTitle") ?? "创建第一份拆书分析"),
      description: (display?.("createDescription") ?? "选择一份知识文档和分析范围，AI 会把结果整理为可阅读、可引用的小节。"),
      action: "create",
      actionLabel: (display?.("create") ?? "新建拆书"),
    };
  }

  const status = input.status ?? analysis.status;
  const sections = summarizeBookAnalysisSections(analysis);
  if (bookAnalysisRunState(analysis, status) === "paused") {
    return {
      tone: "warning",
      title: (display?.("recoveryTitle") ?? "拆书任务已暂停，等待继续生成"),
      description: sections.readable > 0
        ? (display?.("recoveryDescriptionWithResults", { readable: sections.readable, missing: describeMissingExpectedSections(sections, display) }) ?? `上次中断前已有 ${sections.readable} 个小节保留。${describeMissingExpectedSections(sections, display)}点击继续后会从原进度补跑剩余小节。`)
        : (display?.("recoveryDescription") ?? "服务重启后任务已暂停，不会自动重复消耗额度。点击继续即可从原进度恢复生成。"),
      action: "resume_recovery",
      actionLabel: (display?.("resumeRecovery") ?? "继续生成"),
    };
  }

  if (status === "queued" || status === "running") {
    const hasReadableResults = sections.readable > 0;
    return {
      tone: "info",
      title: status === "queued" ? (display?.("queued") ?? "拆书分析正在排队") : (display?.("running") ?? "拆书分析正在生成"),
      description: hasReadableResults
        ? (display?.("partialProgress", { percent: Math.round(analysis.progress * 100), readable: sections.readable }) ?? `当前进度 ${Math.round(analysis.progress * 100)}%，已有 ${sections.readable} 个小节可阅读；其余计划小节继续生成。`)
        : (display?.("progress", { percent: Math.round(analysis.progress * 100) }) ?? `当前进度 ${Math.round(analysis.progress * 100)}%。已完成的小节会直接保留，全部完成后可在“拆书内容”中阅读。`),
      action: hasReadableResults ? "view_results" : null,
      actionLabel: hasReadableResults ? (display?.("viewPartial") ?? "查看已有结果") : undefined,
    };
  }

  if ((status === "failed" || status === "cancelled") && isBookAnalysisBudgetExceeded(analysis.lastError)) {
    return {
      tone: "warning",
      title: (display?.("budgetTitle") ?? "扩容预算后继续生成"),
      description: (display?.("budgetDescription", { readable: sections.readable, missing: describeMissingExpectedSections(sections, display) }) ?? `已有 ${sections.readable} 个可阅读小节会保留。${describeMissingExpectedSections(sections, display)}扩容续跑只处理尚未成功的部分。`),
      action: "resume_budget",
      actionLabel: (display?.("resumeBudget") ?? "扩容预算并续跑"),
    };
  }

  if (status === "succeeded") {
    if (sections.readable === 0) {
      return {
        tone: "danger",
        title: (display?.("emptyTitle") ?? "任务完成，但没有可展示的拆书内容"),
        description: (display?.("emptyDescription") ?? "源文档会保留。可以重新生成分析，或打开运行记录查看详情。"),
        action: "rebuild",
        actionLabel: (display?.("regenerate") ?? "重新生成分析"),
      };
    }
    if (sections.missingExpected > 0) {
      return {
        tone: "warning",
        title: (display?.("partialTitle") ?? "先查看已有拆书结果"),
        description: (display?.("partialDescription", { readable: sections.readableExpected, expected: sections.expected, missing: sections.missingExpected }) ?? `已有 ${sections.readableExpected}/${sections.expected} 个计划生成的小节可阅读，仍有 ${sections.missingExpected} 个小节可通过重新生成补齐。`),
        action: "view_results",
        actionLabel: (display?.("viewPartial") ?? "查看已有结果"),
      };
    }
    if (sections.failedExpected > 0) {
      return {
        tone: "warning",
        title: (display?.("reviewTitle") ?? "结果可阅读，部分小节需要复核"),
        description: (display?.("reviewDescription", { readable: sections.readableExpected, expected: sections.expected, failed: sections.failedExpected }) ?? `${sections.readableExpected}/${sections.expected} 个计划小节均有可读内容，其中 ${sections.failedExpected} 个小节最近一次生成失败。先检查保留内容，再决定是否重新生成。`),
        action: "view_results",
        actionLabel: (display?.("viewPartial") ?? "查看已有结果"),
      };
    }
    return {
      tone: "success",
      title: (display?.("readyTitle") ?? "拆书结果可以阅读"),
      description: (display?.("readyDescription", { readable: sections.readable }) ?? `共 ${sections.readable} 个小节已生成，可继续查看证据、整理角色，或发布到小说知识库。`),
      action: "view_results",
      actionLabel: (display?.("viewResults") ?? "查看拆书结果"),
    };
  }

  if (status === "failed" || status === "cancelled") {
    if (sections.readable > 0) {
      return {
        tone: "warning",
        title: (display?.("stoppedTitle") ?? "分析已停止，已有结果仍可阅读"),
        description: (display?.("stoppedDescription", { readable: sections.readable, missing: describeMissingExpectedSections(sections, display) }) ?? `已保留 ${sections.readable} 个可阅读小节。${describeMissingExpectedSections(sections, display)}先检查已有结果，再决定是否重新生成。`),
        action: "view_results",
        actionLabel: (display?.("viewPartial") ?? "查看已有结果"),
      };
    }
    return {
      tone: "danger",
      title: (display?.("failedTitle") ?? "拆书分析需要重新生成"),
      description: analysis.lastError?.trim() || (display?.("failedDescription") ?? "本次分析没有生成可阅读结果，源文档不会受影响。"),
      action: "rebuild",
      actionLabel: (display?.("regenerate") ?? "重新生成分析"),
    };
  }

  if (status === "archived") {
    return {
      tone: "neutral",
      title: sections.readable > 0 ? (display?.("archivedTitle") ?? "查看归档结果") : (display?.("copyTitle") ?? "复制归档分析后继续"),
      description: sections.readable > 0
        ? (display?.("archivedDescription") ?? "归档分析保持只读，已有结果、证据和角色档案仍可查看。")
        : (display?.("copyDescription") ?? "这份归档分析没有可阅读结果，可复制为新分析后重新生成。"),
      action: sections.readable > 0 ? "view_results" : "copy",
      actionLabel: sections.readable > 0 ? (display?.("archivedTitle") ?? "查看归档结果") : (display?.("copy") ?? "复制为新分析"),
    };
  }

  return {
    tone: "info",
    title: (display?.("startTitle") ?? "开始生成拆书结果"),
    description: (display?.("startDescription") ?? "AI 会按选定范围逐项生成结构、人物、世界和写法结论，并保留每个已完成小节。"),
    action: "rebuild",
    actionLabel: (display?.("start") ?? "开始生成"),
  };
}
