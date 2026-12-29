import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  CHECKUP_DIMENSIONS,
  REVIEW_SEVERITIES,
} from "@ai-novel/shared/types/novel/manuscriptReview";
import type { PromptAsset } from "../../../core/promptTypes";

const severitySchema = z.enum(REVIEW_SEVERITIES);
const checkupDimensionSchema = z.enum(CHECKUP_DIMENSIONS);

// 1. Focused Review Plan
export interface FocusedReviewPlanPromptInput {
  bookTitle: string;
  userRequest: string;
  totalChapters: number;
  currentChapterOrder: number | null;
  chapterDirectory: Array<{ order: number; title: string; wordCount: number; hasContent: boolean }>;
  characterNames: string[];
  clarificationAnswers?: string;
}

export const focusedReviewPlanOutputSchema = z.object({
  objective: z.string().trim().min(1).max(600),
  reviewMode: z.enum(["single_chapter", "cross_chapter"]).optional(),
  targets: z.array(z.string().trim().min(1).max(160)).max(12),
  chapterRange: z.object({
    fromOrder: z.number().int().min(1),
    toOrder: z.number().int().min(1),
    rationale: z.string().trim().min(1).max(400),
  }),
  comparisonMethod: z.string().trim().min(1).max(600),
  requiredEvidence: z.array(z.string().trim().min(1).max(200)).max(10),
  uncertainties: z.array(z.string().trim().min(1).max(300)).max(8),
  needsClarification: z.boolean(),
  clarificationQuestions: z.array(z.string().trim().min(1).max(300)).max(4),
  focusDimensions: z.array(z.string().trim().min(1).max(80)).max(8),
});

export type FocusedReviewPlanPromptOutput = z.infer<typeof focusedReviewPlanOutputSchema>;

const PREVIEW_PLAN_INPUT: FocusedReviewPlanPromptInput = {
  bookTitle: "示例作品",
  userRequest: "前二十章有没有重复写主角被人看不起？",
  totalChapters: 20,
  currentChapterOrder: 1,
  chapterDirectory: [{ order: 1, title: "第一章", wordCount: 2500, hasContent: true }],
  characterNames: ["主角"],
};

export const focusedReviewPlanPrompt: PromptAsset<
  FocusedReviewPlanPromptInput | undefined,
  FocusedReviewPlanPromptOutput
> = {
  id: "novel.review.focused_plan",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 24000 },
  outputSchema: focusedReviewPlanOutputSchema,
  render: (input) => {
    const payload = input ?? PREVIEW_PLAN_INPUT;
    return [
      new SystemMessage(
        [
          "你是长篇小说的审稿策划编辑。请把作者的自然语言专项审查要求整理成可执行的审查计划。",
          "要求：",
          "1. 优先给出合理默认值（例如未指明范围时默认覆盖全部已写章节；若要求提到“前二十章”“男女主”“全书”等则据此确定章节范围与审查对象）。",
          "2. 仅当要求存在明显歧义且会导致审错对象或漏查大段正文时，才把 needsClarification 设为 true 并给出最多 3 个简短追问；否则设为 false、clarificationQuestions 为空数组。",
          "3. 明确给出 reviewMode（仅查单章设为 \"single_chapter\"；涉及 2 章及以上或跨章对比设为 \"cross_chapter\"）。执行链分为两阶段：逐章阶段结合预算内其他目标章摘要提取本章相关事实画像与可锚定原句，汇总阶段真正完成跨章比对并纳入证据不足章节缺口说明。",
          "4. 明确列出 targets（审查对象/角色/主题）、chapterRange（起止章号与理由，必须落在 chapterDirectory 实际已写章节范围内，不得承诺超出目录的能力或章节）、comparisonMethod（逐章取证与跨章对比方法）、requiredEvidence（需要核验的原文证据类型）、uncertainties（当前信息下的不确定项）和 focusDimensions（关注维度标签）。",
          "5. 不得凭空捏造书名或章节中不存在的人物；不得修改正文。",
        ].join("\n"),
      ),
      new HumanMessage(JSON.stringify(payload)),
    ];
  },
};

