import { Palette, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SettingsShell } from "../components/SettingsShell";
import { useTheme } from "@/components/theme/ThemeProvider";
import { uiFontSizes, type UiFontSize } from "@/components/theme/uiFontSize";
import LanguageSelect from "@/components/i18n/LanguageSelect";
import { useTranslation } from "@/i18n";

const palettes = ["ink", "paper", "night"] as const;

export default function AppearanceSettingsPage() {
  const { t } = useTranslation("settings");
  const { mode, palette, density, fontSize, setFontSize, setMode, setPalette, setDensity, reset } = useTheme();
  return (
    <SettingsShell title={t("appearance")} description={t("appearanceDescription")}>
      <section className="space-y-3">
        <LanguageSelect />
        <p className="text-sm leading-6 text-muted-foreground">{t("languageDescription")}</p>
      </section>
      <section className="space-y-2 text-sm font-medium">
        <label htmlFor="ui-font-size">{t("fontSize")}</label>
        <Select value={fontSize} onValueChange={value => setFontSize(value as UiFontSize)}>
          <SelectTrigger id="ui-font-size" className="min-h-10 h-auto font-normal"><SelectValue /></SelectTrigger>
          <SelectContent>
            {uiFontSizes.map(size => <SelectItem key={size} value={size}>{t(`fontSizes.${size}`)}</SelectItem>)}
          </SelectContent>
        </Select>
      </section>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Palette className="h-4 w-4" />{t("appearanceTitle")}</CardTitle>
          <CardDescription>{t("appearanceHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <label className="block space-y-2 text-sm font-medium">
            <span>{t("displayMode")}</span>
            <Select value={mode} onValueChange={(value) => setMode(value as typeof mode)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="system">{t("system")}</SelectItem>
                <SelectItem value="light">{t("light")}</SelectItem>
                <SelectItem value="dark">{t("dark")}</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="block space-y-2 text-sm font-medium">
            <span>{t("themeStyle")}</span>
            <Select value={palette} onValueChange={(value) => setPalette(value as typeof palette)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {palettes.map((item) => <SelectItem key={item} value={item}>{t(`palette.${item}`)} · {t(`palette.${item}Description`)}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          <label className="block space-y-2 text-sm font-medium">
            <span>{t("density")}</span>
            <Select value={density} onValueChange={(value) => setDensity(value as typeof density)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="comfortable">{t("comfortable")}</SelectItem>
                <SelectItem value="compact">{t("compact")}</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={reset}><RotateCcw className="mr-2 h-4 w-4" />{t("resetTheme")}</Button>
          </div>
        </CardContent>
      </Card>
    </SettingsShell>
  );
}
