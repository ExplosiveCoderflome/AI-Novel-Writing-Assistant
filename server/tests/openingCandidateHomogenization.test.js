const test = require("node:test");
const assert = require("node:assert/strict");

const { selectContextBlocks } = require("../dist/prompting/core/contextSelection");
const { getRegisteredPromptAsset } = require("../dist/prompting/registry");
const {
  buildDirectorCandidateContextBlocks,
} = require("../dist/prompting/prompts/novel/planningContextBlocks");
const {
  directorCandidatePatchPrompt,
  directorCandidatePrompt,
  directorDirectionContrastAuditPrompt,
  directorDirectionPairPrompt,
} = require("../dist/prompting/prompts/novel/directorPlanning.prompts");
const {
  buildMarketBriefRuntimePromptBlock,
  resolveMarketBriefForCandidateInput,
} = require("../dist/modules/marketRadar/application/MarketRadarService");
const {
  resolveCandidateStageTemperatures,
  runDirectionPairWithSemanticContrastGuard,
} = require("../dist/services/novel/director/phases/novelDirectorCandidateStage");

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  return haystack.split(needle).length - 1;
}

function renderHumanText(asset, input, contextBlocks, maxTokensBudget) {
  const selected = selectContextBlocks(contextBlocks, {
    ...asset.contextPolicy,
    ...(maxTokensBudget ? { maxTokensBudget } : {}),
  });
  const messages = asset.render(input, {
    blocks: selected.selectedBlocks,
    selectedBlockIds: selected.selectedBlocks.map((b) => b.id),
    droppedBlockIds: selected.droppedBlockIds,
    summarizedBlockIds: selected.summarizedBlockIds,
    estimatedInputTokens: selected.estimatedTokens,
  });
  return messages.map((msg) => String(msg.content ?? "")).join("\n\n");
}

const RADAR_SEED = {
  openingIdea: "被流放的私生子贵族来到边境荒地，魔兽夜袭时与逃亡女骑士临时结契并共享天赋击退魔兽。",
  coreAdvantage: "自愿契约共享天赋，但契约对象背叛或死亡会产生反噬。",
  bookSellingPoint: "靠契约共享天赋把荒地建成强盛领地。",
  first30ChapterPromise: "前30章在家族视察倒计时前站稳脚跟并击退首次来犯势力。",
};

const RADAR_SIGNALS = [
  { kind: "trend", label: "西幻领主种田", summary: "反差感强、群像与经营爽感稳定" },
];

const FULL_RADAR_PROMPT_BLOCK = buildMarketBriefRuntimePromptBlock(
  "市场方向：西幻领主经营与契约群像。",
  RADAR_SEED,
  RADAR_SIGNALS,
);

const SELECTED_SIGNALS_JSON = JSON.stringify({
  signals: RADAR_SIGNALS,
  creativeSeed: RADAR_SEED,
});

