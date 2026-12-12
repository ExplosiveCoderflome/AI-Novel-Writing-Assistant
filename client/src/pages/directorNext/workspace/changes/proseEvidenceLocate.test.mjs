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

  const normalized = locateEvidenceParagraph(paragraphs, ["「顾沉指尖微顿，面上却仍维持着温和的笑意！」"]);
  assert.equal(normalized?.paragraphIndex, 2);

  const missing = locateEvidenceParagraph(paragraphs, ["完全不存在的剧情句子"]);
  assert.equal(missing, null);
});