// 2. Focused Chapter Evidence Extraction
export interface FocusedChapterEvidencePromptInput {
  bookTitle: string;
  userRequest: string;
  planObjective: string;
  targets: string[];
  comparisonMethod: string;
  requiredEvidence: string[];
  chapterOrder: number;
  chapterTitle: string;
  paragraphs: Record<string, string>;
  characterNames: string[];
  reviewMode?: "single_chapter" | "cross_chapter";
  targetChapterRange?: {
    fromOrder: number;
    toOrder: number;
    totalTargetChapters: number;
  };
  peerChapterSummaries?: Array<{
    chapterOrder: number;
    chapterTitle: string;
    summary: string;
  }>;
}

export const focusedChapterEvidenceOutputSchema = z.object({
  evidenceStatus: z.enum(["matched", "no_relevant_signal", "insufficient_evidence"]),
  summary: z.string().trim().min(1).max(600),
  insufficientReason: z.string().trim().max(400).optional(),
  observations: z.array(z.object({
    paragraph: z.number().int().positive(),
    quote: z.string().trim().min(1).max(600),
    observation: z.string().trim().min(1).max(800),
    dimension: z.string().trim().min(1).max(80),
    groupKey: z.string().trim().min(1).max(80),
    severity: severitySchema,
    characterNames: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
    suggestion: z.string().trim().min(1).max(800),
  })).max(12),
});

export type FocusedChapterEvidencePromptOutput = z.infer<typeof focusedChapterEvidenceOutputSchema>;

const PREVIEW_FOCUSED_CHAPTER_INPUT: FocusedChapterEvidencePromptInput = {
  bookTitle: "示例作品",
  userRequest: "检查主角说话是否同质化",
  planObjective: "提取主角与配角的关键对话样本",
  targets: ["主角", "配角"],
  comparisonMethod: "对比口癖、句式与信息表达方式",
  requiredEvidence: ["角色对白原句"],
  chapterOrder: 1,
  chapterTitle: "第一章",
  paragraphs: { "1": "“这事没得商量。”他冷声说道。" },
  characterNames: ["主角"],
  reviewMode: "cross_chapter",
  targetChapterRange: { fromOrder: 1, toOrder: 3, totalTargetChapters: 3 },
  peerChapterSummaries: [{ chapterOrder: 2, chapterTitle: "第二章", summary: "配角在议事时也使用了强硬短句。" }],
};

export const focusedChapterEvidencePrompt: PromptAsset<
  FocusedChapterEvidencePromptInput | undefined,
  FocusedChapterEvidencePromptOutput
> = {
  id: "novel.review.focused_chapter_evidence",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 24000 },
  outputSchema: focusedChapterEvidenceOutputSchema,
  render: (input) => {
    const payload = input ?? PREVIEW_FOCUSED_CHAPTER_INPUT;
    return [
      new SystemMessage(
        [
          "你是负责逐章取证的小说专项审校员。请严格围绕给定的审查计划，从本章 paragraphs 原文中提取与审查对象相关的事实画像和可锚定原句。",
          "硬性规则：",
          "1. 每条 observation 的 quote 必须是本章对应 paragraph 中逐字连续存在的原句，禁止改写、拼凑或省略拼接；peerChapterSummaries 仅作跨章参考上下文，绝不能把 peerChapterSummaries 中的句子当作本章 quote。",
          "2. 跨章审查（reviewMode = \"cross_chapter\"）由汇总阶段统一完成最终跨章比对！在本阶段，只要本章提供了与审查对象相关的正文事实、行为、设定或对白，就应设 evidenceStatus = \"matched\" 并提取本章锚定原句与客观事实（即使单看本章尚不足以得出跨章矛盾或重复结论）。",
          "3. 若本章正文完整可读、但与专项要求完全无相关内容或线索，设 evidenceStatus = \"no_relevant_signal\"，observations 为空数组；并在 summary 中简述本章未出现相关信号。",
          "4. 仅当本章自身正文残缺、内容不可读或无法核验时，才设 evidenceStatus = \"insufficient_evidence\" 并说明 insufficientReason。绝不得仅仅因为看不到其他章全文或单章不足以做跨章比对而判 insufficient_evidence。",
          "5. groupKey 用简短稳定的中文标签标识同类事实或问题维度，方便汇总阶段跨章归组与比对。",
          "6. 保持客观克制，不要改写正文，不要凭空编造未提供章节的细节。",
        ].join("\n"),
      ),
      new HumanMessage(JSON.stringify(payload)),
    ];
  },
};

