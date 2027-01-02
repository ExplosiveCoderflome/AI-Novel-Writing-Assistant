import { createContext, useContext } from "react";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";

export const SETTINGS_TAB_IDS = [
  "routing",
  "providers",
  "director",
  "appearance",
  "maintenance",
] as const;

export type SettingsTabId = (typeof SETTINGS_TAB_IDS)[number];

export interface OpenSettingsOptions {
  tab?: SettingsTabId;
  taskType?: ModelRouteTaskType | null;
}

export interface SettingsModalContextValue {
  open: boolean;
  activeTab: SettingsTabId;
  highlightTaskType: ModelRouteTaskType | null;
  openSettings: (options?: OpenSettingsOptions) => void;
  closeSettings: () => void;
  setActiveTab: (tab: SettingsTabId) => void;
  clearHighlightTaskType: () => void;
}

export const SettingsModalContext = createContext<SettingsModalContextValue>({
  open: false,
  activeTab: "routing",
  highlightTaskType: null,
  openSettings: () => undefined,
  closeSettings: () => undefined,
  setActiveTab: () => undefined,
  clearHighlightTaskType: () => undefined,
});

export const InsideSettingsModalContext = createContext(false);

export function useSettingsModal(): SettingsModalContextValue {
  return useContext(SettingsModalContext);
}

export function resolveSettingsTabFromPath(pathname: string): SettingsTabId {
  const normalized = pathname.replace(/\/+$/, "");
  if (normalized === "/settings/models") return "providers";
  if (normalized === "/settings/model-routes") return "routing";
  if (normalized === "/settings/director" || normalized === "/settings/knowledge") return "director";
  if (normalized === "/settings/appearance") return "appearance";
  if (normalized === "/settings/maintenance") return "maintenance";
  return "routing";
}
