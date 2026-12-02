import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import type { FailureDiagnostic } from "@ai-novel/shared/types/agent";
import type {
  CreativeHubInterrupt,
  CreativeHubNovelSetupStatus,
  CreativeHubProductionStatus,
  CreativeHubResourceBinding,
  CreativeHubThread,
  CreativeHubTurnSummary,
} from "@ai-novel/shared/types/creativeHub";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import SelectControl from "@/components/common/SelectControl";
import { Link } from "react-router-dom";

interface CreativeHubSidebarProps {
  thread?: CreativeHubThread;
  bindings: CreativeHubResourceBinding;
  novels: Array<{ id: string; title: string }>;
  interrupt?: CreativeHubInterrupt;
  diagnostics?: FailureDiagnostic;
  productionStatus?: CreativeHubProductionStatus | null;
  novelSetup?: CreativeHubNovelSetupStatus | null;
  latestTurnSummary?: CreativeHubTurnSummary | null;
  currentCheckpointId?: string | null;
  modelSummary: {
    provider: string;
    model: string;
    temperature: number;
    maxTokens?: number;
  };
  defaultRuntimeDetailsCollapsed: boolean;
  actionDisabled?: boolean;
  novelsLoading?: boolean;
  novelsErrorMessage?: string;
  novelsRetrying?: boolean;
  onToggleRuntimeDetailsDefault: () => void;
  onRetryNovels?: () => void;
  onNovelChange: (novelId: string) => void | Promise<void>;
  onQuickAction?: (prompt: string) => void;
}

function bindingStatusLabel(value: string | null | undefined): string {
  return value?.trim() ? "已绑定" : "未绑定";
}

function pipelineStatusLabel(status: string | null | undefined): string {
  if (status === "queued") return "等待执行";
  if (status === "running") return "执行中";
  if (status === "succeeded") return "已完成";
  if (status === "failed") return "执行失败";
  if (status === "cancelled") return "已取消";
  return "未启动";
}

function turnStatusLabel(status: CreativeHubTurnSummary["status"]): string {
  switch (status) {
    case "succeeded":
      return "已完成";
    case "interrupted":
      return "待确认";
    case "failed":
      return "失败";
    case "cancelled":
      return "已取消";
    case "running":
      return "进行中";
    default:
      return status;
  }
}

function threadStatusLabel(status: CreativeHubThread["status"] | undefined): string {
  switch (status) {
    case "busy":
      return "执行中";
    case "interrupted":
      return "待处理";
    case "error":
      return "异常";
    case "idle":
      return "空闲";
    default:
      return "未初始化";
  }
}

function metricTone(status: "pending" | "completed" | "running" | "blocked"): string {
  switch (status) {
    case "completed":
      return "border-success/30 bg-success/5 text-success";
    case "running":
      return "border-info/30 bg-info/5 text-info";
    case "blocked":
      return "border-warning/30 bg-warning/5 text-warning";
    default:
      return "border-border bg-muted/30 text-muted-foreground";
  }
}

