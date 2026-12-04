import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setLocale } from "../src/i18n/index.ts";
import { WRITING_MODE_OPTIONS } from "../src/pages/novels/basicInfo/index.ts";
import { buildGenerationBrief } from "../src/pages/novels/components/titleWorkshop/generation/index.ts";

test("title generation keeps the original creative terms when UI option labels change language", async t => {
  t.after(() => setLocale("zh-CN"));
  const form = Object.freeze({
    title: " 用户中文书名 ", description: " 用户中文简介 ", writingMode: "original",
    narrativePov: "mixed", pacePreference: "fast", emotionIntensity: "low", aiFreedom: "high", styleTone: " 用户中文文风 ",
  });
  await setLocale("zh-CN");
  const chinese = buildGenerationBrief(form);
  assert.equal(chinese, "作品概述：用户中文简介\n当前草拟标题：用户中文书名\n创作模式：原创\n叙事视角：混合视角\n节奏偏好：快节奏\n情绪浓度：低情绪浓度\nAI 自由度：高自由度\n文风关键词：用户中文文风");
  const label = WRITING_MODE_OPTIONS[0].label;
  await setLocale("en");
  assert.notEqual(WRITING_MODE_OPTIONS[0].label, label);
  assert.equal(buildGenerationBrief(form), chinese);
  const source = await readFile(new URL("../src/pages/novels/components/titleWorkshop/generation/brief.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /i18n|presentation\/catalog|_OPTIONS/);
});
