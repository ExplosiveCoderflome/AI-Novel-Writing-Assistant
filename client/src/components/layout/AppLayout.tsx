import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { matchPath, Outlet, useLocation } from "react-router-dom";
import { getNovelDetail } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import AppRouteFallback from "./AppRouteFallback";
import LLMSelectionBootstrap from "./LLMSelectionBootstrap";
import Navbar from "./Navbar";
import NovelWorkspaceRail from "./NovelWorkspaceRail";
import { shouldMountNovelWorkspaceRail } from "./novelWorkspaceRailPolicy";
import Sidebar from "./Sidebar";

import AutoDirectorPauseNotificationWatcher from "@/components/autoDirector/AutoDirectorPauseNotificationWatcher";
import { TaskRecoveryProvider } from "./TaskRecoveryContext";
import TaskRecoveryDialog from "./TaskRecoveryDialog";
import { useIsMobileViewport } from "./mobile/useIsMobileViewport";
import {
  AUTO_DIRECTOR_MOBILE_CLASSES,
  shouldUseAutoDirectorMobileFullWidthContent,
} from "@/mobile/autoDirector";
import { CreationSetupProvider } from "@/components/onboarding/CreationSetupContext";
import { SettingsModalProvider } from "@/pages/settings/SettingsModalContext";
import { useDemoSession } from "./demo/DemoRuntime";

const MobileTerminal = lazy(() => import("@/mobile/terminal").then(module => ({ default: module.MobileTerminal })));

const SIDEBAR_COLLAPSED_STORAGE_KEY = "ai-novel.sidebar.collapsed";
const WORKSPACE_RAIL_COLLAPSED_STORAGE_KEY = "ai-novel.workspace-rail.collapsed";
const DEFAULT_APP_MAIN_CLASS_NAME = "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable] p-6";
const SPLIT_WORKSPACE_APP_MAIN_CLASS_NAME = "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden [scrollbar-gutter:stable] p-6";
const DIRECTOR_APP_MAIN_CLASS_NAME = "h-full min-h-0 min-w-0 flex-1 overflow-hidden p-6";

function readStoredBoolean(key: string): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

