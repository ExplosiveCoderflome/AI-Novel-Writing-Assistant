import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { RecoverableTaskSummary } from "@ai-novel/shared/types/task";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AppDialogContent,
  Dialog,
} from "@/components/ui/dialog";
import { useTaskRecovery } from "./TaskRecoveryContext";

function formatTaskKind(kind: RecoverableTaskSummary["kind"]): string {
  if (kind === "novel_workflow") {
    return uiI18n.t("workflow", { ns: "interaction" });
  }
  if (kind === "novel_pipeline") {
    return uiI18n.t("pipeline", { ns: "interaction" });
  }
  if (kind === "book_analysis") {
    return uiI18n.t("analysis", { ns: "interaction" });
  }
  if (kind === "style_extraction") {
    return uiI18n.t("style", { ns: "interaction" });
  }
  return uiI18n.t("image", { ns: "interaction" });
}

export default function TaskRecoveryDialog() {
  useUiTranslation("layout");
  const { items, isOpen, closeDialog } = useTaskRecovery();

  return (
    <Dialog open={isOpen} onOpenChange={(nextOpen) => { if (!nextOpen) closeDialog(); }}>
      <AppDialogContent
        title={uiI18n.t("tasksNeedingAttention", {ns: "layout"})}
        description={uiI18n.t("taskRecoveryDescription", {ns: "layout"})}
        footer={(
          <Button variant="outline" onClick={closeDialog}>{uiI18n.t("handleLater", {ns: "layout"})}</Button>
        )}
      >
        <div className="divide-y divide-border">
          {items.map((item) => (
            <section key={`${item.kind}-${item.id}`} className="space-y-3 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{formatTaskKind(item.kind)}</Badge>
                    <Badge variant={item.status === "running" ? "default" : "secondary"}>
                      {item.status === "running" ? uiI18n.t("runInterrupted", {ns: "layout"}) : uiI18n.t("queueInterrupted", {ns: "layout"})}
                    </Badge>
                  </div>
                  <div className="text-base font-semibold">{item.title}</div>
                  <div className="text-sm text-muted-foreground"><UiText namespace="layout" messageKey="ownerLabel" values={{ownerLabel: (item.ownerLabel)}} /></div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild size="sm" variant="outline">
                    <Link to={item.sourceRoute} onClick={closeDialog}>{uiI18n.t("openTaskLocation", {ns: "layout"})}</Link>
                  </Button>
                </div>
              </div>

              <div className="grid gap-2 text-sm text-muted-foreground">
                {item.currentStage ? <div><UiText namespace="layout" messageKey="currentStageLabel" values={{currentStage: (item.currentStage)}} /></div> : null}
                {item.currentItemLabel ? <div><UiText namespace="layout" messageKey="interruptedAtLabel" values={{currentItemLabel: (item.currentItemLabel)}} /></div> : null}
                {item.recoveryHint ? <div><UiText namespace="layout" messageKey="recoverySuggestionLabel" values={{recoveryHint: (item.recoveryHint)}} /></div> : null}
              </div>
            </section>
          ))}
        </div>
      </AppDialogContent>
    </Dialog>
  );
}
