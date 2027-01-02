import { i18n } from "../../../i18n/index.ts";

export type MobilePrimaryNavKey = "home" | "novels" | "creation" | "tasks" | "more";

export interface MobileNavItem {
  key: string;
  label: string;
  to: string;
  group: MobilePrimaryNavKey;
}

export interface MobileNavGroup {
  key: "creative" | "assets" | "system";
  title: string;
  items: MobileNavItem[];
}

export interface MobileRoutePattern {
  key: string;
  pattern: RegExp;
  title: string;
  group: MobilePrimaryNavKey;
}

export const MOBILE_ROUTE_PATTERNS: MobileRoutePattern[] = [
  { key: "home", pattern: /^\/$/, title: "首页", group: "home" },
  { key: "help", pattern: /^\/help\/?$/, title: "创作向导", group: "more" },
  { key: "novels", pattern: /^\/novels\/?$/, title: "小说", group: "novels" },
  { key: "novel-create", pattern: /^\/novels\/create\/?$/, title: "创建小说", group: "novels" },
  { key: "novel-preview", pattern: /^\/novels\/[^/]+\/preview\/?$/, title: "小说预览", group: "novels" },
  { key: "novel-edit", pattern: /^\/novels\/[^/]+\/edit\/?$/, title: "小说工作区", group: "novels" },
  { key: "chapter-edit", pattern: /^\/novels\/[^/]+\/chapters\/[^/]+\/?$/, title: "章节正文", group: "novels" },
  { key: "drama", pattern: /^\/drama\/?$/, title: "短剧", group: "creation" },
  { key: "opening-chat", pattern: /^\/novels\/opening-chat\/?$/, title: "AI 对话开书", group: "creation" },
  { key: "creative-hub", pattern: /^\/creative-hub\/?$/, title: "创作中枢", group: "creation" },
  { key: "chat-legacy", pattern: /^\/chat-legacy\/?$/, title: "旧版聊天", group: "creation" },
  { key: "book-analysis", pattern: /^\/book-analysis\/?$/, title: "拆书", group: "creation" },
  { key: "market-radar", pattern: /^\/market-radar\/?$/, title: "热门题材雷达", group: "creation" },
  { key: "tasks", pattern: /^\/tasks\/?$/, title: "任务", group: "tasks" },
  { key: "auto-director-follow-ups", pattern: /^\/auto-director\/follow-ups\/?$/, title: "导演跟进", group: "tasks" },
  { key: "author-memory", pattern: /^\/author-memory\/?$/, title: "个人创作记忆", group: "more" },
  { key: "knowledge", pattern: /^\/knowledge\/?$/, title: "知识库", group: "more" },
  { key: "genres", pattern: /^\/genres\/?$/, title: "题材基底", group: "more" },
  { key: "story-modes", pattern: /^\/story-modes\/?$/, title: "推进模式", group: "more" },
  { key: "titles", pattern: /^\/titles\/?$/, title: "标题工坊", group: "more" },
  { key: "prompt-workbench", pattern: /^\/prompt-workbench\/?$/, title: "提示词管理", group: "more" },
  { key: "settings-models", pattern: /^\/settings\/models\/?$/, title: "模型与厂商", group: "more" },
  { key: "model-routes", pattern: /^\/settings\/model-routes\/?$/, title: "模型路由管理", group: "more" },
  { key: "settings-director", pattern: /^\/settings\/director\/?$/, title: "自动导演设置", group: "more" },
  { key: "settings-knowledge", pattern: /^\/settings\/knowledge\/?$/, title: "知识库与写法", group: "more" },
  { key: "settings-maintenance", pattern: /^\/settings\/maintenance\/?$/, title: "桌面与维护", group: "more" },
  { key: "settings", pattern: /^\/settings\/?$/, title: "系统设置", group: "more" },
  { key: "worlds", pattern: /^\/worlds\/?$/, title: "世界样本库", group: "more" },
  { key: "world-generator", pattern: /^\/worlds\/generator\/?$/, title: "创建世界样本", group: "more" },
  { key: "world-workspace", pattern: /^\/worlds\/[^/]+\/workspace\/?$/, title: "世界手册", group: "more" },
  { key: "style-engine", pattern: /^\/style-engine\/?$/, title: "写法引擎", group: "more" },
  { key: "anti-ai-rules", pattern: /^\/anti-ai-rules\/?$/, title: "反 AI 规则", group: "more" },
  { key: "base-characters", pattern: /^\/base-characters\/?$/, title: "基础角色", group: "more" },
];

