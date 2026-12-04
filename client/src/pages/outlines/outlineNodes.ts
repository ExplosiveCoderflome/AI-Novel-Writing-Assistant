import { getVolumeBeatRoleLabel } from "@ai-novel/shared/types/volumeBeatSlots";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";

export type OutlineNode = OutlineDocument["story"]
  | OutlineDocument["volumes"][number]
  | OutlineDocument["chapters"][number]
  | OutlineDocument["characters"][number]
  | OutlineDocument["payoffs"][number]
  | OutlineDocument["facts"][number];

export const outlineFieldLabels: Record<string, string> = {
  beats: "卷内节奏", beatKey: "所属节奏段", chapterSpanHint: "卷内章序", mustDeliver: "必须兑现", key: "节奏职能", label: "职能名称",
  title: "标题",
  name: "姓名",
  premise: "故事想法",
  synopsis: "故事梗概",
  theme: "主题",
  tone: "基调",
  endingDirection: "结局方向",
  targetAudience: "目标读者",
  genre: "题材",
  notes: "创作备注",
  summary: "概要",
  promise: "核心承诺",
  pressure: "主要压力",
  protagonistChange: "主角变化",
  climax: "高潮",
  endingHook: "结尾钩子",
  purpose: "章节目的",
  conflict: "主要冲突",
  emotionalBeat: "情绪与信息推进",
  role: "身份与故事作用",
  goal: "目标",
  motivation: "动机",
  secret: "秘密",
  arcDirection: "人物变化方向",
  content: "内容",
  kind: "类型",
  setupDescription: "埋设说明",
  payoffDescription: "回收说明",
  category: "类别",
  scope: "适用范围",
  immutable: "不可违背",
  planningDepth: "规划深度",
  volumeNodeId: "所属卷",
  parent: "父级节点",
  order: "排列顺序",
  chapterNodeIds: "包含章节",
  chapterRefs: "章节引用",
  characterNodeIds: "关联人物",
  payoffNodeIds: "关联伏笔",
  appearanceNodeIds: "计划出场位置",
  setupChapterNodeIds: "计划埋设章节",
  payoffChapterNodeIds: "计划回收章节",
  relatedNodeIds: "关联节点",
};

/** Works in the desktop app and on LAN HTTP where randomUUID may be unavailable. */
export function createOutlineId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function getOutlineNodes(document: OutlineDocument): OutlineNode[] {
  return [
    document.story,
    ...document.volumes,
    ...document.chapters,
    ...document.characters,
    ...document.payoffs,
    ...document.facts,
  ];
}

export function getOutlineNodeTitle(node: OutlineNode | null | undefined): string {
  if (!node) return "未命名节点";
  return ("title" in node ? node.title : node.name) || "未命名节点";
}

export function findOutlineNode(document: OutlineDocument, nodeId: string): OutlineNode | undefined {
  return getOutlineNodes(document).find(node => node.nodeId === nodeId);
}

export function findOutlineNodeTitle(document: OutlineDocument, nodeId: string): string {
  const node = findOutlineNode(document, nodeId);
  return node ? getOutlineNodeTitle(node) : "（已删除的节点）";
}

/** Resolve references against the version being displayed, never the current draft. */
export interface OutlineValuePresentation {
  none?: string; deleted?: string; yes?: string; no?: string;
  listSeparator?: string; fieldSeparator?: string; objectSeparator?: string;
  fieldLabels?: Record<string, string>; valueLabels?: Record<string, string>;
  typeLabel?: string; nodeLabel?: string;
  nodeTitle?: (document: OutlineDocument, id: string) => string;
  beatRole?: (value: string) => string;
}
export function formatOutlineValue(value: unknown, field = "", document?: OutlineDocument, titles: Record<string, string> = {}, display: OutlineValuePresentation = {}): string {
  if (value === undefined || value === null || value === "") return display.none ?? "无";
  if (Array.isArray(value)) {
    if (!value.length) return display.none ?? "无";
    return value.map(item => formatOutlineValue(item, field, document, titles, display)).join(display.listSeparator ?? "、");
  }
  if (typeof value === "string") {
    if (field === "beatKey" || field === "key") return display.beatRole ? display.beatRole(value) : getVolumeBeatRoleLabel(value, value);
    if (/NodeIds?$/.test(field)) return titles[value] ?? (document ? display.nodeTitle ? display.nodeTitle(document, value) : findOutlineNodeTitle(document, value) : display.deleted ?? "（已删除的节点）");
    const labels: Record<string, string> = { rough: "粗纲", detailed: "细纲", story: "全书", volume: "卷", chapter: "章节", character: "人物", payoff: "伏笔", fact: "固定设定", other: "其他", hook: "钩子", foreshadowing: "伏笔", promise: "承诺", mystery: "悬念" };
    return ["planningDepth", "kind", "category", "type"].includes(field) ? (display.valueLabels ?? labels)[value] ?? value : value;
  }
  if (typeof value === "boolean") return value ? display.yes ?? "是" : display.no ?? "否";
  if (typeof value === "object") return Object.entries(value as Record<string, unknown>).map(([key, item]) => `${(display.fieldLabels ?? outlineFieldLabels)[key] ?? (key === "type" ? display.typeLabel ?? "类型" : key === "nodeId" ? display.nodeLabel ?? "节点" : key)}${display.fieldSeparator ?? "："}${formatOutlineValue(item, key === "nodeId" ? "relatedNodeIds" : key, document, titles, display)}`).join(display.objectSeparator ?? "；");
  return String(value);
}

/** Only known schema terms / proposal IDs are translated; prose stays untouched. */
export function localizeOutlineText(text: string, operationTitles: Record<string, string> = {}, display: {fieldLabels?: Record<string,string>; immutableTrue?: string; immutableFalse?: string; operation?: string} = {}): string {
  let result = text.replace(/\bimmutable\s*=\s*(true|false)\b/g, (_, value: string) => value === "true" ? display.immutableTrue ?? "不可违背的设定" : display.immutableFalse ?? "可调整的设定");
  for (const [id, title] of Object.entries(operationTitles).sort((a, b) => b[0].length - a[0].length)) {
    result = result.replaceAll(id, title);
  }
  return result.replace(/\b[A-Za-z][A-Za-z0-9]*\b/g, word => (display.fieldLabels ?? outlineFieldLabels)[word] ?? word)
    .replace(/\bop-[A-Za-z0-9_-]+\b/g, display.operation ?? "相关修改");
}