test("BUG-06 + BUG-07: radar prefill renders each field once without duplication, and marks untouched fields as flexible examples", () => {
  const resolved = resolveMarketBriefForCandidateInput({
    promptBlock: FULL_RADAR_PROMPT_BLOCK,
    selectedSignalsJson: SELECTED_SIGNALS_JSON,
    authorInput: {
      idea: RADAR_SEED.openingIdea,
      bookSellingPoint: RADAR_SEED.bookSellingPoint,
      first30ChapterPromise: RADAR_SEED.first30ChapterPromise,
    },
  });

  assert.deepEqual(resolved.authorOverriddenFields, []);
  assert.deepEqual(resolved.radarDefaultFields, ["idea", "bookSellingPoint", "first30ChapterPromise"]);
  assert.equal(resolved.marketBriefPrompt.includes("【开书创意种子】"), false);
  assert.match(resolved.openingConstraintGuidance, /热门题材雷达自动预填/);

  const promptInput = {
    idea: RADAR_SEED.openingIdea,
    context: {
      description: RADAR_SEED.openingIdea,
      bookSellingPoint: RADAR_SEED.bookSellingPoint,
      first30ChapterPromise: RADAR_SEED.first30ChapterPromise,
      marketBriefPrompt: resolved.marketBriefPrompt,
      openingConstraintGuidance: resolved.openingConstraintGuidance,
    },
    count: 2,
    batches: [],
    presets: [],
    feedback: "",
  };
  const blocks = buildDirectorCandidateContextBlocks({ ...promptInput });

  const directionText = renderHumanText(directorDirectionPairPrompt, promptInput, blocks);
  const cardsText = renderHumanText(directorCandidatePrompt, {
    ...promptInput,
    directions: {
      A: { choice: "温暖经营：让渡领主权力换取流民共治", engine: "以契约互助网络共享生产能力" },
      B: { choice: "悬疑权谋：伪造荒废假象躲避帝国清算", engine: "以契约视野追查旧案与内鬼" },
    },
  }, blocks);

  for (const rendered of [directionText, cardsText]) {
    assert.equal(countOccurrences(rendered, RADAR_SEED.openingIdea), 1, "Opening idea must appear exactly once");
    assert.equal(countOccurrences(rendered, RADAR_SEED.first30ChapterPromise), 1, "First 30 chapter promise must appear exactly once");
    assert.equal(countOccurrences(rendered, RADAR_SEED.bookSellingPoint), 1, "Book selling point must appear exactly once");
    assert.equal(countOccurrences(rendered, "【项目上下文补充】"), 0, "Legacy duplicate project context section must not be appended");
  }
});

test("BUG-07 conflict guard: author edits override radar opening event & promise with zero old-seed leakage", () => {
  const authorNewIdea = "被流放的私生子贵族在魔兽夜袭时遭遇逃亡女骑士，但女骑士拒绝缔约并独自离开。";
  const authorNewPromise = "前30章主角不靠女骑士，凭流民自治协议重建荒地工坊。";

  const resolved = resolveMarketBriefForCandidateInput({
    promptBlock: FULL_RADAR_PROMPT_BLOCK,
    selectedSignalsJson: SELECTED_SIGNALS_JSON,
    authorInput: {
      idea: authorNewIdea,
      bookSellingPoint: RADAR_SEED.bookSellingPoint,
      first30ChapterPromise: authorNewPromise,
    },
  });

  assert.deepEqual(resolved.authorOverriddenFields, ["idea", "first30ChapterPromise"]);
  assert.deepEqual(resolved.radarDefaultFields, ["bookSellingPoint"]);
  assert.match(resolved.openingConstraintGuidance, /作者已手动改写（最高优先级硬约束）/);

  const promptInput = {
    idea: authorNewIdea,
    context: {
      bookSellingPoint: RADAR_SEED.bookSellingPoint,
      first30ChapterPromise: authorNewPromise,
      marketBriefPrompt: resolved.marketBriefPrompt,
      openingConstraintGuidance: resolved.openingConstraintGuidance,
    },
    count: 2,
    batches: [],
    presets: ["stronger_conflict"],
    feedback: "两条路线不要都写招募伙伴。",
  };
  const blocks = buildDirectorCandidateContextBlocks({ ...promptInput });
  const directionText = renderHumanText(directorDirectionPairPrompt, promptInput, blocks);

  assert.equal(countOccurrences(directionText, "与逃亡女骑士临时结契"), 0, "Overridden radar opening must not leak back");
  assert.equal(countOccurrences(directionText, RADAR_SEED.first30ChapterPromise), 0, "Overridden radar promise must not leak back");
  assert.equal(countOccurrences(directionText, "女骑士拒绝缔约"), 1, "Author new opening must appear once");
  assert.equal(countOccurrences(directionText, "两条路线不要都写招募伙伴。"), 1, "Author feedback must appear once");
  assert.equal(countOccurrences(directionText, "冲突更强"), 1, "Preset hint must appear once");
});

