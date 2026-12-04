import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import SettingsMaintenanceSection from "../components/SettingsMaintenanceSection";
import { SettingsShell } from "../components/SettingsShell";

export default function MaintenanceSettingsPage() {
  useUiTranslation("settingsPages");
  return (
    <SettingsShell title={uiI18n.t("desktopAndMaintenance", {ns: "settingsPages"})} description={uiI18n.t("viewUpdatesImportsAndMaintenanceOptionsForYourEnvironment", {ns: "settingsPages"})}>
      <SettingsMaintenanceSection />
    </SettingsShell>
  );
}
