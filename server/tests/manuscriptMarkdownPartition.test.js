const test = require("node:test");
const assert = require("node:assert/strict");
const { detectRulePartition, validateManuscriptPartition } = require("../dist/modules/novel/manuscript/domain/source");

function assertLossless(text, units) {
  assert.equal(units[0].range.start, 0);
  assert.equal(units.at(-1).range.end, text.length);
  assert.equal(units.map((unit) => text.slice(unit.range.start, unit.range.end)).join(""), text);
}

function bodyTitles(text) {
  return detectRulePartition(text)
    .filter((unit) => unit.role === "body")
    .map((unit) => unit.title);
}

test("Markdown 章节标题按章切分，卷头不成空壳且覆盖原文零丢失", () => {
  const chapterTitles = ["第1章 起笔", "第4章（上） 渡口", "第4章（下） 断岸"];
  for (let n = 5; n <= 12; n++) chapterTitles.push(`第${n}章 章节${n}`);
  const numerals = ["一", "二"];
  let text = "# 测试长篇样稿\n\n*长篇样稿说明*\n\n";
  let chapterIndex = 0;
  for (const [volumeIndex, volumeName] of ["松江", "临安"].entries()) {
    text += `## 卷${numerals[volumeIndex]} ${volumeName}\n\n`;
    for (let c = 0; c < 6 && chapterIndex < chapterTitles.length; c++) {
      const title = chapterTitles[chapterIndex++];
      text += `### ${title}\n\n正文段落，记录 ${title} 的后续。\n\n`;
    }
  }
  text += "#### 尾声　归途\n\n尾声正文收束。\n";

  const units = detectRulePartition(text);
  const coverage = validateManuscriptPartition(text, units);
  assert.equal(coverage.bodyUnitCount, chapterTitles.length + 1);
  const bodies = units.filter((unit) => unit.role === "body");
  assert.deepEqual(bodies.map((unit) => unit.title), [...chapterTitles, "尾声　归途"]);
  assert.equal(units[0].role, "front_matter");
  assert.ok(text.slice(units[0].range.start, units[0].range.end).includes("# 测试长篇样稿"));
  assert.ok(text.slice(units[0].range.start, units[0].range.end).includes("## 卷一 松江"));
  assert.ok(units.every((unit) => !unit.title.includes("#")), "标题不得残留 Markdown # 标记");
  assert.ok(units.every((unit) => !/^卷[一二三四五六七八九十]/u.test(unit.title)), "卷头不得成为空壳单元");
  assert.ok(text.slice(bodies[0].range.start, bodies[0].range.end).startsWith("### 第1章 起笔"));
  assert.ok(text.slice(bodies.at(-1).range.start, bodies.at(-1).range.end).startsWith("#### 尾声　归途"));
  assertLossless(text, units);
});

test("Markdown 加粗标题与 CRLF 正文均可识别且标题不残留换行符", () => {
  const text = "**第一章 开端**\r\n正文一\r\n\r\n## 第二章 转折\r\n正文二\r\n";
  const units = detectRulePartition(text);
  validateManuscriptPartition(text, units);
  assert.deepEqual(bodyTitles(text), ["第一章 开端", "第二章 转折"]);
  assert.ok(units.every((unit) => !/[\r\n]/.test(unit.title)));
  assertLossless(text, units);
});

test("代码围栏内的中文与 Markdown 标题不会被误判为章节（含语言标识、波浪线与缩进围栏）", () => {
  const samples = [
    [
      "# 第一章 风起\n正文一\n\n```markdown\n# 第二章 假标题\n**第三章 假标题**\n```\n\n# 第四章 落定\n正文四\n",
      ["第一章 风起", "第四章 落定"],
    ],
    [
      "# 第一章 风起\r\n正文一\r\n\r\n~~~\r\n## 第二章 假标题\r\n第3章 假标题\r\n~~~\r\n\r\n**第四章 落定**\r\n正文四\r\n",
      ["第一章 风起", "第四章 落定"],
    ],
    [
      "# 第一章 风起\n正文一\n\n   ```js\n# 第二章 假标题\n   ```\n\n## 第三章 真标题\n正文三\n",
      ["第一章 风起", "第三章 真标题"],
    ],
  ];
  for (const [text, expected] of samples) {
    const units = detectRulePartition(text);
    validateManuscriptPartition(text, units);
    const titles = units.filter((unit) => unit.role === "body").map((unit) => unit.title);
    assert.deepEqual(titles, expected);
    assert.ok(!titles.some((title) => title.includes("假标题")));
    assertLossless(text, units);
  }
});

