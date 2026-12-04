import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function AstrologyPage() {
  useUiTranslation("astrology");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{uiI18n.t("astrologyInspiration", {ns: "astrology"})}</CardTitle>
        <CardDescription>{uiI18n.t("astrologyPlaceholderPage", {ns: "astrology"})}</CardDescription>
      </CardHeader>
      <CardContent>{uiI18n.t("futureInspirationFeatures", {ns: "astrology"})}</CardContent>
    </Card>
  );
}
