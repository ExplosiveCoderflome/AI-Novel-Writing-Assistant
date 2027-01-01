import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import { SystemSettingsDialog } from "./SystemSettingsDialog";
import {
  InsideSettingsModalContext,
  SETTINGS_TAB_IDS,
  SettingsModalContext,
  resolveSettingsTabFromPath,
  useSettingsModal,
  type OpenSettingsOptions,
  type SettingsModalContextValue,
  type SettingsTabId,
} from "./settingsModalState";

export {
  InsideSettingsModalContext,
  SETTINGS_TAB_IDS,
  resolveSettingsTabFromPath,
  useSettingsModal,
  type OpenSettingsOptions,
  type SettingsTabId,
};

export function SettingsModalProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTabState] = useState<SettingsTabId>("routing");
  const [highlightTaskType, setHighlightTaskType] = useState<ModelRouteTaskType | null>(null);

  const openSettings = useCallback((options?: OpenSettingsOptions) => {
    if (options?.tab) {
      setActiveTabState(options.tab);
    }
    setHighlightTaskType(options?.taskType ?? null);
    setOpen(true);
  }, []);

  const closeSettings = useCallback(() => {
    setOpen(false);
    setHighlightTaskType(null);
  }, []);

  const setActiveTab = useCallback((tab: SettingsTabId) => {
    setActiveTabState(tab);
    if (tab !== "routing") {
      setHighlightTaskType(null);
    }
  }, []);

  const clearHighlightTaskType = useCallback(() => {
    setHighlightTaskType(null);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === ",") {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const value = useMemo<SettingsModalContextValue>(() => ({
    open,
    activeTab,
    highlightTaskType,
    openSettings,
    closeSettings,
    setActiveTab,
    clearHighlightTaskType,
  }), [activeTab, clearHighlightTaskType, closeSettings, highlightTaskType, open, openSettings, setActiveTab]);

  return (
    <SettingsModalContext.Provider value={value}>
      {children}
      <SystemSettingsDialog />
    </SettingsModalContext.Provider>
  );
}
