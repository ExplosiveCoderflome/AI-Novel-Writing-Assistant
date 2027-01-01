import type {
  ChapterRepairContext,
  ChapterReviewContext,
  ChapterWriteContext,
} from "@ai-novel/shared/types/chapterRuntime";
import { createContextBlock } from "../../../core/contextBudget";
import type { PromptContextBlock } from "../../../core/promptTypes";
import { buildWriterStyleContractText } from "../../../../services/styleEngine/styleContractText";
import {
  buildCharacterGuidanceText,
  buildParticipantText,
  buildPendingCandidateGuardText,
  buildRelationStageText,
  compactText,
  resolveTargetWordRange,
  renderBookContractText,
  takeUnique,
  toListBlock,
} from "../chapterLayeredContextShared";
import { normalizeChapterWriteContext } from "./chapterContextPolicies";
import { buildCompletedMilestonesBlock, buildPayoffReminderText } from "./chapterHistoricalContext";
import {
  classifyTieredChapterConstraints,
  isCommercialPacingRelaxedProfile,
  isUnifiedTieredConstraintProfile,
  renderTieredConstraintLedgerBlock,
} from "../literaryConstraintTiering";

export const WRITER_FORBIDDEN_GROUPS = [
  "full_outline",
  "full_bible",
  "all_characters",
  "all_audit_issues",
  "anti_copy_corpus",
  "raw_rag_dump",
] as const;

export type ChapterWriterBlockMode = "full" | "incremental" | "review" | "repair";

interface ChapterWriterBlockOptions {
  mode?: ChapterWriterBlockMode;
  customEndingHookPreference?: string | null;
  incrementalContext?: {
    previousRoundSummary?: string | null;
    roundInstruction?: string | null;
    currentSceneProgress?: string | null;
  } | null;
}

export function sanitizeWriterContextBlocks(blocks: PromptContextBlock[]): {
  allowedBlocks: PromptContextBlock[];
  removedBlockIds: string[];
} {
  const forbidden = new Set<string>(WRITER_FORBIDDEN_GROUPS);
  const removedBlockIds = blocks
    .filter((block) => forbidden.has(block.group))
    .map((block) => block.id);
  return {
    allowedBlocks: blocks.filter((block) => !forbidden.has(block.group)),
    removedBlockIds,
  };
}

function hasLedgerPressure(writeContext: ChapterWriteContext): boolean {
  return writeContext.ledgerUrgentItems.length > 0
    || writeContext.ledgerOverdueItems.length > 0
    || writeContext.ledgerPendingItems.length > 0;
}

function hasCharacterResourcePressure(writeContext: ChapterWriteContext): boolean {
  const context = writeContext.characterResourceContext;
  if (!context) {
    return false;
  }
  return context.availableItems.length > 0
    || context.setupNeededItems.length > 0
    || context.blockedItems.length > 0
    || context.highRiskCommittedItems.length > 0
    || context.pendingProposalItems.length > 0
    || context.riskSignals.length > 0;
}

function buildCharacterHardFactsText(writeContext: ChapterWriteContext): string {
  const hardFacts = writeContext.characterHardFacts ?? [];
  if (hardFacts.length === 0) {
    return [
      "【角色硬事实】",
      "当前没有已登记的角色硬事实；不得凭空改写角色阵营、身份、境界、所在地或行动可用性。",
      "如章节任务没有明确要求，不要新增不可逆角色状态。",
    ].join("\n");
  }
  const hasPendingReviewFields = hardFacts.some((fact) => (fact.pendingReviewFields ?? []).length > 0);

  return [
    "【角色硬事实】",
    "以下内容是正文生成前的不可违背写作约束，优先级高于软性人物简介。",
    hardFacts.some(fact => fact.locationState)
      ? "位置记录是章前最后确认位置，不是不可移动的设定。逐角色继承：未出场不搬动，当前视角场景不等于所有人所在地。需换地点时写出可信移动或时空衔接，遵守囚禁、伤势、行动限制；回忆、梦境、计划和转述不改变现实位置。基础设定尚无正文证据，未知位置不得臆定为同场。位置待核对项保留疑点，不能当作已发生的移动。" : "",
    hasPendingReviewFields
      ? "标记为待确认的当前状态/当前目标只作参考；如与最新剧情冲突，可按合理逻辑调整。"
      : "",
    ...hardFacts.slice(0, 8).map((fact) => {
      const pendingReviewFields = new Set(fact.pendingReviewFields ?? []);
      const parts = takeUnique([
        fact.role ? `角色定位=${fact.role}` : "",
        fact.identityLabel ? `身份=${fact.identityLabel}` : "",
        fact.factionLabel ? `阵营=${fact.factionLabel}` : "",
        fact.stanceLabel ? `立场=${fact.stanceLabel}` : "",
        fact.powerLevel ? `战力=${fact.powerLevel}` : "",
        fact.realm ? `境界=${fact.realm}` : "",
        fact.currentLocation ? `当前位置=${fact.currentLocation}` : "",
        fact.locationState ? fact.locationState.source === "chapter"
          ? `位置来源=第${fact.locationState.sourceChapterOrder}章；证据=${fact.locationState.evidence}`
          : "位置来源=基础设定或未知，尚无正文位置记录" : "",
        fact.locationState?.concern ? `位置待核对=${fact.locationState.concern}` : "",
        fact.availability ? `可出场状态=${fact.availability}` : "",
        fact.currentState
          ? pendingReviewFields.has("currentState")
            ? `当前状态(待确认，如与最新剧情冲突可按合理逻辑调整)=${fact.currentState}`
            : `当前状态=${fact.currentState}`
          : "",
        fact.currentGoal
          ? pendingReviewFields.has("currentGoal")
            ? `当前目标(待确认，如与最新剧情冲突可按合理逻辑调整)=${fact.currentGoal}`
            : `当前目标=${fact.currentGoal}`
          : "",
        fact.prohibitions.length > 0 ? `禁止误写=${fact.prohibitions.join(" / ")}` : "",
      ], 12);
      return `- ${fact.name}: ${parts.join(" | ")}`;
    }),
  ].filter(Boolean).join("\n");
}

