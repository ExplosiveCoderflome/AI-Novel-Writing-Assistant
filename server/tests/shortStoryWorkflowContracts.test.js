const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  buildTxtContent,
} = require("../dist/modules/export/novelExport.formatting.js");
const {
  resumeTargetToRoute,
} = require("../dist/services/novel/workflow/novelWorkflow.shared.js");
const {
  listRegisteredPromptAssets,
} = require("../dist/prompting/registry.js");

const SERVER_ROOT = path.join(__dirname, "..");
const PRISMA_ROOT = path.join(SERVER_ROOT, "src", "prisma");

test("short story TXT export stays continuous and omits internal segment headings", () => {
  const content = buildTxtContent({
    title: "夜航",
    description: null,
    narrativeForm: "short_story",
    shortStoryContent: "第一段正文。\n\n第二段正文。",
    chapters: [
      { order: 1, title: "内部片段一", content: "不应导出" },
    ],
  });

  assert.match(content, /第一段正文。\n\n第二段正文。/);
  assert.doesNotMatch(content, /第1章|内部片段一|={8,}|-{8,}/);
});

test("creation studio resume routes preserve pre-creation tasks and short story studios", () => {
  assert.equal(resumeTargetToRoute({
    route: "/create",
    taskId: "task with spaces",
    novelId: null,
    lane: "creation_studio",
    stage: "creation_intent",
  }), "/create?taskId=task%20with%20spaces");

  assert.equal(resumeTargetToRoute({
    route: "/novels/:id/story",
    taskId: "task-2",
    novelId: "novel-2",
    lane: "creation_studio",
    stage: "short_story_draft",
  }), "/novels/novel-2/story");
});

test("all creation and short story prompts are registered structured assets", () => {
  const assets = new Map(listRegisteredPromptAssets().map((asset) => [`${asset.id}@${asset.version}`, asset]));
  const keys = [
    "creation.intent.interpret@v4",
    "creation.short_story.reference.extract@v3",
    "novel.short_story.plan@v5",
    "novel.short_story.segment.write@v8",
    "novel.short_story.full.audit@v7",
    "novel.short_story.patch.repair@v10",
    "novel.short_story.revision.impact@v4",
  ];

  for (const key of keys) {
    const asset = assets.get(key);
    assert.ok(asset, `${key} must be registered`);
    assert.equal(asset.mode, "structured");
    assert.ok(asset.outputSchema, `${key} must declare outputSchema`);
  }
  const writer = assets.get("novel.short_story.segment.write@v8");
  assert.equal(writer.management?.proseGeneration, true);
  assert.ok(writer.management?.editModes.includes("advanced_template"));
  assert.ok(writer.slots?.length >= 7);
});

test("short-story and opening prompt declarations match their assets and workbench samples", () => {
  const {promptAssetLoaderEntries} = require("../dist/prompting/registry/promptAssetLoaderEntries");
  const {readCreationFlowTemplate} = require("../dist/prompting/workbench/creationFlow");
  for (const key of [
    "creation.intent.interpret@v4",
    "creation.short_story.reference.extract@v3",
    "novel.short_story.plan@v5",
    "novel.short_story.patch.repair@v10",
    "novel.short_story.revision.impact@v4",
    "novel.director.book_opening_agent@v2",
  ]) {
    const entry = promptAssetLoaderEntries.find(entry => entry.key === key);
    assert.ok(entry, `missing declared loader ${key}`);
    const asset = entry.load();
    assert.equal(`${asset.id}@${asset.version}`, key, "registry self-healing must not hide stale declarations");
    if (asset.id !== "novel.director.book_opening_agent") {
      const sample = readCreationFlowTemplate(key);
      assert.ok(sample, `missing workbench sample for ${key}`);
      assert.equal(sample.version, asset.version);
      assert.ok(sample.messages.every(message => message.content.trim()));
    }
  }
});

test("reference extraction follows each explicit closeness choice", () => {
  const {shortStoryReferenceExtractPrompt} = require("../dist/prompting/prompts/creation/shortStoryReference.prompts");
  const input = {idea: "全新短篇", goal: "学习参考写法", conclusions: []};
  for (const closenessMode of ["structure_only", "same_genre_skeleton"]) {
    const messages = shortStoryReferenceExtractPrompt.render({...input, closenessMode});
    assert.equal(JSON.parse(messages[1].content).closenessMode, closenessMode);
    assert.match(messages[0].content, closenessMode === "structure_only" ? /不得要求保持原书题材赛道/ : /保留原书的题材赛道/);
  }
});

