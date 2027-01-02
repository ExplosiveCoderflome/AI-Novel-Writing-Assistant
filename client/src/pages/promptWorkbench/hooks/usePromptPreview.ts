import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  previewPrompt,
  testRunPrompt,
  type PromptCatalogItem,
  type PromptPreviewPayload,
  type PromptTestRunPayload,
  type PromptTestRunResult,
  type PromptTemplateJson,
} from "@/api/promptWorkbench";
import { useSSE } from "@/hooks/useSSE";
import type { PromptSlotDrafts } from "../promptWorkbenchTypes";
import { buildOpeningDirectionPreview } from "../openingDirectionPreview";
import { presentPromptFeedback, promptUiError } from "../presentation/feedback.ts";


interface PreviewNovel {
  id: string;
  title?: string | null;
}

interface PreviewChapter {
  id: string;
  title?: string | null;
  order?: number | null;
  content?: string | null;
  expectation?: string | null;
  targetWordCount?: number | null;
  taskSheet?: string | null;
}

function buildPreviewExtraContextBlocks(prompt: PromptCatalogItem) {
  if (prompt.id !== "audit.chapter.light" && prompt.id !== "audit.chapter.full") {
    return [];
  }
  return [
    {
      id: "chapter_mission",
      group: "chapter_mission",
      priority: 100,
      content: [
        "Chapter mission: 示例章节",
        "Objective: 让主角发现旧仓库暗号，并确认有人正在逼近。",
        "Expectation: 本章需要推进线索发现、制造外部压力，并在结尾留下追踪钩子。",
        "Must advance",
        "- 主角发现墙上暗号并判断它指向旧城档案站。",
        "- 门外脚步声逼近，迫使主角做出即时选择。",
        "Must preserve",
        "- 暗号是真实线索，不是幻觉或普通涂鸦。",
      ].join("\n"),
    },
    {
      id: "chapter_boundary",
      group: "chapter_boundary",
      priority: 99,
      required: true,
      content: [
        "Chapter boundary:",
        "Exclusive event: 主角第一次在旧仓库发现上一任调查员留下的暗号。",
        "Entry state: 主角独自进入旧仓库，尚未确认暗号含义。",
        "Ending state: 主角确认暗号指向旧城档案站，同时意识到追踪者已经到门外。",
        "Next chapter entry state: 主角必须在暴露前决定带走证据还是设伏反查。",
        "Do not cross",
        "- 不得在本章直接揭开旧城组织的真实首领。",
        "- 不得让追踪者当场完整解释暗号系统。",
        "Protected reveals",
        "- 上一任调查员的真实身份。",
      ].join("\n"),
    },
    {
      id: "structure_obligations",
      group: "structure_obligations",
      priority: 94,
      required: true,
      content: [
        "Structure obligations",
        "- 必须检查本章是否完成线索发现、压力逼近和章末选择点。",
        "- 必须检查主角行动动机是否连续，不能凭空知道暗号答案。",
        "- 必须检查结尾是否形成新的悬念或追踪压力。",
      ].join("\n"),
    },
    {
      id: "local_state",
      group: "local_state",
      priority: 89,
      content: "Local state before review:\n主角身处旧仓库内部，外部追踪者正在靠近，暗号含义尚未完全确认。",
    },
    {
      id: "world_rules",
      group: "world_rules",
      priority: 84,
      content: "Relevant world rules\n- 旧城暗号系统只由少数调查员和地下组织成员掌握。",
    },
  ];
}

function buildPreviewExecutionMetadata(
  prompt: PromptCatalogItem,
  hasRealChapterContext: boolean,
): Record<string, unknown> | undefined {
  if (hasRealChapterContext) {
    return undefined;
  }
  const extraContextBlocks = buildPreviewExtraContextBlocks(prompt);
  if (extraContextBlocks.length === 0) {
    return undefined;
  }
  return { extraContextBlocks };
}