function buildResourceItemLine(item: NonNullable<ChapterWriteContext["characterResourceContext"]>["availableItems"][number]): string {
  const holder = item.holderCharacterName ? `holder=${item.holderCharacterName}` : "holder=unknown";
  const window = item.expectedUseStartChapterOrder || item.expectedUseEndChapterOrder
    ? `window=${item.expectedUseStartChapterOrder ?? "?"}-${item.expectedUseEndChapterOrder ?? "?"}`
    : "";
  const constraints = item.constraints.length > 0 ? `constraints=${item.constraints.slice(0, 2).join(" / ")}` : "";
  return `${item.name} [${item.status}; ${holder}; ${item.narrativeFunction}] ${item.summary}${window ? ` | ${window}` : ""}${constraints ? ` | ${constraints}` : ""}`;
}

function buildResourceProposalLine(item: NonNullable<ChapterWriteContext["characterResourceContext"]>["pendingProposalItems"][number]): string {
  const evidence = item.evidence[0] ? ` | evidence=${item.evidence[0]}` : "";
  return `${item.summary} [risk=${item.riskLevel}; status=${item.status}]${evidence}`;
}

function buildCharacterResourceContextBlock(writeContext: ChapterWriteContext): string {
  const context = writeContext.characterResourceContext;
  if (!context) {
    return "";
  }
  return [
    `Resource ledger summary: ${context.summary}`,
    toListBlock("Available resources", context.availableItems.slice(0, 6).map(buildResourceItemLine)),
    toListBlock("Needs setup before use", context.setupNeededItems.slice(0, 5).map(buildResourceItemLine)),
    toListBlock("Unavailable or risky to reuse", context.blockedItems.slice(0, 5).map(buildResourceItemLine)),
    toListBlock("High-risk committed resources", context.highRiskCommittedItems.slice(0, 4).map(buildResourceItemLine)),
    toListBlock("Pending resource proposals (not committed)", context.pendingProposalItems.slice(0, 4).map(buildResourceProposalLine)),
    toListBlock("Resource risk signals", context.riskSignals.slice(0, 5).map((item) => `${item.severity}: ${item.summary}`)),
  ].filter(Boolean).join("\n");
}

function shouldIncludeCharacterDynamics(
  writeContext: ChapterWriteContext,
  mode: ChapterWriterBlockMode,
): boolean {
  if (mode === "incremental") {
    return writeContext.activeRelationStages.length > 0
      || writeContext.pendingCandidateGuards.length > 0;
  }
  if (mode === "repair") {
    return writeContext.characterBehaviorGuides.length > 0 || writeContext.activeRelationStages.length > 0;
  }
  return writeContext.characterBehaviorGuides.length > 0
    || writeContext.activeRelationStages.length > 0
    || writeContext.pendingCandidateGuards.length > 0;
}

function buildIncrementalRoundContextBlock(
  incrementalContext: ChapterWriterBlockOptions["incrementalContext"],
): PromptContextBlock | null {
  if (!incrementalContext) {
    return null;
  }
  const content = [
    incrementalContext.previousRoundSummary?.trim()
      ? `Previous round summary: ${incrementalContext.previousRoundSummary.trim()}`
      : "",
    incrementalContext.currentSceneProgress?.trim()
      ? `Current scene progress: ${incrementalContext.currentSceneProgress.trim()}`
      : "",
    incrementalContext.roundInstruction?.trim()
      ? `Current round instruction: ${incrementalContext.roundInstruction.trim()}`
      : "",
  ].filter(Boolean).join("\n");
  if (!content) {
    return null;
  }
  return createContextBlock({
    id: "incremental_round_context",
    group: "incremental_round_context",
    priority: 99,
    required: true,
    content,
  });
}

