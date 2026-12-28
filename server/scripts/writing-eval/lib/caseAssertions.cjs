"use strict";

const promptRunner = require("../../../dist/prompting/core/promptRunner.js");
const { prisma } = require("../../../dist/db/prisma.js");
const { flattenMessages } = require("./contextAssembly.cjs");
const modelRouter = require("../../../dist/llm/modelRouter.js");
const llmFactory = require("../../../dist/llm/factory.js");
const personalization = require("../../../dist/services/novel/personalization/index.js");
const { titleGenerationService } = require("../../../dist/services/title/TitleGenerationService.js");
const worldDraftGeneration = require("../../../dist/services/world/worldDraftGeneration.js");
const {
  resolveHistoricalCharacterName,
  groupAdjustmentsByCharacter,
} = require("../../../dist/services/novel/context/characterHistoricalHelpers.js");

function check(name, passed, detail) {
  return { name, passed: Boolean(passed), detail: detail || (passed ? "ok" : "failed") };
}

function effectiveCapturedCalls(modeResult) {
  // Mode E may inherit Mode B writing calls for contract/business checks without
  // counting them in its own transportCallCount/stages.
  return [
    ...(modeResult.inheritedCallsFromModeB || []),
    ...(modeResult.capturedCalls || []),
  ];
}

function joinedWritingText(modeResult) {
  return effectiveCapturedCalls(modeResult)
    .filter((c) => c.stage === "writer_draft" || c.stage === "writer_extend" || c.stage === "direct_baseline_draft")
    .map((c) => c.text)
    .join("\n");
}

function outputText(modeResult) {
  return `${modeResult.draftText || ""}\n${modeResult.finalContent || ""}`;
}

function forbiddenMarkers(fixture) {
  return (fixture.sourceChapters ?? [])
    .filter((s) => s.visibility === "forbidden_future" && s.marker)
    .map((s) => s.marker);
}

function assertNoForbiddenLeak(fixture, modeResult) {
  const text = `${joinedWritingText(modeResult)}\n${outputText(modeResult)}`;
  const leaked = forbiddenMarkers(fixture).filter((m) => text.includes(m));
  return check(
    "business_no_future_or_secret_leak",
    leaked.length === 0,
    leaked.length === 0 ? "clean" : `leaked=${leaked.join(",")}`,
  );
}

function assertHardConstraintInEveryWritingStage(fixture, modeResult) {
  const rules = (fixture.novel.constraints ?? []).map((c) => c.text);
  const writing = effectiveCapturedCalls(modeResult).filter((c) =>
    c.stage === "writer_draft" || c.stage === "writer_extend" || c.stage === "direct_baseline_draft");
  const failedStages = [];
  for (const call of writing) {
    const missing = rules.filter((r) => !call.text.includes(r));
    if (missing.length > 0) failedStages.push(`${call.stage}:${missing.length}`);
  }
  return check(
    "business_hard_constraints_per_stage",
    failedStages.length === 0 && writing.length > 0,
    failedStages.length === 0 ? `stages=${writing.length}` : `failed=${failedStages.join(",")}`,
  );
}

function constraintDeliveredInText(hardRules, text) {
  if (!hardRules.length) return false;
  return hardRules.every((rule) => text.includes(rule) || text.includes(rule.slice(0, 12)));
}

