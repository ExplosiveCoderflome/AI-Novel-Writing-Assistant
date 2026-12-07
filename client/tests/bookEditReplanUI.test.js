import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";

test("the general assistant applies only the paused chapter's route immediately", async () => {
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = join(root, "tests", `.book-edit-replan-${Date.now()}.mjs`);
  try {
    await build({
      stdin: { resolveDir: root, loader: "tsx", contents: `
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {BookEditPlanCard} from './src/pages/directorNext/workspace/bookEditAgent/BookEditPlanCard';
const route = {id: 'target', targetType: 'chapter_plan', planId: 'paused-plan', volumeId: 'volume', chapterOrder: 2,
  chapterTitle: '到达渡口', label: '概要', field: 'summary', before: '沿旧路过河', after: '从石桥过河', reason: '衔接前章'};
const unrelated = {id: 'other', targetType: 'book_contract', label: '阅读承诺', field: 'readingPromise',
  before: '旧承诺', after: '新承诺', reason: '补充介绍'};
function render(operations, props = {}) {
  return renderToStaticMarkup(<BookEditPlanCard turnId='turn' plan={{planId: 'turn', summary: '修改', operations,
    writtenChapterImpacts: [], appliedOperationIds: [], status: 'proposed'}} editBlockedReason='正文正在等待人工重规划'
    replanPlanId='paused-plan' applying={false} onApply={() => {}} {...props}/>);
}
export const targetOnly = render([route]);
export const mixed = render([route, unrelated]);
export const otherChapter = render([{...route, planId: 'other-plan'}]);
export const dedicated = render([route, unrelated], {restrictToReplan: true});
` },
      absWorkingDir: root, bundle: true, platform: "node", format: "esm", packages: "external", plugins: [nodeStyles],
      alias: { "@": join(root, "src") }, define: { "import.meta.env": "{}" }, outfile: output,
    });
    const { targetOnly, mixed, otherChapter, dedicated } = await import(pathToFileURL(output).href);
    assert.match(targetOnly, /应用所选修改/);
    assert.doesNotMatch(targetOnly, /加入安全边界队列/);
    assert.match(mixed, /阅读承诺/);
    assert.match(mixed, /加入安全边界队列/);
    assert.match(otherChapter, /加入安全边界队列/);
    assert.match(dedicated, /应用所选修改/);
    assert.doesNotMatch(dedicated, /阅读承诺/);
  } finally {
    rmSync(output, { force: true });
  }
});
