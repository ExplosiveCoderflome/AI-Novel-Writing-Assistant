import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import AutoDirectorSettingsSection from "../AutoDirectorSettingsSection";
import SettingsActionResult from "../SettingsActionResult";
import { SettingsShell } from "../components/SettingsShell";

export default function DirectorSettingsPage() {
  useUiTranslation("settingsPages");
  const [message, setMessage] = useState("");
  return (
    <SettingsShell title={uiI18n.t("aiDirector", {ns: "settingsPages"})} description={uiI18n.t("configureIssueHandlingAutomaticConfirmationAndWritingNotificationsEach", {ns: "settingsPages"})}>
      <AutoDirectorSettingsSection onActionResult={setMessage} collapseAdvanced />
      <SettingsActionResult message={message} />
    </SettingsShell>
  );
}
