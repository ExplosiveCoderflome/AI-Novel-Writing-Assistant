import { i18n as uiI18n, useFeedbackState, useTranslation as useUiTranslation } from "@/i18n";
import AutoDirectorSettingsSection from "../AutoDirectorSettingsSection";
import SettingsActionResult from "../SettingsActionResult";
import { SettingsShell } from "../components/SettingsShell";

export default function DirectorSettingsPage() {
  useUiTranslation("settingsPages");
  const [message, setMessage] = useFeedbackState();
  return (
    <SettingsShell title={uiI18n.t("aiDirector", {ns: "settingsPages"})} description={uiI18n.t("configureIssueHandlingAutomaticConfirmationAndWritingNotificationsEach", {ns: "settingsPages"})}>
      <AutoDirectorSettingsSection onActionResult={setMessage} collapseAdvanced />
      <SettingsActionResult message={message} />
    </SettingsShell>
  );
}
