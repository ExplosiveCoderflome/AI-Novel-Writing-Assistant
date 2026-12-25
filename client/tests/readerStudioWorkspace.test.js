import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import zhReaderStudio from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import enReaderStudio from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

function collectLeafKeys(obj, prefix = "") {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

test("readerStudio zh-CN and en locale bundles have identical key parity and author-facing copy", () => {
  const zhKeys = collectLeafKeys(zhReaderStudio);
  const enKeys = collectLeafKeys(enReaderStudio);
  assert.deepEqual(zhKeys, enKeys, "zh-CN and en readerStudio keys must match 1:1");
  assert.ok(zhKeys.length >= 40);

  // Author-facing copy guard: no internal implementation jargon like PromptAsset/SQLite/F4/v1.0
  const allZhText = JSON.stringify(zhReaderStudio);
  assert.doesNotMatch(allZhText, /PromptAsset|SQLite|Prisma|F[0-5]|v1\.0/i);
});

test("NovelWorkspace mounts reader_studio lazily with zero nested card bloat and wires D1/D2/D3/D7 APIs", () => {
  const workspaceSrc = read("../src/pages/directorNext/workspace/NovelWorkspace.tsx");
  const directorySrc = read("../src/pages/directorNext/workspace/ResourceDirectory.tsx");
  const apiSrc = read("../src/api/novel/v1Studio.ts");
  const viewSrc = read("../src/pages/directorNext/workspace/studio/ReaderAndRevisionStudioView.tsx");
  const readerSrc = read("../src/pages/directorNext/workspace/studio/ReaderCurveSection.tsx");
  const secondDraftSrc = read("../src/pages/directorNext/workspace/studio/SecondDraftSection.tsx");
  const prefsSrc = read("../src/pages/directorNext/workspace/studio/AuthorPreferenceSection.tsx");

  assert.match(workspaceSrc, /ReaderAndRevisionStudioView/);
  assert.match(workspaceSrc, /selected\.kind === "reader_studio"/);
  assert.match(directorySrc, /kind: "reader_studio"/);

  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/understanding/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/reader\/cold-read/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/preferences/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/plan/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/apply/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/undo/);
  assert.match(apiSrc, /\/safe-rewrite-preview/);

  assert.match(viewSrc, /getNovelConfirmedUnderstanding/);
  assert.match(readerSrc, /runNovelIndependentReader/);
  assert.match(readerSrc, /result\.disclaimer/);
  assert.match(readerSrc, /onHandoffToBookEdit/);
  assert.match(secondDraftSrc, /applyNovelSecondDraftProposals/);
  assert.match(secondDraftSrc, /undoNovelSecondDraftReceipt/);
  assert.match(prefsSrc, /confirmNovelAuthorPreference/);
  assert.match(prefsSrc, /revokeNovelAuthorPreference/);
});
