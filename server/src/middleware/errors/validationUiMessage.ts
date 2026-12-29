import type { ZodIssue } from "zod";
import { validationIssueUiMessage } from "@ai-novel/shared/types/validation/index";

const VALIDATION_FIELD_LABELS: Record<string, string> = {
  search: "搜索关键词", penName: "笔名", defaultChapterLength: "每章字数",
  estimatedChapterCount: "预计章节数", resourceReadyScore: "资源自评",
  writingLanguage: "创作语言",
  id: "项目 ID",
  field: "字段",
  provider: "模型提供商",
  model: "模型",
  temperature: "温度",
  storyInput: "故事想法输入",
  expansion: "故事引擎原型",
  decomposition: "推进与兑现摘要",
  constraints: "叙事规则",
  lockedFields: "锁定字段",
  state: "故事状态",
  expanded_premise: "扩展前提",
  protagonist_core: "主角核心",
  conflict_engine: "冲突引擎",
  conflict_layers: "冲突层",
  external: "外部压迫",
  internal: "内部崩塌",
  relational: "关系压力",
  mystery_box: "核心未知",
  emotional_line: "情绪线",
  setpiece_seeds: "高张力场面种子",
  tone_reference: "氛围参考",
  selling_point: "卖点",
  core_conflict: "核心冲突",
  main_hook: "主钩子",
  progression_loop: "推进循环",
  growth_path: "成长路径",
  major_payoffs: "关键兑现点",
  ending_flavor: "结局风味",
  currentPhase: "当前阶段",
  progress: "进度",
  protagonistState: "主角当前处境",
};

function formatValidationPath(path: PropertyKey[]): string {
  return path
    .map((segment) => {
      if (typeof segment === "number") {
        return `第 ${segment + 1} 项`;
      }
      if (typeof segment === "symbol") {
        return segment.toString();
      }
      return VALIDATION_FIELD_LABELS[segment] ?? segment;
    })
    .filter(Boolean)
    .join(" / ");
}

/** Legacy HTTP clients read the combined path and message without a translation catalog. */
export function validationUiMessage(issue: ZodIssue) {
  const detail = validationIssueUiMessage(issue);
  const message = detail.fallback ?? issue.message;
  const path = formatValidationPath(issue.path);
  return {...detail, fallback: path ? `${path}：${message}` : message};
}
