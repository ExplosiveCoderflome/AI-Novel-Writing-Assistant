import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  secondDraftIssueVerifyModelOutputSchema,
  type SecondDraftIssueVerifyModelOutput,
} from "@ai-novel/shared/types/novel/secondDraftEdit";
import type { PromptAsset } from "../../../core/promptTypes";

export interface SecondDraftIssueVerifyPromptInput {
  bookTitle: string;
  chapterOrder: number;
  chapterTitle: string;
  issueSource: string;
  issueReason: string;
  readerFeedback?: string | null;
  originalTargetQuote?: string | null;
  keepFacts: string[];
  proseChangedSinceBaseline: boolean;
  currentChapterContent: string;
}

/**
 * On-demand semantic verification for complex revision issues (Stage A · A9).
 * Strictly advisory: evaluates whether current prose resolves the reported issue and never writes prose or auto-closes issues.
 */
export const issueSemanticVerifyPrompt: PromptAsset<
  SecondDraftIssueVerifyPromptInput,
  SecondDraftIssueVerifyModelOutput
> = {
  id: "novel.editing.issue_semantic_verify",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 32000 },
  contextRequirements: [
    { group: "chapter_mission", priority: 100, sourceHint: "Original revision issue, keepFacts, and reader feedback." },
    { group: "recent_chapters", priority: 90, sourceHint: "Current saved chapter prose to verify." },
    { group: "style_contract", priority: 60, sourceHint: "Verification honesty rules and evidence grounding." },
  ],
  outputSchema: secondDraftIssueVerifyModelOutputSchema,
  structuredOutputHint: {
    mode: "auto",
    note: "诚实评估当前正文是否解决了原问题；上下文不足时返回 cannot_determine，原句引文必须逐字出自当前正文。",
  },
  render: (input) => {
    const safeInput = input ?? {
      bookTitle: "示例作品",
      chapterOrder: 1,
      chapterTitle: "示例章",
      issueSource: "independent_reader",
      issueReason: "开篇冲突交代不清",
      readerFeedback: null,
      originalTargetQuote: null,
      keepFacts: [] as string[],
      proseChangedSinceBaseline: true,
      currentChapterContent: "",
    };
    const keepFacts = Array.isArray(safeInput.keepFacts) ? safeInput.keepFacts : [];
    return [
      new SystemMessage([
        `你是《${safeInput.bookTitle || "示例作品"}》的精修问题语义核验助手。`,
        "任务：对照作者原记录的精修问题与当前已保存章节正文，判断该问题在当前正文中是否已经真正解决。",
        "【硬性原则】",
        "1. verdict 必须严格取以下四值之一：",
        "   - resolved：当前正文已经明确且充分地解决了原问题，且未破坏保留事实。",
        "   - partially_addressed：正文有针对性改善，但原问题仍留有明显缺口或副作用。",
        "   - still_needs_revision：正文未改动相关位置，或改动未触及原问题核心。",
        "   - cannot_determine：仅凭本章正文无法判断（例如依赖未提供的其他章节上下文或跨章设定），绝不猜测或强行判已解决。",
        "2. evidenceQuote 必须逐字摘自【当前章节正文】（8–80字）；若找不到直接依据则填 null，严禁编造引文。",
        "3. remainingGap 在 verdict 为 resolved 时填 null；其他情况用简短一句话指出尚未补齐的缺口。",
        "4. 你的结论仅供作者核验参考，严禁以自动关闭或替作者拍板的口吻表述。",
      ].join("\n")),
      new HumanMessage([
        `【章节】第 ${safeInput.chapterOrder} 章《${safeInput.chapterTitle || "未命名"}》`,
        `【问题来源】${safeInput.issueSource}`,
        `【原问题描述】${safeInput.issueReason}`,
        safeInput.readerFeedback?.trim() ? `【读者/审查补充反馈】${safeInput.readerFeedback.trim()}` : "",
        safeInput.originalTargetQuote?.trim() ? `【修改前定位原句】${safeInput.originalTargetQuote.trim()}` : "",
        keepFacts.length > 0 ? `【必须保留的事实】${keepFacts.join("；")}` : "",
        `【正文较记录基线是否发生变化】${safeInput.proseChangedSinceBaseline ? "是（正文已修改）" : "否（正文哈希与记录基线一致）"}`,
        "",
        "【当前章节正文】",
        safeInput.currentChapterContent?.trim() || "【预览占位】尚未传入当前章节正文。",
      ].filter(Boolean).join("\n")),
    ];
  },
};