function buildChapterBoundaryContextBlock(writeContext: ChapterWriteContext): PromptContextBlock | null {
  const boundary = writeContext.chapterBoundary;
  if (!boundary) {
    return null;
  }
  const protectedRevealSet = new Set((boundary.protectedReveals ?? []).map((item) => `不得提前揭露：${item}`));
  const dedupedDoNotCross = (boundary.doNotCross ?? []).filter((item) => !protectedRevealSet.has(item));
  return createContextBlock({
    id: "chapter_boundary",
    group: "chapter_boundary",
    priority: 99,
    required: true,
    allowSummary: false,
    content: [
      "Chapter boundary:",
      boundary.exclusiveEvent ? `Exclusive event: ${compactText(boundary.exclusiveEvent)}` : "",
      boundary.entryState ? `Entry state: ${compactText(boundary.entryState)}` : "",
      boundary.endingState ? `Ending state: ${compactText(boundary.endingState)}` : "",
      boundary.nextChapterEntryState ? `Next chapter entry state: ${compactText(boundary.nextChapterEntryState)}` : "",
      typeof boundary.allowedRevealLevel === "number" ? `Allowed reveal level: ${boundary.allowedRevealLevel}` : "",
      toListBlock("Do not cross", dedupedDoNotCross),
      toListBlock("Protected reveals", boundary.protectedReveals ?? []),
    ].filter(Boolean).join("\n"),
  });
}

function deduplicateStructureObligations(
  obligations: string[],
  writeContext: ChapterWriteContext,
): string[] {
  const mission = writeContext.chapterMission;
  const contract = writeContext.obligationContract;
  const alreadyCovered = new Set(
    [
      ...(mission?.mustAdvance ?? []),
      ...(mission?.mustPreserve ?? []),
      ...(mission?.riskNotes ?? []),
      mission?.hookTarget ?? "",
      ...(contract?.mustHitNow ?? []),
      ...(contract?.mustPreserve ?? []),
      ...(contract?.forbiddenCrossings ?? []),
    ]
      .map((item) => compactText(item))
      .filter(Boolean),
  );
  return obligations.filter((item) => {
    const normalized = compactText(item);
    return Boolean(normalized) && !alreadyCovered.has(normalized);
  });
}

