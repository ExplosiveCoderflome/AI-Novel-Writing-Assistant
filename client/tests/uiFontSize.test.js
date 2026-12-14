import assert from 'node:assert/strict';
import test from 'node:test';
import { preprocessCSS, resolveConfig } from 'vite';

function renderer(t) {
  const saved = new Map([['ai-novel.ui.locale', 'en']]);
  const window = { localStorage: {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
  } };
  globalThis.window = window;
  t.after(() => { delete globalThis.window; });
  return { saved, window };
}

test('switching sizes sets the document scale and standard restores the original CSS', async () => {
  const { applyUiFontSize } = await import('../src/components/theme/uiFontSize.ts');
  const styles = new Map();
  const root = { style: {
    setProperty: (key, value) => styles.set(key, value),
    removeProperty: key => styles.delete(key),
  } };
  for (const [size, scale] of [['standard', undefined], ['small', '0.9'], ['large', '1.1'], ['extraLarge', '1.25'], ['standard', undefined]]) {
    applyUiFontSize(size, root);
    assert.equal(styles.get('--ui-font-scale'), scale);
  }
});

test('web defaults to standard and round-trips sizes independently of language', async t => {
  const { saved } = renderer(t);
  const { readUiFontSize, persistUiFontSize } = await import('../src/components/theme/uiFontSize.ts');
  assert.equal(readUiFontSize(), 'standard');
  for (const size of ['small', 'large', 'extraLarge', 'standard']) {
    await persistUiFontSize(size);
    assert.equal(readUiFontSize(), size);
    assert.equal(saved.get('ai-novel.ui.locale'), 'en');
  }
  saved.set('ai-novel.ui.fontSize', '200%');
  assert.equal(readUiFontSize(), 'standard');
});

test('desktop prefers valid native preference over stale or invalid browser storage and tolerates unavailable storage', async t => {
  const { saved, window } = renderer(t);
  const calls = [];
  saved.set('ai-novel.ui.fontSize', 'small');
  window.__AI_NOVEL_RUNTIME__ = { mode: 'desktop', uiFontSize: 'large' };
  window.__AI_NOVEL_DESKTOP__ = { setUiFontSize: async size => { calls.push(size); throw Error('blocked'); } };
  const { readUiFontSize, persistUiFontSize } = await import('../src/components/theme/uiFontSize.ts');
  assert.equal(readUiFontSize(), 'large');
  saved.set('ai-novel.ui.fontSize', '200%');
  assert.equal(readUiFontSize(), 'large');
  window.__AI_NOVEL_RUNTIME__.uiFontSize = undefined;
  saved.set('ai-novel.ui.fontSize', 'extraLarge');
  assert.equal(readUiFontSize(), 'extraLarge');
  window.__AI_NOVEL_RUNTIME__.uiFontSize = 'large';
  await persistUiFontSize('small');
  Object.defineProperty(window, 'localStorage', { get() { throw Error('blocked'); } });
  assert.equal(readUiFontSize(), 'large');
  await persistUiFontSize('standard');
  assert.deepEqual(calls, ['small', 'standard']);
});

test('compiled CSS scales rem and pixel text and line-height once without scaling unitless leading, geometry, or inherited em sizes', async () => {
  const config = await resolveConfig({}, 'build');
  const { code } = await preprocessCSS(
    '.label { @apply text-sm; width: 2rem } .note { font-size: 11px; line-height: 16px } .body { line-height: 1.5 } .icon { font-size: 1em }',
    `${config.root}/src/sample.css`,
    config,
  );
  assert.match(code, /font-size:\s*calc\(0\.875rem \* var\(--ui-font-scale, 1\)\)/);
  assert.match(code, /line-height:\s*calc\(1\.25rem \* var\(--ui-font-scale, 1\)\)/);
  assert.match(code, /font-size:\s*calc\(11px \* var\(--ui-font-scale, 1\)\)/);
  assert.match(code, /line-height:\s*calc\(16px \* var\(--ui-font-scale, 1\)\)/);
  assert.match(code, /line-height:\s*1\.5/);
  assert.match(code, /width:\s*2rem/);
  assert.match(code, /font-size:\s*1em/);
});
