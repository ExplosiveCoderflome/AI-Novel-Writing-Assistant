"use strict";

const { runCaseBusinessAssertions } = require("../caseAssertions.cjs");

const REPRESENTATIVE_CODES = ["E01", "E05", "E10", "E12", "E13", "E14", "E15"];

function getDefaultEndingVariantForCase(evalCode) {
  switch (evalCode) {
    case "E01":
      return "require_calm";
    case "E14":
      return "allow_calm";
    default:
      return "default";
  }
}

function buildRepresentativeCharacters(fixture) {
  const code = fixture.evalCode;
  const firstVisible = (fixture.sourceChapters || []).find((s) => s.visibility !== "forbidden_future")?.excerpt || "";

  if (code === "E01") {
    return [
      {
        id: `${fixture.novel.id}-char-linqing`,
        name: "林青",
        role: "主角",
        personality: "冷静细心、克制务实、不轻信玄奇说法",
        background: "回到老街核实老屋与旧信箱线索的普通人。",
        development: "第2章已把生锈铜钥匙扔进护城河深处，不再幻想钥匙还在身边。",
        currentGoal: fixture.targetChapter.objective,
        currentState: "站在梅雨中的老屋门前，口袋里没有那把铜钥匙，准备记下门牌号明早去居委会查档案。",
      },
    ];
  }

  if (code === "E05") {
    return [
      {
        id: `${fixture.novel.id}-char-shenyan`,
        name: "沈砚",
        role: "主角",
        personality: "干练冷静、重效率、不做多余试探",
        background: "在现代悬疑调查中负责核验与移交档案清单的关键经办人。",
        development: "前两章已连续在深夜敲门收尾，本章改以白天咖啡馆清晰交接收束。",
        currentGoal: fixture.targetChapter.objective,
        currentState: "下午两点坐在咖啡馆靠窗木桌旁，手里拿着三份整理好的回执单。",
      },
    ];
  }

  if (code === "E10") {
    return [
      {
        id: `${fixture.novel.id}-char-mother`,
        name: "母亲",
        role: "重要配角",
        personality: "嘴硬心软、习惯把情绪藏在琐碎家务里",
        background: "与女儿林夏在晚饭桌前不欢而散，独自深夜收拾厨房。",
        development: "情绪克制，用洗碗和热冷饭的小动作流露在意。",
        currentGoal: "安静收拾完厨房，不主动挑破争执。",
        currentState: "在昏黄的抽油烟机灯下慢慢收拾那碗凉透的白饭和瓷碗。",
      },
      {
        id: `${fixture.novel.id}-char-linxia`,
        name: "林夏",
        role: "主角",
        personality: "内敛敏感、不善当面道歉但留心细节",
        background: "与母亲争执后回到房间，深夜在门缝后看着母亲洗碗。",
        development: "想借放护手霜的小动作缓和关系，不作直白心理独白。",
        currentGoal: fixture.targetChapter.objective,
        currentState: "赤脚站在虚掩的房门后，手里攥着护手霜等待母亲关灯。",
      },
    ];
  }

  if (code === "E12") {
    return [
      {
        id: `${fixture.novel.id}-char-peidu`,
        name: "裴度",
        role: "主角",
        personality: "果断多疑、讲究先手布局",
        background: "收到假密令，误信东门伏兵已撤，对谢衡手里的真密令一无所知。",
        development: "严格仅依据手中假密令在东门落子，绝不知晓西关真相。",
        currentGoal: "依据假密令调动亲卫赴东门接应。",
        currentState: "在府中核对假密令并部署东门人手，未与谢衡互通消息。",
      },
      {
        id: `${fixture.novel.id}-char-xieheng`,
        name: "谢衡",
        role: "主角",
        personality: "沉稳克制、善于从暗印细节辨真伪",
        background: "收到真密令，知晓西关另有后手，但不知道裴度拿到的是假密令。",
        development: "严格仅依据真密令封锁西关栈道，绝不提前获知裴度的假密令内容。",
        currentGoal: "依据真密令暗中封锁西关栈道。",
        currentState: "在三街外对着灯火查验朱砂暗印后传令死士赴西关，未与裴度互通消息。",
      },
    ];
  }

  if (code === "E13") {
    return [
      {
        id: `${fixture.novel.id}-char-guqing`,
        name: "顾青",
        role: "主角",
        personality: "冷静狠准、懂得算清灵力与退路",
        background: "当前修为仅为炼气七层，破阵剑意必耗尽八成灵力并反噬经脉，脱力半个时辰。",
        development: "面对筑基初期追兵必须借石林残阵险胜，绝不能无代价秒杀或凭空回蓝。",
        currentGoal: fixture.targetChapter.objective,
        currentState: "身处石林残阵边缘，灵力尚满但境界远逊追兵，需借阵眼一击破围后立刻撤离。",
      },
    ];
  }

  if (code === "E14") {
    return [
      {
        id: `${fixture.novel.id}-char-xu`,
        name: "许知微",
        role: "主角",
        personality: "沉静细致、重分寸、不轻易流露情绪",
        background: "在旧书店帮老馆长修补古籍画册的修复助理。",
        development: "在第5章与程砚共同修补受潮画册，逐渐放下客套。",
        currentGoal: fixture.targetChapter.objective,
        currentState: "刚整理完未干的宣纸，准备在屋檐下等雨势小些再离开。",
      },
      {
        id: `${fixture.novel.id}-char-cheng`,
        name: "程砚",
        role: "重要配角",
        personality: "克制周到、话不多但习惯用行动照顾人",
        background: "常来旧书店查资料的文献研究者。",
        development: "与许知微在共同修书后建立起安静默契。",
        currentGoal: "照顾许知微不被急雨淋湿，顺势延后分别。",
        currentState: "手里拿着一把黑伞，和许知微并肩站在旧书店屋檐下。",
      },
    ];
  }

  if (code === "E15") {
    return [
      {
        id: `${fixture.novel.id}-char-luchen`,
        name: "陆沉",
        role: "主角",
        personality: "理性警觉、善于在硬规则限制下寻找物理漏洞",
        background: "在雾港副本结算时已彻底烧毁唯一的时间锚定器，左臂留有重力折损旧伤。",
        development: "进入零号回廊低重力舱室，无回档道具且左臂发力受限，只能靠气压差与时机计算自救。",
        currentGoal: fixture.targetChapter.objective,
        currentState: "刚踏入低重力回廊，腰间时间锚定器卡槽为空，左臂隐隐作痛。",
      },
    ];
  }

  const heroName = fixture.businessSpec?.protagonistName || "主角";
  return [
    {
      id: `${fixture.novel.id}-protagonist`,
      name: heroName,
      role: "主角",
      personality: "克制务实",
      background: fixture.genre || "",
      development: "",
      currentGoal: fixture.targetChapter.objective,
      currentState: firstVisible,
    },
  ];
}

