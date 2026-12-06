const test = require("node:test");
const assert = require("node:assert/strict");

const { getRegisteredPromptAsset } = require("../../dist/prompting/registry");
const {
  resolveRawOutputToBookEditPlan,
  renderBookEditSnapshotText,
} = require("../../dist/app/director/bookEditAgent/snapshot");
const {
  addBookSteeringDirective,
  toggleBookSteeringDirective,
  removeBookSteeringDirective,
  formatActiveSteeringDirectivesForPrompt,
  STEERING_DIRECTIVES_ARTIFACT_TYPE,
} = require("../../dist/app/director/bookEditAgent/steeringDirectives");

function sampleSnapshot() {
  return {
    novelId: "novel-1",
    title: "霜城纪元",
    description: "海关小吏在封港夜发现一封亡人来信。",
    writingLanguage: "zh-CN",
    estimatedChapterCount: 20,
    bookContract: {
      readingPromise: "抽丝剥茧揭开港口走私网",
      protagonistFantasy: "靠账本推理以小博大",
      coreSellingPoint: "账本探案与港口博弈",
      chapter3Payoff: "抓出第一个内鬼",
      chapter10Payoff: "掀翻码头商会",
      chapter30Payoff: "揭露幕后总督",
      escalationLadder: "码头 -> 商会 -> 港督",
      relationshipMainline: "主角与女法医由猜忌到同盟",
      absoluteRedLines: "不降智\n不水日常",
    },
    directives: [
      {
        id: "dir_existing",
        scope: "style",
        title: "克制内耗描写",
        content: "每章减少反复心理自白，优先用动作推进。",
        enabled: true,
        createdAt: "2026-12-06T00:00:00.000Z",
      },
    ],
    characters: [
      {
        id: "char-1",
        name: "林屿",
        fields: {
          role: "主角",
          storyFunction: "查账破局者",
          personality: "谨慎偏犹豫",
          background: "海关档案员",
          outerGoal: "查清亡父旧案",
          innerNeed: "敢于正面冲突",
          fear: "牵连妹妹",
          secret: "手里藏着半页真账",
          moralLine: "不牺牲无辜证人",
          appearance: "清瘦戴旧眼镜",
          voiceTexture: "语速慢、多反问",
          currentGoal: "核对第三号货船封条",
        },
      },
    ],
    volumes: [
      {
        id: "vol-1",
        order: 1,
        title: "第一卷 封港夜",
        fields: {
          title: "第一卷 封港夜",
          summary: "封港三天内查出走私账目。",
          mainPromise: "三日之内揪出内鬼",
          escalationMode: "层层加压",
          protagonistChange: "从旁观者变为布局者",
          climax: "拍卖场公开对质",
          nextVolumeHook: "信件指向京城银库",
        },
      },
    ],
    chapterPlans: [
      {
        planId: "plan-1",
        volumeId: "vol-1",
        chapterOrder: 1,
        hasWrittenProse: true,
        linkedChapterId: "ch-1",
        fields: {
          title: "雨夜封条",
          summary: "主角发现死人签字的货单。",
          purpose: "建立核心悬念",
          taskSheet: "完成货单异样发现",
          mustAvoid: "不要提前揭露幕后黑手",
        },
      },
      {
        planId: "plan-2",
        volumeId: "vol-1",
        chapterOrder: 2,
        hasWrittenProse: false,
        linkedChapterId: "ch-2",
        fields: {
          title: "旧账暗流",
          summary: "主角暗中核查旧档。",
          purpose: "推进调查",
          taskSheet: "查出旧船东名单",
          mustAvoid: "避免平铺直叙",
        },
      },
    ],
    writtenChapters: [
      { chapterId: "ch-1", order: 1, title: "雨夜封条", wordCount: 2600 },
    ],
  };
}

test("bookEditAgentPrompt is registered and renders zh-CN and en instructions cleanly", () => {
  const asset = getRegisteredPromptAsset("novel.director.book_edit_agent", "v1");
  assert.ok(asset);
  const snapshotText = renderBookEditSnapshotText(sampleSnapshot());
  assert.match(snapshotText, /char-1/);
  assert.match(snapshotText, /hasWrittenProse=true/);
  assert.match(snapshotText, /hasWrittenProse=false/);

  const zhMessages = asset.render(
    { snapshotText, history: [], requestText: "把主角写得更果断。" },
    { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0, writingLanguage: "zh-CN" },
  );
  assert.match(String(zhMessages[0].content), /AI 改书助手/);

  const enMessages = asset.render(
    { snapshotText, history: [], requestText: "Make the protagonist sharper." },
    { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0, writingLanguage: "en" },
  );
  assert.match(String(enMessages[0].content), /Book Edit Assistant/);
  assert.match(String(enMessages[0].content), /natural English/i);
});

