import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Activity, CheckCircle2, CircleAlert, PauseCircle, PlayCircle, XCircle } from "lucide-react";
import type { DashboardView, DirectorAction, DirectorCommand } from "@/api/directorNext";
import { createDirectorCommandKey, submitDirectorCommand } from "@/api/directorNext";
import { queryKeys } from "@/api/queryKeys";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface DirectorBadgeProps {
  view: DashboardView;
  novelId: string;
  onActionComplete?: () => void;
  compact?: boolean;
  preview?: boolean;
  modeOnly?: boolean;
  currentNavigationTarget?: string;
  openRunLabel?: string;
  panel?: boolean;
}

function statusLabel(mode: DashboardView["mode"]): string {
  switch (mode) {
    case "queued": return uiI18n.t("presentation.statuses.queued", {ns:"directorNext"});
    case "running": return uiI18n.t("presentation.statuses.running", {ns:"directorNext"});
    case "waiting_gate": return uiI18n.t("presentation.statuses.waiting_gate", {ns:"directorNext"});
    case "paused": return uiI18n.t("presentation.statuses.paused", {ns:"directorNext"});
    case "completed": return uiI18n.t("presentation.statuses.completed", {ns:"directorNext"});
    case "failed": return uiI18n.t("presentation.statuses.failed", {ns:"directorNext"});
    case "cancelled": return uiI18n.t("presentation.statuses.cancelled", {ns:"directorNext"});
  }
}

function driverLabel(driver: DashboardView["driver"]): string {
  return driver === "auto" ? uiI18n.t("presentation.drivers.auto", {ns:"directorNext"}) : uiI18n.t("presentation.drivers.assisted", {ns:"directorNext"});
}

function statusTone(mode: DashboardView["mode"]): string {
  if (mode === "failed") return "border-destructive/30 bg-destructive/5 text-destructive";
  if (mode === "waiting_gate" || mode === "paused") return "border-primary/30 bg-primary/5 text-foreground";
  if (mode === "completed" || mode === "running") return "border-transparent bg-muted/50 text-primary";
  return "border-border bg-muted/35 text-muted-foreground";
}

function StatusIcon({ mode }: { mode: DashboardView["mode"] }) {
  useUiTranslation("directorNext");
  if (mode === "running") return <Activity className="h-4 w-4" aria-hidden="true" />;
  if (mode === "waiting_gate" || mode === "paused") return <PauseCircle className="h-4 w-4" aria-hidden="true" />;
  if (mode === "completed") return <CheckCircle2 className="h-4 w-4" aria-hidden="true" />;
  if (mode === "failed") return <CircleAlert className="h-4 w-4" aria-hidden="true" />;
  if (mode === "cancelled") return <XCircle className="h-4 w-4" aria-hidden="true" />;
  return <PlayCircle className="h-4 w-4" aria-hidden="true" />;
}

function commandFor(action: DirectorAction, view: DashboardView, novelId: string): DirectorCommand | null {
  const idempotencyKey = createDirectorCommandKey();
  if (action.command === "open_run") {
    return { type: "open_run", novelId, driver: view.driver, stepIdsInScope: null, idempotencyKey };
  }
  if (action.command === "resume") {
    return { type: "resume", runId: view.runId, expectedVersion: view.sourceTrace.controlVersion, idempotencyKey };
  }
  if (action.command === "retry_start") {
    return {type: "retry_start", runId: view.runId, expectedVersion: view.sourceTrace.controlVersion, idempotencyKey};
  }
  if (action.command === "cancel") {
    return { type: "cancel", runId: view.runId, expectedVersion: view.sourceTrace.controlVersion, idempotencyKey };
  }
  return null;
}

