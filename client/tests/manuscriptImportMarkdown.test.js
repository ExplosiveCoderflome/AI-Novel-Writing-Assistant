import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const text = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("原稿导入页接受 TXT 与 Markdown 文件并在选择后清洗扩展名", () => {
  const page = text("../src/pages/novels/manuscript/ManuscriptImportPage.tsx");
  assert.ok(page.includes('accept=".txt,.md,.markdown,text/plain,text/markdown"'));
  assert.match(page, /replace\(\/\\\.\(txt\|md\|markdown\)\$\/i\s*,\s*""\)/);
});

test("中英文原稿上传按钮与选择提示同步支持 TXT 与 Markdown", async () => {
  const zh = (await import("../src/i18n/locales/zh-CN/features/manuscript/messages.ts")).default;
  const en = (await import("../src/i18n/locales/en/features/manuscript/messages.ts")).default;
  for (const key of ["uploadTxt", "chooseATxtManuscript", "chooseATxtFile"]) {
    assert.match(zh[key], /TXT/);
    assert.match(zh[key], /Markdown/);
    assert.match(en[key], /TXT/);
    assert.match(en[key], /Markdown/);
  }
});

test("原稿导入互斥校验与服务端错误 uiMessage 在中英文环境下正确解析", async (t) => {
  const { localizeMessage, setLocale } = await import("../src/i18n/index.ts");
  t.after(() => setLocale("zh-CN"));

  await setLocale("zh-CN");
  assert.match(localizeMessage({ key: "validation:manuscript.importSourceExclusive" }), /TXT 或 Markdown/);
  assert.match(localizeMessage({ key: "serviceErrors:manuscriptChapterTooLong", params: { limit: 12000 } }), /12000/);
  assert.match(localizeMessage({ key: "serviceErrors:manuscriptSourceInvalid" }), /TXT 或 Markdown/);

  await setLocale("en");
  const exclusiveEn = localizeMessage({ key: "validation:manuscript.importSourceExclusive" });
  const tooLongEn = localizeMessage({ key: "serviceErrors:manuscriptChapterTooLong", params: { limit: 12000 } });
  const sourceInvalidEn = localizeMessage({ key: "serviceErrors:manuscriptSourceInvalid" });
  for (const msg of [exclusiveEn, tooLongEn, sourceInvalidEn]) {
    assert.ok(msg.length > 0);
    assert.doesNotMatch(msg, /\p{Script=Han}/u);
  }
  assert.match(exclusiveEn, /TXT or Markdown/i);
  assert.match(tooLongEn, /12000/);
  assert.match(sourceInvalidEn, /TXT or Markdown/i);
});