export default function AppLayout() {
  const demoSession = useDemoSession();
  const location = useLocation();
  const isSettingsRoute = location.pathname === "/settings" || location.pathname.startsWith("/settings/");
  const pageTransitionKey = isSettingsRoute ? "/settings" : location.pathname;
  const isManuscriptWorkspace = Boolean(matchPath("/novels/:id/revision", location.pathname) || location.pathname === "/novels/import-manuscript");
  const isSplitWorkspace = location.pathname === "/titles" || location.pathname === "/novels/opening-chat";
  const isDirectorNovel = Boolean(matchPath("/lab/director/:novelId", location.pathname));
  const isDirectorWorkbench = Boolean(
    isDirectorNovel
    || matchPath("/novels/:id/ai-usage", location.pathname),
  );
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => readStoredBoolean(SIDEBAR_COLLAPSED_STORAGE_KEY));
  const [isWorkspaceRailCollapsed, setIsWorkspaceRailCollapsed] = useState(() => readStoredBoolean(WORKSPACE_RAIL_COLLAPSED_STORAGE_KEY));
  const [workspaceNavMode, setWorkspaceNavMode] = useState<"workspace" | "project">("project");
  const isMobileViewport = useIsMobileViewport();
  const isNovelPreview = Boolean(matchPath("/novels/:id/preview", location.pathname));
  // The chapter editor is a focused writing surface: the workspace rail
  // (novel nav + director progress) stays hidden while it is open.
  const isChapterEditor = Boolean(matchPath("/novels/:id/chapters/:chapterId", location.pathname));

  const editNovelMatch = matchPath("/novels/:id/edit", location.pathname);
  const editNovelId = !isMobileViewport && editNovelMatch?.params.id ? editNovelMatch.params.id : "";
  const editNovelDetailQuery = useQuery({
    queryKey: queryKeys.novels.detail(editNovelId),
    queryFn: () => getNovelDetail(editNovelId),
    enabled: Boolean(editNovelId),
  });
  const editNovelDetail = editNovelDetailQuery.data?.data;

  const workspaceRoute = useMemo(() => {
    const editMatch = matchPath("/novels/:id/edit", location.pathname);
    if (editMatch?.params.id) {
      return {
        novelId: editMatch.params.id,
        chapterId: "",
      };
    }
    const chapterMatch = matchPath("/novels/:id/chapters/:chapterId", location.pathname);
    if (chapterMatch?.params.id) {
      return {
        novelId: chapterMatch.params.id,
        chapterId: chapterMatch.params.chapterId ?? "",
      };
    }
    return null;
  }, [location.pathname]);

  const isNovelWorkspace = shouldMountNovelWorkspaceRail({
    hasWorkspaceRoute: Boolean(workspaceRoute?.novelId),
    isEditRoute: Boolean(editNovelMatch?.params.id),
    isDetailResolved: Boolean(editNovelDetail),
    narrativeForm: editNovelDetail?.narrativeForm,
  });


  const useMobileFullWidthContent = useMemo(
    () => shouldUseAutoDirectorMobileFullWidthContent(location.pathname),
    [location.pathname],
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(isSidebarCollapsed));
    } catch {
      // Ignore storage quota / privacy mode errors.
    }
  }, [isSidebarCollapsed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(WORKSPACE_RAIL_COLLAPSED_STORAGE_KEY, String(isWorkspaceRailCollapsed));
    } catch {
      // Ignore storage quota / privacy mode errors.
    }
  }, [isWorkspaceRailCollapsed]);

  useEffect(() => {
    setWorkspaceNavMode(isNovelWorkspace ? "workspace" : "project");
  }, [isNovelWorkspace, location.pathname]);

  if (isMobileViewport) {
    return (
      <SettingsModalProvider>
        <TaskRecoveryProvider>
          <AutoDirectorPauseNotificationWatcher />
          <Suspense fallback={<AppRouteFallback />}><MobileTerminal /></Suspense>
          <TaskRecoveryDialog />
        </TaskRecoveryProvider>
      </SettingsModalProvider>
    );
  }

  if (isNovelPreview) {
    return (
      <SettingsModalProvider>
      <CreationSetupProvider>
        <TaskRecoveryProvider>
          <div className={demoSession ? "h-full overflow-hidden bg-background text-foreground" : "h-[100dvh] overflow-hidden bg-background text-foreground"}>
            <AutoDirectorPauseNotificationWatcher />
            <LLMSelectionBootstrap />
            <Suspense fallback={<AppRouteFallback />}>
              <Outlet />
            </Suspense>
            <TaskRecoveryDialog />
          </div>
        </TaskRecoveryProvider>
      </CreationSetupProvider>
      </SettingsModalProvider>
    );
  }

  return (
    <SettingsModalProvider>
    <CreationSetupProvider>
    <TaskRecoveryProvider>
      <div className={demoSession ? "flex h-full flex-col overflow-hidden bg-background" : "flex h-[100dvh] flex-col overflow-hidden bg-background"}>
        <AutoDirectorPauseNotificationWatcher />
        <LLMSelectionBootstrap />
        <Navbar
          showGlobalMenu={isDirectorWorkbench}
          workspaceNavMode={isNovelWorkspace ? workspaceNavMode : undefined}
          onWorkspaceNavModeChange={isNovelWorkspace ? setWorkspaceNavMode : undefined}
        />
        <div className="flex min-h-0 flex-1">
          {!isDirectorWorkbench && !isChapterEditor && !isManuscriptWorkspace ? <div className={useMobileFullWidthContent ? "hidden md:block" : "shrink-0"}>
            {isNovelWorkspace && workspaceNavMode === "workspace" && workspaceRoute ? (
              <NovelWorkspaceRail
                novelId={workspaceRoute.novelId}
                chapterId={workspaceRoute.chapterId}
                collapsed={isWorkspaceRailCollapsed}
                onToggle={() => setIsWorkspaceRailCollapsed((current) => !current)}
                onSwitchToProjectNav={() => setWorkspaceNavMode("project")}
              />
            ) : (
              <Sidebar
                collapsed={isSidebarCollapsed}
                onToggle={() => setIsSidebarCollapsed((current) => !current)}
              />
            )}
          </div> : null}
          <main className={(isDirectorNovel || isManuscriptWorkspace) ? DIRECTOR_APP_MAIN_CLASS_NAME : isSplitWorkspace ? SPLIT_WORKSPACE_APP_MAIN_CLASS_NAME : useMobileFullWidthContent ? AUTO_DIRECTOR_MOBILE_CLASSES.appMain : DEFAULT_APP_MAIN_CLASS_NAME}>
            <div
              key={pageTransitionKey}
              className={(isDirectorNovel || isManuscriptWorkspace)
                ? "app-page-enter h-full min-h-0 min-w-0 flex-1"
                : isSplitWorkspace
                  ? "app-page-enter flex min-h-full min-w-0 flex-1 flex-col lg:h-full lg:min-h-0"
                  : "app-page-enter flex min-h-full min-w-0 flex-1 flex-col"}
            >
              <Suspense fallback={<AppRouteFallback />}>
                <Outlet />
              </Suspense>
            </div>
          </main>
        </div>
        <TaskRecoveryDialog />
      </div>
    </TaskRecoveryProvider>
    </CreationSetupProvider>
    </SettingsModalProvider>
  );
}
