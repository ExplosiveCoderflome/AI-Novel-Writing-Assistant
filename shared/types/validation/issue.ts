import type { ZodIssue } from "zod";
import type { UiMessage } from "../api.js";
import { customIssueUiMessage } from "./customIssue.js";

function issueMessage(issue: ZodIssue): UiMessage {
  if (issue.code === "invalid_value" && issue.path.at(-1) === "writingLanguage"
    && issue.values.length === 2 && issue.values.includes("zh-CN") && issue.values.includes("en")) {
    return {key: "validation:writingLanguage", fallback: "请选择简体中文或英文。"};
  }
  if (issue.code === "custom") return customIssueUiMessage(issue);
  if (issue.code === "invalid_type") {
    // Zod normally omits the rejected input, including when a value was supplied.
    if (Object.hasOwn(issue, "input") && issue.input === undefined) return {key: "validation:required", fallback: "不能为空。"};
    switch (issue.expected) {
      case "string": return {key: "validation:text", fallback: "必须是文本。"};
      case "number": return {key: "validation:number", fallback: "必须是数字。"};
      case "int": return {key: "validation:integer", fallback: "必须是整数。"};
      case "boolean": return {key: "validation:boolean", fallback: "必须是布尔值。"};
      case "array": return {key: "validation:array", fallback: "必须是列表。"};
      case "object": return {key: "validation:object", fallback: "必须是对象。"};
    }
  }
  if (issue.code === "too_small" && typeof issue.minimum === "number" && Number.isFinite(issue.minimum)) {
    const params = {minimum: issue.minimum};
    switch (issue.origin) {
      case "array": return {key: "validation:minItems", params, fallback: `至少需要 ${issue.minimum} 项。`};
      case "string": return issue.minimum === 1
        ? {key: "validation:required", fallback: "不能为空。"}
        : {key: "validation:minString", params, fallback: `至少 ${issue.minimum} 个字符。`};
      case "number": return issue.inclusive === false
        ? {key: "validation:greaterThan", params, fallback: `必须大于 ${issue.minimum}。`}
        : {key: "validation:minNumber", params, fallback: `不能小于 ${issue.minimum}。`};
    }
  }
  if (issue.code === "too_big" && typeof issue.maximum === "number" && Number.isFinite(issue.maximum)) {
    const params = {maximum: issue.maximum};
    switch (issue.origin) {
      case "array": return {key: "validation:maxItems", params, fallback: `最多只能填写 ${issue.maximum} 项。`};
      case "string": return {key: "validation:maxString", params, fallback: `不能超过 ${issue.maximum} 个字符。`};
      case "number": return issue.inclusive === false
        ? {key: "validation:lessThan", params, fallback: `必须小于 ${issue.maximum}。`}
        : {key: "validation:maxNumber", params, fallback: `不能大于 ${issue.maximum}。`};
    }
  }
  return {key: "", fallback: issue.message || "格式不正确。"};
}

/** Keep the stable field path and constraint. Never copy rejected values or arbitrary issue properties. */
export function validationIssueUiMessage(issue: ZodIssue): UiMessage {
  return {...issueMessage(issue), fieldPath: issue.path.map(segment => typeof segment === "number" ? segment : String(segment))};
}
