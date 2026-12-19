import type { PrismaClient } from "@prisma/client";
import type { CreativeCarryoverContract } from "@ai-novel/shared/types/creativeCarryoverContract";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {
  DIRECTOR_MAX_TARGET_CHAPTER_COUNT,
  DIRECTOR_MIN_TARGET_CHAPTER_COUNT,
  type DirectorCandidate,
  type DirectorConfirmRequest,
} from "@ai-novel/shared/types/novelDirector";
import {
  clampBookDefaultChapterLength,
  resolveLengthBudgetContract,
} from "@ai-novel/shared/types/chapterLengthControl";
import { getWritingLanguageScaleDefaults } from "@ai-novel/shared/types/writingLanguageDefaults";
import type {
  BookOpeningBrief,
  BookOpeningTrialPreference,
  BookOpeningTurnPayload,
  LaunchBookOpeningInput,
  LaunchBookOpeningResult,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import type { BookGoal } from "@ai-novel/shared/types/director/bookGoal";
import { AppError } from "../../../middleware/errorHandler";
import { creativeCarryoverContractService } from "../../../services/novel/director/reference";
import { getLLMSelectionSettings } from "../../../services/settings/LLMSelectionSettingsService";
import {
  attachTentativeBookGoalStatement,
  buildFallbackBookGoalFromStatement,
  buildOpeningBriefBookGoalContext,
  organizeBookGoalFromInput,
} from "../bookGoal";
import { launchNewDirectorBook } from "../newBook";
import { isOpeningBriefLaunchable } from "./brief";
import { resolveOpeningReferenceBrief } from "./reference";
import { formatTrialPreferenceForLaunch, listOpeningTrialScenes, toTrialPreference } from "./trial";

export function resolveOpeningEndingSelection(
  brief: BookOpeningBrief,
  overrides?: LaunchBookOpeningInput,
): {
  authorConfirmedEnding: string;
  tentativeEnding: string;
  effectiveEndingDirection: string;
} {
  const hasExplicitOverride = overrides?.endingDirection !== undefined;
  const rawOverride = typeof overrides?.endingDirection === "string"
    ? overrides.endingDirection.trim()
    : "";
  const rawBriefEnding = brief.endingDirection.trim();

  if (hasExplicitOverride) {
    if (!rawOverride) {
      return { authorConfirmedEnding: "", tentativeEnding: "", effectiveEndingDirection: "" };
    }
    if (overrides?.endingDirectionAuthorConfirmed) {
      return {
        authorConfirmedEnding: rawOverride,
        tentativeEnding: "",
        effectiveEndingDirection: rawOverride,
      };
    }
    return {
      authorConfirmedEnding: "",
      tentativeEnding: rawOverride,
      effectiveEndingDirection: rawOverride,
    };
  }

  if (overrides?.endingDirectionAuthorConfirmed && rawBriefEnding) {
    return {
      authorConfirmedEnding: rawBriefEnding,
      tentativeEnding: "",
      effectiveEndingDirection: rawBriefEnding,
    };
  }

  return {
    authorConfirmedEnding: "",
    tentativeEnding: rawBriefEnding,
    effectiveEndingDirection: rawBriefEnding,
  };
}

export function buildOpeningConfirmRequest(input: {
  sessionId: string;
  brief: BookOpeningBrief;
  conversationSummary: string;
  readyToLaunch?: boolean;
  overrides?: LaunchBookOpeningInput;
  creativeCarryoverContract?: CreativeCarryoverContract;
  adoptedTrialPreference?: BookOpeningTrialPreference | null;
  bookGoal?: BookGoal | null;
}): DirectorConfirmRequest {
  const { sessionId, brief, conversationSummary, readyToLaunch, overrides, adoptedTrialPreference, bookGoal } = input;
  if (brief.narrativeForm === "short_story") {
    throw new AppError("这是短篇方案，请从开书方案中的「转到短篇创作」继续。", 400, { uiMessage: { key: "serviceErrors:thisIsAShortStoryContinueFromTheShortStory" } });
  }
  const workingTitle = (overrides?.workingTitle ?? brief.workingTitle).trim();
  const logline = brief.logline.trim();
  if (!workingTitle || !logline) {
    throw new AppError("开书方案还缺少书名或一句话故事核心，请先和 AI 再聊一轮补充完整。", 400, { uiMessage: { key: "serviceErrors:theProposalNeedsATitleOrAOneSentencePremise" } });
  }

  const writingLanguage = overrides?.writingLanguage ?? brief.writingLanguage;
  const estimatedChapterCount = Math.min(
    DIRECTOR_MAX_TARGET_CHAPTER_COUNT,
    Math.max(DIRECTOR_MIN_TARGET_CHAPTER_COUNT, Math.round(overrides?.estimatedChapterCount ?? brief.estimatedChapterCount ?? 80)),
  );
  const rawDefaultChapterLength = overrides?.defaultChapterLength
    ?? brief.defaultChapterLength
    ?? getWritingLanguageScaleDefaults(writingLanguage).defaultChapterLength;
  const defaultChapterLength = clampBookDefaultChapterLength(rawDefaultChapterLength);
  const chapterLengthBudget = resolveLengthBudgetContract(defaultChapterLength);
  const worldSetupMode = overrides?.worldSetupMode ?? brief.worldSetupMode;
  const runMode = overrides?.runMode ?? brief.runMode;
  const referenceBookAnalysisId = brief.referenceBookAnalysisId?.trim() || undefined;
  const referenceClosenessMode = referenceBookAnalysisId
    ? (overrides?.referenceClosenessMode ?? brief.referenceClosenessMode ?? "same_genre_skeleton")
    : undefined;
  const {
    authorConfirmedEnding,
    tentativeEnding,
    effectiveEndingDirection,
  } = resolveOpeningEndingSelection(brief, overrides);

  const candidate: DirectorCandidate = {
    id: `opening-chat-${sessionId}`,
    workingTitle,
    titleOptions: [workingTitle, ...brief.alternateTitles.filter(t => t !== workingTitle)].slice(0, 5).map(title => ({
      title,
      clickRate: 85,
      style: "high_concept" as const,
      angle: brief.hookStrategy || logline.slice(0, 80),
      reason: brief.sellingPoint || logline.slice(0, 120),
    })),
    logline,
    positioning: brief.positioning || brief.genreName || logline.slice(0, 120),
    sellingPoint: brief.sellingPoint || logline,
    coreConflict: brief.coreConflict || logline,
    protagonistPath: brief.protagonistPath || logline,
    endingDirection: effectiveEndingDirection,
    hookStrategy: brief.hookStrategy || logline,
    progressionLoop: brief.progressionLoop || (writingLanguage === "en"
      ? "Discover pressure -> make a decisive move -> pay off with a visible gain and raise the next stake."
      : "发现矛盾 -> 主动破局 -> 兑现阶段爽点并牵出更高层级危机。"),
    whyItFits: brief.targetAudience
      ? (writingLanguage === "en"
        ? `Tailored for ${brief.targetAudience} based on the author's conversational opening brief.`
        : `根据作者对话开书方案定制，面向：${brief.targetAudience}。`)
      : (writingLanguage === "en"
        ? "Synthesized directly from the author's conversational opening session."
        : "由作者与 AI 开书向导多轮对话打磨成型。"),
    toneKeywords: brief.toneKeywords.length > 0
      ? brief.toneKeywords
      : [writingLanguage === "en" ? "Engaging" : "强代入"],
    targetChapterCount: estimatedChapterCount,
  };

  const trialLaunchFormat = adoptedTrialPreference
    ? formatTrialPreferenceForLaunch(adoptedTrialPreference, writingLanguage)
    : null;
  const combinedStyleToneTags = Array.from(
    new Set([
      ...brief.toneKeywords,
      ...(trialLaunchFormat?.styleToneTags ?? []),
    ].map((item) => item.trim()).filter(Boolean)),
  );

  const ideaLines = [
    `${writingLanguage === "en" ? "Working Title" : "暂定书名"}：${workingTitle}`,
    `${writingLanguage === "en" ? "Core Premise" : "核心设定"}：${logline}`,
    brief.sellingPoint ? `${writingLanguage === "en" ? "Selling Point" : "核心卖点"}：${brief.sellingPoint}` : null,
    brief.coreConflict ? `${writingLanguage === "en" ? "Core Conflict" : "核心冲突"}：${brief.coreConflict}` : null,
    brief.protagonistPath ? `${writingLanguage === "en" ? "Protagonist Arc" : "主角成长线"}：${brief.protagonistPath}` : null,
    authorConfirmedEnding
      ? `${writingLanguage === "en" ? "Ending Direction" : "结局方向"}：${authorConfirmedEnding}`
      : (tentativeEnding
        ? `${writingLanguage === "en" ? "Ending Direction" : "结局方向"}：${tentativeEnding}${writingLanguage === "en" ? " (tentative AI suggestion, adjustable)" : "（AI 暂定参考，非作者硬锁定）"}`
        : null),
    brief.first30ChapterPromise ? `${writingLanguage === "en" ? "First 30 Chapters Promise" : "前 30 章承诺"}：${brief.first30ChapterPromise}` : null,
    brief.mechanicsSummary ? `${writingLanguage === "en" ? "Operating Mechanics" : "全书适用运行机制"}：${brief.mechanicsSummary}` : null,
    chapterLengthBudget
      ? (writingLanguage === "en"
        ? `Target Chapter Length: ~${chapterLengthBudget.targetWordCount} words (acceptable range: ${chapterLengthBudget.softMinWordCount}-${chapterLengthBudget.softMaxWordCount})`
        : `每章目标字数：约 ${chapterLengthBudget.targetWordCount} 字（可接受区间 ${chapterLengthBudget.softMinWordCount}-${chapterLengthBudget.softMaxWordCount} 字）`)
      : null,
    trialLaunchFormat ? trialLaunchFormat.ideaGuidanceLine : null,
    brief.aiAssumptions.length > 0
      ? `${writingLanguage === "en" ? "Tentative AI Assumptions (adjustable, not hard locks)" : "AI 暂定假设（非作者硬锁定，不得扩写成全书禁令）"}：${brief.aiAssumptions.join("；")}`
      : null,
    readyToLaunch === false
      ? (writingLanguage === "en"
        ? "Confirmation Note: Launched early before all follow-up choices were finalized; treat AI-proposed chapter count, ending direction, and opening locale as adjustable defaults rather than hard book-wide ceilings."
        : "确认范围提示：作者在开书讨论未全部收尾前即启动规划；方案中由 AI 暂定补全的篇幅、终局与开篇地点仅作可调整默认项，不得硬化为全书唯一舞台或不可突破的红线。")
      : null,
    referenceBookAnalysisId && brief.referenceBookTitle
      ? `${writingLanguage === "en" ? "Reference Book" : "参考作品"}：${brief.referenceBookTitle}（${referenceClosenessMode === "structure_only" ? (writingLanguage === "en" ? "Structure reference" : "结构借鉴") : (writingLanguage === "en" ? "Same-genre re-imagining" : "同题仿写")}）`
      : null,
    referenceBookAnalysisId && brief.referenceCarryoverSummary
      ? `${writingLanguage === "en" ? "Reference Carryover Plan" : "参考承接方案"}：${brief.referenceCarryoverSummary}`
      : null,
    conversationSummary.trim() ? `${writingLanguage === "en" ? "Author Notes" : "对话要点"}：${conversationSummary.trim()}` : null,
  ].filter(Boolean);

  return {
    idea: ideaLines.join("\n"),
    title: workingTitle,
    description: logline,
    writingLanguage,
    writingMode: "original",
    bookSellingPoint: brief.sellingPoint || undefined,
    styleTone: combinedStyleToneTags.length > 0 ? combinedStyleToneTags.join("、") : undefined,
    estimatedChapterCount,
    defaultChapterLength,
    genreId: brief.genreId || undefined,
    primaryStoryModeId: brief.primaryStoryModeId || undefined,
    targetAudience: brief.targetAudience || undefined,
    first30ChapterPromise: brief.first30ChapterPromise || undefined,
    referenceBookAnalysisId,
    referenceBookAnalysisSections: referenceBookAnalysisId
      ? ["overview", "plot_structure", "themes", "style_technique", "market_highlights"]
      : undefined,
    referenceClosenessMode,
    ...(input.creativeCarryoverContract ? { creativeCarryoverContract: input.creativeCarryoverContract } : {}),
    ...(bookGoal ? { bookGoal } : {}),
    worldSetupMode,
    runMode,
    ...(overrides?.polishChapterTitles ? { polishChapterTitles: true } : {}),
    provider: overrides?.provider as LLMProvider | undefined,
    model: overrides?.model,
    candidate,
  };
}

async function generateOpeningCarryover(
  brief: BookOpeningBrief,
  overrides: LaunchBookOpeningInput | undefined,
): Promise<CreativeCarryoverContract | undefined> {
  const bookAnalysisId = brief.referenceBookAnalysisId;
  if (!bookAnalysisId) return undefined;

  try {
    const selection = overrides?.provider && overrides.model ? null : await getLLMSelectionSettings();
    const result = await creativeCarryoverContractService.generate({
      writingLanguage: overrides?.writingLanguage ?? brief.writingLanguage,
      mode: "adaptation",
      closenessMode: brief.referenceClosenessMode ?? undefined,
      bookAnalysisId,
      provider: overrides?.provider ?? selection?.provider,
      model: overrides?.model ?? selection?.model,
    });
    if (result.status === "ready") return { ...result.contract, adopted: true };

    console.warn("[book-opening] Carryover contract has insufficient material", {
      bookAnalysisId,
      missingSectionTitles: result.missingSectionTitles,
    });
  } catch (error) {
    console.warn("[book-opening] Carryover contract generation failed", {
      bookAnalysisId,
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
  }
  return undefined;
}

export async function launchBookFromOpeningSession(input: {
  db: PrismaClient;
  sessionId: string;
  latestCompletedTurnId: string;
  latestPayload: BookOpeningTurnPayload;
  conversationSummary: string;
  overrides?: LaunchBookOpeningInput;
}): Promise<LaunchBookOpeningResult> {
  const { db, sessionId, latestCompletedTurnId, latestPayload, conversationSummary, overrides } = input;

  if (latestPayload.launchedNovelId) {
    const existingNovel = await db.novel.findUnique({
      where: { id: latestPayload.launchedNovelId },
      select: { id: true, title: true },
    });
    if (existingNovel) {
      return {
        novelId: existingNovel.id,
        title: existingNovel.title,
        workflowTaskId: "",
        route: `/lab/director/${encodeURIComponent(existingNovel.id)}`,
      };
    }
  }

  if (!isOpeningBriefLaunchable(latestPayload.brief)) {
    throw new AppError("开书方案还不够完整，请先和 AI 确认书名与故事核心后再开书。", 400, { uiMessage: { key: "serviceErrors:confirmTheTitleAndPremiseWithAiBeforeCreatingThe" } });
  }

  const { brief: referenceBrief } = await resolveOpeningReferenceBrief(latestPayload.brief, overrides ?? {});
  let adoptedTrialPreference: BookOpeningTrialPreference | null = null;
  if (overrides?.adoptedTrialId !== null) {
    const trialState = await listOpeningTrialScenes(db, sessionId);
    if (typeof overrides?.adoptedTrialId === "string") {
      const explicitScene = trialState.trialScenes.find(
        (scene) => scene.id === overrides.adoptedTrialId && scene.status === "completed",
      );
      if (!explicitScene) {
        throw new AppError("所选的试写定调已失效或尚未完成，请刷新后重试。", 400, { uiMessage: { key: "serviceErrors:theSelectedSampleIsNoLongerAvailableOrStillBeing" } });
      }
      adoptedTrialPreference = toTrialPreference(explicitScene);
    } else {
      adoptedTrialPreference = trialState.adoptedTrialPreference;
    }
  }
  const creativeCarryoverContract = referenceBrief.narrativeForm === "short_story"
    ? undefined
    : await generateOpeningCarryover(referenceBrief, overrides);
  const {
    authorConfirmedEnding,
    tentativeEnding,
    effectiveEndingDirection,
  } = resolveOpeningEndingSelection(referenceBrief, overrides);
  let initialBookGoal: BookGoal | null = overrides?.bookGoal ?? null;
  if (!initialBookGoal && referenceBrief.narrativeForm !== "short_story" && (authorConfirmedEnding || tentativeEnding)) {
    try {
      const writingLanguage = overrides?.writingLanguage ?? referenceBrief.writingLanguage;
      const estimatedChapterCount = overrides?.estimatedChapterCount ?? referenceBrief.estimatedChapterCount ?? 80;
      const bookContextText = buildOpeningBriefBookGoalContext(referenceBrief, {
        estimatedChapterCount,
        writingLanguage,
      });
      const authorConfirmed = authorConfirmedEnding.trim().length > 0;
      initialBookGoal = await organizeBookGoalFromInput({
        authorStatement: authorConfirmed ? authorConfirmedEnding : "",
        authorStatementConfirmed: authorConfirmed,
        bookContextText,
        tentativeAiEndingDirection: authorConfirmed ? undefined : tentativeEnding,
        aiAssumptions: referenceBrief.aiAssumptions,
        writingLanguage,
        provider: overrides?.provider,
        model: overrides?.model,
      });
      if (initialBookGoal && !authorConfirmed && tentativeEnding) {
        initialBookGoal = attachTentativeBookGoalStatement(initialBookGoal, tentativeEnding);
      }
    } catch (error) {
      console.warn("[book-opening] Initial book goal organization failed; continuing launch", {
        sessionId,
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
      initialBookGoal = buildFallbackBookGoalFromStatement(authorConfirmedEnding);
    }
  }
  const confirmRequest = buildOpeningConfirmRequest({
    sessionId,
    brief: referenceBrief,
    conversationSummary,
    readyToLaunch: latestPayload.readyToLaunch,
    overrides,
    creativeCarryoverContract,
    adoptedTrialPreference,
    bookGoal: initialBookGoal,
  });

  const launched = await launchNewDirectorBook(confirmRequest, sessionId, "original_opening");
  const updatedPayload: BookOpeningTurnPayload = {
    ...latestPayload,
    brief: {
      ...referenceBrief,
      workingTitle: confirmRequest.title ?? latestPayload.brief.workingTitle,
      endingDirection: effectiveEndingDirection,
      estimatedChapterCount: confirmRequest.estimatedChapterCount ?? latestPayload.brief.estimatedChapterCount,
      defaultChapterLength: confirmRequest.defaultChapterLength ?? latestPayload.brief.defaultChapterLength ?? null,
      writingLanguage: confirmRequest.writingLanguage ?? latestPayload.brief.writingLanguage,
      worldSetupMode: confirmRequest.worldSetupMode ?? latestPayload.brief.worldSetupMode,
      runMode: (confirmRequest.runMode as BookOpeningBrief["runMode"] | undefined) ?? latestPayload.brief.runMode,
    },
    launchedNovelId: launched.novel.id,
    launchedTitle: launched.novel.title,
  };

  await db.agentConversationTurn.update({
    where: { id: latestCompletedTurnId },
    data: { resultPayloadJson: JSON.stringify(updatedPayload) },
  });

  return {
    novelId: launched.novel.id,
    title: launched.novel.title,
    workflowTaskId: launched.workflowTaskId,
    route: `/lab/director/${encodeURIComponent(launched.novel.id)}`,
  };
}