test("resolveRawOutputToBookEditPlan enriches authoritative diffs, drops invalid/no-op edits, and protects written chapters", () => {
  const snapshot = sampleSnapshot();
  const plan = resolveRawOutputToBookEditPlan({
    replyText: "已为你整理角色、未写章纲与持久纠偏指令的修改方案。",
    planSummary: "强化主角果断度并加快第 2 章冲突",
    operations: [
      {
        targetType: "character",
        characterId: "char-1",
        field: "personality",
        after: "冷静果断，善用信息差反制对手",
        reason: "按要求去掉犹豫感",
      },
      {
        // No-op should be filtered out
        targetType: "volume",
        volumeId: "vol-1",
        field: "climax",
        after: "拍卖场公开对质",
        reason: "无变化测试",
      },
      {
        // Unknown ID should be filtered out
        targetType: "character",
        characterId: "non-existent",
        field: "personality",
        after: "无效修改",
        reason: "应被过滤",
      },
      {
        // Attempting to edit an already-written chapter plan must be blocked and converted to writtenChapterImpacts!
        targetType: "chapter_plan",
        planId: "plan-1",
        field: "summary",
        after: "试图改写已写第 1 章摘要",
        reason: "第 1 章主角语气需要与新性格呼应",
      },
      {
        // Unwritten chapter plan is allowed
        targetType: "chapter_plan",
        planId: "plan-2",
        field: "summary",
        after: "主角主动设局约见旧船东，当场逼出假账破绽。",
        reason: "让第 2 章冲突更主动直接",
      },
      {
        targetType: "steering_directive",
        action: "add",
        scope: "pacing",
        title: "加快前十章冲突频率",
        content: "每章至少出现一次正面交锋或关键筹码交换。",
        reason: "提升后续章节推进节奏",
      },
    ],
    writtenChapterImpacts: [],
  }, snapshot, "turn-1");

  assert.ok(plan);
  assert.equal(plan.operations.length, 3);
  assert.equal(plan.operations[0].targetType, "character");
  assert.equal(plan.operations[0].before, "谨慎偏犹豫");
  assert.equal(plan.operations[0].characterName, "林屿");

  assert.equal(plan.operations[1].targetType, "chapter_plan");
  assert.equal(plan.operations[1].planId, "plan-2");
  assert.equal(plan.operations[1].before, "主角暗中核查旧档。");

  assert.equal(plan.operations[2].targetType, "steering_directive");
  assert.equal(plan.operations[2].action, "add");

  // Written chapter 1 was safely converted into an advisory impact instead of an executable mutation
  assert.equal(plan.writtenChapterImpacts.length, 1);
  assert.equal(plan.writtenChapterImpacts[0].chapterId, "ch-1");
  assert.equal(plan.writtenChapterImpacts[0].chapterOrder, 1);
});

test("steering directives persist versioned protected artifacts and format cleanly for zh-CN and en prompts", async () => {
  const rows = [];
  const mockDb = {
    directorNextArtifact: {
      async findFirst({ where }) {
        const matched = rows
          .filter(r => r.novelId === where.novelId && r.type === where.type && r.scope === where.scope)
          .sort((a, b) => b.version - a.version);
        return matched[0] ?? null;
      },
      async create({ data }) {
        rows.push(data);
        return data;
      },
    },
  };

  const added = await addBookSteeringDirective("novel-1", {
    scope: "pacing",
    title: "加快冲突",
    content: "每章必须出现明确的利益冲突与新筹码。",
    sourceTurnId: "turn-1",
  }, mockDb);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, STEERING_DIRECTIVES_ARTIFACT_TYPE);
  assert.equal(rows[0].protectedUserContent, true);
  assert.equal(rows[0].version, 1);

  const zhBlock = formatActiveSteeringDirectivesForPrompt(added.directives, "zh-CN");
  assert.match(zhBlock, /作者后续创作纠偏指令/);
  assert.match(zhBlock, /加快冲突/);

  const enBlock = formatActiveSteeringDirectivesForPrompt(added.directives, "en");
  assert.match(enBlock, /Author Steering Directives/);
  assert.match(enBlock, /\[Pacing\]/);

  const toggled = await toggleBookSteeringDirective("novel-1", added.directive.id, false, mockDb);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].version, 2);
  assert.equal(formatActiveSteeringDirectivesForPrompt(toggled, "zh-CN"), null);

  const removed = await removeBookSteeringDirective("novel-1", added.directive.id, mockDb);
  assert.equal(removed.length, 0);
  assert.equal(rows[2].version, 3);
});
