import type copy from "@/i18n/locales/zh-CN/features/creativeHub/completion";
import type { FailureDiagnostic } from "@ai-novel/shared/types/agent";
import type {
  CreativeHubInterrupt,
  CreativeHubNovelSetupStatus,
  CreativeHubProductionStatus,
  CreativeHubThread,
  CreativeHubTurnSummary,
} from "@ai-novel/shared/types/creativeHub";
import type { WorkspaceTone } from "@/components/workspace";

export type CreativeHubWorkspaceAction =
  | "retry_threads"
  | "retry_state"
  | "retry_thread"
  | "retry_novels"
  | "retry_create_thread"
  | "review_interrupt"
  | "view_activity"
  | "send_prompt"
  | "select_novel"
  | "open_production";

export interface CreativeHubWorkspaceRecommendation {
  tone: WorkspaceTone;
  title: string;
  description: string;
  action: CreativeHubWorkspaceAction;
  actionLabel: string;
  prompt?: string;
}

export interface CreativeHubWorkspacePresentation {
  objectTitle: string;
  stageLabel: string;
  threadStatusLabel: string;
  recommendation: CreativeHubWorkspaceRecommendation;
}

export type CreativeHubDisplayKey = {
  [Key in keyof typeof copy]: (typeof copy)[Key] extends string ? Key : never;
}[keyof typeof copy];

type DisplayText = (key: CreativeHubDisplayKey, params?: Record<string, string | number>) => string | undefined;

export function formatCreativeHubThreadStatus(
  status: CreativeHubThread["status"] | undefined,
  display?: DisplayText,
): string {
  if (status === "busy") return (display?.("busy") ?? "执行中");
  if (status === "interrupted") return (display?.("awaiting") ?? "等待确认");
  if (status === "error") return (display?.("error") ?? "运行异常");
  if (status === "idle") return (display?.("idle") ?? "等待指令");
  return (display?.("initializing") ?? "正在初始化");
}

function formatSetupStage(stage: CreativeHubNovelSetupStatus["stage"] | undefined, display?: DisplayText): string | null {
  if (stage === "setup_in_progress") return (display?.("setupStage") ?? "补齐开书信息");
  if (stage === "ready_for_planning") return (display?.("planningStage") ?? "准备故事规划");
  if (stage === "ready_for_production") return (display?.("productionStage") ?? "准备整本生产");
  return null;
}

function errorText(value: unknown, fallback: string): string | null {
  if (!value) return null;
  if (value instanceof Error && value.message.trim()) return value.message.trim();
  if (typeof value === "string" && value.trim()) return value.trim();
  return fallback;
}