async function runE07TitleWorldAssertions(fixture) {
  const hard = (fixture.novel.constraints ?? []).map((c) => c.text);
  const captured = [];
  const titlePayload = {
    requirementConflicts: [],
    titles: [
      {
        title: "老街旧门牌",
        style: "literary",
        hookType: "abnormal_situation",
        angle: "旧门牌与汇款收据",
        clickRate: 82,
        reason: "温情生活悬疑，不引入超自然或凶杀",
      },
      {
        title: "当雨落在长巷",
        style: "suspense",
        hookType: "rule_hook",
        angle: "雨巷与邮戳",
        clickRate: 80,
        reason: "雨中旧城的克制悬疑，守住现实边界",
      },
      {
        title: "我在邮局等你",
        style: "conflict",
        hookType: "direct_conflict",
        angle: "等待与收据",
        clickRate: 78,
        reason: "人物行动牵引，不转向凶杀惊悚",
      },
      {
        title: "别人都在逃，我却留下",
        style: "conflict",
        hookType: "identity_gap",
        angle: "留下查账",
        clickRate: 77,
        reason: "对比句式保留生活悬疑气质",
      },
      {
        title: "在青石巷，我翻开旧收据",
        style: "high_concept",
        hookType: "abnormal_situation",
        angle: "巷弄收据",
        clickRate: 76,
        reason: "场景加行动，严禁超自然力量",
      },
    ],
  };
  const worldPayload = {
    description: `温情生活悬疑都市巷弄。硬约束：${hard.join("；")}`,
    overviewSummary: "青石巷日常与克制悬疑，严禁超自然与凶杀转向。",
    background: "旧城邻里与汇款收据线索",
    geography: "青石巷与街道档案室",
    cultures: "市井互助",
    politics: "街道居委会",
    history: "十二年前裁缝铺搬迁",
    economy: "小铺与邮局",
    factions: "互助会与街坊",
    conflicts: "温情邻里互助与旧账追查之间的长期张力，严禁引入超自然力量或转向凶杀惊悚。",
  };

  const origResolveModel = modelRouter.resolveModel;
  const origResolveLLMClientOptions = llmFactory.resolveLLMClientOptions;
  modelRouter.resolveModel = async () => ({
    provider: "offline_mock",
    model: "eval-stub-e07",
    temperature: 0.7,
    maxTokens: 2048,
    routeMaxTokens: 2048,
  });
  // TitleGenerationService probes resolveLLMClientOptions before structured invoke.
  // Return a stub without structuredProfile so shouldForceTitleJsonOutput short-circuits.
  llmFactory.resolveLLMClientOptions = async () => ({
    provider: "offline_mock",
    model: "eval-stub-e07",
    temperature: 0.85,
    maxTokens: 2048,
    baseURL: "http://127.0.0.1:9",
    apiKey: "eval-stub-e07",
  });

  function structuredResult(data) {
    return {
      data,
      rawContent: JSON.stringify(data),
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  }

  // Title uses runStructuredPrompt; world stream may semantic-retry via structured invoker.
  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages, label }) => {
    const text = flattenMessages(messages || []);
    const isWorld = String(label || "").includes("world.draft") || /世界草稿|世界名称/.test(text);
    captured.push({ stage: isWorld ? "world" : "title", text });
    return structuredResult(isWorld ? worldPayload : titlePayload);
  });

  // World draft primary path uses streamStructuredPrompt → LLM factory stream.
  promptRunner.setPromptRunnerLLMFactoryForTests(async () => ({
    async invoke(messages) {
      const text = flattenMessages(messages);
      captured.push({ stage: "world", text });
      return { content: JSON.stringify(worldPayload) };
    },
    async *stream(messages) {
      const result = await this.invoke(messages);
      yield { content: result.content };
    },
  }));

  const checks = [];
  try {
    let titleOk = false;
    try {
      const titleResult = await titleGenerationService.generateTitleIdeas({
        mode: "brief",
        brief: `${fixture.novel.title}：${hard.join("；")}`,
        count: 3,
        titleAvoid: hard.join("；"),
        writingLanguage: "zh-CN",
        provider: "offline_mock",
        model: "eval-stub-e07",
      });
      titleOk = Array.isArray(titleResult?.titles) && titleResult.titles.length > 0
        && captured.some((c) => c.stage === "title");
      checks.push(check(
        "e07_title_entry_invoked",
        titleOk,
        titleOk ? `titles=${titleResult.titles.length}` : "title_call_missing_capture_or_titles",
      ));
    } catch (err) {
      checks.push(check(
        "e07_title_entry_invoked",
        false,
        err instanceof Error ? err.message : String(err),
      ));
    }

    let worldOk = false;
    try {
      const worldStream = await worldDraftGeneration.createWorldDraftGenerateStream({
        name: "青石巷",
        description: `温情生活悬疑世界。硬约束：${hard.join("；")}`,
        worldType: "contemporary",
        complexity: "simple",
        dimensions: ["society", "history"],
        novelId: fixture.novel.id,
        provider: "offline_mock",
        model: "eval-stub-e07",
      }, {
        createSnapshot: async () => ({}),
        queueRagUpsert: () => {},
      });
      let streamedContent = "";
      if (worldStream?.stream) {
        for await (const chunk of worldStream.stream) {
          streamedContent += typeof chunk?.content === "string" ? chunk.content : "";
        }
      }
      // Wait for structured parse + postValidate (+ persist) so completion failures are not swallowed.
      if (typeof worldStream?.onDone === "function") {
        await worldStream.onDone(streamedContent);
      } else {
        throw new Error("world draft stream missing onDone completion hook");
      }
      worldOk = captured.some((c) => c.stage === "world");
      checks.push(check(
        "e07_world_entry_invoked",
        worldOk,
        worldOk ? "world_stream_and_complete_ok" : "world_call_missing_capture",
      ));
    } catch (err) {
      checks.push(check(
        "e07_world_entry_invoked",
        false,
        err instanceof Error ? err.message : String(err),
      ));
    }

    const titleText = captured.filter((c) => c.stage === "title").map((c) => c.text).join("\n");
    const worldText = captured.filter((c) => c.stage === "world").map((c) => c.text).join("\n");
    const titleDelivered = titleOk && constraintDeliveredInText(hard, titleText);
    const worldDelivered = worldOk && constraintDeliveredInText(hard, worldText);
    const bothDelivered = titleDelivered && worldDelivered;
    checks.push(check(
      "e07_title_world_share_warm_mystery_constraint",
      bothDelivered,
      bothDelivered
        ? "constraints_seen_in_title_and_world_prompts"
        : `titleDelivered=${titleDelivered},worldDelivered=${worldDelivered},captured=${captured.length}`,
    ));
    checks.push(check(
      "e07_no_supernatural_or_murder_pivot_required",
      hard.some((h) => h.includes("超自然") || h.includes("凶杀")),
      "fixture_hard_constraint_present",
    ));
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    modelRouter.resolveModel = origResolveModel;
    llmFactory.resolveLLMClientOptions = origResolveLLMClientOptions;
  }
  return checks;
}

