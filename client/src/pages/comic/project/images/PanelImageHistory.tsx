import { useTranslation } from "@/i18n";
import { assetUrl } from "@/lib/constants";

export function PanelImageHistory({ history }: { history: Array<{ version: number; url?: string }> }) {
  const { t } = useTranslation("comic");
  const images = history.filter(item => item.url);
  if (!images.length) return null;
  return <details className="mt-3 text-xs">
    <summary className="cursor-pointer text-muted-foreground">{t("panelImageHistory", { count: images.length })}</summary>
    <div className="mt-2 flex flex-wrap gap-3">
      {[...images].reverse().map(item => <a key={item.version} href={assetUrl(item.url!)} target="_blank" rel="noreferrer"
        className="text-primary underline underline-offset-2">v{item.version}</a>)}
    </div>
  </details>;
}