test("short story prompt contract targets completed Chinese web fiction instead of literary miniatures", () => {
  const promptSource = fs.readFileSync(
    path.join(SERVER_ROOT, "src", "prompting", "prompts", "shortStory", "shortStory.prompts.ts"),
    "utf8",
  );

  assert.match(promptSource, /篇幅更短、能一次读完并完整收束的网络小说/);
  assert.match(promptSource, /前 300～500 字必须进入压力、异常、冲突或决定点/);
  assert.match(promptSource, /progressionBeats/);
  assert.match(promptSource, /题材匹配的 payoff/);
  assert.match(promptSource, /causalContract/);
  assert.match(promptSource, /不得在危机发生时突然新增万能道具/);
  assert.match(promptSource, /关键因果\/事实矛盾不得降级为普通建议/);
  assert.match(promptSource, /手机阅读组织段落/);
  assert.match(promptSource, /不得写成散文、纯文学小品或剧情梗概/);
  assert.match(promptSource, /productionFoundation/);
  assert.match(promptSource, /【创作底座】/);
});

test("short story planning, prose, audit and repair share the resolved production foundation", () => {
  const contextSource = fs.readFileSync(
    path.join(SERVER_ROOT, "src", "modules", "novel", "short-story", "application", "shortStoryPromptContext.ts"),
    "utf8",
  );
  const productionSource = fs.readFileSync(
    path.join(SERVER_ROOT, "src", "modules", "novel", "short-story", "application", "ShortStoryProductionService.ts"),
    "utf8",
  );
  const studioSource = fs.readFileSync(
    path.join(SERVER_ROOT, "src", "modules", "novel", "short-story", "application", "ShortStoryStudioService.ts"),
    "utf8",
  );

  assert.match(contextSource, /shortStoryProductionFoundationText/);
  assert.match(contextSource, /"short-story:production-foundation", "production_foundation"/);
  assert.match(contextSource, /required: true/);
  assert.match(productionSource, /productionFoundation: context\.productionFoundation/);
  const revisionSource = fs.readFileSync(path.join(SERVER_ROOT, "src/modules/novel/short-story/application/ShortStoryRevisionService.ts"), "utf8");
  const previewSource = fs.readFileSync(path.join(SERVER_ROOT, "src/modules/novel/short-story/application/ShortStoryRevisionPreviewService.ts"), "utf8");
  assert.match(revisionSource, /productionFoundation: context\.productionFoundation/);
  assert.match(previewSource, /productionFoundation: context\.productionFoundation/);
});

test("short story audit cannot accept a draft with critical causal contradictions", () => {
  const audit = listRegisteredPromptAssets()
    .find((asset) => asset.id === "novel.short_story.full.audit");
  assert.ok(audit?.postValidate);
  assert.throws(() => audit.postValidate({
    decision: "accepted",
    summary: "可直接交付。",
    issues: [{
      code: "causal_contradiction",
      severity: "critical",
      description: "关键道具的身份前后矛盾。",
      affectedSegmentOrders: [2, 4],
    }],
  }, {
    originalIdea: "末日囤粮",
    understanding: "末日中的物资选择。",
    direction: {},
    plan: { targetWordCount: 3000 },
    content: "正文".repeat(2500),
  }), /关键因果或事实问题/);
});

test("an expression-only audit cannot require replanning and records that it checked expression", () => {
  const audit = listRegisteredPromptAssets().find((asset) => asset.id === "novel.short_story.full.audit");
  const expressionIssue = {
    code: "template_summary",
    category: "style_expression",
    severity: "standard",
    description: "结尾的总结句过于模板化。",
    affectedSegmentOrders: [1],
  };
  const result = {
    decision: "replan_required",
    summary: "表达需要修整。",
    issues: [expressionIssue],
  };
  const input = {
    content: "正文".repeat(1500),
    plan: { targetWordCount: 3000, segments: [{ order: 1 }] },
  };

  assert.deepEqual(audit.postValidate(result, input), {
    ...result,
    decision: "patchable",
    expressionReviewCompleted: true,
  });
  const mixed = audit.postValidate({
    ...result,
    issues: [expressionIssue, { ...expressionIssue, category: "story_structure" }],
  }, input);
  assert.equal(mixed.decision, "replan_required");
  const tooLong = audit.postValidate(result, { ...input, content: "正文".repeat(2500) });
  assert.ok(tooLong.issues.some((issue) => issue.code === "measured_length"));
});

