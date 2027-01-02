import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  BOOK_OPENING_TRIAL_LIMITS,
  type BookOpeningTrialPacing,
  type BookOpeningTrialPov,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import type { PromptAsset } from "../../../core/promptTypes";

export const bookOpeningTrialSceneOutputSchema = z.object({
  prose: z.string().trim().min(1).max(BOOK_OPENING_TRIAL_LIMITS.prose),
  sceneTitle: z.string().trim().min(1).max(BOOK_OPENING_TRIAL_LIMITS.sceneTitle),
  voiceSummary: z.string().trim().min(1).max(BOOK_OPENING_TRIAL_LIMITS.voiceSummary),
  pacingSummary: z.string().trim().min(1).max(BOOK_OPENING_TRIAL_LIMITS.pacingSummary),
  directionNote: z.string().trim().min(1).max(BOOK_OPENING_TRIAL_LIMITS.directionNote),
});

export type BookOpeningTrialSceneRawOutput = z.infer<typeof bookOpeningTrialSceneOutputSchema>;

export interface BookOpeningTrialScenePromptInput {
  briefText: string;
  authorMemoryText?: string;
  scenePrompt?: string;
  pov: BookOpeningTrialPov;
  pacing: BookOpeningTrialPacing;
  toneNote?: string;
  targetWords: number;
  previousTrialSummaries?: string[];
}

function describePov(pov: BookOpeningTrialPov, isEn: boolean): string {
  if (isEn) {
    if (pov === "first_person") return "First-person POV (intimate \"I\" voice, immediate sensory/inner filter)";
    if (pov === "third_omniscient") return "Third-person omniscient POV (wider narrative lens, brief access to multiple characters' reactions)";
    return "Close third-person limited POV (anchored tightly to the protagonist's perception)";
  }
  if (pov === "first_person") return "第一人称视角（「我」的贴身观察与心理滤镜，强代入感）";
  if (pov === "third_omniscient") return "第三人称全知视角（镜头略宽，可自然点出多方反应与局势全貌）";
  return "第三人称限知视角（紧贴主角感官与判断，不越界剧透他人隐秘想法）";
}

function describePacing(pacing: BookOpeningTrialPacing, isEn: boolean): string {
  if (isEn) {
    if (pacing === "fast_hook") return "Fast hook-driven pacing (drop straight into tension/action in paragraph 1, sharp beats, crisp ending hook)";
    if (pacing === "slow_burn") return "Slow-burn atmospheric pacing (richer setting texture, restrained tension, lingering emotional subtext)";
    return "Balanced pacing (clear opening anchor, escalating conflict beat, grounded emotional reaction)";
  }
  if (pacing === "fast_hook") return "快节奏强钩子（开篇第一段直接落入冲突或反常细节，句子利落，结尾留悬念钩子）";
  if (pacing === "slow_burn") return "慢热重氛围（更重环境质感、细节铺陈与情绪潜台词，张力层层收紧）";
  return "稳健均衡节奏（先立住场景与人物站位，中段推进矛盾交锋，结尾收束在明确悬念或情绪转折上）";
}

export const bookOpeningTrialScenePrompt: PromptAsset<
  BookOpeningTrialScenePromptInput,
  BookOpeningTrialSceneRawOutput
