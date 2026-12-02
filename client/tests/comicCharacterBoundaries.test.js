import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("comic character state readers preserve legacy appearance and generation inputs", async () => {
  const {parseSheetData,getExpressionData} = await import("../src/pages/comic/project/characters/domain/sheetData.ts");
  const {getVisualAnchorText,getFaceShapeOverride,buildRecommendedSheetPrompt} = await import("../src/pages/comic/project/characters/domain/appearance.ts");
  const character = {persona:"用户中文人设",visualAnchor:JSON.stringify({description:"用户中文外貌",visualSpec:{faceShapeOverride:"用户中文脸型"}}),sheetData:JSON.stringify({status:"done",version:3,assets:{expression:{status:"done",version:2}}})};
  const before = JSON.stringify(character);
  assert.equal(getVisualAnchorText(character), "用户中文外貌");
  assert.equal(getFaceShapeOverride(character), "用户中文脸型");
  assert.equal(parseSheetData(character).version, 3);
  assert.equal(getExpressionData(parseSheetData(character)).version, 2);
  assert.equal(getVisualAnchorText({...character,visualAnchor:"旧项目自由文本"}), "旧项目自由文本");
  assert.equal(getVisualAnchorText({...character,visualAnchor:'{"hint":"旧版外貌提示"}'}), "旧版外貌提示");
  assert.deepEqual(parseSheetData({...character,sheetData:"invalid"}), {status:"idle"});
  assert.deepEqual(getExpressionData({status:"idle"}), {status:"idle"});
  assert.equal(buildRecommendedSheetPrompt(character), [
    "professional character design reference sheet, single image",
    "LEFT THIRD: close-up portrait of the character's face, frontal view, detailed facial features, natural expression",
    "RIGHT TWO-THIRDS: full-body character turnaround showing three views side by side: front view, side view, back view",
    "all four views depict the SAME character with IDENTICAL costume, hairstyle, and color scheme",
    "white background, clean studio lighting, no text or watermarks",
    "manga/webtoon illustration style, clean line art, vibrant colors",
    "character personality: 用户中文人设",
    "appearance: 用户中文外貌",
    "consistent character design, high quality illustration",
  ].join(", "));
  assert.equal(JSON.stringify(character), before);
});

test("comic character domain does not depend on display labels and the project entry uses its facade", () => {
  for (const name of ["appearance", "sheetData"]) {
    const source = fs.readFileSync(new URL(`../src/pages/comic/project/characters/domain/${name}.ts`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /from\s+["'][^"']*(?:i18n|react|presentation|appearance\/)/);
  }
  const entry = fs.readFileSync(new URL("../src/pages/comic/project/CharactersPanel.tsx", import.meta.url), "utf8");
  assert.match(entry, /from "\.\/characters"/);
  assert.doesNotMatch(entry, /from "\.\/characters\//);
  assert.match(entry, /key=\{selectedCharacter\.id\}/);
});
