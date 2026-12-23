import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';

// Issue #534：修订确认页必须展示发布时会被写入 Novel 的全部字段（书名、简介、核心卖点、目标字数）的“原值 → 新值”。
const clientDir = fileURLToPath(new URL('..', import.meta.url));
let render;
let output;

test.before(async () => {
  const {build} = createRequire(import.meta.resolve('vite'))('esbuild');
  output = path.join(clientDir, 'tests', '.short-story-revision-534-' + process.pid + '.mjs');
  await build({
    stdin: {
      resolveDir: clientDir,
      loader: 'tsx',
      contents: [
        "import React from 'react';",
        "import {renderToStaticMarkup} from 'react-dom/server';",
        "import * as page from './src/pages/shortStory/ShortStoryStudioPage';",
        "export function render(impact, novel) {",
        "  const RevisionPreview = page.RevisionPreview;",
        "  if (typeof RevisionPreview !== 'function') throw new Error('RevisionPreview is not exported');",
        "  return renderToStaticMarkup(<RevisionPreview impact={impact} novel={novel} disabled={false} applying={false} onCancel={() => {}} onConfirm={() => {}} />);",
        "}",
      ].join('\n'),
    },
    outfile: output, bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic',
    define: {'import.meta.env': '{}'}, tsconfig: path.join(clientDir, 'tsconfig.json'), logLevel: 'silent',
  });
  ({render} = await import(pathToFileURL(output).href));
});

test.after(() => {
  if (output && fs.existsSync(output)) fs.unlinkSync(output);
});

const direction = {
  id: 'd', title: '旧书名', premise: '新简介', coreExperience: '新卖点新卖点',
  protagonist: '主角', centralConflict: '冲突', endingPromise: '结尾', styleKeywords: [],
};
const impact = (overrides = {}) => ({
  mode: 'revision', intentVersionId: 'i', understoodGoal: '修正事实矛盾', affectedSegmentIds: ['s1'],
  changesEnding: false, changesScale: false, changesCoreIntent: false, recommendedTargetWordCount: 19000,
  recommendedStrategy: 'rewrite_downstream', summary: '预览', direction, ...overrides,
});
const novel = (overrides = {}) => ({
  id: 'n', title: '旧书名', description: '旧简介', bookSellingPoint: '旧卖点', targetWordCount: 19000,
  writingLanguage: 'zh-CN', narrativeForm: 'short_story', derivedFromNovelId: null,
  writingPlatform: null, writingPlatformProfileVersion: null, ...overrides,
});

function fields(html) {
  const result = [];
  const re = /<div data-revision-field="(changed|unchanged|unknown)"[^>]*>([\s\S]*?)<\/div>(?=<div data-revision-field=|<\/div>)/g;
  for (const match of html.matchAll(re)) {
    const text = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    result.push({state: match[1], text});
  }
  return result;
}

test('#534 修订确认页展示书名、简介、核心卖点、目标字数的原值与新值，并标记是否变化', () => {
  const html = render(impact(), novel());
  for (const label of ['书名', '简介', '核心卖点', '目标字数']) assert.ok(html.includes(label), '缺少字段标签：' + label);
  for (const value of ['旧书名', '旧简介', '新简介', '旧卖点', '新卖点新卖点', '19,000']) {
    assert.ok(html.includes(value), '确认页未展示：' + value);
  }
  const rows = fields(html);
  assert.equal(rows.length, 4, '应展示四个会被发布覆盖的字段');
  assert.deepEqual(rows.map((row) => row.state), ['unchanged', 'changed', 'changed', 'unchanged']);
  assert.match(rows[0].text, /旧书名 → 旧书名.*保持不变/);
  assert.match(rows[1].text, /旧简介 → 新简介.*将修改/);
  assert.match(rows[2].text, /旧卖点 → 新卖点新卖点.*将修改/);
  assert.match(rows[3].text, /19,000 → 19,000.*保持不变/);
});

test('#534 目标字数变化时在确认页标明将修改', () => {
  const html = render(impact({recommendedTargetWordCount: 20000}), novel());
  const rows = fields(html);
  assert.equal(rows.length, 4);
  assert.equal(rows[3].state, 'changed');
  assert.match(rows[3].text, /19,000 → 20,000.*将修改/);
});

test('#534 全篇重规划确认卡片同样展示四个字段', () => {
  const html = render(impact({mode: 'replan', recommendedStrategy: 'full_replan'}), novel({bookSellingPoint: '旧卖点'}));
  const rows = fields(html);
  assert.equal(rows.length, 4);
  assert.match(rows[2].text, /旧卖点 → 新卖点新卖点/);
});

test('#534 旧投影缺少简介与卖点时不误标为保持不变', () => {
  const html = render(impact(), novel({description: undefined, bookSellingPoint: undefined}));
  const rows = fields(html);
  assert.equal(rows.length, 4);
  assert.equal(rows[1].state, 'unknown');
  assert.equal(rows[2].state, 'unknown');
  assert.match(rows[2].text, /当前值未提供 → 新卖点新卖点/);
  assert.doesNotMatch(rows[2].text, /保持不变/);
});