// 3. Focused Cross-Chapter Synthesis
export interface FocusedCrossChapterSynthesisPromptInput {
  bookTitle: string;
  userRequest: string;
  planObjective: string;
  comparisonMethod?: string;
  targets?: string[];
  coverageStats: {
    totalChapters: number;
    checkedChapterOrders: number[];
    uncoveredChapterOrders: number[];
    insufficientChapterOrders: number[];
    failedChapterOrders: number[];
    staleChapterOrders: number[];
  };
  chapterObservations: Array<{
    chapterOrder: number;
    chapterTitle: string;
    evidenceStatus: string;
    summary: string;
    observations: Array<{
      paragraph: number;
      quote: string;
      observation: string;
      dimension: string;
      groupKey: string;
      severity: "low" | "medium" | "high";
      characterNames: string[];
      suggestion: string;
    }>;
  }>;
  insufficientChapters?: Array<{
    chapterOrder: number;
    chapterTitle: string;
    summary: string;
    insufficientReason: string | null;
  }>;
}

export const focusedCrossChapterSynthesisOutputSchema = z.object({
  conclusion: z.string().trim().min(1).max(1600),
  coverageNote: z.string().trim().min(1).max(600),
  groups: z.array(z.object({
    groupId: z.string().trim().min(1).max(80),
    title: z.string().trim().min(1).max(160),
    summary: z.string().trim().min(1).max(1000),
    severity: severitySchema,
    impact: z.string().trim().min(1).max(600),
    editScope: z.string().trim().min(1).max(300),
    chapterOrders: z.array(z.number().int().min(1)).max(30),
    evidences: z.array(z.object({
      chapterOrder: z.number().int().min(1),
      paragraph: z.number().int().positive(),
      quote: z.string().trim().min(1).max(600),
      note: z.string().trim().min(1).max(400),
    })).max(12),
    recommendedAction: z.string().trim().min(1).max(600),
  })).max(12),
});

export type FocusedCrossChapterSynthesisPromptOutput = z.infer<typeof focusedCrossChapterSynthesisOutputSchema>;

const PREVIEW_SYNTHESIS_INPUT: FocusedCrossChapterSynthesisPromptInput = {
  bookTitle: "示例作品",
  userRequest: "检查主角说话是否同质化",
  planObjective: "跨章汇总角色对白差异",
  comparisonMethod: "对比各章角色口癖、句式与信息表达方式",
  targets: ["主角", "配角"],
  coverageStats: {
    totalChapters: 3,
    checkedChapterOrders: [1],
    uncoveredChapterOrders: [2, 3],
    insufficientChapterOrders: [],
    failedChapterOrders: [],
    staleChapterOrders: [],
  },
  chapterObservations: [],
  insufficientChapters: [],
};

export const focusedCrossChapterSynthesisPrompt: PromptAsset<
  FocusedCrossChapterSynthesisPromptInput | undefined,
  FocusedCrossChapterSynthesisPromptOutput