function buildBlockerCardData(input: {
  interrupt?: CreativeHubInterrupt;
  diagnostics?: FailureDiagnostic;
  productionStatus?: CreativeHubProductionStatus | null;
  latestTurnSummary?: CreativeHubTurnSummary | null;
}) {
  if (input.interrupt) {
    return {
      title: "当前阻塞",
      summary: input.interrupt.summary,
      details: [
        `等待确认: ${input.interrupt.title}`,
        input.interrupt.targetType ? `目标类型: ${input.interrupt.targetType}` : "",
      ].filter(Boolean),
      tone: "border-warning/30 bg-warning/5 text-foreground",
      actionLabel: "查看待确认项",
      actionPrompt: "总结当前待确认的创作决策，并说明推荐处理方式",
    };
  }

  if (input.diagnostics?.failureSummary) {
    return {
      title: "当前风险",
      summary: input.diagnostics.failureSummary,
      details: [
        input.diagnostics.failureCode ? `错误码: ${input.diagnostics.failureCode}` : "",
        input.diagnostics.recoveryHint ? `恢复建议: ${input.diagnostics.recoveryHint}` : "",
      ].filter(Boolean),
      tone: "border-destructive/30 bg-destructive/5 text-foreground",
      actionLabel: "生成恢复方案",
      actionPrompt: input.diagnostics.recoveryHint || "分析当前失败原因并给出恢复步骤",
    };
  }

  if (input.productionStatus?.failureSummary) {
    return {
      title: "当前阻塞",
      summary: input.productionStatus.failureSummary,
      details: [
        input.productionStatus.recoveryHint ? `恢复建议: ${input.productionStatus.recoveryHint}` : "",
        `当前阶段: ${input.productionStatus.currentStage}`,
      ].filter(Boolean),
      tone: "border-destructive/30 bg-destructive/5 text-foreground",
      actionLabel: "查看当前阻塞",
      actionPrompt: input.productionStatus.recoveryHint || "分析当前生产阻塞和正式处理入口",
    };
  }

  if (input.latestTurnSummary?.status === "interrupted") {
    return {
      title: "当前关注点",
      summary: input.latestTurnSummary.nextSuggestion,
      details: [
        `阶段: ${input.latestTurnSummary.currentStage}`,
        `状态: ${turnStatusLabel(input.latestTurnSummary.status)}`,
      ],
      tone: "border-info/30 bg-info/5 text-foreground",
      actionLabel: "查看建议",
      actionPrompt: `解释当前建议和正式入口：${input.latestTurnSummary.nextSuggestion}`,
    };
  }

  return {
    title: "当前状态",
    summary: "当前没有需要处理的状态问题，可以查看小说进度或执行记录。",
    details: input.latestTurnSummary?.nextSuggestion
      ? [`建议下一步: ${input.latestTurnSummary.nextSuggestion}`]
      : [],
    tone: "border-border bg-muted/20 text-foreground",
    actionLabel: input.latestTurnSummary?.nextSuggestion ? "查看建议" : undefined,
    actionPrompt: input.latestTurnSummary?.nextSuggestion
      ? `解释当前建议和正式入口：${input.latestTurnSummary.nextSuggestion}`
      : undefined,
  };
}

function DebugRow({ label, value }: { label: string; value: string }) {
  useUiTranslation("creativeHub");
  return (
    <div className="flex items-start justify-between gap-3 text-xs text-muted-foreground">
      <span>{label}</span>
      <span className="max-w-[60%] break-all text-right text-foreground">{value}</span>
    </div>
  );
}