export function resolveCreativeHubWorkspacePresentation(input: {
  thread?: CreativeHubThread | null;
  currentNovelTitle?: string | null;
  interrupt?: CreativeHubInterrupt | null;
  isRunning: boolean;
  diagnostics?: FailureDiagnostic | null;
  productionStatus?: CreativeHubProductionStatus | null;
  novelSetup?: CreativeHubNovelSetupStatus | null;
  latestTurnSummary?: CreativeHubTurnSummary | null;
  threadsError?: unknown;
  stateError?: unknown;
  threadLoadError?: unknown;
  novelsError?: unknown;
  createThreadError?: unknown;
}, display?: DisplayText): CreativeHubWorkspacePresentation {
  const boundNovelTitle = input.currentNovelTitle?.trim()
    || input.productionStatus?.title?.trim()
    || input.novelSetup?.title?.trim();
  const objectTitle = boundNovelTitle || (display?.("noNovel") ?? "未绑定小说");
  const stageLabel = input.latestTurnSummary?.currentStage?.trim()
    || input.productionStatus?.currentStage?.trim()
    || formatSetupStage(input.novelSetup?.stage, display)
    || (display?.("noGoal") ?? "等待创作目标");
  const threadStatusLabel = formatCreativeHubThreadStatus(input.thread?.status, display);

  const threadsError = errorText(input.threadsError, (display?.("threadsFailed") ?? "创作线程加载失败。"));
  if (threadsError) {
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "danger",
        title: (display?.("threadsRetry") ?? "重新加载创作线程"),
        description: (display?.("threadsRetryHint", { detail: threadsError }) ?? `${threadsError} 已保存的小说和线程内容不会被修改。`),
        action: "retry_threads",
        actionLabel: (display?.("threadsReload") ?? "重新加载线程"),
      },
    };
  }

  const createThreadError = errorText(input.createThreadError, (display?.("createFailed") ?? "创作线程创建失败。"));
  if (createThreadError) {
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "danger",
        title: (display?.("createRetry") ?? "重新创建创作线程"),
        description: (display?.("createRetryHint", { detail: createThreadError }) ?? `${createThreadError} 已有小说和创作资料不会被修改。`),
        action: "retry_create_thread",
        actionLabel: (display?.("createAgain") ?? "重新创建线程"),
      },
    };
  }

  const stateError = errorText(input.stateError, (display?.("stateFailed") ?? "线程状态加载失败。"))
    || errorText(input.threadLoadError, (display?.("contentFailed") ?? "线程内容加载失败。"));
  if (stateError) {
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "danger",
        title: (display?.("reloadScene") ?? "重新加载当前创作现场"),
        description: (display?.("reloadSceneHint", { detail: stateError }) ?? `${stateError} 为避免混淆，旧线程内容不会继续显示。`),
        action: input.threadLoadError ? "retry_thread" : "retry_state",
        actionLabel: (display?.("reloadCurrent") ?? "重新加载当前线程"),
      },
    };
  }

  const novelsError = errorText(input.novelsError, (display?.("novelsFailed") ?? "小说列表加载失败。"));
  if (novelsError) {
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "danger",
        title: (display?.("reloadList") ?? "重新加载小说列表"),
        description: (display?.("reloadListHint", { detail: novelsError }) ?? `${novelsError} 当前线程内容仍会保留。`),
        action: "retry_novels",
        actionLabel: (display?.("reloadNovels") ?? "重新加载小说"),
      },
    };
  }

  if (input.interrupt) {
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "warning",
        title: input.interrupt.title || (display?.("pending") ?? "处理待确认的创作操作"),
        description: input.interrupt.summary || (display?.("pendingHint") ?? "本轮执行正在等待你的确认，处理后才能继续当前动作。"),
        action: "review_interrupt",
        actionLabel: (display?.("viewPending") ?? "查看待确认项"),
      },
    };
  }

  if (input.thread?.status === "interrupted" || input.latestTurnSummary?.status === "interrupted") {
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "warning",
        title: (display?.("pendingTitle") ?? "查看待确认的创作操作"),
        description: input.latestTurnSummary?.nextSuggestion?.trim()
          || (display?.("pendingStatus") ?? "当前线程仍在等待确认，请先处理待确认项。"),
        action: "view_activity",
        actionLabel: (display?.("viewPending") ?? "查看待确认项"),
      },
    };
  }

  if (input.isRunning || input.thread?.status === "busy") {
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "info",
        title: (display?.("runningTitle") ?? "AI 正在推进当前创作目标"),
        description: (display?.("runningHint", { stage: stageLabel }) ?? `当前阶段：${stageLabel}。系统会持续更新状态，并在需要时提示你处理。`),
        action: "view_activity",
        actionLabel: (display?.("viewStatus") ?? "查看当前状态"),
      },
    };
  }

  const failedTurn = input.latestTurnSummary?.status === "failed"
    ? input.latestTurnSummary
    : null;
  const failureSummary = input.diagnostics?.failureSummary?.trim()
    || input.productionStatus?.failureSummary?.trim()
    || input.thread?.latestError?.trim()
    || failedTurn?.impactSummary?.trim()
    || (input.thread?.status === "error" ? (display?.("failedStatus") ?? "当前创作线程处于异常状态。") : null);
  if (failureSummary) {
    const recoveryHint = input.diagnostics?.recoveryHint?.trim()
      || input.productionStatus?.recoveryHint?.trim()
      || failedTurn?.nextSuggestion?.trim()
      || "分析当前失败原因并给出安全恢复步骤";
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "danger",
        title: (display?.("diagnose") ?? "查看当前状态异常"),
        description: (display?.("diagnoseHint", { detail: failureSummary }) ?? `${failureSummary} 恢复操作会继续使用现有小说资产和任务记录。`),
        action: "send_prompt",
        actionLabel: (display?.("viewCause") ?? "查看失败原因"),
        prompt: `请解释失败原因、执行记录和正式处理入口：${recoveryHint}`,
      },
    };
  }

  if (input.novelSetup && input.novelSetup.stage !== "ready_for_production") {
    const prompt = input.novelSetup.recommendedAction?.trim()
      || input.novelSetup.nextQuestion?.trim();
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "warning",
        title: (display?.("continueSetup") ?? "继续补齐开书信息"),
        description: input.novelSetup.nextQuestion?.trim()
          || (display?.("continueSetupHint") ?? "先补齐影响后续规划的关键信息，再进入整本生产。"),
        action: prompt ? "send_prompt" : "open_production",
        actionLabel: prompt ? (display?.("followAdvice") ?? "按 AI 建议继续") : (display?.("viewSetup") ?? "查看开书准备"),
        ...(prompt ? { prompt } : {}),
      },
    };
  }

  const nextSuggestion = input.latestTurnSummary?.nextSuggestion?.trim();
  if (nextSuggestion) {
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "info",
        title: (display?.("viewDiagnosis") ?? "查看当前诊断结果"),
        description: nextSuggestion,
        action: "send_prompt",
        actionLabel: (display?.("viewAdvice") ?? "查看建议"),
        prompt: `请解释当前状态、执行记录和建议入口：${nextSuggestion}`,
      },
    };
  }

  if (!boundNovelTitle) {
    return {
      objectTitle,
      stageLabel,
      threadStatusLabel,
      recommendation: {
        tone: "info",
        title: (display?.("chooseNovel") ?? "选择本轮要推进的小说"),
        description: (display?.("chooseNovelHint") ?? "绑定小说后，AI 才能读取对应的章节、世界、角色和生产状态。"),
        action: "select_novel",
        actionLabel: (display?.("choose") ?? "选择小说"),
      },
    };
  }

  return {
    objectTitle,
    stageLabel,
    threadStatusLabel,
    recommendation: {
      tone: "neutral",
      title: (display?.("goal") ?? "说明本轮要推进的创作目标"),
      description: (display?.("goalHint") ?? "可以补充作品问题、调整要求，或打开整本生产设置继续现有小说。"),
      action: "open_production",
      actionLabel: (display?.("openProduction") ?? "查看生产入口"),
    },
  };
}
