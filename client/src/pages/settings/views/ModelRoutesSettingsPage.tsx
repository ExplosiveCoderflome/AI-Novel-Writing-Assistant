import { useTranslation } from "@/i18n";
import ModelRoutesPage from "../ModelRoutesPage";
import { SettingsShell } from "../components/SettingsShell";

export default function ModelRoutesSettingsPage() {
  const { t } = useTranslation(["settingsPages", "settings"]);
  return (
    <SettingsShell
      title={t("settings:modal.tabs.routing")}
      description={t("settings:modal.tabs.routingDescription")}
    >
      <ModelRoutesPage />
    </SettingsShell>
  );
}
