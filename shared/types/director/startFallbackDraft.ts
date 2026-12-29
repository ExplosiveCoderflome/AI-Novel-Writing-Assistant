import type { WritingLanguage } from "../novel.js";
import type { DirectorStartSetupSummary } from "./workspace.js";

const ZH_AI_FREEDOM_LABELS = { low: "低（严格遵循设定）", medium: "中（平衡发挥）", high: "高（自由发挥）" } as const;
const EN_AI_FREEDOM_LABELS = { low: "low (strict)", medium: "medium (balanced)", high: "high (flexible)" } as const;
const ZH_POV_LABELS = { first_person: "第一人称", third_person: "第三人称", mixed: "混合视角" } as const;
const EN_POV_LABELS = { first_person: "first-person", third_person: "third-person", mixed: "mixed POV" } as const;
const ZH_PACE_LABELS = { slow: "慢热铺陈", balanced: "节奏均衡", fast: "快节奏推进" } as const;
const EN_PACE_LABELS = { slow: "slow-burn", balanced: "balanced", fast: "fast-paced" } as const;
const ZH_EMOTION_LABELS = { low: "克制内敛", medium: "中等浓度", high: "高情绪张力" } as const;
const EN_EMOTION_LABELS = { low: "restrained", medium: "moderate", high: "high-intensity" } as const;

/**
 * Pure, deterministic fallback story-direction draft builder for Director V2 start screen (#641).
 *
 * Used strictly in-memory when `Novel.description` is blank and no `launchInput.storyInput` /
 * `storyMacroPlan.storyInput` exists yet. Never writes back to `Novel.description`.
 */
export function buildDirectorStartFallbackStoryDraft(input: {
  title?: string | null;
  writingLanguage?: WritingLanguage;
  setupSummary: DirectorStartSetupSummary;
}): string {
  const s = input.setupSummary;
  const title = input.title?.trim() ?? "";
  const isEn = input.writingLanguage === "en";

  if (isEn) {
    const parts: string[] = [];
    const modes = [s.primaryStoryModeName, s.secondaryStoryModeName].filter(Boolean).join(" + ");
    if (title || s.genreName || modes) {
      const opening = title ? `Plan "${title}"` : "Plan this story";
      const genrePart = s.genreName ? ` in the ${s.genreName} genre` : "";
      const modePart = modes ? `, driven by ${modes}` : "";
      parts.push(`${opening}${genrePart}${modePart}.`);
    }
    if (s.writingMode === "continuation") {
      parts.push(
        s.continuationSourceLabel
          ? `Continuation mode based on: ${s.continuationSourceLabel}.`
          : "Continuation mode following the existing source material.",
      );
    }
    if (s.targetAudience?.trim()) parts.push(`Target audience: ${s.targetAudience.trim()}.`);
    if (s.bookSellingPoint?.trim()) parts.push(`Core hook / selling point: ${s.bookSellingPoint.trim()}.`);
    if (s.competingFeel?.trim()) parts.push(`Reader experience / contrast: ${s.competingFeel.trim()}.`);
    if (s.first30ChapterPromise?.trim()) parts.push(`First 30 chapters promise: ${s.first30ChapterPromise.trim()}.`);
    const toneParts = [
      s.styleTone?.trim() ? `tone ${s.styleTone.trim()}` : "",
      s.emotionIntensity ? `emotion intensity ${EN_EMOTION_LABELS[s.emotionIntensity]}` : "",
      s.narrativePov ? EN_POV_LABELS[s.narrativePov] : "",
      s.pacePreference ? EN_PACE_LABELS[s.pacePreference] : "",
    ].filter(Boolean);
    if (toneParts.length > 0) parts.push(`Writing feel: ${toneParts.join(", ")}.`);
    if (s.aiFreedom) parts.push(`AI freedom: ${EN_AI_FREEDOM_LABELS[s.aiFreedom]}.`);
    return parts.join("\n");
  }

  const parts: string[] = [];
  const modes = [s.primaryStoryModeName, s.secondaryStoryModeName].filter(Boolean).join(" + ");
  if (title || s.genreName || modes) {
    const opening = title ? `围绕《${title}》` : "围绕本作";
    const genrePart = s.genreName ? `以「${s.genreName}」为题材基底` : "";
    const modePart = modes ? `采用「${modes}」推进模式` : "";
    const body = [genrePart, modePart].filter(Boolean).join("，");
    parts.push(body ? `${opening}，${body}展开长篇故事。` : `${opening}展开长篇故事。`);
  }
  if (s.writingMode === "continuation") {
    parts.push(
      s.continuationSourceLabel
        ? `本书为续写模式，续写来源：${s.continuationSourceLabel}。`
        : "本书为续写模式，承接既有设定与前情推进。",
    );
  }
  if (s.targetAudience?.trim()) parts.push(`目标读者：${s.targetAudience.trim()}。`);
  if (s.bookSellingPoint?.trim()) parts.push(`核心卖点：${s.bookSellingPoint.trim()}。`);
  if (s.competingFeel?.trim()) parts.push(`竞品反差与阅读体感：${s.competingFeel.trim()}。`);
  if (s.first30ChapterPromise?.trim()) parts.push(`前 30 章承诺：${s.first30ChapterPromise.trim()}。`);
  const toneParts = [
    s.styleTone?.trim() ? `风格「${s.styleTone.trim()}」` : "",
    s.emotionIntensity ? `情绪${ZH_EMOTION_LABELS[s.emotionIntensity]}` : "",
    s.narrativePov ? ZH_POV_LABELS[s.narrativePov] : "",
    s.pacePreference ? ZH_PACE_LABELS[s.pacePreference] : "",
  ].filter(Boolean);
  if (toneParts.length > 0) parts.push(`写法倾向：${toneParts.join("，")}。`);
  if (s.aiFreedom) parts.push(`AI 发挥自由度：${ZH_AI_FREEDOM_LABELS[s.aiFreedom]}。`);
  return parts.join("\n");
}
