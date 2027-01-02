import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  BookOpenText,
  FileText,
  Braces,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Database,
  Globe2,
  House,
  Images,
  ListTodo,
  MessageSquareText,
  MonitorPlay,
  Radar,
  SquareStack,
  ScanSearch,
  Settings2,
  ShieldCheck,
  Sparkles,
  SquarePen,
  Tags,
  UsersRound,
  WandSparkles,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { NavLink } from "react-router-dom";
import { listKnowledgeDocuments } from "@/api/knowledge";
import { queryKeys } from "@/api/queryKeys";
import { getAutoDirectorFollowUpOverview } from "@/api/autoDirectorFollowUps";
import { getTaskOverview } from "@/api/tasks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { VisualAssetLibraryDialog } from "@/components/visualAssets";
import { useSettingsModal } from "@/pages/settings/settingsModalState";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/i18n";
import type { ParseKeys } from "i18next";
import { isDemoRouteAvailable, useDemoSession } from "./demo/DemoRuntime";

interface NavItem {
  to: string;
  label: ParseKeys<"navigation">;
  icon: LucideIcon;
  action?: "visual_asset_library" | "open_settings";
  disabled?: boolean;
}

interface NavGroup {
  title: ParseKeys<"navigation">;
  items: NavItem[];
}

const navGroups: NavGroup[] = [
  {
    title: "creation",
    items: [
      { to: "/", label: "home", icon: House },
      { to: "/help", label: "guide", icon: CircleHelp },
      { to: "/market-radar", label: "marketRadar", icon: Radar },
      { to: "/novels", label: "novels", icon: BookOpenText },
      { to: "/outlines", label: "outlines", icon: FileText },
      { to: "/drama", label: "drama", icon: MonitorPlay, disabled: true },
      { to: "/comic", label: "comic", icon: SquareStack },
      { to: "/novels/opening-chat", label: "openingChat", icon: MessageSquareText },
      { to: "/book-analysis", label: "bookAnalysis", icon: ScanSearch },
    ],
  },
  {
    title: "assets",
    items: [
      { to: "/author-memory", label: "authorMemory", icon: Sparkles },
      { to: "/genres", label: "genres", icon: Tags },
      { to: "/story-modes", label: "storyModes", icon: Workflow },
      { to: "/titles", label: "titles", icon: SquarePen },
      { to: "/knowledge", label: "knowledge", icon: Database },
      { to: "/worlds", label: "worlds", icon: Globe2 },
      { to: "/style-engine", label: "styleEngine", icon: WandSparkles },
      { to: "/anti-ai-rules", label: "antiAiRules", icon: ShieldCheck },
      { to: "/base-characters", label: "characters", icon: UsersRound },
      { to: "#visual-assets", label: "visualAssets", icon: Images, action: "visual_asset_library" },
    ],
  },
  {
    title: "system",
    items: [
      { to: "/tasks", label: "tasks", icon: ListTodo },
      { to: "/auto-director/follow-ups", label: "followUps", icon: Workflow },
      { to: "/prompt-workbench", label: "prompts", icon: Braces },
      { to: "/settings", label: "settings", icon: Settings2, action: "open_settings" },
    ],
  },
];

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

