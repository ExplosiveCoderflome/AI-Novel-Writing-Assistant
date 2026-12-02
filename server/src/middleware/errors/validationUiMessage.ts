import type { ZodIssue } from "zod";
import type { UiMessage } from "@ai-novel/shared/types/api";

/** A presentation projection of validation facts; never include the submitted input. */
export function validationUiMessage(issue: ZodIssue, fallback: string): UiMessage {
  const detail = issue as ZodIssue & Record<string, unknown>;
  const fieldPath = issue.path.map(segment => typeof segment === "number" ? segment : String(segment));
  let key = "";
  let params: UiMessage["params"];
  if (issue.code === "invalid_type") {
    if (detail.input === undefined) key = "validation:required";
    else if (detail.expected === "string") key = "validation:text";
    else if (detail.expected === "number") key = "validation:number";
    else if (detail.expected === "boolean") key = "validation:boolean";
  } else if (issue.code === "too_small" && typeof detail.minimum === "number" && Number.isFinite(detail.minimum)) {
    if (detail.origin === "array") key = "validation:minItems";
    else if (detail.origin === "string") key = detail.minimum === 1 ? "validation:required" : "validation:minString";
    else if (detail.origin === "number") key = "validation:minNumber";
    if (key && key !== "validation:required") params = {minimum: detail.minimum};
  } else if (issue.code === "too_big" && typeof detail.maximum === "number" && Number.isFinite(detail.maximum)) {
    if (detail.origin === "array") key = "validation:maxItems";
    else if (detail.origin === "string") key = "validation:maxString";
    else if (detail.origin === "number") key = "validation:maxNumber";
    if (key) params = {maximum: detail.maximum};
  }
  return {key, ...(params ? {params} : {}), fieldPath, fallback};
}