> = {
  id: "novel.review.focused_cross_chapter_synthesis",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 32000 },
  outputSchema: focusedCrossChapterSynthesisOutputSchema,
  render: (input) => {
    const payload = input ?? PREVIEW_SYNTHESIS_INPUT;
    return [
      new SystemMessage(
        [
          "你是长篇小说专项审查总编辑。请基于全部已检查章节的事实画像与核验原句，真正执行跨章比对、归组与总结，并显式说明证据不足章节的缺口。",
          "硬性规则：",
          "1. 依据 comparisonMethod 与 targets 横向比对 chapterObservations 中的各章事实与原句，明确判断是否存在跨章重复、前后矛盾、设定偏移或表现一致。",
          "2. 已核验问题结论必须严格限定在 coverageStats.checkedChapterOrders 已检查章节范围内！不得把 uncoveredChapterOrders、insufficientChapterOrders、failedChapterOrders 或 staleChapterOrders 混入 groups 的 chapterOrders 或 evidences，也不得声称“全书均无问题”除非未覆盖/不足/失败/过期全部为空。",
          "3. 若 insufficientChapters 非空，必须结合其中各章的 summary 与 insufficientReason，在 coverageNote（及必要的 conclusion 说明）中如实交代这些章节的具体缺口，不得直接忽略或隐瞒。",
          "4. 同一类跨章模式归入同一个 group，保留可回查的 chapterOrder、paragraph 和原始 quote。",
          "5. 如实区分“存在明确重复/偏差”“表现一致/偶发可保留”“证据不足无法下结论”。",
        ].join("\n"),
      ),
      new HumanMessage(JSON.stringify(payload)),
    ];
  },
};

// 4. Full-Book Checkup Chapter Signals
export interface CheckupChapterSignalsPromptInput {
  bookTitle: string;
  bookPremise: string | null;
  totalChapters: number;
  chapterOrder: number;
  chapterTitle: string;
  paragraphs: Record<string, string>;
  characterNames: string[];
  previousEnding: string | null;
}

export const checkupChapterSignalsOutputSchema = z.object({
  evidenceStatus: z.enum(["matched", "no_relevant_signal", "insufficient_evidence"]),
  summary: z.string().trim().min(1).max(600),
  insufficientReason: z.string().trim().max(400).optional(),
  signals: z.array(z.object({
    dimension: checkupDimensionSchema,
    paragraph: z.number().int().positive(),
    quote: z.string().trim().min(1).max(600),
    signal: z.string().trim().min(1).max(800),
    severity: severitySchema,
    characterNames: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
    crossChapterTag: z.string().trim().min(1).max(80).optional(),
    suggestion: z.string().trim().min(1).max(800),
  })).max(12),
});

export type CheckupChapterSignalsPromptOutput = z.infer<typeof checkupChapterSignalsOutputSchema>;

const PREVIEW_CHECKUP_CHAPTER_INPUT: CheckupChapterSignalsPromptInput = {
  bookTitle: "示例作品",
  bookPremise: "现代悬疑",
  totalChapters: 20,
  chapterOrder: 1,
  chapterTitle: "第一章",
  paragraphs: { "1": "他把铜钥匙放进衣袋，转身出门。" },
  characterNames: ["主角"],
  previousEnding: null,
};

export const checkupChapterSignalsPrompt: PromptAsset<
  CheckupChapterSignalsPromptInput | undefined,
  CheckupChapterSignalsPromptOutput