test("文件末尾未闭合的代码围栏保护到 EOF，内部标题不会分章", () => {
  const text = "# 第一章 风起\n正文一\n\n```\n# 第二章 假标题\n**第三章 假标题**\n第4章 假标题\n";
  const units = detectRulePartition(text);
  validateManuscriptPartition(text, units);
  const titles = units.filter((unit) => unit.role === "body").map((unit) => unit.title);
  assert.deepEqual(titles, ["第一章 风起"]);
  assert.ok(!titles.some((title) => title.includes("假标题")));
  assertLossless(text, units);
});

test("纯卷标题（含 Markdown #）仍按卷切分，存在章级标题时卷头并入前文不成空壳", () => {
  for (const prefix of ["", "## "]) {
    const text = `${prefix}卷一 松江\n\n松江卷正文。\n\n${prefix}卷二 临安\n\n临安卷正文。\n`;
    const units = detectRulePartition(text);
    validateManuscriptPartition(text, units);
    assert.equal(units.filter((unit) => unit.role === "body").length, 2);
    assert.deepEqual(units.map((unit) => unit.title), ["卷一 松江", "卷二 临安"]);
    assertLossless(text, units);
  }

  const mixed = "## 第一卷 总序\n\n卷前说明。\n\n### 第1章 开端\n\n正文。\n";
  const mixedUnits = detectRulePartition(mixed);
  validateManuscriptPartition(mixed, mixedUnits);
  assert.equal(mixedUnits.filter((unit) => unit.role === "body").length, 1);
  assert.equal(mixedUnits.at(-1).title, "第1章 开端");
  assert.equal(mixedUnits[0].role, "front_matter");
  assert.ok(mixed.slice(mixedUnits[0].range.start, mixedUnits[0].range.end).includes("卷前说明"));
  assertLossless(mixed, mixedUnits);
});

test("无 Markdown 的纯文本中文章名、English Chapter 与尾声标题行为不回归", () => {
  const text = "开篇说明\n第1章 开始\n正文\nChapter 2: Arrival\n正文\n尾声\n结束";
  const units = detectRulePartition(text);
  validateManuscriptPartition(text, units);
  assert.equal(units[0].role, "front_matter");
  assert.deepEqual(units.slice(1).map((unit) => unit.title), ["第1章 开始", "Chapter 2: Arrival", "尾声"]);
  assertLossless(text, units);
});

test("行首行内三反引号代码不会开启围栏吞掉后续章节", () => {
  const text = "# 第一章 起笔\n正文一\n```暗号``` 是她留下的线索。\n# 第二章 后续\n正文二\n";
  const units = detectRulePartition(text);
  validateManuscriptPartition(text, units);
  assert.deepEqual(bodyTitles(text), ["第一章 起笔", "第二章 后续"]);
  assertLossless(text, units);
});

test("包含多段加粗片段的正文行不会被误剥离为章节标题", () => {
  const text = "# 第一章 起笔\n**第一章** 提到的秘密藏在 **后记**\n# 第二章 后续\n正文二\n";
  const units = detectRulePartition(text);
  validateManuscriptPartition(text, units);
  assert.deepEqual(bodyTitles(text), ["第一章 起笔", "第二章 后续"]);
  assertLossless(text, units);
});

test("带闭合井号与加粗包裹的 ATX 标题清洗后无残留且原文零丢失", () => {
  const text = "### **第2章 暗潮** ###\n\n正文内容。\n";
  const units = detectRulePartition(text);
  validateManuscriptPartition(text, units);
  assert.deepEqual(bodyTitles(text), ["第2章 暗潮"]);
  assertLossless(text, units);
});
