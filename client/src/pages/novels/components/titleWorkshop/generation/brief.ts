import type { NovelBasicFormState } from "../../../basicInfo/index.ts";

type BriefForm = Pick<NovelBasicFormState, "title" | "description" | "writingMode" | "narrativePov" | "pacePreference" | "emotionIntensity" | "aiFreedom" | "styleTone">;

// Canonical creative metadata used by the existing generation contract.
const PARAMETER_LABELS = {
  writingMode: { original: "原创", continuation: "续写" },
  narrativePov: { third_person: "第三人称", first_person: "第一人称", mixed: "混合视角" },
  pacePreference: { balanced: "均衡", slow: "慢节奏", fast: "快节奏" },
  emotionIntensity: { medium: "中情绪浓度", low: "低情绪浓度", high: "高情绪浓度" },
  aiFreedom: { medium: "中自由度", low: "低自由度", high: "高自由度" },
} satisfies { [Key in "writingMode" | "narrativePov" | "pacePreference" | "emotionIntensity" | "aiFreedom"]: Record<NovelBasicFormState[Key], string> };

function resolveLabel(labels: Readonly<Record<string, string>>, value: string): string {
  return labels[value] ?? value;
}

export function buildGenerationBrief(basicForm: BriefForm): string {
  const lines = [
    basicForm.description.trim() ? `作品概述：${basicForm.description.trim()}` : "",
    basicForm.title.trim() ? `当前草拟标题：${basicForm.title.trim()}` : "",
    `创作模式：${resolveLabel(PARAMETER_LABELS.writingMode, basicForm.writingMode)}`,
    `叙事视角：${resolveLabel(PARAMETER_LABELS.narrativePov, basicForm.narrativePov)}`,
    `节奏偏好：${resolveLabel(PARAMETER_LABELS.pacePreference, basicForm.pacePreference)}`,
    `情绪浓度：${resolveLabel(PARAMETER_LABELS.emotionIntensity, basicForm.emotionIntensity)}`,
    `AI 自由度：${resolveLabel(PARAMETER_LABELS.aiFreedom, basicForm.aiFreedom)}`,
    basicForm.styleTone.trim() ? `文风关键词：${basicForm.styleTone.trim()}` : "",
  ].filter(Boolean);
  return lines.join("\n");
}
