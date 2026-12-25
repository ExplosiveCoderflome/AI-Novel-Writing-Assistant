require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const {
  resolveEpistemicPerspectiveView,
  readConfirmedBookUnderstanding,
} = require("../dist/services/novel/understanding/index.js");

async function cleanupNovel(novelId) {
  await prisma.payoffLedgerItem.deleteMany({ where: { novelId } });
  await prisma.openConflict.deleteMany({ where: { novelId } });
  await prisma.bookContract.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("D2 Epistemic Matrix: father-faked-death 6-perspective timeline (Ch 1/8/20/35/50) and character rename continuity", () => {
  const novelId = "d2-father-secret";
  const facts = [
    {
      factId: "father-alive",
      subject: "父亲生死真相",
      worldTruthSummary: "父亲仍然活着，隐居在邻城旧船厂",
      authorMotivation: "父亲假死是为了保护家人免遭幕后势力报复",
      establishedAtChapter: 1,
      updates: [
        // Protagonist timeline
        { perspective: "character", characterId: "hero", effectiveChapter: 1, status: "believes_false", beliefSummary: "主角深信父亲十年前已身亡", evidenceOrigin: "prose", sourceChapterOrder: 1 },
        { perspective: "character", characterId: "hero", effectiveChapter: 20, status: "knows_truth", beliefSummary: "主角得知父亲仍然活着，但不知母亲一直在隐瞒", evidenceOrigin: "prose", sourceChapterOrder: 20 },
        { perspective: "character", characterId: "hero", effectiveChapter: 35, status: "knows_truth", beliefSummary: "主角发现母亲早就知情且一直隐瞒父亲存活", evidenceOrigin: "prose", sourceChapterOrder: 35 },
        { perspective: "character", characterId: "hero", effectiveChapter: 50, status: "knows_truth", beliefSummary: "主角得知父亲假死保护家人的完整真相", evidenceOrigin: "prose", sourceChapterOrder: 50 },
        // Mother knows alive from ch1 but not location
        { perspective: "character", characterId: "mother", effectiveChapter: 1, status: "knows_truth", beliefSummary: "母亲知道父亲活着，但不知道他的具体藏身位置", evidenceOrigin: "confirmed_archive", sourceChapterOrder: 1 },
        // Villain only suspects
        { perspective: "character", characterId: "villain", effectiveChapter: 1, status: "suspects", beliefSummary: "反派怀疑父亲并未真正死亡，正派人试探", evidenceOrigin: "inferred", sourceChapterOrder: 1 },
        // Reader sees clue at ch8, learns full truth at ch50
        { perspective: "reader", effectiveChapter: 8, status: "suspects", beliefSummary: "读者在第8章看到旧邮戳与可疑笔迹，开始怀疑父亲死因", evidenceOrigin: "prose", sourceChapterOrder: 8, sourceQuote: "那枚十年前的邮戳墨色还很新" },
        { perspective: "reader", effectiveChapter: 50, status: "knows_truth", beliefSummary: "读者与主角在第50章共同得知完整真相", evidenceOrigin: "prose", sourceChapterOrder: 50 },
      ],
    },
  ];

  const aliasHistories = [
    {
      characterId: "hero",
      canonicalName: "林舟",
      historicalNames: [
        { name: "阿木", fromChapter: 1, toChapter: 19 },
        { name: "林舟", fromChapter: 20, toChapter: null },
      ],
    },
  ];

  // Ch 1: Author knows motivation, World knows alive, Hero believes dead (called 阿木), Mother knows alive, Villain suspects, Reader unaware
  const author1 = resolveEpistemicPerspectiveView({ novelId, asOfChapter: 1, boundary: "after", perspective: "author", facts, aliasHistories });
  assert.ok(author1.visibleFacts[0].visibleSummary.includes("保护家人"));

  const world1 = resolveEpistemicPerspectiveView({ novelId, asOfChapter: 1, boundary: "after", perspective: "world", facts, aliasHistories });
  assert.ok(world1.visibleFacts[0].visibleSummary.includes("父亲仍然活着"));
  assert.ok(!world1.visibleFacts[0].visibleSummary.includes("作者动机"));

  const hero1 = resolveEpistemicPerspectiveView({ novelId, asOfChapter: 1, boundary: "after", perspective: "character", characterId: "hero", facts, aliasHistories });
  assert.equal(hero1.characterDisplayName, "阿木", "early chapter must use historical alias, never future real name");
  assert.equal(hero1.visibleFacts[0].status, "believes_false");
  assert.ok(!hero1.visibleFacts[0].visibleSummary.includes("活着"));

  const mother1 = resolveEpistemicPerspectiveView({ novelId, asOfChapter: 1, boundary: "after", perspective: "character", characterId: "mother", facts, aliasHistories });
  assert.equal(mother1.visibleFacts[0].status, "knows_truth");
  assert.ok(mother1.visibleFacts[0].visibleSummary.includes("不知道他的具体藏身位置"));

  const villain1 = resolveEpistemicPerspectiveView({ novelId, asOfChapter: 1, boundary: "after", perspective: "character", characterId: "villain", facts, aliasHistories });
  assert.equal(villain1.visibleFacts[0].status, "suspects");

  const reader1 = resolveEpistemicPerspectiveView({ novelId, asOfChapter: 1, boundary: "after", perspective: "reader", facts, aliasHistories });
  assert.equal(reader1.visibleFacts.length, 0);
  assert.deepEqual(reader1.blockedSecretFactIds, ["father-alive"]);

  // Ch 8: Reader sees clue, Hero still believes dead
  const reader8 = resolveEpistemicPerspectiveView({ novelId, asOfChapter: 8, boundary: "after", perspective: "reader", facts, aliasHistories });
  assert.equal(reader8.visibleFacts[0].status, "suspects");
  assert.equal(reader8.visibleFacts[0].evidenceOrigin, "prose");

  // Ch 20: Hero renamed to 林舟 & learns father is alive, but NOT mother's concealment
  const hero20 = resolveEpistemicPerspectiveView({ novelId, asOfChapter: 20, boundary: "after", perspective: "character", characterId: "hero", facts, aliasHistories });
  assert.equal(hero20.characterDisplayName, "林舟");
  assert.equal(hero20.visibleFacts[0].status, "knows_truth");
  assert.ok(!hero20.visibleFacts[0].visibleSummary.includes("母亲早就知情"));

  // Ch 35: Hero discovers mother's concealment
  const hero35 = resolveEpistemicPerspectiveView({ novelId, asOfChapter: 35, boundary: "after", perspective: "character", characterId: "hero", facts, aliasHistories });
  assert.ok(hero35.visibleFacts[0].visibleSummary.includes("母亲早就知情"));

  // Ch 50: Both hero and reader know complete truth
  const reader50 = resolveEpistemicPerspectiveView({ novelId, asOfChapter: 50, boundary: "after", perspective: "reader", facts, aliasHistories });
  assert.equal(reader50.visibleFacts[0].status, "knows_truth");
  assert.ok(reader50.visibleFacts[0].visibleSummary.includes("完整真相"));
});

test("D2 ConfirmedBookUnderstanding reads unified book intent, red lines, and latest written position", async () => {
  const novelId = "d2-understanding-book";
  await cleanupNovel(novelId);

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "梅雨信箱·理解测试",
      styleTone: "温情克制，老城人情",
      bookSellingPoint: "日常细节揭开十年家庭误解",
      bookGoalJson: JSON.stringify({
        coreConflict: "一个人如何与过去和解",
        endingDirection: "母女在老邮局门口释怀",
        forbiddenDirections: ["严禁超自然力量", "严禁强行降智"],
      }),
    },
  });
  await prisma.chapter.createMany({
    data: [
      { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "正文一" },
      { id: `${novelId}-c2`, novelId, order: 2, title: "第2章", content: "正文二" },
      { id: `${novelId}-c3`, novelId, order: 3, title: "第3章", content: "" },
    ],
  });

  try {
    const first = await readConfirmedBookUnderstanding(novelId);
    assert.ok(first.whatAuthorWantsToExpress.includes("与过去和解"));
    assert.ok(first.desiredReaderExperience.includes("温情克制"));
    assert.ok(first.absoluteForbiddenRedLines.includes("严禁超自然力量"));
    assert.equal(first.currentStoryPosition.latestWrittenChapterOrder, 2);

    // Updating book goal immediately produces new intentVersion
    await prisma.novel.update({
      where: { id: novelId },
      data: {
        bookGoalJson: JSON.stringify({
          coreConflict: "一个人如何与过去和解",
          endingDirection: "新终局：独自寄出最后一封回信",
          forbiddenDirections: ["严禁超自然力量", "严禁强行降智"],
        }),
      },
    });
    const second = await readConfirmedBookUnderstanding(novelId);
    assert.notEqual(second.intentVersion, first.intentVersion);
    assert.ok(second.whatAuthorWantsToExpress.includes("独自寄出最后一封回信"));
  } finally {
    await cleanupNovel(novelId);
  }
});