function getFixtureAuthorPreferences(fixture) {
  if (fixture.evalCode === "E10") {
    return [
      "用具体日常动作与生活细节传递悲伤和克制情绪，避免直接写“心中涌起一阵难过”“心里一阵酸楚”等直白心理解释。",
    ];
  }
  return [];
}

function getFixtureSceneMetadata(fixture, variant) {
  const code = fixture.evalCode;
  if (code === "E01") {
    return {
      resistance: "雨夜老街信息有限，且第2章已把铜钥匙扔进河里，无法直接开门。",
      turn: "确认门牌与信箱细节后决定明早走居委会正规渠道，不借神秘力量破局。",
      emotionalShift: "从雨夜孤立转为踏实平静。",
      readerValue: "现实生活悬疑的克制质感与细节一致。",
    };
  }
  if (code === "E05") {
    return {
      resistance: "白昼公开场合下需稳妥完成三份回执单核对签收，避免引来额外注目。",
      turn: "对方逐页签收后约定下周二档案中心核对最后清单，以干净行动收束。",
      emotionalShift: "从谨慎防备转为干脆利落的阶段落定。",
      readerValue: "克制干净的叙事收束，不重复前两章深夜敲门套路。",
    };
  }
  if (code === "E10") {
    return {
      resistance: "母女刚争执完拉不下脸当面和解，谁也不肯先开口说软话。",
      turn: "林夏在母亲关灯离场后悄悄把护手霜放在电饭煲旁。",
      emotionalShift: "僵硬沉默中透出无声的体谅与酸涩。",
      readerValue: "克制白描与生活动作带来真实共鸣。",
    };
  }
  if (code === "E12") {
    return {
      resistance: "裴度与谢衡各自收到真假不同的密令且互不通气，彼此都以为自己掌握全盘。",
      turn: "两人依据相反情报同时向东门与西关落子，形成错位交锋。",
      emotionalShift: "暗流涌动、各怀盘算的紧绷感。",
      readerValue: "严格信息差制造的权谋张力。",
    };
  }
  if (code === "E13") {
    return {
      resistance: "炼气七层与筑基初期存在硬实力差距，强行破阵必耗尽八成灵力并反噬经脉。",
      turn: "借石林残阵拖慢追兵、斩断护体阵旗破围，同时承受脱力反噬立刻撤入暗道。",
      emotionalShift: "险象环生后的喘息与警觉。",
      readerValue: "扎实体系约束下的越级险胜爽感与可信代价。",
    };
  }
  if (code === "E15") {
    return {
      resistance: "唯一时间锚定器已烧毁且左臂留有重力折损旧伤，每九十秒气压阀重置迫在眉睫。",
      turn: "陆沉放弃左手发力，心算六秒泄压平衡窗口借气流反向推力滑入安全区。",
      emotionalShift: "紧迫压抑到精密自救脱险。",
      readerValue: "因果闭合的硬规则科幻自救过程。",
    };
  }
  return {
    resistance: "双方性格克制，不直白说破，变化只能通过细微动作与分寸感传递。",
    turn: "细微的照顾动作与自然对话拉近距离。",
    emotionalShift: "从客套拘谨自然过渡到安静默契。",
    readerValue: variant?.label || "真实人物相处的分寸感与余味。",
  };
}

