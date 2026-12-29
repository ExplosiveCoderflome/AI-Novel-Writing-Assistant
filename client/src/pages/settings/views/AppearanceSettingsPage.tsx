import { Check, LayoutGrid, Monitor, Moon, RotateCcw, Rows3, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsShell } from "../components/SettingsShell";
import { useTheme, type ThemeDensity, type ThemeMode } from "@/components/theme/ThemeProvider";
import { THEME_PALETTE_META, type ThemePaletteSwatch } from "@/components/theme/themePalettes";
import { uiFontSizes, type UiFontSize } from "@/components/theme/uiFontSize";
import LanguageSelect from "@/components/i18n/LanguageSelect";
import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";

const MODE_OPTIONS: Array<{ value: ThemeMode; labelKey: "system" | "light" | "dark"; icon: typeof Monitor }> = [
  { value: "system", labelKey: "system", icon: Monitor },
  { value: "light", labelKey: "light", icon: Sun },
  { value: "dark", labelKey: "dark", icon: Moon },
];

const FONT_SIZE_PREVIEW_CLASS: Record<UiFontSize, string> = {
  small: "text-xs",
  standard: "text-sm",
  large: "text-base",
  extraLarge: "text-lg",
};

function PaletteMiniCanvas({ swatch }: { swatch: ThemePaletteSwatch }) {
  return (
    <div
      className="relative h-20 w-full overflow-hidden rounded-lg border p-2 transition-transform duration-200 group-hover:scale-[1.01]"
      style={{ backgroundColor: swatch.bg, borderColor: swatch.border }}
      aria-hidden="true"
    >
      <div className="flex h-full gap-2">
        <div
          className="flex w-10 shrink-0 flex-col justify-between rounded-md p-1.5"
          style={{ backgroundColor: swatch.sidebar }}
        >
          <div className="space-y-1">
            <div className="h-1.5 w-6 rounded-full" style={{ backgroundColor: swatch.primary }} />
            <div className="h-1 w-5 rounded-full opacity-55" style={{ backgroundColor: swatch.muted }} />
            <div className="h-1 w-4 rounded-full opacity-40" style={{ backgroundColor: swatch.muted }} />
          </div>
          <div className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: swatch.primary }} />
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: swatch.accent }} />
          </div>
        </div>
        <div
          className="flex min-w-0 flex-1 flex-col justify-between rounded-md border p-2"
          style={{ backgroundColor: swatch.card, borderColor: swatch.border }}
        >
          <div className="space-y-1.5">
            <div className="h-2 w-14 rounded-full" style={{ backgroundColor: swatch.fg }} />
            <div className="h-1.5 w-full rounded-full opacity-45" style={{ backgroundColor: swatch.muted }} />
            <div className="h-1.5 w-3/4 rounded-full opacity-35" style={{ backgroundColor: swatch.muted }} />
          </div>
          <div className="flex items-center justify-between gap-1.5">
            <div className="h-2.5 w-8 rounded-sm" style={{ backgroundColor: swatch.accent }} />
            <div className="h-3 w-11 rounded-sm" style={{ backgroundColor: swatch.primary }} />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AppearanceSettingsPage() {
  const { t } = useTranslation("settings");
  const { mode, resolvedMode, palette, density, fontSize, setFontSize, setMode, setPalette, setDensity, reset } = useTheme();
  const isDefaultTheme = mode === "system" && palette === "ink" && density === "comfortable";

  const handleReset = () => {
    reset();
  };

  return (
    <SettingsShell title={t("appearance")} description={t("appearanceDescription")}>
      <div className="space-y-8 pb-8">
        {/* Live Writing Desk Preview */}
        <section aria-label={t("previewTitle")} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">{t("previewTitle")}</h2>
              <p className="text-xs text-muted-foreground">{t("appearanceHint")}</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isDefaultTheme}
              onClick={handleReset}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t("resetTheme")}
            </Button>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-background">
            <div className="grid sm:grid-cols-[164px_minmax(0,1fr)]">
              <div className="hidden flex-col justify-between border-r border-border bg-muted/45 p-3.5 sm:flex">
                <div className="space-y-2">
                  <div className="rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground">
                    {t(`palette.${palette}`)}
                  </div>
                  <div className="rounded-md px-2.5 py-1 text-xs text-muted-foreground">
                    {t(resolvedMode === "dark" ? "dark" : "light")} · {t(density)}
                  </div>
                  <div className="rounded-md px-2.5 py-1 text-xs text-muted-foreground">
                    {t(`fontSizes.${fontSize}`)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 pt-4">
                  <span className="h-2.5 w-2.5 rounded-full bg-primary" />
                  <span className="h-2.5 w-2.5 rounded-full bg-accent border border-border" />
                  <span className="h-2.5 w-2.5 rounded-full bg-secondary border border-border" />
                </div>
              </div>

              <div className={cn("bg-card transition-all", density === "compact" ? "space-y-2.5 p-4" : "space-y-3.5 p-5")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{t("previewChapterTag")}</span>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">
                    {t("previewStatusBadge")}
                  </span>
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-base font-semibold text-card-foreground">{t("previewChapterHeading")}</h3>
                  <p className="max-w-prose text-sm leading-6 text-muted-foreground">
                    {t("previewExcerpt")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">
                    {t("previewPrimaryAction")}
                  </span>
                  <span className="inline-flex h-8 items-center rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground">
                    {t("previewSecondaryAction")}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Visual Theme Palette Gallery */}
        <section aria-labelledby="theme-palette-heading" className="space-y-3">
          <div className="space-y-0.5">
            <h2 id="theme-palette-heading" className="text-sm font-semibold text-foreground">{t("themeStyle")}</h2>
            <p className="text-xs text-muted-foreground">{t("themeStyleDescription")}</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {THEME_PALETTE_META.map((item) => {
              const selected = palette === item.id;
              const swatch = resolvedMode === "dark" ? item.dark : item.light;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setPalette(item.id)}
                  className={cn(
                    "group flex flex-col gap-2.5 rounded-xl border p-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected
                      ? "border-primary bg-primary/[0.04] ring-1 ring-primary/30"
                      : "border-border/80 bg-card hover:border-foreground/25 hover:bg-muted/30",
                  )}
                >
                  <PaletteMiniCanvas swatch={swatch} />
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-foreground">{t(`palette.${item.id}`)}</span>
                      {selected ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground">
                          <Check className="h-3 w-3" aria-hidden="true" />
                          {t("activeBadge")}
                        </span>
                      ) : (
                        <span className="flex items-center gap-1" aria-hidden="true">
                          <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ backgroundColor: swatch.bg }} />
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: swatch.primary }} />
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: swatch.accent }} />
                        </span>
                      )}
                    </div>
                    <p className="text-xs leading-5 text-muted-foreground">
                      {t(`palette.${item.id}Description`)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Display Mode & Interface Density */}
        <section className="grid gap-6 border-t border-border/60 pt-6 md:grid-cols-2">
          <div className="space-y-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-foreground">{t("displayMode")}</h2>
              <p className="text-xs text-muted-foreground">{t("displayModeDescription")}</p>
            </div>
            <div role="radiogroup" aria-label={t("displayMode")} className="grid grid-cols-3 gap-2">
              {MODE_OPTIONS.map(({ value, labelKey, icon: Icon }) => {
                const selected = mode === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setMode(value)}
                    className={cn(
                      "flex flex-col items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "border-primary bg-primary/[0.06] text-foreground ring-1 ring-primary/25"
                        : "border-border/80 bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground",
                    )}
                  >
                    <Icon className={cn("h-4 w-4", selected ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
                    <span>{t(labelKey)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-foreground">{t("density")}</h2>
              <p className="text-xs text-muted-foreground">{t("densityDescription")}</p>
            </div>
            <div role="radiogroup" aria-label={t("density")} className="grid grid-cols-2 gap-2">
              {([
                { value: "comfortable" as ThemeDensity, label: t("comfortable"), hint: t("comfortableHint"), icon: Rows3 },
                { value: "compact" as ThemeDensity, label: t("compact"), hint: t("compactHint"), icon: LayoutGrid },
              ]).map(({ value, label, hint, icon: Icon }) => {
                const selected = density === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setDensity(value)}
                    className={cn(
                      "flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "border-primary bg-primary/[0.06] ring-1 ring-primary/25"
                        : "border-border/80 bg-card hover:border-foreground/25",
                    )}
                  >
                    <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", selected ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
                    <span className="min-w-0 space-y-0.5">
                      <span className="block text-xs font-semibold text-foreground">{label}</span>
                      <span className="block text-[11px] leading-4 text-muted-foreground">{hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Typography & Language */}
        <section className="grid gap-6 border-t border-border/60 pt-6 md:grid-cols-2">
          <div className="space-y-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-foreground">{t("fontSize")}</h2>
              <p className="text-xs text-muted-foreground">{t("fontSizeDescription")}</p>
            </div>
            <div role="radiogroup" aria-label={t("fontSize")} className="grid grid-cols-4 gap-2">
              {uiFontSizes.map((size) => {
                const selected = fontSize === size;
                return (
                  <button
                    key={size}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setFontSize(size)}
                    className={cn(
                      "flex flex-col items-center justify-between gap-1 rounded-xl border px-2 py-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "border-primary bg-primary/[0.06] text-foreground ring-1 ring-primary/25"
                        : "border-border/80 bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground",
                    )}
                  >
                    <span className={cn("font-semibold leading-none", FONT_SIZE_PREVIEW_CLASS[size])}>Aa</span>
                    <span className="text-[11px]">{t(`fontSizes.${size}`)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-foreground">{t("language")}</h2>
              <p className="text-xs leading-5 text-muted-foreground">{t("languageDescription")}</p>
            </div>
            <div className="max-w-xs">
              <LanguageSelect compact />
            </div>
          </div>
        </section>
      </div>
    </SettingsShell>
  );
}
