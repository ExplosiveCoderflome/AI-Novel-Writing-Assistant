import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { InvocationHistorySection } from "../models/InvocationHistorySection";
import { ModelProxySection } from "../models/ModelProxySection";
import { WorldGenerationTimeoutSection } from "../models/WorldGenerationTimeoutSection";
import SettingsPage from "../SettingsPage";
import { SettingsShell } from "../components/SettingsShell";
import { APP_RUNTIME } from "@/lib/constants";

export default function ModelsSettingsPage() {
  useUiTranslation("settingsPages");
  return (
    <SettingsShell title={uiI18n.t("modelsAndProviders", {ns: "settingsPages"})} description={uiI18n.t("addAndManageProvidersAndModelsForWriting", {ns: "settingsPages"})}>
      {APP_RUNTIME === "desktop" && <ModelProxySection />}
      <SettingsPage />
      <WorldGenerationTimeoutSection />
      <InvocationHistorySection />
    </SettingsShell>
  );
}
