import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { TaskKind, TaskStatus } from "@ai-novel/shared/types/task";
import { Input } from "@/components/ui/input";
import type { TaskSortMode } from "../taskCenterUtils";
import SelectControl from "@/components/common/SelectControl";

interface TaskCenterFilterPanelProps {
  kind: TaskKind | "";
  status: TaskStatus | "";
  keyword: string;
  onlyAnomaly: boolean;
  sortMode: TaskSortMode;
  onKindChange: (value: TaskKind | "") => void;
  onStatusChange: (value: TaskStatus | "") => void;
  onKeywordChange: (value: string) => void;
  onOnlyAnomalyChange: (value: boolean) => void;
  onSortModeChange: (value: TaskSortMode) => void;
}

export default function TaskCenterFilterPanel({
  kind,
  status,
  keyword,
  onlyAnomaly,
  sortMode,
  onKindChange,
  onStatusChange,
  onKeywordChange,
  onOnlyAnomalyChange,
  onSortModeChange,
}: TaskCenterFilterPanelProps) {
  useUiTranslation("tasks");
  return (
    <section aria-label={uiI18n.t("filterRunRecords", {ns: "tasks"})} className="task-filter-card rounded-2xl bg-muted/20 px-4 py-3">
      <div className="task-filter-controls grid min-w-0 grid-cols-3 gap-2 xl:grid-cols-[150px_150px_minmax(220px,1fr)_220px_auto] xl:items-center">
        <SelectControl
          aria-label={uiI18n.t("filterByTaskType", {ns: "tasks"})}
          className="task-filter-kind col-start-1 row-start-1 xl:col-auto xl:row-auto h-10 w-full rounded-xl border-border/45 bg-background px-3 text-sm"
          value={kind}
          onChange={(event) => onKindChange(event.target.value as TaskKind | "")}
        >
          <option value="">{uiI18n.t("allTypes", {ns: "tasks"})}</option>
          <option value="book_analysis">{uiI18n.t("bookAnalysisTitle", {ns: "tasks"})}</option>
          <option value="novel_workflow">{uiI18n.t("novelCreation", {ns: "tasks"})}</option>
          <option value="novel_pipeline">{uiI18n.t("novelPipeline", {ns: "tasks"})}</option>
          <option value="knowledge_document">{uiI18n.t("knowledgeIndexing", {ns: "tasks"})}</option>
          <option value="image_generation">{uiI18n.t("imageGeneration", {ns: "tasks"})}</option>
          <option value="style_extraction">{uiI18n.t("writingStyleExtraction", {ns: "tasks"})}</option>
          <option value="agent_run">{uiI18n.t("agentRuns", {ns: "tasks"})}</option>
        </SelectControl>
        <SelectControl
          aria-label={uiI18n.t("filterByTaskStatus", {ns: "tasks"})}
          className="task-filter-status col-start-2 row-start-1 xl:col-auto xl:row-auto h-10 w-full rounded-xl border-border/45 bg-background px-3 text-sm"
          value={status}
          onChange={(event) => onStatusChange(event.target.value as TaskStatus | "")}
        >
          <option value="">{uiI18n.t("allStatusesOption", {ns: "tasks"})}</option>
          <option value="queued">{uiI18n.t("scanStatusQueued", {ns: "tasks"})}</option>
          <option value="running">{uiI18n.t("statusRunning", {ns: "tasks"})}</option>
          <option value="waiting_approval">{uiI18n.t("waitingForApproval", {ns: "tasks"})}</option>
          <option value="failed">{uiI18n.t("statusFailed", {ns: "tasks"})}</option>
          <option value="cancelled">{uiI18n.t("statusCancelled", {ns: "tasks"})}</option>
          <option value="succeeded">{uiI18n.t("scanStatusCompleted", {ns: "tasks"})}</option>
        </SelectControl>
        <label className={`task-filter-pill col-start-3 row-start-1 xl:col-start-5 xl:row-start-1 flex h-10 cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-sm transition-colors ${
          onlyAnomaly ? "bg-destructive/10 text-destructive" : "bg-background text-muted-foreground hover:bg-muted"
        }`}>
          <input
            type="checkbox"
            className="sr-only"
            checked={onlyAnomaly}
            onChange={(event) => onOnlyAnomalyChange(event.target.checked)}
          />
          {uiI18n.t("onlyTasksNeedingAttention", {ns: "tasks"})}</label>
        <Input
          aria-label={uiI18n.t("searchByTitleOrLinkedResource", {ns: "tasks"})}
          className="task-filter-keyword col-span-2 col-start-1 row-start-2 xl:col-span-1 xl:col-start-3 xl:row-start-1 h-10 rounded-xl border-border/45 bg-background px-3"
          value={keyword}
          onChange={(event) => onKeywordChange(event.target.value)}
          placeholder={uiI18n.t("titleOrLinkedResource", {ns: "tasks"})}
        />
        <SelectControl
          aria-label={uiI18n.t("taskSortOrder", {ns: "tasks"})}
          className="task-filter-sort col-start-3 row-start-2 xl:col-start-4 xl:row-start-1 h-10 w-full rounded-xl border-border/45 bg-background px-3 text-sm"
          value={sortMode}
          onChange={(event) => onSortModeChange(event.target.value as TaskSortMode)}
        >
          <option value="updated_desc">{uiI18n.t("updatedNewestFirst", {ns: "tasks"})}</option>
          <option value="updated_asc">{uiI18n.t("updatedOldestFirst", {ns: "tasks"})}</option>
          <option value="heartbeat_desc">{uiI18n.t("heartbeatNewestFirst", {ns: "tasks"})}</option>
          <option value="heartbeat_asc">{uiI18n.t("heartbeatOldestFirst", {ns: "tasks"})}</option>
          <option value="default">{uiI18n.t("defaultAttentionNeededFirst", {ns: "tasks"})}</option>
        </SelectControl>

      </div>
    </section>
  );
}
