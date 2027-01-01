import { useLocation } from "react-router-dom";
import { useRef, useState } from "react";
import { SlidersHorizontal, Sparkles } from "lucide-react";
import LLMSelector from "@/components/common/LLMSelector";
import { AuthorMemoryDrawer } from "@/pages/authorMemory/AuthorMemoryDrawer";
import { useCreationSetup } from "@/components/onboarding/CreationSetupContext";
import AppVersionBadge from "@/components/layout/AppVersionBadge";
import GlobalNavigationMenu from "./navigation/GlobalNavigationMenu";
import BlgCelebration from "@/components/layout/BlgCelebration";
import DesktopBrandMark from "@/components/layout/DesktopBrandMark";
import LiveExecutionDialog from "@/components/liveExecution/LiveExecutionDialog";
import { NavbarLiveExecutionProvider } from "@/components/liveExecution/LiveExecutionSharedContext";
import { NavbarLiveExecutionTicker } from "@/components/liveExecution/NavbarLiveExecutionTicker";
import ProjectHomepageLink from "@/components/layout/ProjectHomepageLink";
import ThemeToggle from "@/components/theme/ThemeToggle";
import LanguageSelect from "@/components/i18n/LanguageSelect";
import { useTranslation } from "@/i18n";
import DesktopReleaseNotesDialog from "@/components/layout/DesktopReleaseNotesDialog";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { Button } from "@/components/ui/button";
import {
  AUTO_DIRECTOR_MOBILE_CLASSES,
  shouldUseAutoDirectorMobileFullWidthContent,
} from "@/mobile/autoDirector";

interface NavbarProps {
  showGlobalMenu?: boolean;
  workspaceNavMode?: "workspace" | "project";
  onWorkspaceNavModeChange?: (mode: "workspace" | "project") => void;
}

export default function Navbar(props: NavbarProps) {
  const { t } = useTranslation("navigation");
  const { workspaceNavMode, onWorkspaceNavModeChange } = props;
  const { openModelSettings } = useCreationSetup();
  const demoSession = useDemoSession();
  const location = useLocation();
  const isHome = location.pathname === "/";
  const showWorkspaceToggle = Boolean(workspaceNavMode && onWorkspaceNavModeChange);
  const useMobileAutoDirectorShell = shouldUseAutoDirectorMobileFullWidthContent(location.pathname);
  const [celebrationOpen, setCelebrationOpen] = useState(false);
  const [memoryDrawerOpen, setMemoryDrawerOpen] = useState(false);
  const brandClickTimesRef = useRef<number[]>([]);
  const handleBrandClick = () => {
    const now = Date.now();
    brandClickTimesRef.current = [...brandClickTimesRef.current.filter((time) => now - time < 2000), now];
    if (brandClickTimesRef.current.length >= 5) {
      brandClickTimesRef.current = [];
      setCelebrationOpen(true);
    }
  };

  return (
    <NavbarLiveExecutionProvider>
    <header className="relative z-30 flex h-16 min-w-0 items-center justify-between gap-3 border-b border-border/60 bg-background/90 px-4 backdrop-blur-md transition-colors sm:px-6">
      <div className="flex shrink-0 items-center gap-2.5">
        <button type="button" aria-label={t("brandLabel")} onClick={handleBrandClick} className="shrink-0 rounded-lg outline-none transition-transform duration-150 hover:scale-[1.04] active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-ring">
          <DesktopBrandMark className="h-8 w-8 shrink-0 drop-shadow-none" />
        </button>
        <div className="flex min-w-0 flex-col leading-tight">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-sm font-semibold">{t("brand")}</span>
            <AppVersionBadge />
            <DesktopReleaseNotesDialog />
            <ProjectHomepageLink />
          </div>
          <span className="hidden truncate text-[11px] text-muted-foreground sm:block">Biz Novel Studio</span>
        </div>
      </div>
      <NavbarLiveExecutionTicker />
      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        {props.showGlobalMenu && <GlobalNavigationMenu key={location.pathname} />}
        {!isHome && showWorkspaceToggle ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={useMobileAutoDirectorShell ? AUTO_DIRECTOR_MOBILE_CLASSES.navbarWorkspaceToggle : undefined}
            onClick={() => onWorkspaceNavModeChange?.(workspaceNavMode === "workspace" ? "project" : "workspace")}
          >
            {workspaceNavMode === "workspace" ? t("projectNavigation") : t("writingNavigation")}
          </Button>
        ) : null}
        <LiveExecutionDialog className="lg:hidden" />
        <ThemeToggle />
        <LanguageSelect compact />
        {!demoSession ? (
          <>
            <Button
              type="button"
              size="sm"
              variant={memoryDrawerOpen || location.pathname === "/author-memory" ? "secondary" : "outline"}
              title={t("authorMemoryHint")}
              aria-label={t("authorMemory")}
              className="gap-1.5 whitespace-nowrap"
              onClick={() => setMemoryDrawerOpen(true)}
            >
              <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
              <span className="hidden xl:inline">{t("authorMemory")}</span>
            </Button>
            <AuthorMemoryDrawer open={memoryDrawerOpen} onOpenChange={setMemoryDrawerOpen} />
            <Button
              type="button"
              size="sm"
              variant="outline"
              title={t("modelSettings")}
              aria-label={t("modelSettings")}
              className="gap-1.5 whitespace-nowrap"
              onClick={openModelSettings}
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span className="hidden xl:inline">{t("modelSettings")}</span>
            </Button>
            <div
              title={t("topModelScopeHint")}
              className={useMobileAutoDirectorShell ? AUTO_DIRECTOR_MOBILE_CLASSES.navbarModelSelector : undefined}
            >
              <LLMSelector
                compact
                showBadge={false}
                showHelperText={false}
                showCompactTemperature
              />
            </div>
          </>
        ) : null}
      </div>
    </header>
    <BlgCelebration open={celebrationOpen} onClose={() => setCelebrationOpen(false)} />
    </NavbarLiveExecutionProvider>
  );
}
