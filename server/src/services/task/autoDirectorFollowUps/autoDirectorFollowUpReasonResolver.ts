import type { TaskUiMessages } from "@ai-novel/shared/types/task";
import type {
  AutoDirectorAction,
  AutoDirectorActionCode,
  AutoDirectorFollowUpReason,
  AutoDirectorFollowUpResolverInput,
  AutoDirectorMutationActionCode,
  AutoDirectorResolvedFollowUpReason,
} from "@ai-novel/shared/types/autoDirectorFollowUp";
import { buildWorkflowResumeAction } from "../novelWorkflowExplainability";

const CHANNEL_ACTION_CODES = new Set<AutoDirectorActionCode>([
  "continue_auto_execution",
  "retry_with_task_model",
  "open_detail",
  "open_follow_up_center",
]);

const REASON_LABELS: Record<AutoDirectorFollowUpReason, string> = {
  manual_recovery_required: "人工恢复待处理",
  runtime_failed: "失败待重试",
  candidate_selection_required: "待确认书级方向",
  replan_required: "待处理重规划",
  runtime_cancelled: "已取消待恢复",
  chapter_batch_execution_pending: "自动执行待继续",
  quality_repair_pending: "质量修复待继续",
  auto_progress_running: "自动推进中",
  auto_approval_completed: "最近自动通过",
  runtime_replaced: "任务已替代",
  validation_required: "需要重新校验",
};

function mutationAction(input: {
  code: AutoDirectorMutationActionCode;
  label: string;
  labelUiMessage?: AutoDirectorAction["labelUiMessage"];
  riskLevel: AutoDirectorAction["riskLevel"];
  requiresConfirm: boolean;
}): AutoDirectorAction {
  return {
    code: input.code,
    kind: "mutation",
    label: input.label,
    labelUiMessage: input.labelUiMessage,
    riskLevel: input.riskLevel,
    requiresConfirm: input.requiresConfirm,
  };
}

function navigationAction(input: {
  code: Extract<AutoDirectorActionCode, "go_replan" | "go_candidate_selection" | "open_detail" | "open_follow_up_center">;
  label: string;
  labelUiMessage?: AutoDirectorAction["labelUiMessage"];
  riskLevel?: AutoDirectorAction["riskLevel"];
  requiresConfirm?: boolean;
}): AutoDirectorAction {
  return {
    code: input.code,
    kind: "navigation",
    label: input.label,
    labelUiMessage: input.labelUiMessage,
    riskLevel: input.riskLevel ?? "low",
    requiresConfirm: input.requiresConfirm ?? false,
  };
}

function getContinueLabel(input: AutoDirectorFollowUpResolverInput, fallback: string, fallbackKey: string) {
  const messages: TaskUiMessages = {};
  const label = buildWorkflowResumeAction(input.status, input.checkpointType ?? null, input.executionScopeLabel, undefined, messages);
  return label ? { label, labelUiMessage: messages.resumeAction } : {
    label: fallback, labelUiMessage: { key: `autoDirectorFollowUps:presentation.action.${fallbackKey}` },
  };
}

function finalizeResolvedReason(input: {
  reason: AutoDirectorFollowUpReason;
  priority: AutoDirectorResolvedFollowUpReason["priority"];
  availableActions: AutoDirectorAction[];
  batchActionCodes?: AutoDirectorMutationActionCode[];
}): AutoDirectorResolvedFollowUpReason {
  const batchActionCodes = input.batchActionCodes ?? [];
  const hasChannelAction = input.availableActions.some((item) => CHANNEL_ACTION_CODES.has(item.code));

  return {
    reason: input.reason,
    reasonLabel: REASON_LABELS[input.reason],
    reasonLabelUiMessage: { key: `autoDirectorFollowUps:presentation.reason.${input.reason}` },
    priority: input.priority,
    availableActions: input.availableActions,
    batchActionCodes,
    supportsBatch: batchActionCodes.length > 0,
    channelCapabilities: {
      dingtalk: hasChannelAction,
      wecom: hasChannelAction,
      feishu: hasChannelAction,
    },
  };
}