export function ProjectNavigation({ collapsed = false, className, onNavigate, onOpenVisualAssets }: {
  collapsed?: boolean;
  className: string;
  onNavigate?: () => void;
  onOpenVisualAssets: () => void;
}) {
  const { t } = useTranslation(["navigation", "common"]);
  const { open: settingsOpen, openSettings } = useSettingsModal();
  const [badgeQueriesEnabled, setBadgeQueriesEnabled] = useState(false);
  const demoSession = useDemoSession();

  useEffect(() => {
    const timer = window.setTimeout(() => setBadgeQueriesEnabled(true), 500);
    return () => window.clearTimeout(timer);
  }, []);

  const taskQuery = useQuery({
    queryKey: queryKeys.tasks.overview,
    queryFn: getTaskOverview,
    enabled: badgeQueriesEnabled,
    staleTime: 30_000,
    refetchInterval: (query) => {
      const overview = query.state.data?.data;
      return (overview?.queuedCount ?? 0) > 0 || (overview?.runningCount ?? 0) > 0 ? 4000 : false;
    },
  });

  const knowledgeQuery = useQuery({
    queryKey: queryKeys.knowledge.documents("sidebar"),
    queryFn: () => listKnowledgeDocuments(),
    enabled: badgeQueriesEnabled && !demoSession,
    staleTime: 30_000,
  });

  const autoDirectorFollowUpQuery = useQuery({
    queryKey: queryKeys.autoDirectorFollowUps.overview,
    queryFn: getAutoDirectorFollowUpOverview,
    enabled: badgeQueriesEnabled && !demoSession,
    refetchInterval: (query) => {
      const totalCount = query.state.data?.data?.totalCount ?? 0;
      return totalCount > 0 ? 4000 : false;
    },
  });

  const failedTaskCount = taskQuery.data?.data?.failedCount ?? 0;
  const autoDirectorFollowUpCount = autoDirectorFollowUpQuery.data?.data?.totalCount ?? 0;
  const knowledgeDocuments = knowledgeQuery.data?.data ?? [];
  const failedIndexCount = knowledgeDocuments.filter((item) => item.latestIndexStatus === "failed").length;

  const renderBadge = (to: string) => {
    if (to === "/comic") {
      if (collapsed) {
        return null;
      }
      return (
        <Badge
          variant="outline"
          className="ml-auto h-5 border-amber-300 bg-amber-50 px-1.5 text-[10px] font-medium text-amber-700"
          title={t("comicBeta")}
        >
          Beta
        </Badge>
      );
    }

    if (to === "/tasks") {
      if (failedTaskCount <= 0) {
        return null;
      }
      return (
        <div className={cn("flex items-center gap-1", collapsed ? "absolute right-1 top-1" : "ml-auto")}>
          <Badge
            variant="destructive"
            className={cn("h-5 px-1.5 text-[10px]", collapsed && "h-4 min-w-4 px-1 text-[9px]")}
          >
            {collapsed ? failedTaskCount : `F${failedTaskCount}`}
          </Badge>
        </div>
      );
    }

    if (to === "/auto-director/follow-ups" && autoDirectorFollowUpCount > 0) {
      return (
        <Badge
          variant="destructive"
          className={cn(
            "h-5 px-1.5 text-[10px]",
            collapsed ? "absolute right-1 top-1 h-4 min-w-4 px-1 text-[9px]" : "ml-auto",
          )}
        >
          {autoDirectorFollowUpCount}
        </Badge>
      );
    }

    if (to === "/knowledge" && failedIndexCount > 0) {
      return (
        <Badge
          variant="destructive"
          className={cn(
            "h-5 px-1.5 text-[10px]",
            collapsed ? "absolute right-1 top-1 h-4 min-w-4 px-1 text-[9px]" : "ml-auto",
          )}
        >
          {collapsed ? failedIndexCount : `F${failedIndexCount}`}
        </Badge>
      );
    }

    return null;
  };

  return (
      <nav aria-label={t("globalMenu")} className={className}>
        {navGroups.map((group) => (
          <div key={group.title} className="space-y-1">
            {!collapsed ? (
              <div className="px-2 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/75">
                {t(group.title)}
              </div>
            ) : (
              <div className="mx-auto h-px w-8 bg-border/60" />
            )}

            {group.items.map((item) => {
              if (demoSession && (item.to === "/" || !isDemoRouteAvailable(item.to) || item.action === "visual_asset_library")) return null;
              const Icon = item.icon;
              const isNovelEntry = item.to === "/novels";

              if (item.action === "open_settings") {
                return (
                  <button
                    key={item.to}
                    type="button"
                    title={collapsed ? t(item.label) : undefined}
                    className={cn(
                      "relative flex w-full items-center rounded-md text-sm transition-colors",
                      settingsOpen
                        ? "bg-accent/90 font-semibold text-accent-foreground"
                        : "text-foreground/85 hover:bg-accent/70 hover:text-accent-foreground",
                      collapsed ? "justify-center px-2 py-2.5" : "py-2 pl-4 pr-2",
                    )}
                    onClick={() => {
                      onNavigate?.();
                      openSettings();
                    }}
                  >
                    <Icon className={cn("h-[18px] w-[18px] shrink-0", collapsed ? "mx-auto" : "mr-3", settingsOpen ? "text-foreground" : "text-muted-foreground")} />
                    {!collapsed ? <span className="truncate">{t(item.label)}</span> : null}
                  </button>
                );
              }

              if (item.action === "visual_asset_library") {
                return (
                  <button
                    key={item.to}
                    type="button"
                    title={collapsed ? t(item.label) : undefined}
                    className={cn(
                      "relative flex w-full items-center rounded-md text-sm text-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
                      collapsed ? "justify-center px-2 py-2.5" : "py-2 pl-4 pr-2",
                    )}
                    onClick={onOpenVisualAssets}
                  >
                    <Icon className={cn("h-[18px] w-[18px] shrink-0", collapsed ? "mx-auto" : "mr-3")} />
                    {!collapsed ? <span className="truncate">{t(item.label)}</span> : null}
                  </button>
                );
              }

              if (item.disabled) {
                return (
                  <div
                    key={item.to}
                    title={collapsed ? t(item.label) : t("common:comingSoon")}
                    className={cn(
                      "relative flex cursor-not-allowed items-center rounded-md text-sm opacity-40",
                      collapsed ? "justify-center px-2 py-2.5" : "py-2 pl-4 pr-2",
                    )}
                  >
                    <Icon className={cn("h-[18px] w-[18px] shrink-0", collapsed ? "mx-auto" : "mr-3")} />
                    {!collapsed ? (
                      <span className="truncate">{t(item.label)}</span>
                    ) : null}
                    {!collapsed ? (
                      <span className="ml-auto text-[10px] text-muted-foreground/60">{t("common:comingSoon")}</span>
                    ) : null}
                  </div>
                );
              }

              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/novels" || item.to === "/"}
                  title={collapsed ? t(item.label) : undefined}
                  onClick={onNavigate}
                  className="block rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {({ isActive }) => (
                    <div
                      className={cn(
                        "group relative flex items-center rounded-md text-sm transition-all duration-150 ease-out",
                        collapsed ? "justify-center px-2 py-2.5" : "py-2 pl-4 pr-2",
                        isActive
                          ? "bg-accent/90 font-semibold text-accent-foreground"
                          : "text-foreground/85 hover:bg-accent/70 hover:text-accent-foreground",
                        isNovelEntry && !collapsed && isActive && "ring-1 ring-primary/20",
                      )}
                    >
                      <span
                        className={cn(
                          "absolute left-1 top-1/2 h-5 w-1 -translate-y-1/2 rounded-full bg-primary transition-all duration-200 ease-out",
                          isActive ? "scale-y-100 opacity-100" : "scale-y-0 opacity-0",
                          collapsed && "left-0.5 h-6",
                        )}
                      />

                      <Icon
                        className={cn(
                          "h-[18px] w-[18px] shrink-0 transition-transform duration-150 group-hover:scale-105",
                          collapsed ? "mx-auto" : "mr-3",
                          isNovelEntry ? "text-primary" : isActive ? "text-foreground" : "text-muted-foreground group-hover:text-foreground",
                        )}
                      />

                      {!collapsed ? (
                        <span className={cn("truncate", isNovelEntry && "font-semibold")}>
                          {t(item.label)}
                        </span>
                      ) : null}

                      {renderBadge(item.to)}
                    </div>
                  )}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>
  );
}

export default function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const { t } = useTranslation(["navigation", "common"]);
  const [visualAssetLibraryOpen, setVisualAssetLibraryOpen] = useState(false);
  return (
    <aside className={cn(
      "flex h-full min-h-0 flex-col border-r border-border/60 bg-muted/15 p-3 transition-[width] duration-200 ease-out",
      collapsed ? "w-[72px]" : "w-64",
    )}>
      <div className={cn("mb-4 flex items-center", collapsed ? "justify-center" : "justify-end")}>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground"
          onClick={onToggle} aria-label={t(collapsed ? "expand" : "collapse")} title={t(collapsed ? "expand" : "collapse")}>
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </Button>
      </div>
      <ProjectNavigation collapsed={collapsed} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pr-1"
        onOpenVisualAssets={() => setVisualAssetLibraryOpen(true)} />
      <VisualAssetLibraryDialog open={visualAssetLibraryOpen} onOpenChange={setVisualAssetLibraryOpen} />
    </aside>
  );
}