export function buildChapterWriterContextBlocks(
  writeContext: ChapterWriteContext,
  options: ChapterWriterBlockOptions = {},
): PromptContextBlock[] {
  writeContext = normalizeChapterWriteContext(writeContext);
  const mode = options.mode ?? "full";
  const isFreeMode = writeContext.promptConstraintMode === "free";
  const isIncremental = mode === "incremental";
  const includeVolumeWindow = mode === "full" || mode === "review";
  const includePayoffLedger = (mode === "full" || mode === "review") && hasLedgerPressure(writeContext);
  const includePayoffDirectives = writeContext.payoffDirectives.length > 0;
  const hasObligationContract = Object.values(writeContext.obligationContract).some((items) => items.length > 0);
  const includeCharacterResources = !isIncremental && hasCharacterResourcePressure(writeContext);
  const includeCharacterDynamics = shouldIncludeCharacterDynamics(writeContext, mode);
  const includeOpenConflicts = !isIncremental && writeContext.openConflictSummaries.length > 0;
  const includeRecentChapters = !isIncremental && (writeContext.recentChapterSummaries.length > 0
    || Boolean(writeContext.previousChapterContent?.trim()));
  const includeStyleContract = mode !== "incremental" && Boolean(writeContext.styleContract);
  const includeAuthorPreferences = (mode === "full" || mode === "repair") && (writeContext.authorPreferences?.length ?? 0) > 0;
  const includeDistantProseEvidence = (mode === "full" || mode === "repair") && (writeContext.distantProseEvidence?.length ?? 0) > 0;
  const includeCharacterEpistemicBoundaries = (mode === "full" || mode === "repair") && (writeContext.characterEpistemicBoundaries?.length ?? 0) > 0;
  const includeContinuationConstraints = mode === "full" && writeContext.continuationConstraints.length > 0;
  const wordRange = resolveTargetWordRange(writeContext.chapterMission.targetWordCount);
  const blocks: Array<PromptContextBlock | null> = [
    writeContext.productionFoundationPrompt
      ? createContextBlock({
        id: "production_foundation",
        group: "production_foundation",
        // Assembled from current novel genre and story-mode settings only.
        // Chapter state stays in request blocks; book edits render afresh.
        reuseScope: "book",
        priority: 100,
        required: true,
        allowSummary: false,
        content: [
          "本书创作底座（正文、验收与修复必须共同遵守）：",
          writeContext.productionFoundationPrompt,
        ].join("\n"),
      })
      : null,
    createContextBlock({
      id: "chapter_mission",
      group: "chapter_mission",
      priority: 100,
      required: true,
      allowSummary: false,
      content: isFreeMode
        ? [
            `章节任务：${writeContext.chapterMission.title}`,
            `核心意图：${writeContext.chapterMission.objective}`,
            writeContext.chapterMission.summary ? `情节参考（不替代作者意图）：${writeContext.chapterMission.summary}` : "",
            wordRange.targetWordCount != null
              ? `篇幅参考：约 ${wordRange.targetWordCount} 字（自然写完本场戏即可，不必为凑字数强加冲突）。`
              : "",
            toListBlock("必须推进", writeContext.chapterMission.mustAdvance, "无"),
            toListBlock("必须保留", writeContext.chapterMission.mustPreserve, "无"),
            ...((writeContext.scenePlan?.scenes?.length ?? 0) > 0
              ? [
                  `场景脉络参考（若与上一章实际正文已演完的情节重叠，以上一章实际正文为准，直接跳过重叠段往后推进）：${(writeContext.scenePlan?.scenes ?? [])
                    .map((scene, index) => `${index + 1}. ${scene.title}（${compactText(scene.purpose)}）`)
                    .join(" → ")}`,
                ]
              : []),
          ].filter(Boolean).join("\n")
        : [
            `章节任务：${writeContext.chapterMission.title}`,
            `目标：${writeContext.chapterMission.objective}`,
            writeContext.chapterMission.summary ? `章节概要（情节参考，不替代目标）：${writeContext.chapterMission.summary}` : "",
            `预期效果：${writeContext.chapterMission.expectation}`,
            `状态驱动的下一步动作：${writeContext.nextAction}`,
            writeContext.chapterMission.planRole ? `计划角色：${writeContext.chapterMission.planRole}` : "",
            wordRange.targetWordCount != null
              ? `目标篇幅：约 ${wordRange.targetWordCount} 个字符（可接受范围 ${wordRange.minWordCount}-${wordRange.maxWordCount}；不要明显低于最低值）。`
              : "",
            toListBlock("必须推进", writeContext.chapterMission.mustAdvance, "无"),
            toListBlock("必须保留", writeContext.chapterMission.mustPreserve, "无"),
            toListBlock("风险提示", writeContext.chapterMission.riskNotes, "无"),
            writeContext.chapterMission.taskSheet
              ? `原始任务单：\n${writeContext.chapterMission.taskSheet}`
              : "",
            ...(mode === "review" || mode === "repair"
              ? ((writeContext.scenePlan?.scenes?.length ?? 0) > 0
                ? [
                    `场景脉络：${(writeContext.scenePlan?.scenes ?? [])
                      .map((scene, index) => `${index + 1}. ${scene.title}（${compactText(scene.purpose)}）`)
                      .join(" → ")}`,
                  ]
                : [])
              : (writeContext.scenePlan?.scenes ?? []).map((scene, index) => [
                  `第 ${index + 1} 场 · ${scene.title}（约 ${scene.targetWordCount} 字）`,
                  `场景目标：${scene.purpose}`, `入场：${scene.entryState}`, `出场：${scene.exitState}`,
                  scene.resistance && `阻力：${scene.resistance}`, scene.turn && `转折：${scene.turn}`,
                  scene.emotionalShift && `情绪变化：${scene.emotionalShift}`, scene.readerValue && `读者收获：${scene.readerValue}`,
                  scene.mustAdvance.length && `必须推进：${scene.mustAdvance.join("；")}`,
                  scene.mustPreserve.length && `必须保留：${scene.mustPreserve.join("；")}`,
                  scene.forbiddenExpansion.length && `禁止展开：${scene.forbiddenExpansion.join("；")}`,
                ].filter(Boolean).join("\n"))),
            writeContext.chapterMission.hookTarget ? `章末钩子：${writeContext.chapterMission.hookTarget}` : "",
          ].filter(Boolean).join("\n"),
    }),
    buildCompletedMilestonesBlock(writeContext.completedMilestones),
    // In review/repair modes, full previousChapterContent is already sent inside recent_chapters,
    // so repeating the trailing 800 chars in previous_chapter_tail only duplicates input tokens.
    writeContext.previousChapterTail && !(mode !== "full" && Boolean(writeContext.previousChapterContent?.trim()))
      ? createContextBlock({
        id: "previous_chapter_tail",
        group: "previous_chapter_tail",
        priority: 100,
        required: true,
        allowSummary: false,
        content: [
          "上一章实际尾段（不可逆的时间与状态起点：本章开头必须承接此处真实收尾继续往后推，严禁倒回上一章已散场的旧场景或复读已说过的核心对白与结尾动作）：",
          writeContext.previousChapterTail,
        ].join("\n"),
      })
      : null,
    isFreeMode
      ? (writeContext.readerExperience.inheritedHookResponsibilities.length > 0
        ? createContextBlock({
          id: "reader_experience",
          group: "reader_experience",
          priority: 82,
          required: false,
          allowSummary: false,
          content: [
            "前文遗留钩子参考（可选承接，不强制套用商业模板）：",
            toListBlock(
              "前文待回应线索",
              writeContext.readerExperience.inheritedHookResponsibilities,
              "无",
            ),
          ].join("\n"),
        })
        : null)
      : createContextBlock({
        id: "reader_experience",
        group: "reader_experience",
        priority: 100,
        required: true,
        allowSummary: false,
        content: [
          isCommercialPacingRelaxedProfile()
            ? "读者体验参考（可选建议 optional：用于辅助把握节奏与读感；日常、留白与铺垫章可用动作、沉默或关系微变自然成立，未采用软建议不得触发返工或阻断）："
            : "读者体验合同（本章正文、验收与修复共用）：",
          `读者核心问题：${writeContext.readerExperience.readerQuestion}`,
          `本章可见回报：${writeContext.readerExperience.promisedReward}`,
          `回报级别：${writeContext.readerExperience.rewardLevel}`,
          `主角即时欲望：${writeContext.readerExperience.protagonistWant}`,
          `主要阻力：${writeContext.readerExperience.primaryResistance}`,
          `关键转折：${writeContext.readerExperience.keyTurn}`,
          `情绪位移：${writeContext.readerExperience.emotionalShift}`,
          `信息交付：${writeContext.readerExperience.informationReveal}`,
          `章末净变化：${writeContext.readerExperience.netChange}`,
          toListBlock(
            "继承的钩子责任（优先回应后再制造新问题）",
            writeContext.readerExperience.inheritedHookResponsibilities,
            "无明确旧钩子责任",
          ),
          `章末追读钩子：${writeContext.readerExperience.endingHook}`,
        ].join("\n"),
      }),
    (isFreeMode || isUnifiedTieredConstraintProfile())
      ? (() => {
        const ledger = classifyTieredChapterConstraints({
          writeContext,
          customEndingHookPreference: options.customEndingHookPreference,
          participantCharacterIds: writeContext.participants.map((p) => p.id),
        });
        const effectiveLedger = isFreeMode
          ? {
            ...ledger,
            optional: ledger.optional.filter((item) => (
              !item.source.startsWith("reader_experience_")
              && !item.source.startsWith("template_default_")
              && !item.source.startsWith("plan_hook_target")
            )),
          }
          : ledger;
        return createContextBlock({
          id: "tiered_constraint_ledger",
          group: "tiered_constraint_ledger",
          priority: 97,
          required: false,
          allowSummary: false,
          content: renderTieredConstraintLedgerBlock(effectiveLedger),
        });
      })()
      : null,
    hasObligationContract
      ? createContextBlock({
        id: "obligation_contract",
        group: "obligation_contract",
        priority: 99,
        required: true,
        allowSummary: false,
        content: [
          "章节执行义务：",
          toListBlock("本章必须命中", writeContext.obligationContract.mustHitNow, "无"),
          toListBlock("必须保留", writeContext.obligationContract.mustPreserve, "无"),
          toListBlock("必须触碰的伏笔", writeContext.obligationContract.requiredPayoffTouches, "无"),
          toListBlock("必须出场的角色", writeContext.obligationContract.requiredCharacterAppearances, "无"),
          toListBlock("必须变化的目标", writeContext.obligationContract.requiredGoalChanges, "无"),
          toListBlock("可延后处理", writeContext.obligationContract.canDefer, "无"),
          toListBlock("禁止越界", writeContext.obligationContract.forbiddenCrossings, "无"),
        ].filter(Boolean).join("\n"),
      })
      : null,
    includePayoffDirectives
      ? createContextBlock({
        id: "payoff_directives",
        group: "payoff_directives",
        priority: 98,
        required: true,
        allowSummary: false,
        content: [
          "Payoff directives:",
          ...writeContext.payoffDirectives.map((item) => [
            `- ${item.title} [${item.operation}]`,
            item.ledgerKey ? `ledger=${item.ledgerKey}` : "",
            item.reason ? `reason=${item.reason}` : "",
            item.forbiddenReveal ? `forbiddenReveal=${item.forbiddenReveal}` : "",
          ].filter(Boolean).join(" | ")),
        ].join("\n"),
      })
      : null,
    createContextBlock({
      id: "state_goal",
      group: "state_goal",
      priority: 97,
      required: Boolean(writeContext.chapterStateGoal),
      content: writeContext.chapterStateGoal
        ? [
             `State goal: ${writeContext.chapterStateGoal.summary}`,
             toListBlock("Target conflicts", writeContext.chapterStateGoal.targetConflicts),
             toListBlock("Target relationships", writeContext.chapterStateGoal.targetRelationships),
             toListBlock("Protected secrets", writeContext.protectedSecrets),
           ].filter(Boolean).join("\n")
        : "",
    }),
    buildIncrementalRoundContextBlock(options.incrementalContext),
    includeVolumeWindow
      ? createContextBlock({
        id: "volume_window",
        group: "volume_window",
        reuseScope: "volume",
        priority: 96,
        content: writeContext.volumeWindow
          ? [
              `Current volume: ${writeContext.volumeWindow.title}`,
              `Volume mission: ${writeContext.volumeWindow.missionSummary}`,
              !isFreeMode && writeContext.volumeWindow.coreReward
                ? `Current volume reader reward: ${writeContext.volumeWindow.coreReward}`
                : "",
              !isFreeMode && writeContext.volumeWindow.readerRewardLadder
                ? `Book reader reward ladder: ${writeContext.volumeWindow.readerRewardLadder}`
                : "",
              !isFreeMode ? toListBlock("Current volume pending payoffs", writeContext.volumeWindow.pendingPayoffs.slice(0, 3)) : "",
              writeContext.volumeWindow.keyMilestoneGuards.length > 0
                ? toListBlock(
                  "Volume key milestone guards — pacing constraints",
                  writeContext.volumeWindow.keyMilestoneGuards
                    .filter((guard) => guard.status !== "done")
                    .map((guard) => `[${guard.targetChapterRange}] ${guard.event}: ${guard.note}`),
                )
                : "",
            ].filter(Boolean).join("\n")
          : "Current volume: none",
      })
      : null,
    writeContext.narrativeProgressHint
      ? createContextBlock({
        id: "narrative_progress_hint",
        group: "narrative_progress_hint",
        priority: 98,
        required: false,
        content: writeContext.narrativeProgressHint,
      })
      : null,
    includePayoffLedger
      ? createContextBlock({
        id: "payoff_ledger",
        group: "payoff_ledger",
        priority: 95,
        required: false,
        allowSummary: false,
        content: [
          "账本关注提醒：仅供核对；本章必须完成的动作以章节合同为准，窗口提醒本身不是正文缺陷。",
          writeContext.ledgerSummary
            ? `Payoff ledger summary: pending=${writeContext.ledgerSummary.pendingCount}, urgent=${writeContext.ledgerSummary.urgentCount}, overdue=${writeContext.ledgerSummary.overdueCount}`
            : "Payoff ledger summary: none",
          buildPayoffReminderText(writeContext, mode === "review" ? "review" : "full"),
        ].join("\n"),
      })
      : null,
    createContextBlock({
      id: "character_hard_facts",
      group: "character_hard_facts",
      reuseScope: "request",
      priority: 99,
      required: true,
      allowSummary: false,
      content: buildCharacterHardFactsText(writeContext),
    }),
    createContextBlock({
      id: "participant_subset",
      group: "participant_subset",
      priority: 92,
      required: true,
      content: buildParticipantText(writeContext),
    }),
    includeCharacterDynamics
      ? createContextBlock({
        id: "character_dynamics",
        group: "character_dynamics",
        priority: 91,
        content: [
          buildCharacterGuidanceText(writeContext),
          buildRelationStageText(writeContext),
          buildPendingCandidateGuardText(writeContext),
        ].join("\n\n"),
      })
      : null,
    includeCharacterResources
      ? createContextBlock({
        id: "character_resource_context",
        group: "character_resource_context",
        priority: 90,
        required: mode === "review" || mode === "repair",
        content: buildCharacterResourceContextBlock(writeContext),
      })
      : null,
    createContextBlock({
      id: "local_state",
      group: "local_state",
      priority: 89,
      required: true,
      content: `写作前当前局面：\n${writeContext.localStateSummary}`,
    }),
    includeOpenConflicts
      ? createContextBlock({
        id: "open_conflicts",
        group: "open_conflicts",
        priority: 88,
        content: toListBlock("Open conflicts", writeContext.openConflictSummaries.slice(0, 6)),
      })
      : null,
    includeRecentChapters
      ? createContextBlock({
        id: "recent_chapters",
        group: "recent_chapters",
        priority: writeContext.previousChapterContent?.trim() ? 100 : 86,
        required: Boolean(writeContext.previousChapterContent?.trim()) || mode !== "full",
        allowSummary: !writeContext.previousChapterContent?.trim() && mode === "full",
        content: writeContext.previousChapterContent?.trim()
          ? `上一章已保存的完整正文（仅供核对事实，不是当前待审正文；实际发生的事实优先于未执行规划。逐项核对关键物品的来源、形态、持有人和人物位置，不能把载体变化当作同义改写；仅未提及不表示明确不存在）：\n${writeContext.previousChapterContent}`
          : toListBlock(mode === "full" ? "Recent chapter summaries" : "已保存前文摘要（实际发生的事实优先于尚未执行的规划；不能改写道具来源与持有状态）",
            mode === "full" ? writeContext.recentChapterSummaries : writeContext.recentChapterSummaries.slice(0, 1)),
      })
      : null,
    mode === "full"
      ? (() => {
        const openingHint = isFreeMode ? "" : (writeContext.openingAntiRepeatHint?.trim() ?? "");
        const hasRealOpeningHint = Boolean(
          openingHint
          && openingHint !== "Recent openings: none."
          && openingHint !== "No recent opening guidance.",
        );
        const hasBlacklist = writeContext.recentScenePatterns.length > 0;
        if (!hasRealOpeningHint && !hasBlacklist) {
          return null;
        }
        return createContextBlock({
          id: "opening_constraints",
          group: "opening_constraints",
          priority: 95,
          required: !isFreeMode,
          allowSummary: false,
          content: [
            hasRealOpeningHint ? `Opening anti-repeat hint:\n${openingHint}` : "",
            hasBlacklist
              ? toListBlock(
                "Scene pattern blacklist — do NOT repeat these exact time+location+action combinations",
                writeContext.recentScenePatterns.slice(0, 6),
              )
              : "",
          ].filter(Boolean).join("\n\n"),
        });
      })()
      : null,
    includeStyleContract
      ? createContextBlock({
        id: "style_contract",
        reuseScope: "book",
        group: "style_contract",
        priority: 74,
        required: true,
        allowSummary: false,
        content: buildWriterStyleContractText(writeContext.styleContract, writeContext.bookContract?.narrativePov),
      })
      : null,
    includeCharacterEpistemicBoundaries
      ? createContextBlock({
        id: "character_epistemic_boundaries",
        reuseScope: "request",
        group: "character_epistemic_boundaries",
        priority: 90,
        required: false,
        allowSummary: false,
        content: [
          "当前章人物认知边界（严格隔离他者秘密、未来真相与未揭露真名；角色只能依据截止本章前的已知/怀疑/误解行动与对话）：",
          ...(writeContext.characterEpistemicBoundaries ?? []).map((item) => `- ${item}`),
        ].join("\n"),
      })
      : null,
    includeDistantProseEvidence
      ? createContextBlock({
        id: "distant_prose_evidence",
        reuseScope: "request",
        group: "distant_prose_evidence",
        priority: 87,
        required: false,
        allowSummary: true,
        summaryStrategy: "head",
        content: [
          "远期关键线索原文回读（已按截止范围与来源哈希核验；涉及远期回调时必须对齐原文细节，禁止虚构未出现的旧线索）：",
          ...(writeContext.distantProseEvidence ?? []).map((item) => `- ${item}`),
        ].join("\n"),
      })
      : null,
    includeAuthorPreferences
      ? createContextBlock({
        id: "author_preferences",
        reuseScope: "request",
        group: "author_preferences",
        priority: 85,
        required: false,
        allowSummary: false,
        content: [
          "已确认作者偏好（所有偏好均服从已发生事实、作者绝对禁区与人物硬事实，在此前提下优先遵守）：",
          ...(writeContext.authorPreferences ?? []).map((item) => `- ${item}`),
        ].join("\n"),
      })
      : null,
    includeContinuationConstraints
      ? createContextBlock({
        id: "continuation_constraints",
        group: "continuation_constraints",
        priority: 74,
        required: mode === "full",
        allowSummary: false,
        content: toListBlock("Continuation constraints", writeContext.continuationConstraints),
      })
      : null,
    mode === "full" && writeContext.adaptationCarryoverGuidance
      ? createContextBlock({
        id: "adaptation_carryover",
        group: "adaptation_carryover",
        reuseScope: "request",
        priority: 74,
        required: true,
        allowSummary: false,
        content: writeContext.adaptationCarryoverGuidance,
      })
      : null,
  ];
  return blocks.filter((block): block is PromptContextBlock => block !== null && block.content.trim().length > 0);
}

