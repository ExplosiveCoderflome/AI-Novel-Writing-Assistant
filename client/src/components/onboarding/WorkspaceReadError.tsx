import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Link } from "react-router-dom";
import type { ApiHttpError } from "@/api/client";
import { Button } from "@/components/ui/button";

export function WorkspaceReadError({ resource, error, retrying, onRetry }: {
  resource: "创作任务" | "章节书架";
  error: ApiHttpError | null;
  retrying: boolean;
  onRetry: () => void;
}) {
  useUiTranslation("onboarding");
  const displayResource = uiI18n.t(resource === "创作任务" ? "workspaceTask" : "workspaceShelf", {ns: "onboarding"});
  const missing = error?.status === 404 || !error;
  return (
    <section className="mx-auto flex min-h-[55vh] max-w-lg flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-xl font-semibold">{missing ? uiI18n.t("workspaceMissing", {ns: "onboarding", resource: displayResource}) : uiI18n.t("workspaceReadFailed", {ns: "onboarding", resource: displayResource})}</h1>
      <p role="status" className="text-sm leading-6 text-muted-foreground">
        {missing ? uiI18n.t("workspaceCheckLink", {ns: "onboarding"}) : error.message}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button onClick={onRetry} disabled={retrying}>{retrying ? uiI18n.t("workspaceReading", {ns: "onboarding"}) : uiI18n.t("journeyReload", {ns: "onboarding"})}</Button>
        <Button asChild variant="ghost"><Link to="/novels">{uiI18n.t("workspaceBack", {ns: "onboarding"})}</Link></Button>
      </div>
    </section>
  );
}