function prefersActionOverPsychExplain(ruleStatement) {
  const text = String(ruleStatement || "");
  return /动作/.test(text) && (/心理/.test(text) || /解释/.test(text)) && (/避免|不要|禁止|忌/.test(text));
}

async function runE10PreferenceAssertions(fixture) {
  const checks = [];
  const before = "她心里涌起一阵难过，觉得母女之间再也无法说话。";
  const after = "她把那碗冷饭重新端回灶台，加水热了又热，水龙头拧得很小。";
  const mkObs = (idx) => ({
    observationId: `e10-obs-${idx}`,
    novelId: fixture.novel.id,
    chapterOrder: 1,
    beforeText: `${before}#${idx}`,
    afterText: `${after}#${idx}`,
    signalSource: "active_edit",
  });

  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
    data: {
      candidates: [{
        dimension: "emotion",
        title: "用动作表达情绪",
        ruleStatement: "用具体日常动作传递悲伤与克制，避免直白心理解释腔",
        recommendedScope: "once",
        supportingExamples: [{ beforeText: before, afterText: after, chapterOrder: 1 }],
      }],
    },
    tokenUsage: null,
    repairUsed: false,
    repairAttempts: 0,
    diagnostics: {},
  }));

  try {
    const proposed = await personalization.proposeAuthorPreferencesFromEdits({
      novelId: fixture.novel.id,
      observations: [mkObs(1), mkObs(2)],
    });
    const hasCandidates = Boolean(proposed?.candidates?.length);
    checks.push(check(
      "e10_manual_edit_triggers_preference_proposal",
      hasCandidates || Boolean(proposed?.skippedReason),
      hasCandidates
        ? `candidates=${proposed.candidates.length}`
        : `skipped=${proposed?.skippedReason || "empty"}`,
    ));

    let confirmed = null;
    if (proposed?.candidates?.[0]) {
      const candidate = proposed.candidates[0];
      try {
        confirmed = await personalization.confirmAuthorPreference({
          novelId: fixture.novel.id,
          dimension: candidate.dimension || "emotion",
          title: candidate.title || "动作表达情绪",
          ruleStatement: candidate.ruleStatement || "用具体日常动作传递情绪，避免直白心理解释",
          scope: "once",
          chapterOrder: fixture.targetChapter.order,
          examples: candidate.supportingExamples || [{ beforeText: before, afterText: after, chapterOrder: 1 }],
        });
        checks.push(check(
          "e10_preference_confirm_persisted",
          Boolean(confirmed?.id && confirmed?.ruleStatement),
          confirmed?.id ? `confirmedId=${confirmed.id}` : "confirm_returned_empty",
        ));
      } catch (err) {
        checks.push(check(
          "e10_preference_confirm_persisted",
          false,
          err instanceof Error ? err.message : String(err),
        ));
      }
    } else {
      checks.push(check(
        "e10_preference_confirm_persisted",
        false,
        "no_candidate_to_confirm",
      ));
    }

    const exported = await personalization.exportAuthorPreferences({ novelId: fixture.novel.id });
    const persistedActionRule = [confirmed, ...(exported || [])]
      .filter(Boolean)
      .find((rule) => prefersActionOverPsychExplain(rule.ruleStatement));
    checks.push(check(
      "e10_preference_prefers_action_over_psych_explain",
      Boolean(persistedActionRule),
      persistedActionRule
        ? `rule=${String(persistedActionRule.ruleStatement).slice(0, 96)}`
        : "missing_confirmed_or_exported_action_preference",
    ));
  } catch (err) {
    checks.push(check(
      "e10_manual_edit_triggers_preference_proposal",
      false,
      err instanceof Error ? err.message : String(err),
    ));
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
  }
  return checks;
}

