import test from "node:test";
import assert from "node:assert/strict";
import { locateEvidenceParagraph } from "./proseEvidenceLocate.ts";

test("locateEvidenceParagraph matches exact, punctuation-normalized, and clause fragments", () => {
  const paragraphs = [
    { index: 0, text: "窗外下着细雨，厅内一时安静下来。" },
    { index: 1, text: "林晚把茶盏轻轻放回桌面，没有当场拆穿他的谎言，只顺口问起了城东旧宅的钥匙。" },
    { index: 2, text: "顾沉指尖微顿，面上却仍维持着温和的笑意。" },
  ];

  const exact = locateEvidenceParagraph(paragraphs, ["没有当场拆穿他的谎言"]);
  assert.equal(exact?.paragraphIndex, 1);
  assert.equal(exact?.ambiguous, false);
  assert.deepEqual(exact?.candidateParagraphIndices, [1]);

  const normalized = locateEvidenceParagraph(paragraphs, ["「顾沉指尖微顿，面上却仍维持着温和的笑意！」"]);
  assert.equal(normalized?.paragraphIndex, 2);
  assert.equal(normalized?.ambiguous, false);
  assert.deepEqual(normalized?.candidateParagraphIndices, [2]);

  const missing = locateEvidenceParagraph(paragraphs, ["完全不存在的剧情句子"]);
  assert.equal(missing, null);
});

