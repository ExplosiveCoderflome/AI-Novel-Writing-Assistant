import test from "node:test";
import assert from "node:assert/strict";
import { describeWorkspaceFocus } from "./workspaceFocus.ts";

const sampleBook = {
  novel: { id: "novel_1", title: "雨城粮账" },
  chapters: [
    { id: "ch_3", order: 3, title: "守仓捕快的规矩", content: "正文内容" },
  ],
  materials: {
    characters: [
      { id: "char_1", name: "林仲衡", role: "主角" },
    ],
    volumes: [
      { id: "vol_1", sortOrder: 1, title: "第一卷" },
    ],
  },
  planning: {
    volumes: [
      {
        id: "vol_1",
        sortOrder: 1,
        title: "第一卷",
        chapters: [
          { id: "plan_6", chapterOrder: 6, title: "凭证箱被换过" },
        ],
      },
    ],
  },
};

test("describeWorkspaceFocus prioritizes active character drawer over background selection", () => {
  const focus = describeWorkspaceFocus({ kind: "chapter", id: "ch_3" }, sampleBook, "char_1");
  assert.equal(focus?.label, "角色 · 林仲衡");
  assert.match(focus?.context ?? "", /characterId=char_1/);
});

test("describeWorkspaceFocus describes chapter, plan, and ledger selections accurately", () => {
  const chapterFocus = describeWorkspaceFocus({ kind: "chapter", id: "ch_3" }, sampleBook);
  assert.equal(chapterFocus?.label, "第 3 章 · 守仓捕快的规矩");
  assert.match(chapterFocus?.context ?? "", /chapterId=ch_3/);

  const planFocus = describeWorkspaceFocus({ kind: "plan", id: "plan_6" }, sampleBook);
  assert.equal(planFocus?.label, "第 6 章大纲 · 凭证箱被换过");
  assert.match(planFocus?.context ?? "", /planId=plan_6/);

  const ledgerFocus = describeWorkspaceFocus({ kind: "foreshadowing" }, sampleBook);
  assert.equal(ledgerFocus?.label, "伏笔与回收台账");
  assert.match(ledgerFocus?.context ?? "", /payoff_ledger/);

  const enChapterFocus = describeWorkspaceFocus({ kind: "chapter", id: "ch_3" }, sampleBook, null, "en");
  assert.equal(enChapterFocus?.label, "Chapter 3 · 守仓捕快的规矩");
  const enLedgerFocus = describeWorkspaceFocus({ kind: "foreshadowing" }, sampleBook, null, "en");
  assert.equal(enLedgerFocus?.label, "Foreshadowing ledger");
});

test("untitled chapter and plan keep identical edit context across locales", () => {
  const book = structuredClone(sampleBook);
  book.chapters[0].title = "";
  book.planning.volumes[0].chapters[0].title = " ";
  for (const selection of [{kind:"chapter", id:"ch_3"}, {kind:"plan", id:"plan_6"}]) {
    const zh = describeWorkspaceFocus(selection, book, null, "zh-CN");
    const en = describeWorkspaceFocus(selection, book, null, "en");
    assert.notEqual(zh.label, en.label);
    assert.equal(zh.context, en.context);
    assert.doesNotMatch(en.context, /Chapter|undefined|《/);
  }
});