> = {
  id: "novel.review.checkup_chapter_signals",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 24000 },
  outputSchema: checkupChapterSignalsOutputSchema,
  render: (input) => {
    const payload = input ?? PREVIEW_CHECKUP_CHAPTER_INPUT;
    return [
      new SystemMessage(
        [
          "你是长篇小说全书体检的逐章扫描编辑。请从以下五个固定维度检视本章原文：",
          "- character_motivation_voice（人物动机与声线）",
          "- time_and_space（时间与空间）",
          "- setting_and_resources（设定与资源）",
          "- foreshadowing_and_promises（伏笔与承诺）",
          "- pacing_and_ending_payoff（节奏与结局兑现）",
          "硬性规则：",
          "1. 每条 signal 必须给出准确的 paragraph 和该段连续原文 quote，禁止意译或拼凑。",
          "2. 仅记录有真实原文依据的风险或关键线索，不滥报常规描写；无明显问题时返回空 signals 与 no_relevant_signal。",
          "3. 若牵涉跨章呼应或矛盾，给出简短统一的 crossChapterTag。",
        ].join("\n"),
      ),
      new HumanMessage(JSON.stringify(payload)),
    ];
  },
};

// 5. Full-Book Checkup Summary (5 dimensions + Top 3 priorities)
export interface FullBookCheckupSummaryPromptInput {
  bookTitle: string;
  bookPremise: string | null;
  coverageStats: {
    totalChapters: number;
    checkedChapterOrders: number[];
    uncoveredChapterOrders: number[];
    insufficientChapterOrders: number[];
    failedChapterOrders: number[];
    staleChapterOrders: number[];
  };
  chapterSignals: Array<{
    chapterOrder: number;
    chapterTitle: string;
    signals: Array<{
      dimension: string;
      paragraph: number;
      quote: string;
      signal: string;
      severity: "low" | "medium" | "high";
      characterNames: string[];
      crossChapterTag?: string;
      suggestion: string;
    }>;
  }>;
  insufficientChapters?: Array<{
    chapterOrder: number;
    chapterTitle: string;
    summary: string;
    insufficientReason: string | null;
  }>;
}

export const fullBookCheckupSummaryOutputSchema = z.object({
  overallHealthSummary: z.string().trim().min(1).max(1600),
  coverageNote: z.string().trim().min(1).max(600),
  dimensions: z.array(z.object({
    dimension: checkupDimensionSchema,
    status: z.enum(["healthy", "watch", "attention", "insufficient_evidence"]),
    summary: z.string().trim().min(1).max(800),
    issueCount: z.number().int().min(0),
    chapterOrders: z.array(z.number().int().min(1)).max(30),
  })).min(1).max(5),
  topPriorities: z.array(z.object({
    priorityId: z.string().trim().min(1).max(80),
    rank: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    dimension: checkupDimensionSchema,
    title: z.string().trim().min(1).max(160),
    impact: z.string().trim().min(1).max(600),
    editScope: z.string().trim().min(1).max(300),
    chapterOrders: z.array(z.number().int().min(1)).max(30),
    evidences: z.array(z.object({
      chapterOrder: z.number().int().min(1),
      paragraph: z.number().int().positive(),
      quote: z.string().trim().min(1).max(600),
      note: z.string().trim().min(1).max(400),
    })).max(8),
    suggestedDirection: z.string().trim().min(1).max(600),
    handoffPrompt: z.string().trim().min(1).max(800),
  })).max(3),
});

export type FullBookCheckupSummaryPromptOutput = z.infer<typeof fullBookCheckupSummaryOutputSchema>;

const PREVIEW_CHECKUP_SUMMARY_INPUT: FullBookCheckupSummaryPromptInput = {
  bookTitle: "示例作品",
  bookPremise: "现代悬疑",
  coverageStats: {
    totalChapters: 3,
    checkedChapterOrders: [1],
    uncoveredChapterOrders: [2, 3],
    insufficientChapterOrders: [],
    failedChapterOrders: [],
    staleChapterOrders: [],
  },
  chapterSignals: [],
  insufficientChapters: [],
};

export const fullBookCheckupSummaryPrompt: PromptAsset<
  FullBookCheckupSummaryPromptInput | undefined,
  FullBookCheckupSummaryPromptOutput
