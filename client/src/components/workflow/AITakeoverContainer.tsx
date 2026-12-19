import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import WorkflowProgressBar, {
  normalizeProgressPercent,
  type WorkflowProgressTone,
} from "./WorkflowProgressBar";

export type AITakeoverMode = "loading" | "running" | "waiting" | "action_required" | "failed";

export interface AITakeoverAction {
  id?: string;
  label: string;
  onClick: () => void;
  variant?: "default" | "outline" | "secondary" | "destructive";
  disabled?: boolean;
}

export interface AITakeoverContainerProps {
  mode: AITakeoverMode;
  title: string;
  description: string;
  progress?: number | null;
  currentAction?: string | null;
  checkpointLabel?: string | null;
  taskId?: string | null;
  actions?: AITakeoverAction[];
  children?: ReactNode;
}

function modeLabel(mode: AITakeoverMode): string {
  switch (mode) {
    case "loading":
      return uiI18n.t("loading", { ns: "interaction" });
    case "running":
      return uiI18n.t("takeover", { ns: "interaction" });
    case "waiting":
      return uiI18n.t("waiting", { ns: "interaction" });
    case "action_required":
      return uiI18n.t("action", { ns: "interaction" });
    case "failed":
    default:
      return uiI18n.t("error", { ns: "interaction" });
  }
}

function shellClass(mode: AITakeoverMode): string {
  switch (mode) {
    case "loading":
      return "border-border bg-gradient-to-br from-background via-background to-muted/35";
    case "failed":
      return "border-destructive/20 bg-gradient-to-br from-background via-background to-destructive/5";
    case "action_required":
      return "border-orange-500/25 bg-gradient-to-br from-background via-background to-orange-500/10";
    case "waiting":
      return "border-amber-500/25 bg-gradient-to-br from-background via-background to-amber-500/10";
    case "running":
    default:
      return "border-sky-500/25 bg-gradient-to-br from-background via-background to-sky-500/10";
  }
}

function progressShellClass(mode: AITakeoverMode): string {
  switch (mode) {
    case "loading":
      return "bg-background/70";
    case "failed":
      return "bg-background/65";
    case "action_required":
      return "bg-background/65";
    case "waiting":
      return "bg-background/65";
    case "running":
    default:
      return "bg-background/70";
  }
}

function progressTone(mode: AITakeoverMode): WorkflowProgressTone {
  switch (mode) {
    case "loading":
      return "loading";
    case "failed":
      return "failed";
    case "waiting":
    case "action_required":
      return "waiting";
    case "running":
    default:
      return "running";
  }
}

function progressStatusLabel(mode: AITakeoverMode): string | null {
  switch (mode) {
    case "running":
      return uiI18n.t("live", { ns: "interaction" });
    case "waiting":
      return uiI18n.t("waitForYou", { ns: "interaction" });
    case "action_required":
      return uiI18n.t("needsYou", { ns: "interaction" });
    case "failed":
      return uiI18n.t("interrupted", { ns: "interaction" });
    default:
      return null;
  }
}

function badgeVariant(mode: AITakeoverMode): "default" | "secondary" | "destructive" {
  if (mode === "failed") {
    return "destructive";
  }
  if (mode === "loading" || mode === "waiting" || mode === "action_required") {
    return "secondary";
  }
  return "default";
}

export default function AITakeoverContainer({
  mode,
  title,
  description,
  progress,
  currentAction,
  checkpointLabel,
  taskId,
  actions = [],
  children,
}: AITakeoverContainerProps) {
  useUiTranslation("workflow");
  const resolvedProgress = typeof progress === "number" ? normalizeProgressPercent(progress) : null;

  return (
    <div className="space-y-4">
      <div className={cn(
        "rounded-2xl border px-5 py-5 shadow-[0_22px_55px_-42px_hsl(var(--foreground)/0.55)] sm:px-6",
        shellClass(mode),
      )}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-lg font-semibold tracking-tight text-foreground">{title}</div>
            <Badge variant={badgeVariant(mode)}>{modeLabel(mode)}</Badge>
          </div>
          <div className="max-w-3xl text-sm leading-6 text-muted-foreground">{description}</div>
        </div>
        {actions.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {actions.map((action, index) => (
              <Button
                key={action.id ?? index}
                type="button"
                variant={action.variant ?? (mode === "running" ? "outline" : "default")}
                disabled={action.disabled}
                onClick={action.onClick}
              >
                {action.label}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {resolvedProgress !== null ? (
        <div className={cn("mt-5 rounded-xl border border-border/60 px-4 py-3", progressShellClass(mode))}>
          <div className="flex items-center justify-between gap-3 text-sm">
            <div className="flex min-w-0 items-center gap-2">
              {mode === "running" ? (
                <span className="relative flex h-2.5 w-2.5 shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/40" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
                </span>
              ) : null}
              <span className="font-medium text-foreground">{uiI18n.t("workflowProgress", {ns: "workflow"})}</span>
              {progressStatusLabel(mode) ? (
                <span className="rounded-full bg-background/80 px-2 py-0.5 text-[11px] text-muted-foreground">
                  {progressStatusLabel(mode)}
                </span>
              ) : null}
            </div>
            <span className="shrink-0 tabular-nums text-muted-foreground">{resolvedProgress}%</span>
          </div>

          <WorkflowProgressBar progress={resolvedProgress} tone={progressTone(mode)} className="mt-3" />

          {currentAction ? (
            <div
              className={cn(
                "mt-2 text-sm",
                mode === "running"
                  ? "text-foreground"
                  : "text-foreground",
              )}
            >
              {currentAction}
            </div>
          ) : null}
          {checkpointLabel ? (
            <div className="mt-2 text-xs text-muted-foreground"><UiText namespace="workflow" messageKey="latestCheckpoint" values={{checkpointLabel: (checkpointLabel)}} /></div>
          ) : null}
          {taskId ? (
            <div className="mt-2 text-[11px] text-muted-foreground/70"><UiText namespace="workflow" messageKey="runId" values={{value1: (taskId.slice(0, 8))}} /></div>
          ) : null}
        </div>
      ) : null}
      </div>

      {children ? <div>{children}</div> : null}
    </div>
  );
}