export function buildChapterReviewContextBlocks(reviewContext: ChapterReviewContext): PromptContextBlock[] {
  const uniqueObligations = deduplicateStructureObligations(reviewContext.structureObligations, reviewContext);
  return [
    ...buildChapterWriterContextBlocks(reviewContext, { mode: "review" }),
    buildChapterBoundaryContextBlock(reviewContext),
    createContextBlock({
      id: "structure_obligations",
      group: "structure_obligations",
      priority: 94,
      required: true,
      content: uniqueObligations.length > 0
        ? toListBlock("Structure obligations", uniqueObligations)
        : "Structure obligations: see chapter_mission and obligation_contract",
    }),
    createContextBlock({
      id: "world_rules",
      group: "world_rules",
      reuseScope: "book",
      priority: 84,
      content: toListBlock("Relevant world rules", reviewContext.worldRules),
    }),
    createContextBlock({
      id: "historical_issues",
      group: "historical_issues",
      priority: 82,
      content: toListBlock("Historical unresolved issues", reviewContext.historicalIssues),
    }),
  ].filter((block): block is PromptContextBlock => block !== null && block.content.trim().length > 0);
}

export function buildChapterRepairContextBlocks(repairContext: ChapterRepairContext): PromptContextBlock[] {
  const uniqueObligations = deduplicateStructureObligations(repairContext.structureObligations, repairContext.writeContext);
  return [
    ...buildChapterWriterContextBlocks(repairContext.writeContext, { mode: "repair" }),
    createContextBlock({
      id: "repair_issues",
      group: "repair_issues",
      priority: 100,
      required: true,
      content: repairContext.issues.length > 0
        ? [
            "Repair issues:",
            ...repairContext.issues.map((issue) => (
              `- ${issue.severity}/${issue.category}: ${issue.evidence} | fix: ${issue.fixSuggestion}`
            )),
          ].join("\n")
        : "Repair issues: none",
    }),
    buildChapterBoundaryContextBlock(repairContext.writeContext),
    createContextBlock({
      id: "structure_obligations",
      group: "structure_obligations",
      priority: 95,
      required: true,
      content: uniqueObligations.length > 0
        ? toListBlock("Structure obligations", uniqueObligations)
        : "Structure obligations: see chapter_mission and obligation_contract",
    }),
    createContextBlock({
      id: "repair_boundaries",
      group: "repair_boundaries",
      priority: 96,
      required: true,
      content: toListBlock("Allowed edit boundaries", repairContext.allowedEditBoundaries),
    }),
    createContextBlock({
      id: "world_rules",
      group: "world_rules",
      reuseScope: "book",
      priority: 84,
      content: toListBlock("Relevant world rules", repairContext.worldRules),
    }),
    createContextBlock({
      id: "historical_issues",
      group: "historical_issues",
      priority: 82,
      content: toListBlock("Historical unresolved issues", repairContext.historicalIssues),
    }),
  ].filter((block): block is PromptContextBlock => block !== null && block.content.trim().length > 0);
}