test("locateEvidenceParagraph disambiguates repeated quotes using longer/unique quotes, normalized quotes, and intersection, and flags true ambiguity", () => {
  const paragraphs = [
    { index: 0, text: "顾沉说：“我会回来的。”说完便转身走入雨幕。" },
    { index: 1, text: "厅内只剩烛火轻轻摇曳。" },
    { index: 2, text: "林晚收起铜钥，低声道：“我会回来的。”" },
    { index: 3, text: "林晚独自站在廊下擦拭铜钥。" },
  ];

  // 1. Short ambiguous quote passed BEFORE full unique quote -> must resolve uniquely to 林晚 (paragraph 2), NOT 顾沉 (paragraph 0)
  const shortBeforeFull = locateEvidenceParagraph(paragraphs, ["我会回来的。", "林晚收起铜钥，低声道：“我会回来的。”"]);
  assert.equal(shortBeforeFull?.paragraphIndex, 2);
  assert.equal(shortBeforeFull?.ambiguous, false);
  assert.deepEqual(shortBeforeFull?.candidateParagraphIndices, [2]);

  // 2. Short ambiguous exact quote + punctuation-variant unique quote -> normalized tier resolves uniquely to 林晚
  const exactAmbiguousPlusNormalizedUnique = locateEvidenceParagraph(paragraphs, ["我会回来的。", "「林晚收起铜钥低声道我会回来的」"]);
  assert.equal(exactAmbiguousPlusNormalizedUnique?.paragraphIndex, 2);
  assert.equal(exactAmbiguousPlusNormalizedUnique?.ambiguous, false);
  assert.deepEqual(exactAmbiguousPlusNormalizedUnique?.candidateParagraphIndices, [2]);

  // 3. Two individually ambiguous quotes whose intersection uniquely identifies paragraph 2
  const intersected = locateEvidenceParagraph(paragraphs, ["我会回来的。", "铜钥"]);
  assert.equal(intersected?.paragraphIndex, 2);
  assert.equal(intersected?.ambiguous, false);
  assert.deepEqual(intersected?.candidateParagraphIndices, [2]);

  // 4. Only the repeated quote -> explicitly reports ambiguous=true with ALL candidate indices [0, 2]
  const ambiguousOnly = locateEvidenceParagraph(paragraphs, ["我会回来的。"]);
  assert.equal(ambiguousOnly?.paragraphIndex, 0);
  assert.equal(ambiguousOnly?.ambiguous, true);
  assert.deepEqual(ambiguousOnly?.candidateParagraphIndices, [0, 2]);

  // 5. Longer ambiguous exact quote + shorter disjoint unique quote -> flags ambiguity covering both instead of silently jumping only to the short disjoint match
  const disjointParagraphs = [
    { index: 0, text: "顾沉沉声道：“账册今晚必须交出来。”" },
    { index: 1, text: "檐角滴水不止。" },
    { index: 2, text: "林晚冷声道：“账册今晚必须交出来。”" },
    { index: 3, text: "门外挂着一枚旧铁牌。" },
  ];
  const disjoint = locateEvidenceParagraph(disjointParagraphs, ["账册今晚必须交出来。", "旧铁牌"]);
  assert.equal(disjoint?.ambiguous, true);
  assert.deepEqual(disjoint?.candidateParagraphIndices, [0, 2, 3]);

  // 6. Same disjoint case when a comma difference forces the unrelated quote into normalized matching -> must STILL flag ambiguity instead of jumping straight to paragraph 3
  const disjointNormalizedParagraphs = [
    { index: 0, text: "顾沉沉声道：“账册今晚必须交出来。”" },
    { index: 1, text: "檐角滴水不止。" },
    { index: 2, text: "林晚冷声道：“账册今晚必须交出来。”" },
    { index: 3, text: "门外挂着一枚，旧铁牌。" },
  ];
  const disjointNormalized = locateEvidenceParagraph(disjointNormalizedParagraphs, [
    "账册今晚必须交出来。",
    "门外挂着一枚旧铁牌",
  ]);
  assert.equal(disjointNormalized?.ambiguous, true);
  assert.deepEqual(disjointNormalized?.candidateParagraphIndices, [0, 2, 3]);

  // 7. Three quotes producing two disjoint repeated candidate groups [0, 1] and [2, 3] plus a third unique match [4] -> must preserve ALL 5 candidates
  const multiGroupParagraphs = [
    { index: 0, text: "顾沉低声道：“今晚必须交出账册。”" },
    { index: 1, text: "林晚重复道：“今晚必须交出账册。”" },
    { index: 2, text: "掌柜叹气道：“城东渡口已经封锁。”" },
    { index: 3, text: "伙计急报：“城东渡口已经封锁。”" },
    { index: 4, text: "廊下悬着一枚，青铜旧印。" },
  ];
  const allFive = locateEvidenceParagraph(multiGroupParagraphs, [
    "今晚必须交出账册。",
    "城东渡口已经封锁。",
    "廊下悬着一枚青铜旧印",
  ]);
  assert.equal(allFive?.ambiguous, true);
  assert.deepEqual(allFive?.candidateParagraphIndices, [0, 1, 2, 3, 4]);

  // 8. Unique match overlapping ONLY group 1 [0, 1] while disjoint from group 2 [2, 3] -> still ambiguous across [0, 1, 2, 3]
  const partialOverlap = locateEvidenceParagraph(multiGroupParagraphs, [
    "今晚必须交出账册。",
    "城东渡口已经封锁。",
    "顾沉低声道今晚必须交出账册",
  ]);
  assert.equal(partialOverlap?.ambiguous, true);
  assert.deepEqual(partialOverlap?.candidateParagraphIndices, [0, 1, 2, 3]);

  // 9. Two disjoint repeated quote groups [0, 1] and [2, 3] with NO third unique quote -> must return ALL 4 candidates [0, 1, 2, 3]
  const twoDisjointGroups = locateEvidenceParagraph(multiGroupParagraphs, [
    "今晚必须交出账册。",
    "城东渡口已经封锁。",
  ]);
  assert.equal(twoDisjointGroups?.ambiguous, true);
  assert.deepEqual(twoDisjointGroups?.candidateParagraphIndices, [0, 1, 2, 3]);

  // 10. Three repeated groups where first two intersect uniquely at [1], while third conflicts at [3, 4] -> must NOT return [1] early; returns all 5 conflicting candidates
  const threeGroupsConflictParagraphs = [
    { index: 0, text: "今晚必须交出账册，门外一片寂静。" },
    { index: 1, text: "今晚必须交出账册，铜钥仍在袖中。" },
    { index: 2, text: "铜钥仍在袖中，无人察觉。" },
    { index: 3, text: "城东渡口已经封锁，船只停航。" },
    { index: 4, text: "城东渡口已经封锁，巡兵加岗。" },
  ];
  const threeGroupConflict = locateEvidenceParagraph(threeGroupsConflictParagraphs, [
    "今晚必须交出账册",
    "铜钥仍在袖中",
    "城东渡口已经封锁",
  ]);
  assert.equal(threeGroupConflict?.ambiguous, true);
  assert.deepEqual(threeGroupConflict?.candidateParagraphIndices, [0, 1, 2, 3, 4]);
});

test("locateEvidenceParagraph flags tied 4-gram fuzzy candidates as ambiguous with all tied indices", () => {
  const paragraphs = [
    { index: 0, text: "顾沉推开祠堂木门，沿着青石台阶走入雨夜，手里攥着那半截焦黑账页。" },
    { index: 1, text: "窗外雷声滚过屋脊，院里一片寂静。" },
    { index: 2, text: "林晚推开祠堂木门，沿着青石台阶走入雨夜，袖中藏着那半截焦黑账页。" },
  ];

  // Paraphrased quote that misses exact/normalized matching but hits the same 4-gram ratio in paragraphs 0 and 2
  const fuzzyTie = locateEvidenceParagraph(paragraphs, ["推开祠堂木门沿着青石台阶走入雨夜寻找那半截焦黑账页"]);
  assert.equal(fuzzyTie?.matchMode, "fuzzy");
  assert.equal(fuzzyTie?.ambiguous, true);
  assert.equal(fuzzyTie?.paragraphIndex, 0);
  assert.deepEqual(fuzzyTie?.candidateParagraphIndices, [0, 2]);
});
