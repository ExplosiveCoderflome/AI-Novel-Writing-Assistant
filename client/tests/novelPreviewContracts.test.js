import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import zhReader from "../src/i18n/locales/zh-CN/features/novelReader/messages.ts";
import enReader from "../src/i18n/locales/en/features/novelReader/messages.ts";

const preview = fs.readFileSync(new URL("../src/pages/novels/NovelPreview.tsx", import.meta.url), "utf8");

test("preview keeps its content offset synchronized with the chapter directory", () => {
  assert.match(preview, /showChapters && "lg:pl-\[22\.5rem\]"/);
  assert.match(preview, /!showChapters \? \(/);
  assert.doesNotMatch(preview, /onClick=\{\(\) => setShowChapters\(\(value\) => !value\)\}/);
});

test("preview downloads the full novel and the active chapter", () => {
  assert.match(preview, /downloadNovelExport\(id, "txt", "full"/);
  assert.match(preview, /onClick=\{handleDownloadChapter\}[^>]*aria-label=\{uiI18n\.t\("downloadChapter"/);
  assert.match(preview, /new Blob\(\[[^\]]*\$\{activeContent\}/);
  assert.match(preview, /downloadFullMutation\.mutate\(\)\}[^>]*aria-label=\{uiI18n\.t\("downloadBook"/);
  assert.equal(zhReader.downloadChapter, "下载本章");
  assert.equal(zhReader.downloadBook, "下载整本");
  assert.equal(enReader.downloadChapter, "Download this chapter");
  assert.equal(enReader.downloadBook, "Download the full book");
});