const primaryNavItems: MobileNavItem[] = [
  { key: "home", label: "首页", to: "/", group: "home" },
  { key: "novels", label: "小说", to: "/novels", group: "novels" },
  { key: "creation", label: "创作", to: "/novels/opening-chat", group: "creation" },
  { key: "tasks", label: "任务", to: "/tasks", group: "more" },
  { key: "more", label: "更多", to: "", group: "more" },
];

const moreNavGroups: MobileNavGroup[] = [
  {
    key: "creative",
    title: "创作辅助",
    items: [
      { key: "help", label: "创作向导", to: "/help", group: "more" },
      { key: "drama", label: "短剧工作台", to: "/drama", group: "creation" },
      { key: "book-analysis", label: "拆书", to: "/book-analysis", group: "creation" },
      { key: "market-radar", label: "热门题材雷达", to: "/market-radar", group: "creation" },
      { key: "chat-legacy", label: "旧版聊天", to: "/chat-legacy", group: "creation" },
    ],
  },
  {
    key: "assets",
    title: "资产库",
    items: [
      { key: "author-memory", label: "个人创作记忆", to: "/author-memory", group: "more" },
      { key: "knowledge", label: "知识库", to: "/knowledge", group: "more" },
      { key: "genres", label: "题材基底", to: "/genres", group: "more" },
      { key: "story-modes", label: "推进模式", to: "/story-modes", group: "more" },
      { key: "titles", label: "标题工坊", to: "/titles", group: "more" },
      { key: "style-engine", label: "写法引擎", to: "/style-engine", group: "more" },
      { key: "anti-ai-rules", label: "反 AI 规则", to: "/anti-ai-rules", group: "more" },
      { key: "base-characters", label: "基础角色", to: "/base-characters", group: "more" },
    ],
  },
  {
    key: "system",
    title: "世界与系统",
    items: [
      { key: "tasks", label: "运行记录", to: "/tasks", group: "more" },
      { key: "auto-director-follow-ups", label: "导演跟进", to: "/auto-director/follow-ups", group: "more" },
      { key: "worlds", label: "世界样本库", to: "/worlds", group: "more" },
      { key: "world-generator", label: "创建世界样本", to: "/worlds/generator", group: "more" },
      { key: "prompt-workbench", label: "提示词管理", to: "/prompt-workbench", group: "more" },
      { key: "settings", label: "系统设置", to: "/settings", group: "more" },
    ],
  },
];

export function getMobilePrimaryNavItems(): MobileNavItem[] {
  return primaryNavItems.map(item => ({ ...item, label: i18n.t(`completion.mobile.routes.${item.key}`, { ns: "layout", defaultValue: item.label }) }));
}

export function getMobileMoreNavGroups(): MobileNavGroup[] {
  return moreNavGroups.map(group => ({ ...group, title: i18n.t(`completion.mobile.groups.${group.key}`, { ns: "layout" }), items: group.items.map(item => ({ ...item, label: i18n.t(`completion.mobile.routes.${item.key}`, { ns: "layout", defaultValue: item.label }) })) }));
}

export function getMobileRoutePattern(pathname: string): MobileRoutePattern | undefined {
  return MOBILE_ROUTE_PATTERNS.find((route) => route.pattern.test(pathname));
}

export function getMobilePageTitle(pathname: string): string {
  const route = getMobileRoutePattern(pathname);
  return route ? i18n.t(`completion.mobile.routes.${route.key}`, { ns: "layout", defaultValue: route.title }) : i18n.t("completion.mobile.moreTitle", { ns: "layout" });
}

export function getMobileNavGroupForPath(pathname: string): MobilePrimaryNavKey {
  return getMobileRoutePattern(pathname)?.group ?? "more";
}

export function getMobileRouteClassName(pathname: string): string {
  return `mobile-route-${getMobileRoutePattern(pathname)?.key ?? "more"}`;
}
