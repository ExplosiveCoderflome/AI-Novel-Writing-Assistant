import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import ModelRoutesPage from "../ModelRoutesPage";
import { SettingsShell } from "../components/SettingsShell";

export default function ModelRoutesSettingsPage() {
  useUiTranslation("settingsPages");
  return (
    <SettingsShell title={uiI18n.t("modelRouting2", {ns: "settingsPages"})} description={uiI18n.t("chooseModelsForWritingTasksAndAFallbackModel", {ns: "settingsPages"})}>
      <ModelRoutesPage />
    </SettingsShell>
  );
}
