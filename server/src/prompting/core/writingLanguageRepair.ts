import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type { PromptRepairPolicy } from "./promptTypes";

/** A standalone JSON repair receives no manuscript context. Carry only the language constraint. */
export function resolveStructuredRepairGuidance(asset: { repairPolicy?: PromptRepairPolicy }, language?: WritingLanguage): string | undefined {
  const languageRule = language === "en"
    ? "Use English for natural-language text that must be reconstructed. Preserve intact values, quoted source text, names, identifiers and enum values exactly."
    : language === "zh-CN" ? "需要补写的自然语言内容使用简体中文。按原样保留完好的字段值、原文引句、专名、标识符和枚举值。" : "";
  return [asset.repairPolicy?.guidance?.trim(), languageRule].filter(Boolean).join("\n") || undefined;
}
