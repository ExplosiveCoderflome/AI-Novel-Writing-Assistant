import { ExternalLink, Info } from "lucide-react";
import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";
import { DESKTOP_RELEASES_URL, useDemoSession } from "./DemoRuntime";

export function DemoAiUnavailableNotice(props: {
  className?: string;
  compact?: boolean;
}) {
  const demo = useDemoSession();
  const { t } = useTranslation("demo");
  if (!demo) return null;

  return (
    <div
      role="note"
      className={cn(
        "flex flex-wrap items-center justify-between gap-2.5 rounded-lg bg-muted/50 px-3.5 py-2.5 text-muted-foreground",
        props.compact ? "text-xs" : "text-sm",
        props.className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Info className="h-4 w-4 shrink-0 text-info" aria-hidden="true" />
        <span className="leading-5 text-foreground/85">{t("showcaseAiDisabledNotice")}</span>
      </div>
      <a
        href={demo.downloadUrl || DESKTOP_RELEASES_URL}
        target="_blank"
        rel="noreferrer"
        className="inline-flex shrink-0 items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
      >
        <span>{t("showcaseDownloadLocal")}</span>
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </div>
  );
}
