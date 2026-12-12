import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Square, Trash2 } from "lucide-react";
import type { TaskKind } from "@ai-novel/shared/types/task";
import { cancelTask, deleteTask, isTaskRecordActive } from "@/api/tasks";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";

/** Source pages own stop; history surfaces may only remove finished records. */
export function TaskRecordActions({ kind, id, status, title, allowStop = false, allowDelete = true, compact = false }: {
  kind: TaskKind; id: string; status: string; title: string; allowStop?: boolean; allowDelete?: boolean; compact?: boolean;
}) {
  useUiTranslation("taskQueue");
  const [confirm, setConfirm] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const cache = useQueryClient();
  const active = isTaskRecordActive(status);
  useEffect(() => { if (!active) setStopRequested(false); }, [active, id]);
  const mutation = useMutation({
    mutationFn: async (action: "stop" | "delete") => {
      if (action === "stop") await cancelTask(kind, id);
      else await deleteTask(kind, id);
    },
    onSuccess: async (_data, action) => {
      setConfirm(false);
      if (action === "stop") setStopRequested(true);
      await Promise.all(["tasks", "book-analysis", "auto-director-follow-ups", "novels", "images", "style-engine"].map(key =>
        cache.invalidateQueries({ queryKey: [key] }),
      ));
    },
  });
  return <div className={compact ? "inline-flex items-center" : "space-y-1"} onClick={event => event.stopPropagation()}>
    {compact ? (
      <div className="flex items-center gap-1">
        {active && allowStop ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 gap-1 rounded-md px-2 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            disabled={mutation.isPending || stopRequested}
            onClick={() => mutation.mutate("stop")}
            title={uiI18n.t("stop", { ns: "taskQueue" })}
          >
            <Square className="h-3 w-3" aria-hidden="true" />
            {mutation.isPending || stopRequested ? uiI18n.t("stopping", { ns: "taskQueue" }) : uiI18n.t("stop", { ns: "taskQueue" })}
          </Button>
        ) : null}
        {allowDelete && !active ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 w-7 rounded-md p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            disabled={mutation.isPending}
            aria-label={uiI18n.t("deleteThisRecord", { ns: "taskQueue" })}
            title={uiI18n.t("deleteThisRecord", { ns: "taskQueue" })}
            onClick={() => setConfirm(true)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    ) : (
      <div className="flex flex-wrap items-center gap-2">
        {active && allowStop ? <Button size="sm" variant="outline" disabled={mutation.isPending || stopRequested} onClick={() => mutation.mutate("stop")}>{mutation.isPending || stopRequested ? uiI18n.t("stopping", {ns: "taskQueue"}) : uiI18n.t("stop", {ns: "taskQueue"})}</Button> : null}
        {allowDelete ? <Button size="sm" variant="ghost" className="hidden text-destructive sm:inline-flex" disabled={active || mutation.isPending} title={active ? uiI18n.t("stopTaskBeforeDeleting", {ns: "taskQueue"}) : uiI18n.t("deleteThisRecord", {ns: "taskQueue"})} onClick={() => setConfirm(true)}>{uiI18n.t("delete", {ns: "taskQueue"})}</Button> : null}
        {active && allowDelete ? <span className="hidden text-xs text-muted-foreground sm:inline">{uiI18n.t("stopTaskBeforeDeleteHint", {ns: "taskQueue"})}</span> : null}
      </div>
    )}
    {mutation.isError ? <p role="alert" className="text-xs text-destructive">{mutation.error.message}</p> : null}
    <Dialog open={confirm} onOpenChange={open => { if (!mutation.isPending) setConfirm(open); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{uiI18n.t("deleteRecordConfirmTitle", {ns: "taskQueue"})}</DialogTitle><DialogDescription><UiText namespace="taskQueue" messageKey="deleteRecordConfirmDescription" values={{title: (title)}} /></DialogDescription></DialogHeader>
        <DialogFooter><Button variant="outline" disabled={mutation.isPending} onClick={() => setConfirm(false)}>{uiI18n.t("keepRecord", {ns: "taskQueue"})}</Button><Button variant="destructive" disabled={mutation.isPending} onClick={() => mutation.mutate("delete")}>{mutation.isPending ? uiI18n.t("deleting", {ns: "taskQueue"}) : uiI18n.t("confirmDelete", {ns: "taskQueue"})}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