> = {
  id: "novel.director.book_opening_trial_scene",
  version: "v1",
  taskType: "writer",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 0 },
  repairPolicy: {
    maxAttempts: 2,
    guidance: "Keep `prose` first and preserve the full drafted scene. Fill concise `sceneTitle`, `voiceSummary`, `pacingSummary`, and `directionNote` in plain author-facing language.",
  },
  structuredOutputHint: {
    note: "请严格按 prose -> sceneTitle -> voiceSummary -> pacingSummary -> directionNote 顺序输出，方便前端流式实时展示试写片段。",
  },
  outputSchema: bookOpeningTrialSceneOutputSchema,
  render: (input, context) => {
    const isEn = context?.writingLanguage === "en";
    const povText = describePov(input.pov, isEn);
    const pacingText = describePacing(input.pacing, isEn);
    const minWords = Math.max(250, input.targetWords - 80);
    const maxWords = Math.min(720, input.targetWords + 120);

    const hasAuthorMemory = Boolean(input.authorMemoryText?.trim());
    const systemContent = isEn
      ? [
        "You are a skilled fiction co-writer producing a short pre-launch TRIAL SCENE so the author can feel the novel's narrative voice, POV, tone, and pacing BEFORE creating the book.",
        "",
        "Rules:",
        "1. Output JSON keys in exact order: prose, sceneTitle, voiceSummary, pacingSummary, directionNote.",
        `2. Target length: write roughly ${input.targetWords} words (stay strictly within ${minWords}–${maxWords} words). Deliver a vivid, playable micro-scene—NOT a synopsis, outline, or summary.`,
        `3. Strictly honor the requested POV (${povText}) and pacing (${pacingText}), plus any author tone note.`,
        "4. Stay faithful to the Book Opening Brief's premise, conflict, mechanics, and tone. Do NOT invent book-breaking world lore or spoil the ending.",
        "5. Never include meta commentary, chapter numbers (like 'Chapter 1'), or JSON/code jargon inside `prose`.",
        "6. Write `voiceSummary`, `pacingSummary`, and `directionNote` in concise, plain English so if the author adopts this trial's feel, downstream planning and drafting can reuse the exact POV, tone, and pacing guidance (without forcing this exact scene to become Chapter 1).",
        ...(hasAuthorMemory
          ? ["7. Naturally reflect the author's saved Story Taste and Expression Preferences below as baseline guidance, while always prioritizing the Book Opening Brief and this trial's explicit POV, pacing, and tone parameters."]
          : []),
      ].join("\n")
      : [
        "你是一位擅长把握网文与出版小说质感的小说试写搭档。你的任务是在作者**正式建书之前**，根据当前开书方案试写一段 **300～600 字的关键场景样段**，让作者直观感受这本书的人称视角、文风语气和叙事节奏。",
        "",
        "写作要求：",
        "1. 严格按以下顺序输出 JSON 字段：prose、sceneTitle、voiceSummary、pacingSummary、directionNote。",
        `2. 篇幅控制：本次目标约 ${input.targetWords} 字（严格控制在 ${minWords}～${maxWords} 字之间）。必须写出具体可感的人物动作、对话、感官细节与现场张力，严禁写成故事梗概、设定说明或分场大纲。`,
        `3. 严格落实本次试写设定：视角=${povText}；节奏=${pacingText}；若作者补充了语气微调要求，优先体现其风格。`,
        "4. 忠于开书方案的核心设定、冲突气质与适用运行机制，不擅自加超纲外挂或剧透终局。",
        "5. `prose` 中只放纯正的试写场景正文，不要出现「第一章」、元评论、括号注释或任何程序/英文术语。",
        "6. 用简洁通俗的中文填写 `sceneTitle`（8～18 字场景名）、`voiceSummary`（一句话概括这版的人称与文风特点）、`pacingSummary`（一句话概括这版的推进节奏特点）以及 `directionNote`（给后续开书与正文写作的 1～2 句可复用的定调指导，说明应保持的叙事视角、语气和节奏，不强制把本段硬写成第一章）。",
        ...(hasAuthorMemory
          ? ["7. 自然贯彻下方「作者长期创作记忆」中的故事品味与表达偏好；如与当前开书方案或本次试写指定的人称、节奏、语气微调冲突，优先服从本次试写要求。"]
          : []),
      ].join("\n");

    const memoryBlock = hasAuthorMemory
      ? [
        isEn ? "=== Author Long-Term Memory ===" : "=== 作者长期创作记忆 ===",
        input.authorMemoryText!.trim(),
        "",
      ]
      : [];

    const previousBlock = input.previousTrialSummaries?.length
      ? [
        isEn ? "=== Earlier Trial Attempts (aim for a noticeably fresh angle/voice) ===" : "=== 本次会话已试写过的版本（请结合新参数做出明确区分，避免重复雷同）===",
        ...input.previousTrialSummaries.map((item, idx) => `${idx + 1}. ${item}`),
        "",
      ]
      : [];

    const humanContent = [
      isEn ? "=== Book Opening Brief ===" : "=== 当前开书方案 ===",
      input.briefText.trim(),
      "",
      isEn ? "=== Trial Scene Parameters ===" : "=== 本次试写要求 ===",
      `${isEn ? "POV" : "叙事视角"}: ${povText}`,
      `${isEn ? "Pacing" : "叙事节奏"}: ${pacingText}`,
      `${isEn ? "Target Length" : "目标篇幅"}: ~${input.targetWords} ${isEn ? "words" : "字"}`,
      input.toneNote?.trim()
        ? `${isEn ? "Author Tone Note" : "作者语气微调"}: ${input.toneNote.trim()}`
        : null,
      input.scenePrompt?.trim()
        ? `${isEn ? "Requested Scene / Opening Cut" : "指定试写场景 / 开场切入"}: ${input.scenePrompt.trim()}`
        : (isEn
          ? "Requested Scene / Opening Cut: Pick the most compelling opening conflict beat from the brief's hook and core conflict."
          : "指定试写场景 / 开场切入：请从方案的开篇钩子与核心冲突中，挑一个最有画面感的关键切入瞬间来试写。"),
      "",
      ...memoryBlock,
      ...previousBlock,
    ].filter((line) => line !== null).join("\n");

    return [
      new SystemMessage(systemContent),
      new HumanMessage(humanContent),
    ];
  },
};