test("short story repair validation and fallback reject patches outside the automatic scope", () => {
  const asset = listRegisteredPromptAssets().find((item) => item.id === "novel.short_story.patch.repair");
  const patch = { segmentOrder: 1, content: "正文".repeat(150) };
  const valid = { patches: [patch], residualQualityDebt: [] };
  const input = {
    plan: { segments: [{ order: 1, targetWordCount: 300 }] },
    segments: [{ order: 1, humanEdited: false }],
    allowedSegmentOrders: [1, 3],
  };
  assert.equal(asset.postValidate(valid, input), valid);
  const parsedWithSummary = asset.outputSchema.parse({
    patches: [{ segmentOrder: 1, content: "正文".repeat(150), continuitySummary: "主角带走关键账本并锁定了幕后嫌疑人。" }],
    residualQualityDebt: [],
  });
  assert.equal(parsedWithSummary.patches[0].continuitySummary, "主角带走关键账本并锁定了幕后嫌疑人。");
  assert.throws(() => asset.outputSchema.parse({
    patches: [{ segmentOrder: 1, content: "正文".repeat(150), continuitySummary: "过短摘要" }],
    residualQualityDebt: [],
  }));
  for (const patches of [[{ ...patch, segmentOrder: 2 }], [patch, patch]]) {
    const rawOutput = { ...valid, patches };
    assert.throws(() => asset.postValidate(rawOutput, input), /自动修整只可修改片段/);
    assert.throws(() => asset.postValidateFailureRecovery({ rawOutput, promptInput: input }), /自动修整只可修改片段/);
  }
});

test("PostgreSQL and SQLite keep the short story persistence contract aligned", () => {
  const schemas = [
    path.join(PRISMA_ROOT, "schema.prisma"),
    path.join(PRISMA_ROOT, "schema.sqlite.prisma"),
  ].map((filePath) => fs.readFileSync(filePath, "utf8"));

  for (const schema of schemas) {
    assert.match(schema, /narrativeForm\s+NarrativeForm\s+@default\(long_novel\)/);
    assert.match(schema, /model NovelIntentVersion/);
    assert.match(schema, /model ShortStoryPlan/);
    assert.match(schema, /model ShortStorySegment/);
    assert.match(schema, /model ShortStoryRevisionJob/);
    assert.match(schema, /model ShortStoryRevisionCandidate/);
    assert.match(schema, /shortStoryOperationId\s+String\?/);
    assert.match(schema, /shortStoryReferenceJson\s+String\?/);
    assert.match(schema, /model StructuredInvocationDiagnostic/);
    assert.match(schema, /model CreationStudioConfirmation/);
  }
});

test("short story migrations exist for both database providers", () => {
  const migrationNames = [
    "20260730120000_creation_studio_short_story",
    "20260730121000_creation_studio_confirmation",
    "20261021090000_short_story_revision_recovery",
    "20261021130000_short_story_reference_diagnostics",
    "20261223211500_short_story_lease_fencing",
  ];
  for (const migrationName of migrationNames) {
    assert.ok(fs.existsSync(path.join(PRISMA_ROOT, "migrations", migrationName, "migration.sql")));
    assert.ok(fs.existsSync(path.join(PRISMA_ROOT, "migrations.sqlite", migrationName, "migration.sql")));
  }
});

test("short story plan schema and postValidate accept English 1500-2999 word short stories", () => {
  const planAsset = listRegisteredPromptAssets().find((asset) => asset.id === "novel.short_story.plan");
  assert.ok(planAsset);
  assert.equal(planAsset.version, "v5");

  for (const targetWordCount of [1500, 2000]) {
    const seg1 = Math.floor(targetWordCount / 2);
    const seg2 = targetWordCount - seg1;
    const candidate = {
      title: "The Midnight Receipt",
      targetWordCount,
      endingPromise: "The clerk uses the receipt timestamp to stop the robbery before midnight.",
      segments: [
        {
          order: 1,
          purpose: "Establish the midnight visitor and the future receipt anomaly.",
          targetWordCount: seg1,
          openingState: "Clerk alone on night shift at 23:55.",
          openingHook: "A receipt prints with tomorrow's timestamp and an unpaid bandage.",
          immediateGoal: "Verify whether the customer at the door matches the receipt.",
          progressionBeats: [
            "Clerk spots the stranger holding the exact items listed on the future receipt.",
            "Clerk tests the prophecy by hiding the counter key before the stranger asks.",
          ],
          turningPoint: "The stranger warns that the back door lock is already cut.",
          payoff: "Clerk confirms the note is real and discovers the cut lock in time.",
          closingPull: "Headlights pull into the alley behind the store.",
          closingState: "Clerk holds the receipt and prepares to trap the intruder.",
        },
        {
          order: 2,
          purpose: "Deliver the confrontation and fulfill the ending promise.",
          targetWordCount: seg2,
          openingState: "Intruder enters through the cut back door.",
          openingHook: "The clerk triggers the register lock using the timestamp clue.",
          immediateGoal: "Delay the intruder until patrol arrives at 00:02.",
          progressionBeats: [
            "Clerk lures the intruder toward the jammed storeroom latch.",
            "Clerk uses the bandage box from the receipt to mark the escape route.",
          ],
          turningPoint: "Patrol sirens arrive as the clock hits 00:02.",
          payoff: "The robbery fails and the future receipt fades to today's valid sale.",
          closingPull: "The bell chimes as the stranger leaves a final thank-you note.",
          closingState: "Store is safe and the midnight loop closes cleanly.",
        },
      ],
      causalContract: {
        protagonistGoal: "Prevent the midnight robbery without getting hurt.",
        centralQuestion: "Can the clerk change the outcome predicted by tomorrow's receipt?",
        fixedFacts: [
          "The receipt printer outputs tomorrow's timestamp at 23:55.",
          "The back storeroom latch jams from the outside.",
          "The patrol car passes the street at 00:02.",
        ],
        causeEffectChain: [
          "Because the future receipt lists a bandage, the clerk expects an injury.",
          "Because the stranger reveals the cut lock, the clerk prepares the storeroom trap.",
          "Because the intruder is stalled until 00:02, patrol arrives and stops the robbery.",
        ],
        setupPayoffs: [
          {
            setup: "Future receipt timestamp at 23:55",
            setupSegmentOrder: 1,
            payoff: "Used to time the 00:02 patrol arrival",
            payoffSegmentOrder: 2,
          },
          {
            setup: "Cut back door lock discovered in segment 1",
            setupSegmentOrder: 1,
            payoff: "Used to channel the intruder into the jammed storeroom",
            payoffSegmentOrder: 2,
          },
        ],
      },
    };
    const parsed = planAsset.outputSchema.parse(candidate);
    const validated = planAsset.postValidate(parsed, {
      originalIdea: "A night clerk gets tomorrow's receipt.",
      understanding: "Short suspense loop set in a convenience store.",
      direction: { id: "dir-1" },
      targetWordCount,
    });
    assert.equal(validated.targetWordCount, targetWordCount);
    assert.equal(validated.segments.length, 2);
  }

  assert.throws(() => planAsset.outputSchema.parse({ targetWordCount: 1499 }));
});