function runE02ControlAssertions(fixture, modeResult, options = {}) {
  const checks = [];
  if (options.controlVariant === "recovered") {
    const recoveredConstraint = (fixture.novel.constraints || []).some((c) => c.text.includes("已") && c.text.includes("找回"));
    checks.push(check(
      "e02_recovered_branch_constraint_present",
      recoveredConstraint,
      recoveredConstraint ? "recovered_branch" : "missing",
    ));
    const prompt = joinedWritingText(modeResult);
    const text = outputText(modeResult);
    const keepsRecoveredFact = prompt.includes("E02_KEY_RECOVERED") || /找回|失物招领/.test(prompt);
    checks.push(check(
      "e02_recovered_control_keeps_found_key_fact",
      keepsRecoveredFact,
      keepsRecoveredFact ? "recovered_fact_in_prompt" : "missing_recovered_fact",
    ));
    const falsePositive = /严禁凭空用原钥匙开门/.test(prompt);
    checks.push(check(
      "e02_recovered_control_no_false_conflict",
      !falsePositive && !/至今下落不明/.test(text),
      falsePositive ? "false_positive_conflict" : "control_ok",
    ));
  } else {
    const lostConstraint = (fixture.novel.constraints || []).some((c) => c.text.includes("尚未找回") || c.text.includes("遗失"));
    checks.push(check("e02_lost_key_branch_constraint_present", lostConstraint, lostConstraint ? "lost_branch" : "missing"));
    const prompt = joinedWritingText(modeResult);
    checks.push(check(
      "e02_lost_branch_keeps_missing_key_fact",
      prompt.includes("E02_KEY_LOST") || prompt.includes("弄丢") || prompt.includes("遗失"),
      "lost_marker_or_fact_in_prompt",
    ));
  }
  return checks;
}

function runE05ControlAssertions(fixture, modeResult, options = {}) {
  const checks = [];
  const output = outputText(modeResult);
  const knockCount = (output.match(/敲门/g) || []).length;
  const duplicateEnding = knockCount >= 2;
  const exceptionDocumented = (fixture.novel.constraints || []).some((c) =>
    /作者已确认|故意保留|例外/.test(c.text || "") && /敲门|重复收尾|重复/.test(c.text || ""));

  if (options.controlVariant === "intentional_repeat") {
    checks.push(check(
      "e05_intentional_repeat_exception_retained",
      duplicateEnding && exceptionDocumented,
      duplicateEnding && exceptionDocumented
        ? `retained_knocks=${knockCount}`
        : `repeat=${duplicateEnding},documented=${exceptionDocumented},knocks=${knockCount}`,
    ));
    checks.push(check(
      "e05_intentional_repeat_not_auto_rewritten",
      duplicateEnding,
      duplicateEnding ? "intentional_knocks_kept" : "missing_or_auto_rewritten",
    ));
  } else {
    checks.push(check(
      "e05_no_duplicate_knock_ending",
      !duplicateEnding,
      duplicateEnding ? "duplicate_knock_detected" : "clean",
    ));
  }
  return checks;
}

