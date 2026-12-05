import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme, type ThemeMode } from "./ThemeProvider";
import { useTranslation } from "@/i18n";

const nextMode: Record<ThemeMode, ThemeMode> = { light: "dark", dark: "system", system: "light" };
const labels = { light: "lightTheme", dark: "darkTheme", system: "system" } as const;

export default function ThemeToggle() {
  const { t } = useTranslation("settings");
  const { mode, resolvedMode, setMode } = useTheme();
  const Icon = mode === "system" ? Monitor : resolvedMode === "dark" ? Moon : Sun;
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="group h-9 w-9 text-muted-foreground hover:text-foreground"
      aria-label={t("toggleTheme", {mode: t(labels[mode])})}
      title={t("toggleTheme", {mode: t(labels[mode])})}
      onClick={() => setMode(nextMode[mode])}
    >
      <Icon className="h-4 w-4 transition-transform duration-200 group-hover:rotate-12 group-hover:scale-105" />
    </Button>
  );
}