export function resolveAutoDirectorFollowUpReason(
  input: AutoDirectorFollowUpResolverInput,
): AutoDirectorResolvedFollowUpReason | null {
  if (input.validationResult && !input.validationResult.allowed) {
    const hasStructuredBackfill = input.validationResult.requiredActions.some((action) => (
      action.code === "auto_backfill_structured_outline"
      && action.safeToAutoFix === true
      && action.riskLevel === "low"
    ));
    const hasSafeFix = input.validationResult.requiredActions.some((action) => (
      action.code !== "auto_backfill_structured_outline"
      && action.safeToAutoFix === true
      && action.riskLevel === "low"
    ));
    return finalizeResolvedReason({
      reason: "validation_required",
      priority: "P0",
      availableActions: [
        navigationAction({
          code: "open_detail",
          label: "查看校验结果",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.validation" },
        }),
        ...(hasStructuredBackfill
          ? [
            mutationAction({
              code: "auto_backfill_structured_outline",
              label: "让 AI 补齐章节拆分后继续",
              labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.backfill" },
              riskLevel: "low",
              requiresConfirm: false,
            }),
          ]
          : []),
        ...(hasSafeFix
          ? [
            mutationAction({
              code: "safe_fix_validation",
              label: "一键安全修复",
              labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.safeFix" },
              riskLevel: "low",
              requiresConfirm: true,
            }),
          ]
          : []),
      ],
    });
  }

  if (input.replacementTaskId?.trim() && input.status !== "failed" && input.status !== "waiting_approval" && input.status !== "running" && input.status !== "queued") {
    return finalizeResolvedReason({
      reason: "runtime_replaced",
      priority: "P2",
      availableActions: [
        navigationAction({
          code: "open_detail",
          label: "查看替代详情",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.replacement" },
        }),
      ],
    });
  }

  if (input.pendingManualRecovery) {
    return finalizeResolvedReason({
      reason: "manual_recovery_required",
      priority: "P0",
      availableActions: [
        mutationAction({
          code: "continue_generic",
          label: "恢复任务",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.recover" },
          riskLevel: "low",
          requiresConfirm: false,
        }),
        navigationAction({
          code: "open_detail",
          label: "查看详情",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.details" },
        }),
      ],
    });
  }

  if (input.status === "queued" || input.status === "running") {
    return finalizeResolvedReason({
      reason: "auto_progress_running",
      priority: "P2",
      availableActions: [
        navigationAction({
          code: "open_detail",
          label: "查看推进详情",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.progress" },
        }),
      ],
    });
  }

  if (input.status === "failed") {
    return finalizeResolvedReason({
      reason: "runtime_failed",
      priority: "P0",
      availableActions: [
        mutationAction({
          code: "retry_with_task_model",
          label: "按任务模型重试",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.retrySaved" },
          riskLevel: "low",
          requiresConfirm: false,
        }),
        mutationAction({
          code: "retry_with_route_model",
          label: "按路由模型重试",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.retryRoute" },
          riskLevel: "medium",
          requiresConfirm: true,
        }),
        navigationAction({
          code: "open_detail",
          label: "查看详情",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.details" },
        }),
      ],
      batchActionCodes: ["retry_with_task_model"],
    });
  }

  if (input.status === "cancelled") {
    return finalizeResolvedReason({
      reason: "runtime_cancelled",
      priority: "P1",
      availableActions: [
        mutationAction({
          code: "retry_with_task_model",
          ...getContinueLabel(input, "从最近检查点恢复", "checkpoint"),
          riskLevel: "low",
          requiresConfirm: false,
        }),
        mutationAction({
          code: "retry_with_route_model",
          label: "按路由模型重试",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.retryRoute" },
          riskLevel: "medium",
          requiresConfirm: true,
        }),
        navigationAction({
          code: "open_detail",
          label: "查看详情",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.details" },
        }),
      ],
      batchActionCodes: ["retry_with_task_model"],
    });
  }

  if (input.status !== "waiting_approval") {
    return null;
  }

  if (input.checkpointType === "candidate_selection_required") {
    return finalizeResolvedReason({
      reason: "candidate_selection_required",
      priority: "P1",
      availableActions: [
        navigationAction({
          code: "go_candidate_selection",
          ...getContinueLabel(input, "去确认书级方向", "direction"),
        }),
        navigationAction({
          code: "open_detail",
          label: "查看详情",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.details" },
        }),
      ],
    });
  }

  if (input.checkpointType === "replan_required") {
    return finalizeResolvedReason({
      reason: "replan_required",
      priority: "P1",
      availableActions: [
        navigationAction({
          code: "go_replan",
          ...getContinueLabel(input, "处理重规划", "replan"),
        }),
        navigationAction({
          code: "open_detail",
          label: "查看详情",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.details" },
        }),
      ],
    });
  }

  if (input.checkpointType === "chapter_batch_ready" && input.status === "waiting_approval") {
    return finalizeResolvedReason({
      reason: "chapter_batch_execution_pending",
      priority: "P2",
      availableActions: [
        mutationAction({
          code: "continue_auto_execution",
          ...getContinueLabel(input, "继续自动执行当前范围", "continueScope"),
          riskLevel: "low",
          requiresConfirm: false,
        }),
        navigationAction({
          code: "open_detail",
          label: "查看详情",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.details" },
        }),
      ],
      batchActionCodes: ["continue_auto_execution"],
    });
  }

  if (input.checkpointType === "chapter_batch_ready") {
    return finalizeResolvedReason({
      reason: "quality_repair_pending",
      priority: "P2",
      availableActions: [
        mutationAction({
          code: "continue_auto_execution",
          ...getContinueLabel(input, "继续自动执行当前范围", "continueScope"),
          riskLevel: "low",
          requiresConfirm: false,
        }),
        navigationAction({
          code: "open_detail",
          label: "查看详情",
          labelUiMessage: { key: "autoDirectorFollowUps:presentation.action.details" },
        }),
      ],
      batchActionCodes: ["continue_auto_execution"],
    });
  }

  return null;
}
