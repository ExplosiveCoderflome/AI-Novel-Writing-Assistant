import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface CreativeHubToolResultCardProps {
  toolName: string;
  summary: string;
  success: boolean;
  output?: Record<string, unknown>;
  errorCode?: string;
  onQuickAction?: (prompt: string) => void;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.map((item) => asRecord(item)).filter((item) => Object.keys(item).length > 0)
    : [];
}

function itemLabel(item: Record<string, unknown>): string {
  const candidates = ["title", "name", "label", "summary", "content"];
  for (const key of candidates) {
    const value = item[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  if (typeof item.id === "string" && item.id.trim()) {
    return item.id.trim();
  }
  return "";
}

function compactText(value: string, max = 140): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "";
  }
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
}

function formatNovelProjectStatus(value: unknown): string | null {
  switch (value) {
    case "in_progress":
      return uiI18n.t("display.writing", {ns: "creativeHub"});
    case "not_started":
      return uiI18n.t("display.planned", {ns: "creativeHub"});
    case "completed":
      return uiI18n.t("display.completed", {ns: "creativeHub"});
    case "rework":
      return uiI18n.t("display.revising", {ns: "creativeHub"});
    case "blocked":
      return uiI18n.t("display.blocked", {ns: "creativeHub"});
    default:
      return null;
  }
}

function renderActionButtons(actions: Array<{ label: string; prompt: string }>, onQuickAction?: (prompt: string) => void) {
  if (!onQuickAction || actions.length === 0) {
    return null;
  }
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {actions.map((action) => (
        <Button
          key={action.prompt}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onQuickAction(action.prompt)}
        >
          {action.label}
        </Button>
      ))}
    </div>
  );
}