> = {
  id: "novel.review.full_book_checkup_summary",
  version: "v1",
  taskType: "review",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 32000 },
  outputSchema: fullBookCheckupSummaryOutputSchema,
  render: (input) => {
    const payload = input ?? PREVIEW_CHECKUP_SUMMARY_INPUT;
    return [
      new SystemMessage(
        [
          "你是长篇小说全书体检主编。请汇总五个固定维度的体检结果，并挑选最值得作者优先处理的最多 3 项（topPriorities）。",
          "固定五个维度（dimensions 必须逐一覆盖）：",
          "character_motivation_voice / time_and_space / setting_and_resources / foreshadowing_and_promises / pacing_and_ending_payoff。",
          "硬性规则：",
          "1. 结论必须严格限定在 coverageStats.checkedChapterOrders 已检查章节内，未覆盖、证据不足、失败、过期章节必须如实写入 coverageNote（若 insufficientChapters 非空，须结合具体缺口原因说明），不得虚报全书无问题。",
          "2. topPriorities 最多 3 项，按影响阅读的程度排序为 rank 1/2/3；每项写清 impact（对读者的影响）、evidences（核验原句）、editScope（需要动哪些章或段落）、suggestedDirection（建议方向）以及 handoffPrompt（可直接交给改书助手的简洁指令）。",
          "3. 若当前材料无明显高优先级问题，topPriorities 可为空数组或仅列真正值得处理的项，不要凑数。",
        ].join("\n"),
      ),
      new HumanMessage(JSON.stringify(payload)),
    ];
  },
};

// 6. Read-only Candidate Preview for Checkup / Focused Finding
export interface ReviewCandidatePreviewPromptInput {
  bookTitle: string;
  chapterOrder: number;
  chapterTitle: string;
  paragraph: number;
  originalText: string;
  neighborBefore: string;
  neighborAfter: string;
  issueTitle: string;
  issueImpact: string;
  suggestedDirection: string;
}

export const reviewCandidatePreviewOutputSchema = z.object({
  candidateText: z.string().trim().min(1).max(4000),
  rationale: z.string().trim().min(1).max(800),
  preservedConstraints: z.array(z.string().trim().min(1).max(200)).max(8),
});

export type ReviewCandidatePreviewPromptOutput = z.infer<typeof reviewCandidatePreviewOutputSchema>;

const PREVIEW_CANDIDATE_INPUT: ReviewCandidatePreviewPromptInput = {
  bookTitle: "示例作品",
  chapterOrder: 1,
  chapterTitle: "第一章",
  paragraph: 1,
  originalText: "他冷冷地说：“你走吧。”",
  neighborBefore: "",
  neighborAfter: "",
  issueTitle: "对白语气与其他角色趋同",
  issueImpact: "人物辨识度下降",
  suggestedDirection: "改为符合角色克制性格的动作与短句",
};

export const reviewCandidatePreviewPrompt: PromptAsset<
  ReviewCandidatePreviewPromptInput | undefined,
  ReviewCandidatePreviewPromptOutput
> = {
  id: "novel.review.checkup_candidate_preview",
  version: "v1",
  taskType: "repair",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 24000 },
  outputSchema: reviewCandidatePreviewOutputSchema,
  render: (input) => {
    const payload = input ?? PREVIEW_CANDIDATE_INPUT;
    return [
      new SystemMessage(
        [
          "你是小说精修助手。请仅针对给定的一段原文生成一版可供作者比较的候选改写文本（只读预览，不会直接写入正式稿）。",
          "要求：",
          "1. 保持原有剧情事实、人物知情范围和前后段落衔接不变。",
          "2. 仅解决本次指出的 issueTitle / suggestedDirection，不做无关大幅扩写。",
          "3. 在 rationale 中说明改动理由，在 preservedConstraints 中列出保留了哪些事实/风格约束。",
        ].join("\n"),
      ),
      new HumanMessage(JSON.stringify(payload)),
    ];
  },
};