export default function DirectorBadge({ view, novelId, onActionComplete, compact = false, preview = false, modeOnly = false, currentNavigationTarget, openRunLabel, panel = false }: DirectorBadgeProps) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (action: DirectorAction) => {
      const command = commandFor(action, view, novelId);
      if (!command) throw new Error(uiI18n.t("presentation.sourceActionRequired", {ns:"directorNext"}));
      return submitDirectorCommand(command);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.summary(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.detail(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.runs(false) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.runs(true) }),
      ]);
      onActionComplete?.();
    },
  });

  const visibleActions = useMemo(
    () => view.availableActions.filter((action) => !currentNavigationTarget
      || action.kind !== "navigate" || action.target !== currentNavigationTarget),
    [currentNavigationTarget, view.availableActions],
  );
  const primaryAction = useMemo(
    () => visibleActions.find((action) => action.primary) ?? null,
    [visibleActions],
  );
  const secondaryActions = useMemo(
    () => visibleActions.filter((action) => action !== primaryAction && action.command !== "handoff"),
    [primaryAction, visibleActions],
  );

  if (modeOnly) return (
    <span className="inline-flex max-w-full items-center rounded-md bg-primary/10 px-3 py-1.5 text-sm font-semibold text-foreground" aria-label={uiI18n.t("currentCreationMode", {ns: "directorNext"})}><UiText namespace="directorNext" messageKey="currentMode" values={{value1: (driverLabel(view.driver))}} /></span>
  );

  const renderAction = (action: DirectorAction, primary: boolean) => {
    const actionClassName = "h-auto max-w-full whitespace-normal py-2";
    if (action.command === "open_run") {
      const label = openRunLabel ?? action.label;
      return preview || panel
        ? <Button key={action.id} className={actionClassName} disabled>{label}</Button>
        : <Button key={action.id} className={actionClassName} asChild variant={primary ? "default" : "ghost"}><a href="#director-start">{label}</a></Button>;
    }
    if (action.kind === "navigate" && action.target) {
      return (
        <Button key={action.id} className={actionClassName} asChild size={primary ? "default" : "sm"} variant={primary ? "default" : "ghost"}>
          <Link to={action.target}>{action.label}</Link>
        </Button>
      );
    }
    if (action.kind === "command") {
      return (
        <Button
          key={action.id}
          className={actionClassName}
          type="button"
          size={primary ? "default" : "sm"}
          variant={primary ? "default" : "ghost"}
          disabled={preview || mutation.isPending}
          onClick={() => mutation.mutate(action)}
        >
          {mutation.isPending && primary ? uiI18n.t("processing", {ns: "directorNext"}) : action.label}
        </Button>
      );
    }
    return null;
  };

  return (
    <section className={cn("flex min-w-0 flex-col gap-3", !panel && (compact ? "py-1" : "py-3"))} aria-label={uiI18n.t("directorStatus", {ns: "directorNext"})}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <Badge variant="outline" className={cn("flex shrink-0 items-center gap-1.5", statusTone(view.mode),
          panel && view.mode === "completed" && "border-transparent bg-success/10 text-success",
          panel && (view.mode === "paused" || view.mode === "waiting_gate") && "border-transparent bg-warning/10 text-warning")}>
          <StatusIcon mode={view.mode} />
          {statusLabel(view.mode)}
        </Badge>
        <span className="text-xs font-medium leading-6 text-muted-foreground" aria-label={uiI18n.t("creationMethod", {ns: "directorNext"})}><UiText namespace="directorNext" messageKey="modeLabel" values={{value1: (driverLabel(view.driver))}} /></span>
      </div>
      {panel ? <h2 className="break-words text-xl font-semibold leading-snug tracking-tight">{view.headline}</h2>
        : <p className="min-w-0 break-words text-sm leading-6 text-foreground" title={view.headline}>{view.headline}</p>}
      {(primaryAction || secondaryActions.length > 0) && <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {primaryAction ? renderAction(primaryAction, true) : null}
        {secondaryActions.map((action) => renderAction(action, false))}
      </div>}
      {mutation.isError ? <p role="alert" className="w-full text-sm text-destructive">{mutation.error instanceof Error ? mutation.error.message : uiI18n.t("actionSubmitFailed", {ns: "directorNext"})}</p> : null}
    </section>
  );
}

export { statusLabel as directorStatusLabel, driverLabel as directorDriverLabel };