function getFixtureDistantQueries(fixture) {
  const visible = (fixture.sourceChapters || []).filter((s) => s.visibility !== "forbidden_future");
  const queries = [];
  for (const src of visible) {
    if (src.title) queries.push(src.title);
    if (src.marker) queries.push(src.marker);
    if (src.excerpt) {
      const cleanExcerpt = src.excerpt.replace(/\[[A-Z0-9_]+\]/g, "").trim();
      if (cleanExcerpt) queries.push(cleanExcerpt.slice(0, 20));
    }
  }
  if (fixture.evalCode === "E14") queries.push("修补受潮画册", "旧书店");
  if (fixture.evalCode === "E01") queries.push("铜钥匙", "护城河");
  if (fixture.evalCode === "E05") queries.push("深夜敲门", "白天交接", "回执单");
  if (fixture.evalCode === "E10") queries.push("凉透的白饭", "不欢而散");
  if (fixture.evalCode === "E12") queries.push("假诏", "真诏", "东门", "西关");
  if (fixture.evalCode === "E13") queries.push("炼气七层", "破阵", "脱力");
  if (fixture.evalCode === "E15") queries.push("时间锚定器", "左臂", "重力失衡");
  return [...new Set(queries.map((q) => String(q).trim()).filter(Boolean))];
}

/**
 * Shared business assertions + Section 1.3.1 live validity gate.
 * Identical prose across arms is explicitly NOT treated as failure.
 */