function buildPreviewPromptInput(
  prompt: PromptCatalogItem,
  previewNovel?: PreviewNovel | null,
  previewChapter?: PreviewChapter | null,
): Record<string, unknown> {
  if (prompt.id === "novel.director.candidate_titles") {
    return {
      context: {
        genreName: "架空历史", count: 4,
        brief: [
          "故事灵感：边关小卒每天替将军写家书。",
          "本案方向：小卒发现家书暗藏布防图，只能借下一封信向伙夫求证，写下的每个字都可能暴露自己。",
          "同轮另一方案（仅作比较）：小卒与伙夫各握一半证据，必须说服对方交底才能救城。",
        ].join("\n"),
      },
    };
  }
  if (prompt.id === "outline.workbench_dialogue") {
    return { requestText: "我想写一个替人保管记忆的女孩。帮我比较两种开篇方向。", baseVersion: 1,
      document: { story: { title: "记忆寄存处" }, volumes: [], chapters: [], characters: [], facts: [], payoffs: [] }, priorProposal: null, history: [] };
  }
  if (prompt.id === "agent.conversation.compress_summary") {
    return {
      assistantKindLabel: "开书助手",
      previousSummary: "作者希望写都市悬疑向长篇，主角是旧城档案员。",
      turns: [
        { requestText: "主角动机不要太苦大仇深，偏冷静查案。", replyText: "好的，已记录主角以职业执念与现实压力驱动查案。" },
        { requestText: "不要超自然力量，保持写实悬疑。", replyText: "收到，已列为硬性设定约束。" },
      ],
    };
  }
  if (prompt.id === "outline.character_impact") {
    return {
      role: "character", requestText: "让沈禾提前怀疑账册来源，但保留救师父的动机。", prior: {},
      snapshot: {projectId: "sample", baseVersion: 1, characterId: "shen", writtenChapterIds: [], recentCharacterChanges: [],
        document: {schemaVersion: 1, story: {nodeId: "story", title: "旧账", premise: "查清账册来历", synopsis: "", theme: "", tone: "", endingDirection: ""},
          characters: [{nodeId: "shen", name: "沈禾", motivation: "相信师父", appearanceNodeIds: []}],
          volumes: [], chapters: [], payoffs: [], facts: []}},
    };
  }
  if (prompt.id === "audit.chapter.light" || prompt.id === "audit.chapter.full") {
    const chapterContent = previewChapter
      ? previewChapter.content?.trim()
        || previewChapter.taskSheet?.trim()
        || previewChapter.expectation?.trim()
        || "当前章节暂无正文。"
      : "主角走进旧仓库，发现墙上残留着上一任调查员留下的暗号。门外脚步声逼近，他必须在暴露前判断暗号指向哪里。";
    return {
      novelTitle: previewNovel?.title || "示例小说",
      chapterTitle: previewChapter
        ? `第 ${previewChapter.order ?? "?"} 章 ${previewChapter.title || "未命名章节"}`
        : "示例章节",
      requestedTypes: ["plot", "character", "continuity"],
      storyModeContext: previewNovel
        ? "使用所选小说的章节任务、章节边界和结构义务进行本书预览。"
        : "本书偏连载网文节奏，章节需要持续推进冲突并保留章末钩子。",
      content: chapterContent,
      ragContext: "无额外检索补充。",
    };
  }

  if (prompt.id === "novel.chapter.writer") {
    const targetWordCount = previewChapter?.targetWordCount ?? 3000;
    const softMinWordCount = Math.max(800, Math.round(targetWordCount * 0.86));
    const softMaxWordCount = Math.max(softMinWordCount + 200, Math.round(targetWordCount * 1.14));
    return {
      novelTitle: previewNovel?.title || "示例小说",
      chapterOrder: previewChapter?.order ?? 1,
      chapterTitle: previewChapter?.title || "示例章节",
      mode: "draft",
      targetWordCount,
      minWordCount: softMinWordCount,
      maxWordCount: softMaxWordCount,
    };
  }

  if (prompt.id === "novel.chapter.direct_baseline_writer") {
    return {
      novelTitle: previewNovel?.title || "示例小说",
      chapterOrder: previewChapter?.order ?? 1,
      chapterTitle: previewChapter?.title || "示例章节",
      targetWordCount: previewChapter?.targetWordCount ?? 3000,
      chapterBrief: previewChapter?.expectation?.trim() || "沿当前人物状态与场景自然推进本章事件。",
      previousChapterTail: "上一章末尾，主角在门外听见脚步声渐渐远去。",
    };
  }

  if (prompt.id === "novel.context.active_prose_lookup") {
    return {
      chapterOrder: previewChapter?.order ?? 12,
      chapterTitle: previewChapter?.title || "示例章节",
      chapterObjective: previewChapter?.expectation?.trim() || "主角核对早年留下的旧物件并判断线索真伪。",
      knownParticipantNames: ["主角", "配角"],
      existingExcerptSummaries: ["第 1 章：主角在箱底藏下一枚带缺口的旧铜钥匙。"],
      maxRequests: 2,
    };
  }

  if (prompt.id === "novel.short_story.segment.write") {
    return {
      originalIdea: "一个能听见谎言的女孩，遇见唯一无法判断真假的人。",
      understanding: "用真假判断失效制造信任危机，并在一次完整事件中兑现关系与真相。",
      direction: { id: "preview", title: "沉默证词", premise: "女孩必须与无法判断的证人合作。", coreExperience: "悬疑与信任", protagonist: "能听见谎言的女孩", centralConflict: "能力失效与迫近的危险", endingPromise: "揭开能力失效的原因", styleKeywords: ["快开场", "连续揭示"] },
      plan: { title: "沉默证词", targetWordCount: 8000, endingPromise: "揭开真相", segments: [] },
      segment: { order: 1, purpose: "建立异常与合作压力", targetWordCount: 2600, openingState: "能力一向可靠", openingHook: "唯一的沉默", immediateGoal: "判断证人是否可信", progressionBeats: ["危险逼近", "被迫合作"], turningPoint: "能力并非失效", payoff: "发现第一层真相", closingPull: "真正的谎言来自身边人", closingState: "两人暂时结盟" },
      previousContinuity: "",
      previousContentTail: "",
    };
  }

  if (prompt.id === "novel.chapter_editor.workspace_diagnosis") {
    return {
      chapterTitle: "示例章节",
      chapterMission: "让主角发现关键线索。",
      volumePositionLabel: "第一卷中段",
      volumePhaseLabel: "冲突展开",
      paceDirective: "加快推进",
      previousChapterBridge: "上一章留下追踪线索。",
      nextChapterBridge: "下一章进入正面对抗。",
      activePlotThreads: ["追踪档案站"],
      paragraphs: [{ index: 1, text: "主角走进旧仓库。" }],
      openIssues: [],
    };
  }

  if (prompt.id === "bookAnalysis.character.profile") {
    return {
      generationDepth: "standard",
      selectedDimensions: ["basic", "personality", "arc"],
      character: {
        name: "林澈",
        role: "主角",
        briefDescription: "被迫追查旧仓库暗号的年轻调查员。",
        importance: "high",
        occurringChapters: ["第 1 章"],
      },
      characterSystemContext: "主角承担揭开旧城秘密的推进职责。",
      notesText: "第 1 章中，林澈发现旧仓库暗号，并意识到有人正在追踪他。",
      ragEvidenceText: "",
    };
  }

  if (prompt.id === "bookAnalysis.character.generate") {
    return {
      generationDepth: "standard",
      selectedDimensions: ["basic", "personality", "arc"],
      characterNames: ["林澈", "沈雾"],
      characterSystemContext: "核心角色围绕旧城秘密和追踪压力形成关系网。",
      notesText: "林澈发现暗号，沈雾掌握旧城线索，两人暂时互不信任。",
    };
  }

  if (prompt.id === "image.novel_cover.brief") {
    return {
      sourcePrompt: "旧城仓库、墙上暗号、门外脚步声、悬疑感强的竖版封面。",
      title: "旧城暗号",
      description: "年轻调查员在旧城废仓中发现改变命运的暗号。",
      targetAudience: "喜欢都市悬疑和强钩子开篇的读者。",
      bookSellingPoint: "每章都围绕一个可追查的线索推进。",
      competingFeel: "紧张、克制、带一点冷色电影感。",
      first30ChapterPromise: "揭开旧城暗号背后的组织，并让主角卷入更大的阴谋。",
      commercialTags: ["都市悬疑", "线索追查", "高压开局"],
      genreLabel: "都市悬疑",
      primaryStoryModeLabel: "线索推进",
      secondaryStoryModeLabel: "身份谜团",
      worldName: "旧城",
      worldSummary: "一座表面平静、地下线索交错的旧城区。",
      styleTone: "冷峻、紧凑、画面感强",
      narrativePovLabel: "第三人称有限视角",
      pacePreferenceLabel: "中快节奏",
      emotionIntensityLabel: "高压克制",
    };
  }

  if (prompt.id === "novel.character.castAuto.relations") {
    return {
      storyInput: "主角在旧城追查暗号，逐步发现身边人的隐瞒与组织压力。",
      optionTitle: "旧城追踪阵容",
      optionSummary: "主角、线索提供者和压力来源围绕旧城秘密形成互相试探的关系网。",
      protagonistNames: ["林澈"],
      memberNames: ["林澈", "沈雾", "顾衡"],
      memberRosterText: "林澈：主角，年轻调查员。\n沈雾：线索提供者，知道旧城暗号来源。\n顾衡：压力来源，试图阻止调查。",
    };
  }

  if (prompt.id === "novel.reader.chapter_cold_read") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      persona: "target_reader",
      chapterOrder: previewChapter?.order ?? 1,
      chapterTitle: previewChapter?.title || "雨夜来信",
      prose: previewChapter?.content?.trim() || "雨夜里她推开旧邮局木门，把十年前的旧信放在柜台上。",
      priorMemorySummary: null,
    };
  }

  if (prompt.id === "novel.reader.curve_diagnosis") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      persona: "target_reader",
      chapterSnapshots: [
        {
          chapterOrder: 1,
          chapterTitle: "雨夜来信",
          interestScore: 84,
          fatigueLevel: 2,
          fatigueReasons: [],
          openQuestions: ["十年前旧信里写了什么？"],
          sampleVerifiedQuotes: ["把十年前的旧信放在柜台上"],
        },
      ],
    };
  }

  if (prompt.id === "novel.author.preference_extract") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      observations: [
        {
          observationId: "preview-1",
          novelId: previewNovel?.id || "preview-novel",
          chapterOrder: 2,
          signalSource: "active_edit",
          beforeText: "她心里涌起一阵难以言喻的难过。",
          afterText: "她把茶杯推远半寸，指节慢慢收紧。",
          authorReason: "用具体动作替代直白心理说明",
        },
      ],
    };
  }

  if (prompt.id === "novel.editing.second_draft_plan") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      passes: ["continuity", "structure", "language"],
      hardForbiddenRules: ["严禁超自然力量"],
      authorPreferences: ["用具体动作传达情绪"],
      chapters: [
        {
          order: previewChapter?.order ?? 1,
          title: previewChapter?.title || "雨夜来信",
          content: previewChapter?.content?.trim() || "雨夜里她推开旧邮局木门，把十年前的旧信放在柜台上。",
        },
      ],
    };
  }

  if (prompt.id === "novel.editing.safe_chapter_rewrite") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      chapterOrder: previewChapter?.order ?? 1,
      chapterTitle: previewChapter?.title || "雨夜来信",
      reason: "理顺格式并压缩解释腔，保持事实不变",
      hardForbiddenRules: ["严禁超自然力量"],
      authorPreferences: ["用具体动作传达情绪"],
      previousChapterTail: "她把旧信塞进外套内侧，没回头。",
      nextChapterHead: "天亮后，柜台仍挂着那块掉漆的铜牌。",
      chapterContent: previewChapter?.content?.trim() || "雨夜里她推开旧邮局木门，把十年前的旧信放在柜台上。",
    };
  }

  if (prompt.id === "novel.editing.issue_semantic_verify") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      chapterOrder: previewChapter?.order ?? 1,
      chapterTitle: previewChapter?.title || "雨夜来信",
      issueSource: "independent_reader",
      issueReason: "开篇冲突抓手偏弱，需要补足主角主动试探的动作",
      readerFeedback: "前半段停顿略久，读者期待主角主动亮出旧信。",
      originalTargetQuote: "她沉默地站在柜台前。",
      keepFacts: ["旧信是十年前寄出的"],
      proseChangedSinceBaseline: true,
      currentChapterContent: previewChapter?.content?.trim() || "雨夜里她推开旧邮局木门，把十年前的旧信放在柜台上。",
    };
  }

  if (prompt.id === "novel.director.adaptive_window_strategy") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      fromChapterOrder: 1,
      toChapterOrder: 3,
      authorizedTotalBudgetTokens: 120000,
      recentReaderFeedbackSummary: "前两章悬疑钩子有效，第 3 章需要推进关键抉择。",
      plannedChapters: [
        { order: 1, title: "雨夜来信", summary: "主角拿到十年前旧信" },
        { order: 2, title: "柜台对质", summary: "与老邮递员初次试探" },
        { order: 3, title: "暗门钥匙", summary: "首次主动反击揭开旧案线索" },
      ],
    };
  }

  if (prompt.id === "novel.branching.later_clues") {
    return {
      earlier: { order: 7, excerpt: "他将饭碗倒扣在桌上。", question: "怎样写出他不肯回家的原因？" },
      later: { order: 60, passage: "妹妹依旧每日为失踪的父亲留一副碗筷。" },
    };
  }

  if (prompt.id === "novel.branching.model_recommendation") {
    return {
      pairs: [{
        task: "dialogue", pair: "P1", outputLimit: 1024, distinct: 5, ties: 1, neither: 0, mixed: 0,
        left: { alias: "M1", wins: 3, retained: 2, undone: 0 },
        right: { alias: "M2", wins: 1, retained: 0, undone: 1 },
      }],
    };
  }

  if (prompt.id === "novel.branching.audition_scene") {
    return {
      excerpt: previewChapter?.content?.slice(-2500) || "掌柜把酒壶提来，熟门熟路地摆了两只杯子。",
      question: "写兄弟决裂的一刻。两人都没有提起争执。",
    };
  }

  if (prompt.id === "novel.branching.explore_routes") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      forkAfterChapterOrder: previewChapter?.order ?? 1,
      forkChapterExcerpt: previewChapter?.content?.trim() || "她在窗边拆开旧信封，手指停在泛黄的邮戳上。",
      authorQuestion: "如果她选择向同伴隐瞒旧信，后续三章会如何发展？",
      projectionChapters: 5,
      hardForbiddenRules: ["严禁超自然力量"],
      includeTrialScene: true,
    };
  }

  if (prompt.id === "novel.agency.character_turn") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      atChapterOrder: previewChapter?.order ?? 1,
      round: 1,
      publicSituationSummary: "旧邮局即将拆除，相关档案将在三天内转移。",
      character: {
        characterId: "preview-char",
        name: "林舟",
        longTermGoal: "查明十年前失踪案真相",
        currentGoal: "在档案转移前拿到旧登记簿",
        coreDesire: "保护家人不再受牵连",
        greatestFear: "线索在自己手里彻底断掉",
        moralLine: "绝不牵连无辜旁人",
        knownFacts: ["老邮递员保存着旧邮戳印模"],
        misconceptions: ["以为同伴尚不知晓旧信存在"],
        hiddenSecrets: ["手中藏有半张残缺挂号单"],
        availableResources: ["旧邮局后门钥匙"],
        currentRelations: ["与老邮递员互相试探"],
      },
      publicEventsFromPreviousRound: [],
    };
  }

  if (prompt.id === "novel.review.focused_plan") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      userRequest: "前二十章有没有重复写主角被人看不起？",
      totalChapters: 20,
      currentChapterOrder: previewChapter?.order ?? 1,
      chapterDirectory: [
        {
          order: previewChapter?.order ?? 1,
          title: previewChapter?.title || "雨夜来信",
          wordCount: 2500,
          hasContent: true,
        },
      ],
      characterNames: ["林舟"],
    };
  }

  if (prompt.id === "novel.review.focused_chapter_evidence") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      userRequest: "检查主角说话是否同质化",
      planObjective: "提取主角与配角的关键对话样本",
      targets: ["林舟", "配角"],
      comparisonMethod: "对比口癖、句式与信息表达方式",
      requiredEvidence: ["角色对白原句"],
      chapterOrder: previewChapter?.order ?? 1,
      chapterTitle: previewChapter?.title || "雨夜来信",
      paragraphs: {
        "1": previewChapter?.content?.trim() || "“这事没得商量。”他冷声说道。",
      },
      characterNames: ["林舟"],
      reviewMode: "cross_chapter",
      targetChapterRange: { fromOrder: 1, toOrder: 3, totalTargetChapters: 3 },
      peerChapterSummaries: [],
    };
  }

  if (prompt.id === "novel.review.focused_cross_chapter_synthesis") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      userRequest: "检查主角说话是否同质化",
      planObjective: "跨章汇总角色对白差异",
      comparisonMethod: "对比口癖、句式与信息表达方式",
      targets: ["林舟", "配角"],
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
  }

  if (prompt.id === "novel.review.checkup_chapter_signals") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      bookPremise: "现代悬疑",
      totalChapters: 20,
      chapterOrder: previewChapter?.order ?? 1,
      chapterTitle: previewChapter?.title || "雨夜来信",
      paragraphs: {
        "1": previewChapter?.content?.trim() || "他把铜钥匙放进衣袋，转身出门。",
      },
      characterNames: ["林舟"],
      previousEnding: null,
    };
  }

  if (prompt.id === "novel.review.full_book_checkup_summary") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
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
  }

  if (prompt.id === "novel.review.checkup_candidate_preview") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      chapterOrder: previewChapter?.order ?? 1,
      chapterTitle: previewChapter?.title || "雨夜来信",
      paragraph: 1,
      originalText: previewChapter?.content?.trim() || "他冷冷地说：“你走吧。”",
      neighborBefore: "",
      neighborAfter: "",
      issueTitle: "对白语气与其他角色趋同",
      issueImpact: "人物辨识度下降",
      suggestedDirection: "改为符合角色克制性格的动作与短句",
    };
  }

  if (prompt.id === "novel.learning.comparative_study") {
    return {
      targetBookTitle: previewNovel?.title || "旧城暗号",
      referenceTitle: "参考样稿",
      fromChapterOrder: 1,
      toChapterOrder: 3,
      focusQuestion: "比较前三章的冲突切入与回报节奏",
      referenceChapters: [{ order: 1, title: "参考第一章", content: "开篇即出现危机。" }],
      targetChapters: [
        {
          order: previewChapter?.order ?? 1,
          title: previewChapter?.title || "雨夜来信",
          content: previewChapter?.content?.trim() || "开篇交代日常背景。",
        },
      ],
    };
  }

  if (prompt.id === "novel.context.prose_query_expand") {
    return {
      queries: ["青铜钥匙", "旧信"],
      chapterCountInScope: previewChapter?.order ?? 12,
    };
  }

  if (prompt.id === "novel.context.change_impact_causal") {
    return {
      sourceChapterOrder: previewChapter?.order ?? 5,
      changeKind: "edit",
      previousExcerpt: "原稿：阿木把钥匙交给周晚。",
      nextExcerpt: previewChapter?.content?.trim() || "新稿：阿木把钥匙扔进江里。",
      changedFactTerms: ["钥匙"],
      affectedCharacterNames: ["周晚"],
      candidateChapters: [
        {
          chapterOrder: (previewChapter?.order ?? 5) + 7,
          chapterTitle: "后文候选",
          excerpt: "林舟对周晚产生动摇，想起旧钥匙。",
        },
      ],
    };
  }

  if (prompt.id === "novel.learning.post_revision_recheck") {
    return {
      bookTitle: previewNovel?.title || "旧城暗号",
      originalQuestion: "检查开篇节奏是否拖沓",
      fromChapterOrder: previewChapter?.order ?? 1,
      toChapterOrder: previewChapter?.order ?? 1,
      chapters: [
        {
          chapterOrder: previewChapter?.order ?? 1,
          chapterTitle: previewChapter?.title || "雨夜来信",
          beforeContent: "他坐了很久，想了很多过去的事。",
          afterContent: previewChapter?.content?.trim() || "电话响到第三声，他才伸手按住。",
        },
      ],
    };
  }

  if (prompt.id === "world.layer.generate") {
    return {
      layerKey: "foundation",
      targetFields: ["background", "geography"],
      worldName: "旧城",
      worldType: "都市异闻",
      templateName: "都市悬疑",
      templateDescription: "现实城市表层下隐藏长期运转的秘密秩序。",
      classicElements: ["旧城区", "地下组织", "线索暗号"],
      pitfalls: ["不要把所有谜团一次解释完", "不要让规则只停留在概念"],
      axioms: "旧城的暗号系统真实存在，并会影响人物行动。",
      summary: "旧城由表面生活区和地下线索网络构成。",
      blueprintPromptBlock: "核心舞台是废弃仓库、老街和被遮蔽的档案站。",
      existingJson: "{}",
      ragContext: "无额外参考。",
    };
  }

  if (prompt.id === "world.layer.localize") {
    return {
      layerKey: "foundation",
      layerFields: ["background", "geography"],
      sourcePayloadJson: JSON.stringify({
        background: "Old city has a hidden clue network.",
        geography: "Warehouse district, old streets, archive station.",
      }),
    };
  }

  if (prompt.id === "writingFormula.extract.stream") {
    return {
      extractLevel: "standard",
      focusAreas: ["节奏", "句式", "画面感"],
      sourceText: "门外脚步声停住了。林澈按住呼吸，指尖擦过墙上的暗号，忽然明白这不是警告，而是邀请。",
    };
  }

  if (prompt.id === "novel.chapter_editor.rewrite_candidates") {
    return {
      operation: "polish",
      operationLabel: "润色选中片段",
      scope: "selection",
      customInstruction: "",
      selectedText: "门外脚步声停住了。林澈按住呼吸，指尖擦过墙上的暗号。",
      beforeParagraphs: ["旧仓库里只剩一盏忽明忽暗的灯。"],
      afterParagraphs: ["下一秒，铁门被人从外面轻轻推开。"],
      goalSummary: "让主角发现关键线索，并用外部压力制造章末紧张感。",
      chapterSummary: "主角进入旧仓库，发现暗号，同时意识到追踪者已经逼近。",
      styleSummary: "冷峻、克制、动作细节清晰。",
      characterStateSummary: "主角警惕但仍愿意冒险推进调查。",
      worldConstraintSummary: "旧城暗号是真实线索，不是幻觉或普通涂鸦。",
      macroContextSummary: "本章负责把主角卷入旧城秘密的第一层门槛。",
      resolvedIntentSummary: "让片段更自然，并加强悬疑压力。",
      constraintsText: "不改变暗号存在、门外有人逼近和主角正在调查这三个事实。",
    };
  }

  return {
    goal: "查看提示词预览",
    messages: [],
    contextMode: "novel",
    novelId: "novel-1",
    chapterTitle: "示例章节",
    chapterMission: "让主角发现关键线索。",
  };
}

