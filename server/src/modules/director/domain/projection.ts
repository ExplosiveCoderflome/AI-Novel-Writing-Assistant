import { isArtifactSatisfied, latestArtifact } from "./plan";
import { canRecoverFailedGeneration } from "./control";
import type {VolumeChapterListProgress} from "@ai-novel/shared/types/volumePlanning";
import type {DirectorChapterBudgetView} from "@ai-novel/shared/types/director/chapterBudget";
import type {DirectorUnknownClaimsView} from "@ai-novel/shared/types/director/unknownClaims";
import type {DirectorWorkerStatus} from "@ai-novel/shared/types/director/worker";
import type {DirectorExperimentalTelemetryView} from "@ai-novel/shared/types/director/experimentalOptions";
import {
  DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE,
  DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE,
} from "./types";
import type {
  ArtifactType,
  ActionRejection,
  ChapterRange,
  Driver,
  FactsSnapshot,
  PauseKind,
  PlanDefinition,
  RunContract,
  RunControl,
  RunStatus,
} from "./types";

export const SERVER_RESTARTED_DIRECTOR_PAUSE_REASON = "server_restarted";

export const SERVER_RESTARTED_PAUSE_DETAIL_ZH = "服务重启前该创作仍在运行或排队，为避免重启或迁移数据库后在后台静默消耗模型额度，系统已自动暂停。核对当前进度后点击“从保存进度继续”即可接着推进。";

export const SERVER_RESTARTED_PAUSE_UI_MESSAGE = {
  key: "serviceErrors:directorRunPausedAfterServerRestart",
} as const;

export function formatDirectorPauseReasonForDisplay(
  reason: string | null | undefined,
): { detail: string | null; detailUiMessage?: { key: string; params?: Record<string, string | number | boolean>; fallback?: string } } {
  if (reason === SERVER_RESTARTED_DIRECTOR_PAUSE_REASON) {
    return {
      detail: SERVER_RESTARTED_PAUSE_DETAIL_ZH,
      detailUiMessage: { ...SERVER_RESTARTED_PAUSE_UI_MESSAGE },
    };
  }
  return { detail: reason ?? null };
}

export interface ArtifactTypeInfo {
  label: string;
  /** Composition may register a :novelId template; the application resolves it before project(). */
  reviewRoute: string;
}

export interface ActionDescriptor {
  id: string;
  label: string;
  kind: "command" | "navigate";
  primary: boolean;
  command?: "resume" | "cancel" | "open_run" | "handoff" | "retry_start";
  toDriver?: Driver;
  target?: string;
}

export interface DashboardView {
  chapterListProgress?: VolumeChapterListProgress;
  workerStatus?: DirectorWorkerStatus;
  runId: string;
  novelId: string;
  mode: RunStatus;
  driver: Driver;
  headline: string;
  detail: string | null;
  nextActionGuidance: string;
  chapterProgress: ChapterProgress | null;
  nextLaunchRange: ChapterRange | null;
  chapterBudget?: DirectorChapterBudgetView;
  unknownClaims?: DirectorUnknownClaimsView;
  replanTarget?: DirectorReplanTarget;
  experimentalTelemetry?: DirectorExperimentalTelemetryView;
  activeModel?: {
    provider: string;
    model: string;
    source: "director_snapshot";
  };
  workspaceActivity: WorkspaceActivity;
  progress: { done: number; total: number; source: "artifact_ledger" };
  debts: {
    count: number;
    chapterOrders: number[];
    items?: Array<{ chapterOrder: number; code: string }>;
  };
  availableActions: ActionDescriptor[];
  sourceRoute: string;
  sourceTrace: {
    controlStatus: RunStatus;
    controlVersion: number;
    pauseKind: PauseKind | null;
    planVersion: string;
  };
}

/** Presentation-only identity and invalidation signal; never authorizes a workflow command. */
export interface WorkspaceActivity {
  novelId: string;
  runId: string;
  revision: string;
  focus: {key: string; artifactType: string; label: string; volumeId?: string; chapterOrder?: number} | null;
}