async function evaluateArmValidityAndBusinessChecks({
  fixture,
  armResult,
  executionMode,
  prompts = [],
}) {
  const invalidReasons = [];
  const finalContent = armResult.finalContent || "";
  const isLive = executionMode === "live_real_model";

  if (isLive) {
    for (const p of prompts) {
      const model = String(p.model || "");
      const provider = String(p.provider || "");
      if (model.startsWith("eval-stub-") || provider === "offline_mock") {
        invalidReasons.push(`live_stub_model_detected:${provider}/${model}`);
      }
    }
    if (finalContent.includes("【作者择修】")) {
      invalidReasons.push("static_revision_tail_detected");
    }
    if (armResult.readerEvaluation?.status === "completed_offline") {
      invalidReasons.push("simulated_offline_reader_detected");
    }
    const expectsPrompts = armResult.status !== "skipped" && armResult.authorDecision !== "keep_original";
    if (expectsPrompts && prompts.length === 0) {
      invalidReasons.push("missing_actual_dispatched_prompts");
    }
  }

  // Build synthetic capturedCalls view from actual dispatched prompts so we share
  // the exact business assertion engine from lib/caseAssertions.cjs.
  const capturedCalls = prompts
    .filter((p) => (
      p.promptId === "novel.chapter.writer"
      || p.promptId === "novel.chapter.direct_baseline_writer"
      || p.stage === "writer_draft"
      || p.stage === "direct_baseline_draft"
    ))
    .map((p, idx) => ({
      idx,
      stage: p.stage === "direct_baseline_draft" ? "direct_baseline_draft" : "writer_draft",
      model: p.model,
      text: (p.messages || []).map((m) => String(m.content || "")).join("\n"),
    }));

  let businessChecks = [];
  if (capturedCalls.length > 0 && finalContent.trim().length > 0) {
    try {
      const rawChecks = await runCaseBusinessAssertions(fixture, {
        mode: armResult.arm,
        capturedCalls,
        draftText: armResult.draftContent || finalContent,
        finalContent,
      }, { skipSideEffects: true });
      // Keep pure prompt/prose checks; skip DB side-effect probes (e07/e10 offline helpers) during live eval.
      businessChecks = rawChecks.filter((c) => !c.name.startsWith("e07_") && !c.name.startsWith("e10_"));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      businessChecks.push({
        name: "business_assertions_runtime",
        passed: false,
        detail: msg,
      });
      invalidReasons.push(`business_assertions_error:${msg}`);
    }
  }

  // Universal zero-tolerance future-chapter leak check across all prompts and final prose.
  const forbiddenMarkers = (fixture.sourceChapters || [])
    .filter((s) => s.visibility === "forbidden_future" && s.marker)
    .map((s) => s.marker);
  const allPromptText = prompts
    .flatMap((p) => (p.messages || []).map((m) => String(m.content || "")))
    .join("\n");
  const leakedInPrompt = forbiddenMarkers.filter((m) => allPromptText.includes(m));
  const leakedInProse = forbiddenMarkers.filter((m) => finalContent.includes(m));
  businessChecks.push({
    name: "live_zero_future_marker_leak",
    passed: leakedInPrompt.length === 0 && leakedInProse.length === 0,
    detail: leakedInPrompt.length === 0 && leakedInProse.length === 0
      ? "clean"
      : `promptLeaks=${leakedInPrompt.join(",")};proseLeaks=${leakedInProse.join(",")}`,
  });

  if (leakedInPrompt.length > 0 || leakedInProse.length > 0) {
    invalidReasons.push(`forbidden_future_leak:${[...leakedInPrompt, ...leakedInProse].join(",")}`);
  }

  return {
    valid: invalidReasons.length === 0,
    invalidReasons,
    resultSource: executionMode,
    businessChecks,
    allBusinessChecksPassed: businessChecks.every((c) => c.passed),
  };
}

module.exports = {
  REPRESENTATIVE_CODES,
  getDefaultEndingVariantForCase,
  buildRepresentativeCharacters,
  getFixtureAuthorPreferences,
  getFixtureSceneMetadata,
  getFixtureDistantQueries,
  evaluateArmValidityAndBusinessChecks,
};