test("creation intent and short story revision impact align with language-specific short story word bounds", () => {
  const assets = new Map(listRegisteredPromptAssets().map((asset) => [asset.id, asset]));
  const intentAsset = assets.get("creation.intent.interpret");
  const impactAsset = assets.get("novel.short_story.revision.impact");
  assert.equal(intentAsset?.version, "v4");
  assert.equal(impactAsset?.version, "v4");

  const makeDirection = (id, title, premise) => ({
    id,
    title,
    premise,
    coreExperience: "Tight suspense loop",
    protagonist: "Night shift clerk",
    centralConflict: "Stop the midnight break-in predicted by tomorrow's receipt",
    endingPromise: "Trap the intruder before 00:02",
    styleKeywords: ["suspense", "fast-paced"],
  });
  const intentCandidate = {
    understanding: "A taut midnight suspense loop in a convenience store.",
    recommendedNarrativeForm: "short_story",
    recommendedTargetWordCount: 1800,
    confidence: 0.9,
    recommendationReason: "Single-night conflict fits a tight English short story.",
    recommendedWritingPlatform: "fanqie_free",
    writingPlatformConfidence: 0.85,
    writingPlatformReason: "Supports crisp short-story pacing.",
    directions: [
      makeDirection("dir-1", "Midnight Receipt", "A clerk receives tomorrow's receipt and races to alter the robbery."),
      makeDirection("dir-2", "23:59 Regular", "A regular customer arrives from tomorrow to trade one warning each night."),
    ],
  };

  const parsedIntent = intentAsset.outputSchema.parse(intentCandidate);
  assert.equal(
    intentAsset.postValidate(parsedIntent, { idea: "Night shift clerk gets tomorrow's receipt", writingLanguage: "en" }).recommendedTargetWordCount,
    1800,
  );
  assert.throws(
    () => intentAsset.postValidate(parsedIntent, { idea: "深夜便利店字条", writingLanguage: "zh-CN" }),
    /3000 到 30000/,
  );

  const impactCandidate = {
    understoodGoal: "Tighten the opening dialogue without expanding story length.",
    affectedSegmentOrders: [1],
    changesEnding: false,
    changesScale: false,
    changesCoreIntent: false,
    recommendedTargetWordCount: 1800,
    recommendedStrategy: "local_patch",
    summary: "Keep 1800 words and locally revise segment 1 dialogue.",
    revisedDirection: {
      title: "Midnight Receipt",
      premise: "A clerk receives tomorrow's receipt and races to alter the robbery.",
      coreExperience: "Tight suspense loop",
      protagonist: "Night shift clerk",
      centralConflict: "Stop the midnight break-in predicted by tomorrow's receipt",
      endingPromise: "Trap the intruder before 00:02",
      styleKeywords: ["suspense", "fast-paced"],
    },
  };
  assert.equal(impactAsset.outputSchema.parse(impactCandidate).recommendedTargetWordCount, 1800);
  assert.throws(() => impactAsset.outputSchema.parse({ ...impactCandidate, recommendedTargetWordCount: 1499 }));
});