test("BUG-06 budget dropOrder: dropped latest_batch stays dropped and never leaks back via fallback", () => {
  const longSummary = "上一轮已经尝试过的重复套路。".repeat(300);
  const latestBatch = {
    id: "batch-1",
    round: 1,
    roundLabel: "第 1 轮",
    idea: "测试灵感",
    refinementSummary: longSummary,
    presets: [],
    createdAt: "2026-12-15T00:00:00.000Z",
    candidates: [
      {
        id: "c1",
        workingTitle: "旧书名甲",
        logline: "旧梗概",
        positioning: "旧定位",
        sellingPoint: "旧卖点",
        coreConflict: "旧冲突",
        protagonistPath: "旧路径",
        endingDirection: "旧结局",
        hookStrategy: "旧开篇",
        progressionLoop: "旧循环",
        whyItFits: "旧理由",
        toneKeywords: ["悬疑", "权谋"],
        targetChapterCount: 120,
      },
    ],
  };
  const promptInput = {
    idea: "主角必须隐瞒领地复苏，防止帝国清算。",
    context: { targetAudience: "西幻读者" },
    count: 2,
    batches: [latestBatch],
    presets: [],
    feedback: "不要再写领地公开招人。",
  };
  const blocks = buildDirectorCandidateContextBlocks({ ...promptInput, latestBatch });
  // Tight token budget forces dropOrder ["latest_batch"] to drop the huge latestBatch block
  const rendered = renderHumanText(directorDirectionPairPrompt, promptInput, blocks, 400);
  assert.equal(rendered.includes("旧书名甲"), false, "Dropped latest_batch must not leak back");
  assert.equal(rendered.includes("主角必须隐瞒领地复苏"), true, "Required idea_seed must remain");

  // Sibling path: directorCandidatePatchPrompt must also render context once and never leak dropped latest_batch
  const patchInput = {
    ...promptInput,
    context: { description: promptInput.idea, targetAudience: "西幻读者" },
    presets: ["stronger_conflict"],
    candidate: {
      ...latestBatch.candidates[0],
      workingTitle: "当前选中方案书名",
    },
  };
  const patchBlocks = buildDirectorCandidateContextBlocks({ ...patchInput, latestBatch });
  const patchRenderedFull = renderHumanText(directorCandidatePatchPrompt, patchInput, patchBlocks);
  assert.equal(countOccurrences(patchRenderedFull, promptInput.idea), 1, "Patch prompt must render idea once without duplicate description");
  assert.equal(countOccurrences(patchRenderedFull, "不要再写领地公开招人。"), 1, "Patch prompt must render feedback once");
  assert.equal(countOccurrences(patchRenderedFull, "冲突更强"), 1, "Patch prompt must render preset hint once");
  assert.equal(countOccurrences(patchRenderedFull, "【项目上下文补充】"), 0, "Patch prompt must not duplicate project context");
  assert.equal(countOccurrences(patchRenderedFull, "当前选中方案书名"), 1, "Patch prompt must keep selected candidate digest");

  const patchRenderedTight = renderHumanText(directorCandidatePatchPrompt, patchInput, patchBlocks, 400);
  assert.equal(patchRenderedTight.includes("旧书名甲"), false, "Dropped latest_batch must not leak back in patch prompt");
  assert.equal(patchRenderedTight.includes("当前选中方案书名"), true, "Selected candidate must remain in patch prompt");
});

test("Creative stage temperatures respect user preference without silent 0.45 truncation", () => {
  assert.deepEqual(resolveCandidateStageTemperatures(0.7), {
    directionPair: 0.7,
    contrastAudit: 0.2,
    candidateExpansion: 0.65,
  });
  assert.deepEqual(resolveCandidateStageTemperatures(0.95), {
    directionPair: 0.75,
    contrastAudit: 0.2,
    candidateExpansion: 0.65,
  });
  assert.deepEqual(resolveCandidateStageTemperatures(undefined), {
    directionPair: 0.65,
    contrastAudit: 0.2,
    candidateExpansion: 0.55,
  });
});