function projectWorkspaceActivity({contract, control, plan, facts}: ProjectionInput): WorkspaceActivity {
  const step = control.status === "running"
    ? plan.steps.find(row => row.id === control.cursorStepId)
    : control.status === "waiting_gate"
      ? plan.steps.find(row => row.produces === control.gate?.artifactTypes[0]) : undefined;
  return {
    novelId: contract.novelId,
    runId: contract.runId,
    // Control boundaries also invalidate review contexts. Artifact versions catch saves before the boundary.
    revision: JSON.stringify([contract.runId, control.version,
      facts.artifacts.map(row => JSON.stringify([row.type, row.scope, row.version, row.status])).sort()]),
    focus: step ? {key: `${contract.runId}:${control.version}:${step.id}`, artifactType: step.produces, label: step.label,
      ...(contract.launchInput?.targetVolumeId ? {volumeId: contract.launchInput.targetVolumeId} : {}),
      ...(contract.chapterRange ? {chapterOrder: contract.chapterRange.from} : {})} : null,
  };
}

/** Read-only saved production facts. Chapter identity is resolved by the business adapter. */
export interface ChapterProgress extends ChapterRange {
  done: number;
  total: number;
  current: {order: number; title: string; phase: "generating_chapters" | "reviewing" | "repairing" | "finalizing"} | null;
}

export interface ProductionProjection {
  chapterProgress: ChapterProgress | null;
  nextLaunchRange: ChapterRange | null;
  chapterBudget?: DirectorChapterBudgetView;
  unknownClaims?: DirectorUnknownClaimsView;
  replanTarget?: DirectorReplanTarget;
}

export interface DirectorReplanTarget {
  chapterId: string;
  chapterOrder: number;
  planId: string | null;
  routeSaved: boolean;
}

export interface ProjectionInput {
  /** Presentation adapter only; never changes control or recovery decisions. */
  formatError?: (error: unknown) => string | null;
  chapterListProgress?: VolumeChapterListProgress;
  executionFailure?: string;
  executionFailureCode?: string;
  actionRejection?: ActionRejection;
  experimentalTelemetry?: DirectorExperimentalTelemetryView;
  contract: RunContract;
  control: RunControl;
  plan: PlanDefinition;
  facts: FactsSnapshot;
  artifactTypes: Readonly<Record<ArtifactType, ArtifactTypeInfo>>;
  sourceRoute: string;
  production?: ProductionProjection;
}

const CANCEL_ACTION: ActionDescriptor = {
  id: "cancel",
  label: "取消本次创作",
  kind: "command",
  primary: false,
  command: "cancel",
};