export default function CreativeHubSidebar({
  thread,
  bindings,
  novels,
  interrupt,
  diagnostics,
  productionStatus,
  novelSetup,
  latestTurnSummary,
  currentCheckpointId,
  modelSummary,
  defaultRuntimeDetailsCollapsed,
  actionDisabled = false,
  novelsLoading = false,
  novelsErrorMessage = "",
  novelsRetrying = false,
  onToggleRuntimeDetailsDefault,
  onRetryNovels,
  onNovelChange,
  onQuickAction,
}: CreativeHubSidebarProps) {
  useUiTranslation("creativeHub");
  const [isBindingNovel, setIsBindingNovel] = useState(false);
  const selectedNovel = novels.find((item) => item.id === bindings.novelId);
  const currentNovelTitle = selectedNovel?.title
    ?? productionStatus?.title
    ?? novelSetup?.title
    ?? null;
  const blocker = useMemo(
    () => buildBlockerCardData({
      interrupt,
      diagnostics,
      productionStatus,
      latestTurnSummary,
    }),
    [diagnostics, interrupt, latestTurnSummary, productionStatus, uiI18n.resolvedLanguage],
  );
  const completedAssets = productionStatus?.assetStages.filter((item) => item.status === "completed").length ?? 0;
  const latestRunId = latestTurnSummary?.runId ?? thread?.latestRunId ?? null;
  const blockerActionPrompt = blocker.actionPrompt ?? "";
  const resourceActionDisabled = actionDisabled || isBindingNovel;

  return (
    <Card
      className="flex h-full min-h-0 flex-col rounded-lg shadow-none"
      aria-busy={isBindingNovel || novelsRetrying}
    >
      <CardHeader className="pb-4">
        <CardTitle className="text-base">{uiI18n.t("currentNovelAndStatus", {ns: "creativeHub"})}</CardTitle>
      </CardHeader>
      <CardContent className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 text-sm">
        <div className="rounded-md border border-border bg-muted/20 p-3">
          <div className="mb-2 text-xs font-medium text-muted-foreground">{uiI18n.t("currentNovelAndResources", {ns: "creativeHub"})}</div>
          <div className="space-y-3 text-xs text-muted-foreground">
            <div className="space-y-1">
              <label htmlFor="creative-hub-novel" className="text-xs font-medium text-muted-foreground">{uiI18n.t("currentNovel", {ns: "creativeHub"})}</label>
              <SelectControl
                id="creative-hub-novel"
                className="w-full rounded-md border border-input bg-background p-2 text-base text-foreground disabled:cursor-not-allowed disabled:opacity-60 md:text-sm"
                value={bindings.novelId ?? ""}
                disabled={resourceActionDisabled || novelsLoading || Boolean(novelsErrorMessage)}
                onChange={(event) => {
                  const novelId = event.target.value;
                  setIsBindingNovel(true);
                  void Promise.resolve(onNovelChange(novelId))
                    .catch((error: unknown) => {
                      toast.error(error instanceof Error ? error.message : "小说工作区切换失败，请重试。");
                    })
                    .finally(() => setIsBindingNovel(false));
                }}
              >
                <option value="">{uiI18n.t("noNovelBound", {ns: "creativeHub"})}</option>
                {bindings.novelId && !selectedNovel ? (
                  <option value={bindings.novelId}>{currentNovelTitle ?? uiI18n.t("currentlyBoundNovel", {ns: "creativeHub"})}</option>
                ) : null}
                {novels.map((novel) => (
                  <option key={novel.id} value={novel.id}>
                    {novel.title}
                  </option>
                ))}
              </SelectControl>
              {novelsLoading ? (
                <div className="text-xs leading-5 text-muted-foreground" role="status">{uiI18n.t("loadingAvailableNovels", {ns: "creativeHub"})}</div>
              ) : novelsErrorMessage ? (
                <div className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs leading-5 text-foreground">
                  <div>{uiI18n.t("novelListLoadFailed", {ns: "creativeHub"})}</div>
                  {onRetryNovels ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="mt-2"
                      disabled={novelsRetrying}
                      onClick={onRetryNovels}
                    >
                      {novelsRetrying ? uiI18n.t("reloadingNovels", {ns: "creativeHub"}) : uiI18n.t("reloadNovels", {ns: "creativeHub"})}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline"><Link to="/novels/create">{uiI18n.t("createNovel", {ns: "creativeHub"})}</Link></Button>
                {bindings.novelId ? <Button asChild size="sm" variant="outline"><Link to={`/novels/${bindings.novelId}/edit`}>{uiI18n.t("openNovelWorkspace", {ns: "creativeHub"})}</Link></Button> : null}
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div><UiText namespace="creativeHub" messageKey="chapterBinding" values={{value1: (bindingStatusLabel(bindings.chapterId))}} /></div>
              <div><UiText namespace="creativeHub" messageKey="storyWorldBinding" values={{value1: (bindingStatusLabel(bindings.worldId))}} /></div>
              <div><UiText namespace="creativeHub" messageKey="taskBinding" values={{value1: (bindingStatusLabel(bindings.taskId))}} /></div>
              <div><UiText namespace="creativeHub" messageKey="bookAnalysisBinding" values={{value1: (bindingStatusLabel(bindings.bookAnalysisId))}} /></div>
              <div><UiText namespace="creativeHub" messageKey="writingFormulaBinding" values={{value1: (bindingStatusLabel(bindings.formulaId))}} /></div>
              <div><UiText namespace="creativeHub" messageKey="baseCharacterBinding" values={{value1: (bindingStatusLabel(bindings.baseCharacterId))}} /></div>
            </div>
            <div><UiText namespace="creativeHub" messageKey="knowledgeDocumentCount" values={{value1: (bindings.knowledgeDocumentIds?.length ?? 0)}} /></div>
          </div>
        </div>

        <div className="rounded-md border border-info/30 bg-info/5 p-3">
          <div className="text-xs font-medium text-info">{uiI18n.t("formalCreationEntry", {ns: "creativeHub"})}</div>
          <div className="mt-2 text-sm leading-6 text-foreground">{uiI18n.t("formalWorkspaceContinuation", {ns: "creativeHub"})}</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild size="sm"><Link to="/novels/auto-director">{uiI18n.t("openAiDirector", {ns: "creativeHub"})}</Link></Button>
          </div>
        </div>

        <div className={cn("rounded-md border p-3", blocker.tone)}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="text-xs font-medium">{blocker.title}</div>
            {interrupt ? <Badge variant="secondary">{uiI18n.t("needsConfirmation", {ns: "creativeHub"})}</Badge> : null}
          </div>
          <div className="text-sm leading-6">{blocker.summary}</div>
          {blocker.details.length > 0 ? (
            <div className="mt-3 space-y-2 text-xs">
              {blocker.details.map((item) => (
                <div key={item}>{item}</div>
              ))}
            </div>
          ) : null}
          {blocker.actionLabel && blockerActionPrompt ? (
            <div className="mt-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="border-current bg-background/80"
                disabled={actionDisabled}
                onClick={() => onQuickAction?.(blockerActionPrompt)}
              >
                {blocker.actionLabel}
              </Button>
            </div>
          ) : null}
        </div>

        <div className="rounded-md border border-border bg-background p-3">
          <div className="mb-3 text-xs font-medium text-muted-foreground">{uiI18n.t("creationStage", {ns: "creativeHub"})}</div>
          {productionStatus ? (
            <div className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-md border border-border bg-muted/20 p-3">
                  <div className="text-xs text-muted-foreground">{uiI18n.t("currentStage", {ns: "creativeHub"})}</div>
                  <div className="mt-2 text-sm font-medium text-foreground">{productionStatus.currentStage}</div>
                </div>
                <div className="rounded-md border border-border bg-muted/20 p-3">
                  <div className="text-xs text-muted-foreground">{uiI18n.t("chapterProgress", {ns: "creativeHub"})}</div>
                  <div className="mt-2 text-sm font-medium text-foreground">
                    {productionStatus.chapterCount}/{productionStatus.targetChapterCount}
                  </div>
                </div>
                <div className="rounded-md border border-border bg-muted/20 p-3">
                  <div className="text-xs text-muted-foreground">{uiI18n.t("assetCompletion", {ns: "creativeHub"})}</div>
                  <div className="mt-2 text-sm font-medium text-foreground">
                    {completedAssets}/{productionStatus.assetStages.length}
                  </div>
                </div>
                <div className="rounded-md border border-border bg-muted/20 p-3">
                  <div className="text-xs text-muted-foreground">{uiI18n.t("productionPipeline", {ns: "creativeHub"})}</div>
                  <div className="mt-2 text-sm font-medium text-foreground">
                    {pipelineStatusLabel(productionStatus.pipelineStatus)}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {productionStatus.assetStages.map((item) => (
                  <span
                    key={item.key}
                    className={cn("rounded-full border px-2 py-1 text-[11px]", metricTone(item.status))}
                  >
                    {item.label}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-md border border-dashed border-border bg-muted/20 p-3 text-xs text-muted-foreground">{uiI18n.t("stageProgressPlaceholder", {ns: "creativeHub"})}</div>
          )}
        </div>

        <details className="rounded-md border border-border bg-background p-3">
          <summary className="cursor-pointer list-none text-xs font-medium text-muted-foreground">{uiI18n.t("runtimeDebugInfo", {ns: "creativeHub"})}</summary>
          <div className="mt-3 space-y-3">
            <div className="rounded-md border border-border bg-muted/20 p-3">
              <div className="mb-2 text-xs font-medium text-muted-foreground">{uiI18n.t("runtimeDetailsDisplay", {ns: "creativeHub"})}</div>
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span><UiText namespace="creativeHub" messageKey="runtimeDetailsDefaultSummary" values={{value1: (defaultRuntimeDetailsCollapsed ? uiI18n.t("collapse", {ns: "creativeHub"}) : uiI18n.t("expand", {ns: "creativeHub"}))}} /></span>
                <Button type="button" size="sm" variant="outline" onClick={onToggleRuntimeDetailsDefault}><UiText namespace="creativeHub" messageKey="runtimeDetailsToggleLabel" values={{value1: (defaultRuntimeDetailsCollapsed ? uiI18n.t("defaultExpanded", {ns: "creativeHub"}) : uiI18n.t("defaultCollapsed", {ns: "creativeHub"}))}} /></Button>
              </div>
            </div>

            <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("threadStatus", {ns: "creativeHub"})}</div>
              <DebugRow label={uiI18n.t("threadId", {ns: "creativeHub"})} value={thread?.id ?? "-"} />
              <DebugRow label={uiI18n.t("threadStatus", {ns: "creativeHub"})} value={threadStatusLabel(thread?.status)} />
              <DebugRow label={uiI18n.t("latestRun", {ns: "creativeHub"})} value={latestRunId ?? "-"} />
              <DebugRow label={uiI18n.t("currentCheckpoint", {ns: "creativeHub"})} value={currentCheckpointId ?? "-"} />
            </div>

            <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("resourceBindingIds", {ns: "creativeHub"})}</div>
              <DebugRow label={uiI18n.t("novel", {ns: "creativeHub"})} value={bindings.novelId ?? "-"} />
              <DebugRow label={uiI18n.t("chapter", {ns: "creativeHub"})} value={bindings.chapterId ?? "-"} />
              <DebugRow label={uiI18n.t("storyWorld", {ns: "creativeHub"})} value={bindings.worldId ?? "-"} />
              <DebugRow label={uiI18n.t("task", {ns: "creativeHub"})} value={bindings.taskId ?? "-"} />
              <DebugRow label={uiI18n.t("bookAnalysis", {ns: "creativeHub"})} value={bindings.bookAnalysisId ?? "-"} />
              <DebugRow label={uiI18n.t("writingFormula", {ns: "creativeHub"})} value={bindings.formulaId ?? "-"} />
              <DebugRow label={uiI18n.t("writingStyleProfile", {ns: "creativeHub"})} value={bindings.styleProfileId ?? "-"} />
              <DebugRow label={uiI18n.t("baseCharacter", {ns: "creativeHub"})} value={bindings.baseCharacterId ?? "-"} />
              <DebugRow label={uiI18n.t("knowledgeDocument", {ns: "creativeHub"})} value={bindings.knowledgeDocumentIds?.join(", ") || "-"} />
              {interrupt ? <DebugRow label={uiI18n.t("pendingTarget", {ns: "creativeHub"})} value={interrupt.targetId ?? "-"} /> : null}
            </div>

            <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("modelRouting", {ns: "creativeHub"})}</div>
              <DebugRow label="Provider" value={modelSummary.provider} />
              <DebugRow label="Model" value={modelSummary.model} />
              <DebugRow label="Temperature" value={String(modelSummary.temperature)} />
              <DebugRow label="Max tokens" value={modelSummary.maxTokens != null ? String(modelSummary.maxTokens) : "默认"} />
            </div>

            {latestTurnSummary ? (
              <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
                <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("recentTurn", {ns: "creativeHub"})}</div>
                <DebugRow label={uiI18n.t("turnStatus", {ns: "creativeHub"})} value={turnStatusLabel(latestTurnSummary.status)} />
                <DebugRow label={uiI18n.t("turnStage", {ns: "creativeHub"})} value={latestTurnSummary.currentStage} />
                <DebugRow label={uiI18n.t("summaryCheckpoint", {ns: "creativeHub"})} value={latestTurnSummary.checkpointId ?? "-"} />
              </div>
            ) : null}
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
