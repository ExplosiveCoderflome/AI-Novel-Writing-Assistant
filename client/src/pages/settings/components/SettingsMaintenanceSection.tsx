import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import DesktopDataBackupCard from "@/components/layout/DesktopDataBackupCard";
import DesktopLegacyDataImportCard from "@/components/layout/DesktopLegacyDataImportCard";
import DesktopUpdateCard from "@/components/layout/DesktopUpdateCard";
import DesktopLanAccessCard from "@/components/layout/DesktopLanAccessCard";
import DiagnosticsSettingsCard from "@/components/layout/DiagnosticsSettingsCard";
import { APP_RUNTIME } from "@/lib/constants";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";

export default function SettingsMaintenanceSection() {
  useUiTranslation("settingsPages");
  if (APP_RUNTIME !== "desktop") {
    return (
      <div className="min-w-0 space-y-4">
        <Card className="min-w-0 overflow-hidden">
          <CardHeader>
            <CardTitle>{uiI18n.t("systemMaintenance", {ns: "settingsPages"})}</CardTitle>
            <CardDescription className={AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}>{uiI18n.t("youAreUsingTheWebAppDesktopUpdatesAnd", {ns: "settingsPages"})}</CardDescription>
          </CardHeader>
        </Card>
        <DiagnosticsSettingsCard />
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      <Card className="min-w-0 overflow-hidden">
        <CardHeader>
          <CardTitle>{uiI18n.t("systemMaintenance", {ns: "settingsPages"})}</CardTitle>
          <CardDescription className={AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}>{uiI18n.t("checkDesktopUpdatesOrImportLocalLegacyDataYour", {ns: "settingsPages"})}</CardDescription>
        </CardHeader>
        <CardContent className={`text-sm text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("returnToTheWritingSettingsAboveWhenNoMaintenance", {ns: "settingsPages"})}</CardContent>
      </Card>
      <DiagnosticsSettingsCard />
      <DesktopLanAccessCard />
      <DesktopDataBackupCard />
      <DesktopUpdateCard />
      <DesktopLegacyDataImportCard compact />
    </div>
  );
}