export function project(input: ProjectionInput): DashboardView {
  const { contract, control, plan, facts, artifactTypes, sourceRoute } = input;

  const inScope = plan.steps.filter(
    (step) => !contract.stepIdsInScope || contract.stepIdsInScope.includes(step.id),
  );
  const done = inScope.filter((step) => isArtifactSatisfied(facts, step.produces, contract.scope, false)).length;
  const chapterOrders = [...new Set(facts.debts.map((debt) => debt.chapterOrder))].sort(
    (left, right) => left - right,
  );

  const debtItems = facts.debts
    .slice()
    .sort((left, right) => left.chapterOrder - right.chapterOrder || left.code.localeCompare(right.code))
    .map((debt) => ({
      chapterOrder: debt.chapterOrder,
      code: debt.code,
    }));
  const infoOf = (type: ArtifactType): ArtifactTypeInfo =>
    artifactTypes[type] ?? { label: type, reviewRoute: sourceRoute };

  let headline: string;
  let detail: string | null = null;
  let availableActions: ActionDescriptor[];
  let nextActionGuidance = "请等待 AI 推进；阶段结果保存后，会提示你查看和确认。";
  const chapterProgress = input.production?.chapterProgress ?? null;
  const nextLaunchRange = input.production?.nextLaunchRange ?? null;

  switch (control.status) {
    case "queued":
      headline = "等待开始创作";
      availableActions = [CANCEL_ACTION];
      break;
    case "running": {
      const cursor = plan.steps.find((step) => step.id === control.cursorStepId);
      headline = cursor ? `正在生成「${cursor.label}」` : "正在推进创作";
      if (control.cursorStepId === "chapter_batch" && chapterProgress) {
        const current = chapterProgress.current;
        const verbs = {generating_chapters:"写作", reviewing:"检查", repairing:"完善", finalizing:"保存"};
        headline = current
          ? `正在${verbs[current.phase]}第 ${current.order} 章${current.title ? `《${current.title}》` : ""}`
          : `正在准备或收尾第 ${chapterProgress.from}—${chapterProgress.to} 章`;
        nextActionGuidance = "请等待本批次写作、检查和保存完成；需要你确认或处理问题时，会在这里提示。";
      }
      availableActions = [CANCEL_ACTION];
      break;
    }
    case "waiting_gate": {
      const types = control.gate?.artifactTypes ?? [];
      headline = `请确认「${types.map((type) => infoOf(type).label).join("、")}」后继续`;
      nextActionGuidance = types.includes("chapter_batch_closed")
        ? "核对本批次正文；如需微调，可直接编辑对应章节或使用 AI 改书助手，确认无误后放行。"
        : "打开本阶段结果，核对后点击“确认结果并继续”。AI 会继续推进本次授权范围。";
      if (types.some(type => {
        const artifact = latestArtifact(facts, type, contract.scope);
        return artifact?.status === "stale" && artifact.protectedUserContent;
      })) {
        nextActionGuidance = "本阶段包含需保留的修改，请核对已保存结果并确认；AI 将继续使用这些内容。";
      }
      availableActions = [
        ...types.map(
          (type, index): ActionDescriptor => ({
            id: `review:${type}`,
            label: `去确认「${infoOf(type).label}」`,
            kind: "navigate",
            primary: index === 0,
            target: infoOf(type).reviewRoute,
          }),
        ),
        CANCEL_ACTION,
      ];
      break;
    }
    case "paused": {
      const pauseKind = control.pause?.kind ?? "manual_recovery";
      detail = control.pause?.reason ?? null;
      const isServerRestarted = detail === SERVER_RESTARTED_DIRECTOR_PAUSE_REASON;
      const retryEmptyDraft = detail === "generation_output_unusable";
      if (isServerRestarted) {
        detail = SERVER_RESTARTED_PAUSE_DETAIL_ZH;
      }
      if (detail === "execution_retry_budget_exhausted") {
        detail = input.executionFailure?.trim()
          ? `本阶段生成失败：${input.executionFailure.trim()} 自动重试已结束。`
          : "本阶段生成中断，自动重试已结束。";
      }
      if (detail === "generation_output_unusable") detail = "本章未生成可用正文。请重试当前写作步骤，前期准备和已完成章节会保留。";
      if (detail === "rejection_budget_exhausted" || detail === "protected_content") {
        const rejection = input.actionRejection;
        const step = plan.steps.find(row => row.id === rejection?.stepId);
        const stage = step ? `「${step.label}」` : "当前阶段";
        const reasons: Record<string, string> = {
          protected_content: `${stage}涉及需要保留的修改，不能自动覆盖。请核对本书已保存的结果后继续。`,
          requires_unmet: `${stage}缺少已保存或已确认的前置结果，请核对前面的创作阶段后继续。`,
          step_out_of_scope: `${stage}超出本次授权范围，请核对创作范围后重新提交。`,
          unknown_step: "本次创作步骤与保存的计划不一致，请保留运行记录以便排查。",
          budget_exceeded: "本次创作达到授权用量上限，请核对用量后继续。",
        };
        detail = reasons[rejection?.code ?? (detail === "protected_content" ? "protected_content" : "")]
          ?? "本次推进未通过创作保护检查，请核对已保存结果与运行记录中的拒绝原因后继续。";
      }
      nextActionGuidance = isServerRestarted
        ? "请先核对已保存章节与规划进度；确认要继续时再点击“从保存进度继续”，否则可点击“取消本次创作”。"
        : "请先查看下方暂停原因，处理后点击“从保存进度继续”；已有正文会保留。";
      if (pauseKind === "replan") {
        headline = "需要重新规划后继续";
        nextActionGuidance = "请从本书规划页查看暂停原因，保存调整后的章节路线，再继续创作。";
      } else if (pauseKind === "safety") {
        headline = "检测到风险，暂停中，等待你处理";
      } else {
        headline = isServerRestarted
          ? "服务重启后已安全暂停，等待你确认继续"
          : retryEmptyDraft ? "本章生成失败，可重试当前步骤" : "暂停中，等待你从保存进度继续";
      }
      if (retryEmptyDraft) nextActionGuidance = "点击“重试当前写作步骤”，AI 会保留前期准备和已完成章节，继续本次创作。";
      availableActions = [
        {
          id: "resume",
          label: pauseKind === "replan" ? "重新规划后继续" : retryEmptyDraft ? "重试当前写作步骤" : "从保存进度继续",
          kind: "command",
          primary: true,
          command: "resume",
        },
        CANCEL_ACTION,
      ];
      const isDuplicateRouteFailure = input.executionFailureCode === DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE;
      const isMissingRouteFailure = input.executionFailureCode === DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE;
      if ((isDuplicateRouteFailure || isMissingRouteFailure) && control.pause?.reason === "execution_retry_budget_exhausted") {
        headline = isDuplicateRouteFailure
          ? "章节路线存在重复章序，需要清理后继续"
          : "授权范围缺少章节路线，需要补齐后继续";
        nextActionGuidance = isDuplicateRouteFailure
          ? "请先打开本书「节奏 / 拆章」规划页清理冲突的重复章序并保存，再回来点击“从保存进度继续”。"
          : "请先打开本书「节奏 / 拆章」规划页补齐缺失的章节路线并保存，再回来点击“从保存进度继续”；也可以取消本次创作后缩小写作范围。";
        availableActions = [
          {
            id: "open_chapter_routes",
            label: "打开节奏与拆章规划",
            kind: "navigate",
            primary: true,
            target: `/novels/${encodeURIComponent(contract.novelId)}/edit?stage=structured`,
          },
          {
            id: "resume",
            label: "从保存进度继续",
            kind: "command",
            primary: false,
            command: "resume",
          },
          CANCEL_ACTION,
        ];
      }
      const replanTarget = pauseKind === "replan" ? input.production?.replanTarget : undefined;
      if (replanTarget) {
        const {chapterId, chapterOrder, routeSaved} = replanTarget;
        headline = `第 ${chapterOrder} 章需要重新规划`;
        nextActionGuidance = routeSaved
          ? `请核对第 ${chapterOrder} 章的已保存路线，再继续创作。`
          : `打开第 ${chapterOrder} 章规划，调整并保存本章路线后即可继续。`;
        const review: ActionDescriptor = {id: "replan_chapter", label: `查看第 ${chapterOrder} 章规划`, kind: "navigate",
          primary: !routeSaved, target: `${sourceRoute}?replanChapter=${encodeURIComponent(chapterId)}`};
        availableActions = routeSaved
          ? [{id: "resume", label: "按调整后的路线继续", kind: "command", primary: true, command: "resume"}, review, CANCEL_ACTION]
          : [review, CANCEL_ACTION];
      }
      if (input.production?.unknownClaims && pauseKind === "manual_recovery") {
        headline = `第 ${input.production.unknownClaims.chapterOrder} 章有一步结果待确认`;
        nextActionGuidance = "从左侧目录打开本章检查正文，确认无误后在下方重新执行待确认的步骤；已有正文会保留。";
        availableActions = [{id: "unknown_claims", label: "查看待确认步骤", kind: "navigate", primary: true,
          target: `${sourceRoute}#director-unknown-claims`}, CANCEL_ACTION];
      }
      const truncationSource = [control.pause?.reason, input.executionFailure, detail].filter(Boolean).join("\n");
      const isOutputTruncationPause = pauseKind === "manual_recovery"
        && /(?:output_budget_exhausted|reasoning_budget_exhausted|finish_reason=length|输出.*Token.*上限.*截断)/i.test(truncationSource);
      const openModelRoutesAction: ActionDescriptor = {
        id: "open_model_routes",
        label: "调整模型输出上限",
        kind: "navigate",
        primary: false,
        target: "/settings/model-routes",
      };
      if (input.production?.chapterBudget && pauseKind === "manual_recovery") {
        headline = `第 ${input.production.chapterBudget.chapterOrder} 章需要追加额度后继续`;
        nextActionGuidance = isOutputTruncationPause
          ? "查看下方用量并调整本章额度后继续；若上次调用因单次输出上限截断，请先到「设置 → 模型路由管理」将对应任务路由的模型与最大输出长度调高后再继续。"
          : "查看下方用量，选择是否增加预算后继续；可仅调整本章，或同时应用于本任务后续章节。";
        availableActions = [
          {id: "chapter_budget", label: "调整本章额度", kind: "navigate", primary: true,
            target: `${sourceRoute}#director-chapter-budget`},
          ...(isOutputTruncationPause ? [openModelRoutesAction] : []),
          CANCEL_ACTION,
        ];
      } else if (isOutputTruncationPause && !input.production?.unknownClaims && !replanTarget) {
        nextActionGuidance = "本次单次模型输出达到 Token 上限被截断，直接原样继续仍可能再次截断。请先到「设置 → 模型路由管理」把对应任务路由的厂商与模型设为当前运行模型并调高「最大输出长度」，或更换支持更大输出的模型后再继续。";
        availableActions = [
          openModelRoutesAction,
          {
            id: "resume",
            label: "从保存进度继续",
            kind: "command",
            primary: false,
            command: "resume",
          },
          CANCEL_ACTION,
        ];
      }
      break;
    }
    case "completed":
      headline = chapterProgress && chapterProgress.done === chapterProgress.total
        ? `第 ${chapterProgress.from}—${chapterProgress.to} 章已完成`
        : chapterProgress ? `本次第 ${chapterProgress.from}—${chapterProgress.to} 章创作已结束` : "本次创作规划已完成";
      nextActionGuidance = nextLaunchRange
        ? `下一步可写第 ${nextLaunchRange.from}—${nextLaunchRange.to} 章。核对下方章节范围，点击提交后，AI 才会开始本次创作。`
        : input.production ? "目标章节均有保存正文，请从左侧目录阅读并检查全书。" : "请从本书内容选择下一步创作范围。";
      availableActions = nextLaunchRange ? [{id:"open_run",label:`选择并继续写第 ${nextLaunchRange.from}—${nextLaunchRange.to} 章`,kind:"command",primary:true,command:"open_run"}] : [];
      break;
    case "failed":
      if (canRecoverFailedGeneration(control, facts.stopSignal)) {
        headline = "本章生成失败，可重试当前步骤";
        detail = control.failureReason;
        nextActionGuidance = "点击“重试当前写作步骤”，AI 会保留前期准备和已完成章节，继续本次创作。";
        availableActions = [{id: "resume", label: "重试当前写作步骤", kind: "command", primary: true, command: "resume"}];
        break;
      }
      headline = "创作中断，可从现有内容继续";
      detail = control.failureReason;
      nextActionGuidance = "请查看下方中断原因。可以核对新的授权范围并提交，已有正文会保留。";
      availableActions = [
        {
          id: "open_run",
          label: "从现有内容继续创作",
          kind: "command",
          primary: true,
          command: "open_run",
        },
      ];
      break;
    case "cancelled":
      headline = "本次创作已取消";
      nextActionGuidance = "已有内容会保留。需要继续时，请核对下方章节范围并提交新的创作。";
      availableActions = [
        {
          id: "open_run",
          label: "从现有内容继续创作",
          kind: "command",
          primary: true,
          command: "open_run",
        },
      ];
      break;
    default: {
      const unreachable: never = control.status;
      throw new Error(`unsupported run status ${String(unreachable)}`);
    }
  }

  if (["queued", "running", "waiting_gate"].includes(control.status) && !control.cursorStepId && !facts.stopSignal) {
    const toDriver = contract.driver === "auto" ? "assisted" : "auto";
    availableActions.push({id: "handoff", kind: "command", primary: false, command: "handoff", toDriver,
      label: toDriver === "auto" ? "按原范围切换为全自动推进" : "按原范围切换为阶段确认"});
  }

  const snapshotProvider = contract.modelConfig?.route?.trim();
  const snapshotModel = contract.modelConfig?.model?.trim();
  const activeModel = snapshotProvider && snapshotModel && snapshotProvider !== "default" && snapshotModel !== "default"
    ? { provider: snapshotProvider, model: snapshotModel, source: "director_snapshot" as const }
    : undefined;

  return {
    runId: contract.runId,
    novelId: contract.novelId,
    mode: control.status,
    driver: contract.driver,
    headline,
    detail: input.formatError?.(detail) ?? detail,
    nextActionGuidance,
    chapterProgress,
    ...(input.chapterListProgress ? {chapterListProgress: input.chapterListProgress} : {}),
    nextLaunchRange,
    ...(control.status === "paused" && input.production?.chapterBudget ? {chapterBudget: input.production.chapterBudget} : {}),
    ...(control.status === "paused" && input.production?.unknownClaims ? {unknownClaims: input.production.unknownClaims} : {}),
    ...(control.status === "paused" && control.pause?.kind === "replan" && input.production?.replanTarget ? {replanTarget: input.production.replanTarget} : {}),
    ...(input.experimentalTelemetry ? {experimentalTelemetry: input.experimentalTelemetry} : {}),
    ...(activeModel ? {activeModel} : {}),
    workspaceActivity: projectWorkspaceActivity(input),
    progress: { done, total: inScope.length, source: "artifact_ledger" },
    debts: { count: facts.debts.length, chapterOrders, items: debtItems },
    availableActions,
    sourceRoute,
    sourceTrace: {
      controlStatus: control.status,
      controlVersion: control.version,
      pauseKind: control.pause?.kind ?? null,
      planVersion: contract.planVersion,
    },
  };
}
