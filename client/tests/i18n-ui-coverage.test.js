import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectUiMessages } from '../scripts/i18n/collect.mjs';

test('direct interface text is localized while the Chinese language autonym stays readable', () => {
  const sourceRoot = fileURLToPath(new URL('../src', import.meta.url));
  function sourceFiles(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const file = path.join(directory, entry.name);
      return entry.isDirectory() ? sourceFiles(file) : file.endsWith('.tsx') ? [file] : [];
    });
  }
  const missing = [];
  for (const file of sourceFiles(sourceRoot)) {
    const relative = path.relative(sourceRoot, file).replaceAll('\\', '/');
    for (const message of collectUiMessages(fs.readFileSync(file, 'utf8'), file)) {
      if (relative === 'components/i18n/LanguageSelect.tsx' && message.text === '简体中文') continue;
      missing.push(`${relative}:${message.line} ${message.text}`);
    }
  }
  assert.deepEqual(missing, [], 'Direct UI text must use bundled messages. This check does not measure non-JSX coverage.');
});