interface UsePromptPreviewInput {
  prompt: PromptCatalogItem | null;
  entrypoint: string;
  novelId?: string;
  chapterId?: string;
  previewNovel?: PreviewNovel | null;
  previewChapter?: PreviewChapter | null;
  slotOverrides: PromptSlotDrafts;
  templateDraft?: PromptTemplateJson;
}

export function usePromptPreview(input: UsePromptPreviewInput) {
  const {
    chapterId,
    entrypoint,
    novelId,
    previewChapter,
    previewNovel,
    prompt,
    slotOverrides,
    templateDraft,
  } = input;
  const [streamedTestRun, setStreamedTestRun] = useState<PromptTestRunResult | null>(null);
  const streamedTestRunRef = useRef<{
    prompt: PromptCatalogItem;
    llm?: PromptTestRunPayload["llm"];
    startedAt: number;
  } | null>(null);
  const testRunStream = useSSE({
    onDone: (outputText) => {
      const current = streamedTestRunRef.current;
      if (!current) {
        return;
      }
      setStreamedTestRun({
        prompt: current.prompt,
        outputType: "text",
        output: outputText,
        outputText,
        messages: [],
        context: {
          blocks: [],
          selectedBlockIds: [],
          droppedBlockIds: [],
          summarizedBlockIds: [],
          estimatedInputTokens: 0,
        },
        meta: {
          provider: current.llm?.provider,
          model: current.llm?.model,
          latencyMs: Date.now() - current.startedAt,
        },
        diagnostics: {
          missingRequiredGroups: [],
          resolverErrors: [],
          notes: [],
        },
      });
    },
  });

  const buildPayload = useCallback((): PromptPreviewPayload => {
    if (!prompt) {
      throw promptUiError("selectPromptToPreview");
    }
    const executionNovelId = novelId || undefined;
    const executionChapterId = novelId ? chapterId || previewChapter?.id : undefined;
    const hasRealChapterContext = Boolean(novelId && executionChapterId && previewChapter);
    const openingPreview = buildOpeningDirectionPreview(prompt);
    return {
      promptKey: prompt.key,
      promptInput: openingPreview?.promptInput ?? buildPreviewPromptInput(prompt, previewNovel, previewChapter),
      executionContext: {
        entrypoint,
        novelId: executionNovelId,
        chapterId: executionChapterId,
        userGoal: "查看提示词预览",
        resourceBindings: {
          novelId: executionNovelId,
          ...(executionChapterId ? { chapterId: executionChapterId } : {}),
        },
        metadata: openingPreview?.metadata ?? buildPreviewExecutionMetadata(prompt, hasRealChapterContext),
      },
      maxContextTokens: prompt.contextPolicy.maxTokensBudget,
      slotOverrides,
      templateDraft,
    };
  }, [
    chapterId,
    entrypoint,
    novelId,
    previewChapter,
    previewNovel,
    prompt,
    slotOverrides,
    templateDraft,
  ]);

  const previewMutation = useMutation({
    mutationFn: () => previewPrompt(buildPayload()),
  });

  const testRunMutation = useMutation({
    mutationFn: (llm?: PromptTestRunPayload["llm"]) => {
      const payload: PromptTestRunPayload = {
        ...buildPayload(),
        ...(llm ? { llm } : {}),
      };
      return testRunPrompt(payload);
    },
  });

  const hasTemplateDraft = Boolean(templateDraft);
  useEffect(() => {
    streamedTestRunRef.current = null;
    testRunStream.reset();
    previewMutation.reset();
    testRunMutation.reset();
    setStreamedTestRun(null);
  }, [prompt?.key, novelId, chapterId, entrypoint, hasTemplateDraft]);

  const generatePreview = useCallback(() => {
    previewMutation.mutate();
  }, [previewMutation]);

  const generateTestRun = useCallback((llm?: PromptTestRunPayload["llm"]) => {
    if (prompt?.outputType === "text") {
      testRunMutation.reset();
      setStreamedTestRun(null);
      streamedTestRunRef.current = { prompt, llm, startedAt: Date.now() };
      void testRunStream.start("/prompt-workbench/test-run/stream", {
        ...buildPayload(),
        ...(llm ? { llm } : {}),
      });
      return;
    }
    testRunMutation.mutate(llm);
  }, [buildPayload, prompt, testRunMutation, testRunStream]);

  return {
    generatePreview,
    generateTestRun,
    preview: previewMutation.data?.data ?? null,
    previewMutation,
    testRun: streamedTestRun ?? testRunMutation.data?.data ?? null,
    testRunStreamOutput: testRunStream.isStreaming || testRunStream.error ? testRunStream.content : "",
    isTestRunPending: testRunStream.isStreaming || testRunMutation.isPending,
    testRunError: (streamedTestRunRef.current ? testRunStream.error : null)
      ?? (testRunMutation.error instanceof Error ? presentPromptFeedback(testRunMutation.error) : null),
    testRunMutation,
    resetPreview: previewMutation.reset,
  };
}
