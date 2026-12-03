import type { TaskKind, TaskStatus } from "@ai-novel/shared/types/task";
import { formatModelError } from "@ai-novel/shared/errors";
import {
  extractStructuredOutputErrorCategory,
} from "../../llm/structuredOutput";
import { summarizeStructuredOutputFailure } from "../../llm/structuredInvoke";

export function normalizeFailureSummary(summary?: string | null, fallback = "当前没有明确失败记录。"): string {
  return formatModelError(summary) ?? (summary?.trim() || fallback);
}

export function resolveStructuredFailureSummary(summary?: string | null): {
  failureCode: string | null;
  failureSummary: string | null;
} {
  if (!summary?.trim()) {
    return {
      failureCode: null,
      failureSummary: null,
    };
  }
  const category = extractStructuredOutputErrorCategory(summary);
  if (!category) {
    return {
      failureCode: null,
      failureSummary: null,
    };
  }
  const details = summarizeStructuredOutputFailure({
    error: summary,
    fallbackAvailable: false,
  });
  return {
    failureCode: details.failureCode,
    failureSummary: details.summary,
  };
}

export function isArchivableTaskStatus(status: TaskStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

export function buildTaskRecoveryHint(kind: TaskKind, status: TaskStatus): string {
  if (status === "failed") {
    if (kind === "knowledge_document") {
      return "建议检查知识文档版本、分块结果、向量模型和共享 RAG 队列占用情况后再重试。";
    }
    if (kind === "agent_run") {
      return "建议先查看最后失败步骤、相关审批状态和对应资源上下文，再决定是否重试。";
    }
    if (kind === "novel_workflow") {
      return "建议从最近检查点恢复，优先检查当前阶段资产是否完整、模型是否超时以及恢复目标页是否可重新打开。";
    }
    if (kind === "novel_pipeline") {
      return "建议检查模型配置、章节上下文和最近一次生成日志后再重试。";
    }
    if (kind === "book_analysis") {
      return "建议检查原始文档质量、模型可用性和拆书分段结果后再重试。";
    }
    if (kind === "style_extraction") {
      return "建议检查参考文本是否完整、模型是否可用，以及当前保留策略是否适合自动保存后再重试。";
    }
    return "建议检查提示词、模型配置和目标资源状态后再重试。";
  }
  if (status === "waiting_approval") {
    if (kind === "novel_workflow") {
      return "当前小说主流程已推进到安全检查点，点继续即可回到对应阶段页恢复创作。";
    }
    return "当前任务正在等待审批，先处理审批后才能继续执行。";
  }
  if (status === "running") {
    return "当前任务仍在执行中，建议先等待完成或查看实时轨迹。";
  }
  if (status === "queued") {
    if (kind === "knowledge_document") {
      return "当前知识库索引仍在共享 RAG 队列中，建议确认 worker 是否被更早的任务占满。";
    }
    if (kind === "style_extraction") {
      return "当前写法提取任务仍在排队，建议先到任务中心查看进度，稍后会自动保存结果。";
    }
    return "当前任务仍在排队，建议确认工作线程和模型服务是否可用。";
  }
  if (status === "cancelled") {
    if (kind === "knowledge_document") {
      return "当前知识库索引已取消，如需继续可重新提交索引任务。";
    }
    if (kind === "novel_workflow") {
      return "当前小说主流程已取消，如需继续，可从最近检查点恢复。";
    }
    if (kind === "style_extraction") {
      return "当前写法提取任务已取消，如仍需生成这套写法，可重新提交参考文本。";
    }
    return "当前任务已取消，如仍需继续，可重新发起或执行重试。";
  }
  return "当前无需恢复操作。";
}
