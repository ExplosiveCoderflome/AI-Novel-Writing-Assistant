import { createContext, memo, Suspense, useContext, useEffect, type ReactNode } from "react";
import { BookOpenCheck, Bot, Database, MonitorCog, Palette, Route, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import AppRouteFallback from "@/components/layout/AppRouteFallback";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/i18n";
import {
  InsideSettingsModalContext,
  resolveSettingsTabFromPath,
  useSettingsModal,
} from "../settingsModalState";

type SettingsNavigationKey = "overview" | "models" | "modelRoutes" | "director" | "knowledge" | "maintenance" | "appearance";

const items: Array<{ to: string; label: SettingsNavigationKey; icon: LucideIcon; end?: boolean }> = [
  { to: "/settings", label: "overview", icon: SlidersHorizontal, end: true },
  { to: "/settings/models", label: "models", icon: Bot },
  { to: "/settings/model-routes", label: "modelRoutes", icon: Route },
  { to: "/settings/director", label: "director", icon: BookOpenCheck },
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

/**
 * Route compatibility bridge: any legacy link, diagnostic action, bookmark, or desktop menu
 * navigating to `/settings` or `/settings/*` opens the unified SystemSettingsDialog on the
 * matching tab and returns seamlessly to the previous route (or `/` on direct entry).
 */
export function SettingsRouteBridge() {
  const location = useLocation();
  const navigate = useNavigate();
  const { openSettings } = useSettingsModal();

  useEffect(() => {
    const tab = resolveSettingsTabFromPath(location.pathname);
    openSettings({ tab });
    const historyState = window.history.state as { idx?: number } | null;
    if (historyState && typeof historyState.idx === "number" && historyState.idx > 0) {
      navigate(-1);
    } else {
      navigate("/", { replace: true });
    }
  }, [location.pathname, navigate, openSettings]);

  return null;
}

export function SettingsShell(props: { title: string; description: string; children: ReactNode }) {
  const insideLayout = useContext(InsideSettingsLayoutContext);
  const insideModal = useContext(InsideSettingsModalContext);

  const content = (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className={cn("font-semibold text-foreground", insideModal ? "text-lg" : "text-2xl")}>
          {props.title}
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">{props.description}</p>
      </header>
      {props.children}
    </div>
  );

  if (insideModal || insideLayout) {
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
