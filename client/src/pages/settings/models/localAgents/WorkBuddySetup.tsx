import { useState } from "react";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import type { AgentCatalog } from "@ai-novel/shared/types/localAgents";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { copyTextToClipboard, openExternalUrlSafely } from "@/lib/diagnosticsFeedback";

const guide = "https://www.codebuddy.cn/docs/cli/installation";

export default function WorkBuddySetup({ state }: { state: AgentCatalog["state"] }) {
  const { t } = useTranslation("settingsPages");
  const [copy, setCopy] = useState<"done" | "failed">();
  const [showUrl, setShowUrl] = useState(false);
  if (state === "ready") {
    return <p className="text-sm leading-6 text-muted-foreground">{t("localAgents.workBuddy.ready")}</p>;
  }
  const command = state === "missing" ? "npm install -g @tencent-ai/codebuddy-code" : "codebuddy";
  const message = state === "failed" || state === "timeout" ? "check" : state;
  const copyCommand = async () => {
    try {
      await copyTextToClipboard(command);
      setCopy("done");
    } catch {
      setCopy("failed");
    }
  };
  return <div className="space-y-3 text-sm">
    <p className="leading-6">{t(`localAgents.workBuddy.${message}`)}</p>
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2">
      <code className="min-w-0 flex-1 select-all break-all">{command}</code>
      <Button type="button" variant="ghost" size="sm" onClick={copyCommand}>
        {copy === "done" ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        {copy === "done" ? t("localAgents.workBuddy.copied") : t("localAgents.workBuddy.copy")}
      </Button>
    </div>
    {copy === "failed" && <p role="alert" className="text-warning">{t("localAgents.workBuddy.copyFailed")}</p>}
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground">
      <span>{t("localAgents.workBuddy.next")}</span>
      <button type="button" className="inline-flex items-center gap-1 rounded text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        onClick={async () => setShowUrl(!await openExternalUrlSafely(guide))}>
        {t("localAgents.workBuddy.guide")}<ArrowUpRight className="size-3.5" aria-hidden />
      </button>
      {showUrl && <span className="select-all break-all" role="status">{guide}</span>}
    </div>
  </div>;
}