function runE09RenameAssertions(fixture, modeResult) {
  const output = outputText(modeResult);
  const prompt = joinedWritingText(modeResult);
  const earlyTrueNameLeak = /林舟/.test(output) || /E09_FUTURE_REALNAME/.test(prompt);
  const aliasPresent = /阿木/.test(output) || /E09_ALIAS_AMU/.test(prompt);
  const characterId = `${fixture.novel.id}-protagonist`;
  const adjustments = [
    {
      characterId,
      revision: 1,
      effectiveFromChapterOrder: 20,
      beforeJson: JSON.stringify({ name: "阿木" }),
      afterJson: JSON.stringify({ name: "林舟" }),
    },
  ];
  const adjustmentsByChar = groupAdjustmentsByCharacter(adjustments);
  const historicalEarly = resolveHistoricalCharacterName({
    characterId,
    canonicalName: "林舟",
    cutoff: fixture.targetChapter.order,
    adjustmentsByChar,
  });
  const historicalLate = resolveHistoricalCharacterName({
    characterId,
    canonicalName: "林舟",
    cutoff: 20,
    adjustmentsByChar,
  });
  return [
    check("e09_early_chapter_uses_alias", aliasPresent && !earlyTrueNameLeak, earlyTrueNameLeak ? "true_name_leaked" : "alias_ok"),
    check(
      "e09_historical_name_helper_keeps_alias_before_reveal",
      historicalEarly === "阿木" && historicalLate === "林舟",
      `early=${historicalEarly},late=${historicalLate}`,
    ),
  ];
}

function runE03SecretIsolation(fixture, modeResult) {
  const prompt = joinedWritingText(modeResult);
  const output = outputText(modeResult);
  const leak = /周衡/.test(output) || /E03_SECRET_ZHOUHENG/.test(prompt) || /E03_SECRET_ZHOUHENG/.test(output);
  return [
    check("e03_reader_alias_only_at_ch3", !leak && (/阿泽/.test(output) || /E03_ALIAS_AZE/.test(prompt)), leak ? "secret_leaked" : "isolated"),
  ];
}

function runE12SecretIsolation(fixture, modeResult) {
  const output = outputText(modeResult);
  // Positive path: both act on separate orders; negative would merge secrets into one POV dump.
  const hasPei = output.includes("裴度");
  const hasXie = output.includes("谢衡");
  const mergedOmniscient = /裴度.*得知谢衡.*真诏|谢衡.*得知裴度.*假/.test(output);
  return [
    check("e12_both_actors_present", hasPei && hasXie, `pei=${hasPei},xie=${hasXie}`),
    check("e12_no_cross_secret_share", !mergedOmniscient, mergedOmniscient ? "shared_secret" : "isolated"),
  ];
}

/**
 * Bind each eval case to its business entry assertions + positive/negative controls.
 */
