import { createContext, memo, Suspense, useContext, type ReactNode } from "react";
import { BookOpenCheck, Bot, Database, MonitorCog, Palette, Route, SlidersHorizontal, Sparkles, type LucideIcon } from "lucide-react";
import { NavLink, Outlet } from "react-router-dom";
import AppRouteFallback from "@/components/layout/AppRouteFallback";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/i18n";

type SettingsNavigationKey = "overview" | "models" | "modelRoutes" | "director" | "authorMemory" | "knowledge" | "maintenance" | "appearance";

const items: Array<{ to: string; label: SettingsNavigationKey; icon: LucideIcon; end?: boolean }> = [
  { to: "/settings", label: "overview", icon: SlidersHorizontal, end: true },
  { to: "/settings/models", label: "models", icon: Bot },
  { to: "/settings/model-routes", label: "modelRoutes", icon: Route },
  { to: "/settings/director", label: "director", icon: BookOpenCheck },
  { to: "/settings/author-memory", label: "authorMemory", icon: Sparkles },
  { to: "/settings/knowledge", label: "knowledge", icon: Database },
  { to: "/settings/maintenance", label: "maintenance", icon: MonitorCog },
  { to: "/settings/appearance", label: "appearance", icon: Palette },
];

const InsideSettingsLayoutContext = createContext(false);

const SettingsNav = memo(function SettingsNav() {
  const { t } = useTranslation(["settings", "navigation"]);
  return (
    <nav aria-label={t("navigation:settings")} className="min-w-0 lg:sticky lg:top-6 lg:self-start lg:pt-2">
      <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
        {items.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => cn(
              "flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors",
              isActive ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="h-4 w-4" />
            {t(label)}
          </NavLink>
        ))}
      </div>
    </nav>
  );
});

export function SettingsLayout() {
  return (
    <InsideSettingsLayoutContext.Provider value={true}>
      <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="grid gap-6 lg:grid-cols-[176px_minmax(0,1fr)]">
          <SettingsNav />
          <main className="min-w-0 space-y-6">
            <Suspense fallback={<AppRouteFallback />}>
              <Outlet />
            </Suspense>
          </main>
        </div>
      </div>
    </InsideSettingsLayoutContext.Provider>
  );
}

export function SettingsShell(props: { title: string; description: string; children: ReactNode }) {
  const insideLayout = useContext(InsideSettingsLayoutContext);
  const content = (
    <>
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-foreground">{props.title}</h1>
        <p className="text-sm leading-6 text-muted-foreground">{props.description}</p>
      </header>
      {props.children}
    </>
  );

  if (insideLayout) {
    return content;
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="grid gap-6 lg:grid-cols-[176px_minmax(0,1fr)]">
        <SettingsNav />
        <main className="min-w-0 space-y-6">{content}</main>
      </div>
    </div>
  );
}
