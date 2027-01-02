import { ChevronDown } from "lucide-react";
import { APP_RUNTIME } from "@/lib/constants";
import { useTranslation } from "@/i18n";
import { InvocationHistorySection } from "../models/InvocationHistorySection";
import { ModelProxySection } from "../models/ModelProxySection";
import { WorldGenerationTimeoutSection } from "../models/WorldGenerationTimeoutSection";
import SettingsPage from "../SettingsPage";
import { SettingsShell } from "../components/SettingsShell";

export default function ModelsSettingsPage() {
  const { t } = useTranslation(["settingsPages", "settings"]);
  return (
    <SettingsShell
      title={t("settings:modal.tabs.providers")}
      description={t("settings:modal.tabs.providersDescription")}
    >
      <SettingsPage embedded />

      <details className="group rounded-xl border border-border/60 bg-muted/20">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-foreground select-none hover:bg-muted/35">
          <span>{t("settings:modal.advancedProviderTools")}</span>
          <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="space-y-5 border-t border-border/60 p-4">
          {APP_RUNTIME === "desktop" ? <ModelProxySection /> : null}
          <WorldGenerationTimeoutSection />
          <InvocationHistorySection />
        </div>
      </details>
    </SettingsShell>
  );
}