test("Registered semantic contrast audit triggers targeted B-only regeneration on mergeable directions and caps retries at 1", async () => {
  const registered = getRegisteredPromptAsset("novel.director.direction_contrast_audit", "v1");
  assert.ok(registered);
  assert.equal(registered.id, directorDirectionContrastAuditPrompt.id);
  assert.equal(registered.management?.productPrompt, true);

  const promptInput = {
    idea: "西幻流放领主凭契约共享天赋在荒地求生",
    context: { targetAudience: "西幻读者" },
    count: 2,
    batches: [],
    presets: [],
    feedback: "",
  };
  const contextBlocks = buildDirectorCandidateContextBlocks(promptInput);
  const baseOptions = {
    stage: "auto_director",
    itemKey: "candidate_direction_batch",
    entrypoint: "auto_director_create",
  };
  const temperatures = resolveCandidateStageTemperatures(0.7);

  // Case 1: Paraphrased / mergeable A & B -> audit flags regenerateTarget="B" -> keeps A intact, rewrites only B once
  const calls = [];
  const mergeableResult = await runDirectionPairWithSemanticContrastGuard({
    promptInput,
    contextBlocks,
    baseOptions,
    temperatures,
    invokeStructuredPrompt: async (req) => {
      calls.push({ assetId: req.asset.id, temperature: req.options?.temperature, contrastRegen: req.promptInput?.contrastRegeneration });
      if (req.asset.id === "novel.director.direction_pair" && !req.promptInput.contrastRegeneration) {
        return {
          output: {
            A: { choice: "救人后结契共享天赋建设领地", engine: "找到需求、签约、获得能力、建设防御" },
            B: { choice: "救人再签约借用天赋发展团队", engine: "找到伙伴、解决危机、签约、招募下一人" },
          },
        };
      }
      if (req.asset.id === "novel.director.direction_contrast_audit") {
        return {
          output: {
            distinctEnough: false,
            mergeableIntoOneBook: true,
            overlapSummary: "A 与 B 可以无冲突地合并为同一本书的领地建设与伙伴招募双线。",
            mutualExclusionAxis: "公开建城共治 vs 隐匿实力权谋求生",
            regenerateTarget: "B",
            rewriteInstruction: "把 B 改为黑暗悬疑权谋：主角必须伪造荒地破败假象并利用契约视野追查帝国旧案。",
          },
        };
      }
      return {
        output: {
          A: { choice: "模型轻微改写的A（应被锁定原A覆盖）", engine: "改写的A引擎" },
          B: { choice: "伪造荒地衰败假象，在帝国眼皮底下暗查旧案", engine: "隐藏实力、伪造账目、契约追凶、瓦解清算阴谋" },
        },
      };
    },
  });

  assert.equal(calls.length, 3, "Must run pair -> audit -> single targeted regen");
  assert.equal(calls[0].temperature, 0.7);
  assert.equal(calls[1].temperature, 0.2);
  assert.equal(calls[2].contrastRegen.regenerateTarget, "B");
  assert.equal(calls[2].contrastRegen.keepA.choice, "救人后结契共享天赋建设领地");
  assert.equal(mergeableResult.regenerated, true);
  assert.equal(mergeableResult.directions.A.choice, "救人后结契共享天赋建设领地", "Locked A must remain unchanged");
  assert.equal(mergeableResult.directions.B.choice, "伪造荒地衰败假象，在帝国眼皮底下暗查旧案");

  // Case 2: Already distinct pair -> no regeneration call
  const cleanCalls = [];
  const distinctResult = await runDirectionPairWithSemanticContrastGuard({
    promptInput,
    contextBlocks,
    baseOptions,
    temperatures,
    invokeStructuredPrompt: async (req) => {
      cleanCalls.push(req.asset.id);
      if (req.asset.id === "novel.director.direction_pair") {
        return {
          output: {
            A: { choice: "让渡领主独占权，与流民共建自由领地", engine: "分配利益、产业升级、自治建设" },
            B: { choice: "伪造荒地废墟假象，暗查帝国契约阴谋", engine: "隐藏实力、追查证据、瓦解清算" },
          },
        };
      }
      return {
        output: {
          distinctEnough: true,
          mergeableIntoOneBook: false,
          overlapSummary: "两条路线在公开共治与隐匿求生上形成明确互斥。",
          mutualExclusionAxis: "公开建城共治 vs 隐匿废墟权谋",
          regenerateTarget: "none",
          rewriteInstruction: "",
        },
      };
    },
  });

  assert.deepEqual(cleanCalls, ["novel.director.direction_pair", "novel.director.direction_contrast_audit"]);
  assert.equal(distinctResult.regenerated, false);

  // Case 3 (#422 regression): Targeted B-only regen echoes locked A into B (swapped/duplicated on recombination)
  // -> must re-verify recombined {A, B}, trigger fallback "both" regen, and never return identical A & B!
  const dupCalls = [];
  const recoveredResult = await runDirectionPairWithSemanticContrastGuard({
    promptInput,
    contextBlocks,
    baseOptions,
    temperatures,
    invokeStructuredPrompt: async (req) => {
      dupCalls.push({ assetId: req.asset.id, itemKey: req.options?.itemKey, target: req.promptInput?.contrastRegeneration?.regenerateTarget });
      if (req.asset.id === "novel.director.direction_pair" && !req.promptInput.contrastRegeneration) {
        return {
          output: {
            A: { choice: "救人后结契共享天赋建设领地", engine: "找到需求、签约、获得能力、建设防御" },
            B: { choice: "救人再签约借用天赋发展团队", engine: "找到伙伴、解决危机、签约、招募下一人" },
          },
        };
      }
      if (req.asset.id === "novel.director.direction_contrast_audit") {
        return {
          output: {
            distinctEnough: false,
            mergeableIntoOneBook: true,
            overlapSummary: "两条方向可合并。",
            mutualExclusionAxis: "公开建城 vs 暗线追凶",
            regenerateTarget: "B",
            rewriteInstruction: "重写 B 为悬疑权谋。",
          },
        };
      }
      if (req.options?.itemKey === "candidate_direction_contrast_regen") {
        // Model swapped slots: B equals locked initial A!
        return {
          output: {
            A: { choice: "模型擅自改动后的A", engine: "模型新引擎" },
            B: { choice: "救人后结契共享天赋建设领地", engine: "找到需求、签约、获得能力、建设防御" },
          },
        };
      }
      // Fallback "both" regeneration returns genuinely distinct pair
      return {
        output: {
          A: { choice: "让渡领主特权，与流民共建自由自治城邦", engine: "公开分权、产业升级、制度博弈" },
          B: { choice: "伪造荒地破败假象，借契约视野暗查帝国清算阴谋", engine: "隐匿实力、伪造账目、追查内鬼、反杀清算" },
        },
      };
    },
  });
  assert.equal(dupCalls.length, 4, "Must run fallback regen when recombined {A, B} duplicates choice/engine");
  assert.equal(dupCalls[3].itemKey, "candidate_direction_contrast_regen_fallback");
  assert.equal(dupCalls[3].target, "both");
  assert.notEqual(recoveredResult.directions.A.choice, recoveredResult.directions.B.choice);
  assert.notEqual(recoveredResult.directions.A.engine, recoveredResult.directions.B.engine);

  // If even fallback returns duplicate A & B, must throw instead of silently returning identical directions
  await assert.rejects(
    () => runDirectionPairWithSemanticContrastGuard({
      promptInput,
      contextBlocks,
      baseOptions,
      temperatures,
      invokeStructuredPrompt: async (req) => {
        if (req.asset.id === "novel.director.direction_contrast_audit") {
          return {
            output: {
              distinctEnough: false,
              mergeableIntoOneBook: true,
              overlapSummary: "重复",
              mutualExclusionAxis: "公开 vs 隐匿",
              regenerateTarget: "B",
              rewriteInstruction: "重写 B",
            },
          };
        }
        return {
          output: {
            A: { choice: "相同方向", engine: "相同引擎" },
            B: { choice: "相同方向", engine: "相同引擎" },
          },
        };
      },
    }),
    /重复/,
  );
});