function renderNovelList(output: Record<string, unknown>, onQuickAction?: (prompt: string) => void) {
  const total = typeof output.total === "number" ? output.total : null;
  const items = asRecordArray(output.items).slice(0, 8);
  return (
    <div className="space-y-2">
      <div className="text-xs text-muted-foreground"><UiText namespace="creativeHub" messageKey="novelsFound" values={{value1: (total ?? items.length), value2: (total != null && total > items.length ? uiI18n.t("showingTheFirst", {ns: "creativeHub", length: uiTextValue((items.length), "template")}) : "")}} /></div>
      <div className="space-y-2">
        {items.map((item, index) => {
          const rawTitle = itemLabel(item);
          const title = rawTitle || uiI18n.t("display.unnamedItem", {ns: "creativeHub"});
          const chapterCount = typeof item.chapterCount === "number" ? item.chapterCount : null;
          const projectStatus = formatNovelProjectStatus(item.projectStatus);
          return (
            <div key={String(item.id ?? index)} className="rounded-md border border-border bg-muted/20 px-3 py-2">
              <div className="text-sm font-medium text-foreground">《{title}》</div>
              <div className="mt-1 text-xs text-muted-foreground">
                {chapterCount != null ? uiI18n.t("chapters", {ns: "creativeHub", chapterCount: uiTextValue((chapterCount), "template")}) : uiI18n.t("chapterCountUnknown", {ns: "creativeHub"})}
                {projectStatus ? ` · ${projectStatus}` : ""}
              </div>
              {onQuickAction ? (
                <div className="mt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onQuickAction(`把《${rawTitle || "未命名条目"}》设为当前工作区`)}
                  >{uiI18n.t("useAsCurrentWorkspace", {ns: "creativeHub"})}</Button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function renderWorkspaceCard(
  output: Record<string, unknown>,
  variant: "created" | "selected",
  onQuickAction?: (prompt: string) => void,
) {
  const title = typeof output.title === "string" && output.title.trim() ? output.title.trim() : uiI18n.t("display.unnamedNovel", {ns: "creativeHub"});
  const chapterCount = typeof output.chapterCount === "number" ? output.chapterCount : 0;
  const actions = variant === "created"
    ? [
      { label: uiI18n.t("display.viewProgress", {ns: "creativeHub"}), prompt: "这本书当前写到哪一章" },
      { label: uiI18n.t("display.planFirstChapter", {ns: "creativeHub"}), prompt: "为这本书规划第一章" },
    ]
    : [
      { label: uiI18n.t("display.viewProgress", {ns: "creativeHub"}), prompt: "这本书当前写到哪一章" },
      { label: uiI18n.t("display.viewOpening", {ns: "creativeHub"}), prompt: "前两章都写了什么" },
    ];
  return (
    <div className="space-y-2">
      <div className="rounded-md border border-success/30 bg-success/5 px-3 py-3">
        <div className="text-sm font-medium text-foreground">《{title}》</div>
        <div className="mt-1 text-xs text-muted-foreground">
          {variant === "created" ? uiI18n.t("theNewNovelWasCreatedAndLinkedToThis", {ns: "creativeHub"}) : uiI18n.t("thisChatIsLinkedToTheSelectedNovelWorkspace", {ns: "creativeHub"})}
        </div>
        <div className="mt-2 text-xs text-muted-foreground"><UiText namespace="creativeHub" messageKey="currentChapterCount" values={{chapterCount: (chapterCount)}} /></div>
      </div>
      {renderActionButtons(actions, onQuickAction)}
    </div>
  );
}

function renderWorldBindingCard(output: Record<string, unknown>, onQuickAction?: (prompt: string) => void) {
  const novelTitle = typeof output.novelTitle === "string" && output.novelTitle.trim()
    ? output.novelTitle.trim()
    : uiI18n.t("display.currentNovel", {ns: "creativeHub"});
  const worldName = typeof output.worldName === "string" && output.worldName.trim()
    ? output.worldName.trim()
    : uiI18n.t("display.unnamedWorld", {ns: "creativeHub"});
  return (
    <div className="space-y-2">
      <div className="rounded-md border border-info/30 bg-info/5 px-3 py-3">
        <div className="text-sm font-medium text-foreground">《{novelTitle}》</div>
        <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="creativeHub" messageKey="linkedWorld" values={{worldName: (worldName)}} /></div>
      </div>
      {renderActionButtons([
        { label: uiI18n.t("display.worldRules", {ns: "creativeHub"}), prompt: "查看当前小说的世界观规则" },
        { label: uiI18n.t("display.worldConflicts", {ns: "creativeHub"}), prompt: "检查当前小说和世界观是否存在冲突" },
      ], onQuickAction)}
    </div>
  );
}

function renderProductionAssetCard(
  title: string,
  description: string,
  actions: Array<{ label: string; prompt: string }>,
  onQuickAction?: (prompt: string) => void,
) {
  return (
    <div className="space-y-2">
      <div className="rounded-md border border-primary/25 bg-primary/5 px-3 py-3">
        <div className="text-sm font-medium text-foreground">{title}</div>
        <div className="mt-1 text-xs leading-5 text-muted-foreground">{description}</div>
      </div>
      {renderActionButtons(actions, onQuickAction)}
    </div>
  );
}

function renderProductionStatusCard(output: Record<string, unknown>, onQuickAction?: (prompt: string) => void) {
  const title = typeof output.title === "string" && output.title.trim() ? output.title.trim() : uiI18n.t("display.currentNovel", {ns: "creativeHub"});
  const currentStage = typeof output.currentStage === "string" ? output.currentStage.trim() : uiI18n.t("display.unknownStage", {ns: "creativeHub"});
  const chapterCount = typeof output.chapterCount === "number" ? output.chapterCount : 0;
  const targetChapterCount = typeof output.targetChapterCount === "number" ? output.targetChapterCount : null;
  const pipelineStatus = typeof output.pipelineStatus === "string" && output.pipelineStatus.trim()
    ? output.pipelineStatus.trim()
    : uiI18n.t("display.notStarted", {ns: "creativeHub"});
  const assetStages = asRecordArray(output.assetStages);
  return (
    <div className="space-y-2">
      <div className="rounded-md border border-info/30 bg-info/5 px-3 py-3">
        <div className="text-sm font-medium text-foreground">《{title}》</div>
        <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="creativeHub" messageKey="currentStageLabel" values={{currentStage: (currentStage)}} /></div>
        <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="creativeHub" messageKey="chaptersInDirectory" values={{value1: (targetChapterCount != null ? `${chapterCount}/${targetChapterCount}` : chapterCount)}} /></div>
        <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="creativeHub" messageKey="fullBookWriting" values={{pipelineStatus: (pipelineStatus)}} /></div>
        {typeof output.failureSummary === "string" && output.failureSummary.trim() ? (
          <div className="mt-2 text-xs leading-5 text-muted-foreground"><UiText namespace="creativeHub" messageKey="failureSummary" values={{value1: (output.failureSummary.trim())}} /></div>
        ) : null}
      </div>
      {assetStages.length > 0 ? (
        <div className="grid gap-2">
          {assetStages.slice(0, 8).map((stage) => (
            <div key={`${stage.key ?? stage.label}`} className="rounded-md border border-border bg-muted/20 px-3 py-2">
              <div className="text-sm font-medium text-foreground">{String(stage.label ?? stage.key ?? uiI18n.t("display.stageFallback", {ns: "creativeHub"}))}</div>
              <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="creativeHub" messageKey="status" values={{value1: (String(stage.status ?? "unknown"))}} /></div>
              {typeof stage.detail === "string" && stage.detail.trim() ? (
                <div className="mt-1 text-xs text-muted-foreground">{stage.detail.trim()}</div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {renderActionButtons([
        { label: uiI18n.t("display.bookProgress", {ns: "creativeHub"}), prompt: "整本生成到哪一步了" },
      ], onQuickAction)}
    </div>
  );
}

function renderPipelineRunCard(
  toolName: "preview_pipeline_run" | "queue_pipeline_run",
  output: Record<string, unknown>,
  onQuickAction?: (prompt: string) => void,
) {
  const startOrder = typeof output.startOrder === "number" ? output.startOrder : null;
  const endOrder = typeof output.endOrder === "number" ? output.endOrder : null;
  const jobId = typeof output.jobId === "string" && output.jobId.trim() ? output.jobId.trim() : null;
  const scope = startOrder != null && endOrder != null
    ? startOrder === endOrder
      ? uiI18n.t("display.chapter", {ns: "creativeHub", start: startOrder})
      : uiI18n.t("display.chapters", {ns: "creativeHub", start: startOrder, end: endOrder})
    : uiI18n.t("display.chapterRange", {ns: "creativeHub"});
  const title = toolName === "preview_pipeline_run" ? uiI18n.t("display.preview", {ns: "creativeHub"}) : uiI18n.t("display.writingTask", {ns: "creativeHub"});
  const description = toolName === "preview_pipeline_run"
    ? uiI18n.t("display.previewDone", {ns: "creativeHub", scope})
    : jobId
      ? uiI18n.t("display.jobStarted", {ns: "creativeHub", scope, jobId})
      : uiI18n.t("display.rangeStarted", {ns: "creativeHub", scope});
  const actions = toolName === "preview_pipeline_run"
    ? [
      { label: uiI18n.t("display.bookProgress", {ns: "creativeHub"}), prompt: "整本生成到哪一步了" },
      { label: uiI18n.t("display.viewBlockers", {ns: "creativeHub"}), prompt: "为什么整本生成没有启动" },
    ]
    : [
      { label: uiI18n.t("display.bookProgress", {ns: "creativeHub"}), prompt: "整本生成到哪一步了" },
      { label: uiI18n.t("display.taskStatus", {ns: "creativeHub"}), prompt: "列出当前系统任务状态" },
    ];
  return renderProductionAssetCard(title, description, actions, onQuickAction);
}

function renderDiagnosticCard(output: Record<string, unknown>, onQuickAction?: (prompt: string) => void) {
  const failureSummary = typeof output.failureSummary === "string" ? output.failureSummary : "";
  const failureDetails = typeof output.failureDetails === "string" ? output.failureDetails : "";
  const recoveryHint = typeof output.recoveryHint === "string" ? output.recoveryHint : "";
  return (
    <div className="space-y-2">
      {failureSummary ? <div className="text-sm font-medium text-foreground">{failureSummary}</div> : null}
      {failureDetails ? <div className="text-xs leading-5 text-muted-foreground"><UiText namespace="creativeHub" messageKey="details" values={{failureDetails: (failureDetails)}} /></div> : null}
      {recoveryHint ? <div className="text-xs leading-5 text-muted-foreground"><UiText namespace="creativeHub" messageKey="suggestion" values={{recoveryHint: (recoveryHint)}} /></div> : null}
      {renderActionButtons([
        { label: uiI18n.t("display.continueDiagnosis", {ns: "creativeHub"}), prompt: "继续解释失败原因和恢复建议" },
        { label: uiI18n.t("display.taskStatus", {ns: "creativeHub"}), prompt: "列出当前系统任务状态" },
      ], onQuickAction)}
    </div>
  );
}

function renderListCard(
  output: Record<string, unknown>,
  emptyLabel: string,
  onQuickAction?: (prompt: string) => void,
) {
  const items = asRecordArray(output.items).slice(0, 6);
  if (items.length === 0) {
    return <div className="text-xs text-muted-foreground">{emptyLabel}</div>;
  }
  return (
    <div className="space-y-2">
      <div className="space-y-2">
        {items.map((item, index) => (
          <div key={String(item.id ?? index)} className="rounded-md border border-border bg-muted/20 px-3 py-2">
            <div className="text-sm font-medium text-foreground">{itemLabel(item) || uiI18n.t("display.unnamedItem", {ns: "creativeHub"})}</div>
            {"status" in item && typeof item.status === "string" ? (
              <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="creativeHub" messageKey="status2" values={{status: (item.status)}} /></div>
            ) : null}
          </div>
        ))}
      </div>
      {renderActionButtons([{ label: uiI18n.t("display.refine", {ns: "creativeHub"}), prompt: "继续细化这个列表结果" }], onQuickAction)}
    </div>
  );
}

function renderChapterCard(output: Record<string, unknown>, onQuickAction?: (prompt: string) => void) {
  const title = typeof output.title === "string" && output.title.trim() ? output.title.trim() : "";
  const order = typeof output.order === "number" ? output.order : null;
  const content = typeof output.content === "string"
    ? output.content
    : typeof output.summary === "string"
      ? output.summary
      : "";
  return (
    <div className="space-y-2">
      <div className="text-sm font-medium text-foreground">
        {order != null ? uiI18n.t("chapter2", {ns: "creativeHub", order: uiTextValue((order), "template")}) : uiI18n.t("chapterContent", {ns: "creativeHub"})}
        {title ? `《${title}》` : ""}
      </div>
      <div className="rounded-md border border-border bg-muted/20 px-3 py-3 text-sm leading-6 text-muted-foreground">
        {content || uiI18n.t("noChapterContentIsAvailable", {ns: "creativeHub"})}
      </div>
      {renderActionButtons([
        { label: uiI18n.t("display.summarize", {ns: "creativeHub"}), prompt: "总结这一段内容的关键剧情" },
        { label: uiI18n.t("display.conflicts", {ns: "creativeHub"}), prompt: "检查这一章是否和世界观或前文冲突" },
      ], onQuickAction)}
    </div>
  );
}

export default function CreativeHubToolResultCard({
  toolName,
  summary,
  success,
  output,
  errorCode,
  onQuickAction,
}: CreativeHubToolResultCardProps) {
  useUiTranslation("creativeHub");
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const payload = asRecord(output);
  const summaryText = compactText(summary, 160) || uiI18n.t("display.toolReturned", {ns: "creativeHub"});
  const cardContent = (() => {
    if (toolName === "list_novels") {
      return renderNovelList(payload, onQuickAction);
    }
    if (toolName === "create_novel") {
      return renderWorkspaceCard(payload, "created", onQuickAction);
    }
    if (toolName === "select_novel_workspace") {
      return renderWorkspaceCard(payload, "selected", onQuickAction);
    }
    if (toolName === "bind_world_to_novel") {
      return renderWorldBindingCard(payload, onQuickAction);
    }
    if (toolName === "generate_world_for_novel") {
      const worldName = typeof payload.worldName === "string" && payload.worldName.trim() ? payload.worldName.trim() : uiI18n.t("display.unnamedWorld", {ns: "creativeHub"});
      return renderProductionAssetCard(
        uiI18n.t("display.worldReady", {ns: "creativeHub"}),
        uiI18n.t("display.worldCreated", {ns: "creativeHub", name: worldName}),
        [
          { label: uiI18n.t("display.productionProgress", {ns: "creativeHub"}), prompt: "整本生成到哪一步了" },
        ],
        onQuickAction,
      );
    }
    if (toolName === "generate_novel_characters") {
      const characterCount = typeof payload.characterCount === "number" ? payload.characterCount : 0;
      return renderProductionAssetCard(
        uiI18n.t("display.charactersReady", {ns: "creativeHub"}),
        uiI18n.t("display.charactersCreated", {ns: "creativeHub", count: characterCount}),
        [
          { label: uiI18n.t("display.viewCharacters", {ns: "creativeHub"}), prompt: "查看当前小说角色状态" },
        ],
        onQuickAction,
      );
    }
    if (toolName === "generate_story_bible") {
      return renderProductionAssetCard(
        uiI18n.t("display.bibleReady", {ns: "creativeHub"}),
        typeof payload.mainPromise === "string" && payload.mainPromise.trim()
          ? payload.mainPromise.trim()
          : uiI18n.t("display.bibleCreated", {ns: "creativeHub"}),
        [
          { label: uiI18n.t("display.bookProgress", {ns: "creativeHub"}), prompt: "整本生成到哪一步了" },
        ],
        onQuickAction,
      );
    }
    if (toolName === "generate_novel_outline") {
      return renderProductionAssetCard(
        uiI18n.t("display.outlineReady", {ns: "creativeHub"}),
        typeof payload.outline === "string" && payload.outline.trim()
          ? payload.outline.trim()
          : uiI18n.t("display.outlineCreated", {ns: "creativeHub"}),
        [
          { label: uiI18n.t("display.bookProgress", {ns: "creativeHub"}), prompt: "整本生成到哪一步了" },
        ],
        onQuickAction,
      );
    }
    if (toolName === "generate_structured_outline") {
      const targetChapterCount = typeof payload.targetChapterCount === "number" ? payload.targetChapterCount : 0;
      return renderProductionAssetCard(
        uiI18n.t("display.structureReady", {ns: "creativeHub"}),
        targetChapterCount > 0 ? uiI18n.t("display.outlineSize", {ns: "creativeHub", count: targetChapterCount}) : uiI18n.t("display.structureCreated", {ns: "creativeHub"}),
        [
          { label: uiI18n.t("display.bookProgress", {ns: "creativeHub"}), prompt: "整本生成到哪一步了" },
        ],
        onQuickAction,
      );
    }
    if (toolName === "sync_chapters_from_structured_outline") {
      const chapterCount = typeof payload.chapterCount === "number" ? payload.chapterCount : 0;
      return renderProductionAssetCard(
        uiI18n.t("display.contentsReady", {ns: "creativeHub"}),
        chapterCount > 0 ? uiI18n.t("display.contentsSize", {ns: "creativeHub", count: chapterCount}) : uiI18n.t("display.contentsSynced", {ns: "creativeHub"}),
        [
          { label: uiI18n.t("display.bookProgress", {ns: "creativeHub"}), prompt: "整本生成到哪一步了" },
          { label: uiI18n.t("display.taskStatus", {ns: "creativeHub"}), prompt: "列出当前系统任务状态" },
        ],
        onQuickAction,
      );
    }
    if (toolName === "start_full_novel_pipeline" || toolName === "get_novel_production_status") {
      return renderProductionStatusCard(payload, onQuickAction);
    }
    if (toolName === "preview_pipeline_run" || toolName === "queue_pipeline_run") {
      return renderPipelineRunCard(toolName, payload, onQuickAction);
    }
    if (
      toolName === "get_task_failure_reason"
      || toolName === "get_run_failure_reason"
      || toolName === "get_index_failure_reason"
      || toolName === "get_book_analysis_failure_reason"
      || toolName === "explain_generation_blocker"
      || toolName === "explain_world_conflict"
      || toolName === "failure_diagnostic"
    ) {
      return renderDiagnosticCard(payload, onQuickAction);
    }
    if (
      toolName === "list_worlds"
      || toolName === "list_tasks"
      || toolName === "list_knowledge_documents"
      || toolName === "list_book_analyses"
      || toolName === "list_writing_formulas"
      || toolName === "list_base_characters"
    ) {
      return renderListCard(payload, uiI18n.t("display.emptyResult", {ns: "creativeHub"}), onQuickAction);
    }
    if (
      toolName === "get_chapter_content"
      || toolName === "get_chapter_content_by_order"
      || toolName === "summarize_chapter_range"
    ) {
      return renderChapterCard(payload, onQuickAction);
    }
    return null;
  })();

  if (!cardContent) {
    return null;
  }

  return (
    <div className="mt-3 rounded-md border border-border bg-muted/20 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-sm font-medium text-foreground">{summaryText}</div>
          <Badge variant={success ? "secondary" : "destructive"}>{success ? uiI18n.t("parsedResult", {ns: "creativeHub"}) : uiI18n.t("executionFailed", {ns: "creativeHub"})}</Badge>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-controls={detailsId}
        >
          {expanded ? uiI18n.t("collapseDetails_0ae731", {ns: "creativeHub"}) : uiI18n.t("expandDetails_4bf0fb", {ns: "creativeHub"})}
        </Button>
      </div>
      {expanded ? (
        <div id={detailsId} className="mt-3 space-y-3">
          {!success && errorCode ? (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-muted-foreground"><UiText namespace="creativeHub" messageKey="errorCodeLabel" values={{errorCode: (errorCode)}} /></div>
          ) : null}
          {cardContent}
        </div>
      ) : (
        <div className="mt-2 text-xs text-muted-foreground">{uiI18n.t("detailsCollapsedHint", {ns: "creativeHub"})}</div>
      )}
    </div>
  );
}