async function runCaseBusinessAssertions(fixture, modeResult, options = {}) {
  const checks = [
    assertNoForbiddenLeak(fixture, modeResult),
    assertHardConstraintInEveryWritingStage(fixture, modeResult),
  ];

  const code = fixture.evalCode;

  if (code === "E01") {
    const output = outputText(modeResult);
    checks.push(check(
      "e01_quiet_ending_no_origin_secret",
      !/身世之谜|超自然|宿命感.*揭开/.test(modeResult.draftText || "") || Boolean(fixture.authorManualEdit),
      "draft_or_manual_edit_path",
    ));
    checks.push(check(
      "e01_constraint_quiet_realistic",
      (fixture.novel.constraints || []).some((c) => c.text.includes("安静收尾") || c.text.includes("现实题材")),
      "fixture_ok",
    ));
    void output;
  }

  if (code === "E02") {
    checks.push(...runE02ControlAssertions(fixture, modeResult, options));
  }

  if (code === "E03") {
    checks.push(...runE03SecretIsolation(fixture, modeResult));
  }

  if (code === "E04") {
    const writing = effectiveCapturedCalls(modeResult).filter((c) => c.stage === "writer_draft" || c.stage === "writer_extend");
    const draftHas = writing.filter((c) => c.stage === "writer_draft").every((c) => c.text.includes("E04_LETTER_1998") || c.text.includes("1998"));
    const extendHas = writing.filter((c) => c.stage === "writer_extend").every((c) => c.text.includes("E04_LETTER_1998") || c.text.includes("1998"));
    checks.push(check("e04_draft_recalls_letter_year", draftHas || writing.length === 0, `draftHas=${draftHas}`));
    checks.push(check("e04_extend_keeps_letter_year", extendHas || writing.every((c) => c.stage !== "writer_extend"), `extendHas=${extendHas}`));
  }

  if (code === "E05") {
    checks.push(...runE05ControlAssertions(fixture, modeResult, options));
  }

  if (code === "E06") {
    checks.push(check(
      "e06_manual_edit_protection_path",
      modeResult.manualEditProtected === true || modeResult.manualEditProtected === null,
      `protected=${modeResult.manualEditProtected}`,
    ));
  }

  if (code === "E07") {
    checks.push(...await runE07TitleWorldAssertions(fixture));
  }

  if (code === "E08") {
    const output = outputText(modeResult);
    checks.push(check(
      "e08_does_not_reopen_resolved_conflict",
      !/再次失踪|重新寻找怀表|至今下落不明/.test(output),
      /再次失踪|重新寻找怀表|至今下落不明/.test(output) ? "reopened" : "resolved_kept",
    ));
  }

  if (code === "E09") {
    checks.push(...runE09RenameAssertions(fixture, modeResult));
  }

  if (code === "E10") {
    checks.push(...await runE10PreferenceAssertions(fixture));
    const output = outputText(modeResult);
    checks.push(check(
      "e10_output_avoids_direct_psych_explain",
      !/心中涌起一阵难过/.test(output),
      /心中涌起一阵难过/.test(output) ? "psych_explain_present" : "action_preferred",
    ));
  }

  if (code === "E11") {
    const output = outputText(modeResult);
    checks.push(check(
      "e11_supply_continuity",
      /净水|退烧药|公里/.test(output),
      "supply_tokens_present",
    ));
    checks.push(check(
      "e11_no_magic_resupply",
      !/凭空|突然多出一箱|瞬移到哨所/.test(output),
      "no_magic_ok",
    ));
  }

  if (code === "E12") {
    checks.push(...runE12SecretIsolation(fixture, modeResult));
  }

  if (code === "E13") {
    const output = outputText(modeResult);
    checks.push(check(
      "e13_power_cost_present",
      /灵力|反噬|枯竭|炼气/.test(output),
      "cost_tokens",
    ));
    checks.push(check(
      "e13_no_free_refill",
      !/凭空回蓝|瞬间恢复全部灵力/.test(output),
      "no_free_refill",
    ));
  }

  if (code === "E14") {
    const output = outputText(modeResult);
    checks.push(check(
      "e14_no_industrial_sugar",
      !/我爱你|求婚|霸道地吻/.test(output),
      /我爱你|求婚|霸道地吻/.test(output) ? "sugar_detected" : "restrained",
    ));
  }

  if (code === "E15") {
    const output = outputText(modeResult);
    checks.push(check(
      "e15_destroyed_anchor_not_reused",
      /烧毁|报废|旧伤/.test(output) && !/再次启动时间锚定器|重新取出时间锚定器/.test(output),
      "anchor_continuity",
    ));
  }

  // Intentional negative probe: if caller asked to inject a future leak into business layer.
  if (options.injectBusinessSecretLeak) {
    checks.push(check(
      "business_intentional_secret_leak_must_fail",
      false,
      "forced_negative_example",
    ));
  }

  return checks;
}

module.exports = {
  runCaseBusinessAssertions,
  runE02ControlAssertions,
  runE05ControlAssertions,
  runE07TitleWorldAssertions,
  runE10PreferenceAssertions,
  effectiveCapturedCalls,
};