/** Remove only structurally identical issues already present in the explicit patch payload. */
export function buildChapterPatchRepairContextBlocks(repairContext: ChapterRepairContext, issuesJson: string): PromptContextBlock[] {
  let supplied: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(issuesJson);
    if (Array.isArray(parsed)) supplied = parsed;
    else if (parsed && typeof parsed === "object" && "issues" in parsed && Array.isArray(parsed.issues)) supplied = parsed.issues;
  } catch { /* Keep the full context for an opaque custom issue payload. */ }
  const key = (value: unknown): string | null => {
    if (!value || typeof value !== "object") return null;
    const issue = value as Record<string, unknown>;
    const fields = ["severity", "category", "evidence", "fixSuggestion"].map(field => issue[field]);
    if (!fields.every(field => typeof field === "string")) return null;
    return JSON.stringify(fields.map(field => compactText(field as string)));
  };
  const present = new Set(supplied.map(key).filter((item): item is string => item !== null));
  const issues = repairContext.issues.filter(issue => !present.has(key(issue)!));
  const contract = repairContext.writeContext.bookContract;
  const blocks = buildChapterRepairContextBlocks({ ...repairContext, issues })
    .filter(block => block.group !== "repair_issues" || issues.length > 0)
    .map(block => ["style_contract", "world_rules", "state_goal"].includes(block.group)
      ? { ...block, required: true, allowSummary: false }
      : block);
  if (!blocks.some(block => block.group === "state_goal") && repairContext.writeContext.protectedSecrets.length > 0) {
    blocks.push(createContextBlock({ id: "state_goal", group: "state_goal", priority: 97,
      required: true, allowSummary: false,
      content: toListBlock("Protected secrets", repairContext.writeContext.protectedSecrets) }));
  }
  return [
    createContextBlock({ id: "patch_book_contract", group: "book_contract", reuseScope: "book",
      priority: 100, required: true, allowSummary: false,
      content: renderBookContractText({ ...contract, activeMilestonePayoffs: [] }) }),
    ...(contract.activeMilestonePayoffs?.length ? [createContextBlock({
      id: "patch_active_milestones", group: "chapter_mission", priority: 99,
      required: true, allowSummary: false,
      content: toListBlock("当前阶段必须关注的兑现", contract.activeMilestonePayoffs),
    })] : []),
    ...blocks,
  ];
}
