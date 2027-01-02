import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript-legacy';

const repo = path.resolve(import.meta.dirname, '../../../../../../..');

function compactFeedbackText(raw, maxLength) {
  const normalized = raw.trim().replace(/\s+/g, ' ');
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1)}…`;
}

async function loadPromoteMarkedProseFeedback(calls) {
  const filename = path.join(repo, 'client/src/pages/novels/components/chapterEditor/feedback/promoteFeedback.ts');
  const source = fs.readFileSync(filename, 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const module = { exports: {} };
  const mocks = {
    '@tanstack/react-query': {},
    '@ai-novel/shared/types/styleEngine': { HUMAN_STYLE_ISSUE_TAGS: [] },
    '@/api/authorMemory': { createPersonalAuthorPreference: async () => ({ success: true }) },
    '@/api/queryKeys': { queryKeys: { styleEngine: { antiAiRules: [] }, authorMemory: [] } },
    '@/api/styleEngine': { createAntiAiRuleFromFeedback: async payload => { calls.push(payload); return { success: true }; } },
    '@/components/ui/toast': { toast: { success() {}, error() {} } },
    '@/i18n': { feedbackFromResponse: () => ({}), i18n: { t: () => '' }, presentErrorMessage: e => e.message, presentUiFeedback: () => '' },
  };
  const sandbox = { module, exports: module.exports, Error, Promise, Map, Set };
  sandbox.require = name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    throw new Error(`Unexpected import: ${name}`);
  };
  vm.runInNewContext(js, sandbox, { filename });
  return module.exports.promoteMarkedProseFeedback;
}

test('long excerpt and note are truncated to server limits before creating an anti-AI rule', async () => {
  const calls = [];
  const promoteMarkedProseFeedback = await loadPromoteMarkedProseFeedback(calls);
  const excerpt = `  ${'e'.repeat(400)}  ${'e'.repeat(800)}  `;
  const feedbackNote = `  ${'n'.repeat(200)}  ${'n'.repeat(200)}  `;
  await promoteMarkedProseFeedback({
    queryClient: { invalidateQueries: async () => {} },
    novelId: 'novel-1',
    excerpt,
    issueTags: [],
    feedbackNote,
    alsoAddAntiAiRule: true,
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].aiPattern, compactFeedbackText(excerpt, 260));
  assert.equal(calls[0].aiPattern.length, 260);
  assert.equal(calls[0].aiPattern.endsWith('…'), true);
  assert.equal(calls[0].note, compactFeedbackText(feedbackNote, 240));
  assert.equal(calls[0].note.length, 240);
  assert.equal(calls[0].note.endsWith('…'), true);
});
